import {
  checkMaterialTable,
  createMaterialTable,
  type MaterialId,
  type MaterialTable,
} from "@spellweft/world-core";
import { WorldRuntime } from "@spellweft/world-runtime";
import type { ChunkSetRef, ComponentSnapshot, RestoreContext, SnapshotContext, SnapshotProvider } from "@spellweft/save-core";
import { COMPONENT, runIdFor, type SaveTarget } from "../types.ts";
import { WORLDGEN_CONTRACT_VERSION, generatorSignature } from "../version.ts";
import { terrainDigest } from "../worldDigest.ts";

/** 一个已烘焙区块的元信息：恢复时据此决定「重建」还是「写回」 */
export interface ChunkManifestEntry {
  chunkX: number;
  chunkZ: number;
  /** 该区块未被破坏时的校验和；modified 区块写回后要用它重建基线 */
  baseline: number | null;
  pristine: boolean;
}

export interface WorldGenSnapshot {
  seedInput: string;
  /** worldgen 的世界契约版本（当前 2）；与代码常量不一致直接拒绝恢复 */
  contractVersion: number;
  /** worldgen-core@<version>#<seed>：把种子纳入版本校验的凭据 */
  generatorSignature: string;
  chunkSizeTiles: number;
  layout: { chunkSize: number; cellSize: number; layerCount: number };
  worldChunks: { minChunkX: number; maxChunkX: number; minChunkZ: number; maxChunkZ: number };
  centerCell: { x: number; z: number };
  materialTable: MaterialTable;
  startRegionId: string;
  regionCount: number;
  locationCount: number;
  /** 出生点在网格坐标下的位置；恢复时重新解算并比对，用来钉住「种子相同」 */
  spawnTile: { x: number; z: number };
  spawnLocationId: string | null;
  /** 已烘焙区块的地形摘要（与遍历顺序无关） */
  terrainDigest: string;
  chunks: ChunkManifestEntry[];
}

/**
 * 世界生成元信息 provider。
 *
 * 职责：保存「重建成同一张地图所需的一切」——种子、生成器版本、布局、物质表，
 * 以及每个已烘焙区块的原始校验和；恢复时**新建** WorldRuntime 并把它放进 scratch，
 * 后续区块 provider、战斗 provider 都建立在它之上。
 *
 * 不负责：区块内容本身（那是 world.chunks 分片 provider 的事）。
 */
export const worldGenProviderVersion = 1;

export function createWorldGenProvider(
  target: SaveTarget, reference?: (runId: string) => ChunkSetRef | undefined,
): SnapshotProvider<WorldGenSnapshot> {
  return {
    id: COMPONENT.worldGen,
    version: worldGenProviderVersion,
    required: true,
    capture(context: SnapshotContext): WorldGenSnapshot {
      const world = target.world;
      const contractVersion = world.world.contractVersion;
      // 常量与真实生成器必须同步：不同步意味着版本清单是骗人的，必须在写档前就炸掉
      if (contractVersion !== WORLDGEN_CONTRACT_VERSION) {
        throw new Error(
          "世界契约版本与存档版本常量不一致：世界 " +
            String(contractVersion) +
            "，常量 " +
            String(WORLDGEN_CONTRACT_VERSION),
        );
      }
      const spawn = world.findSpawnPoint();
      // knownChunks = 常驻 ∪ 已逐出：逐出的区块也必须留下基线记录，否则恢复后无法判断它 pristine 与否
      const chunks: ChunkManifestEntry[] = world.knownChunks().map((chunk) => ({
        chunkX: chunk.chunkX,
        chunkZ: chunk.chunkZ,
        baseline: world.baselineChunkChecksum(chunk.chunkX, chunk.chunkZ),
        pristine: world.isChunkPristine(chunk.chunkX, chunk.chunkZ),
      }));
      const digest = terrainDigest(world);
      const ref = reference?.(context.runId);
      if (reference && (!ref || ref.stateDigest !== digest || ref.chunkCount !== chunks.length ||
          ref.modifiedCount !== chunks.filter(chunk => !chunk.pristine).length)) {
        throw Error("分片写入后地形发生变化，本次不提交冒险记录");
      }
      return {
        seedInput: world.world.seedInput,
        contractVersion,
        generatorSignature: generatorSignature(world.world.seedInput, contractVersion),
        chunkSizeTiles: world.world.chunkSizeTiles,
        layout: { ...world.grid.layout },
        worldChunks: { ...world.worldChunks },
        centerCell: { x: world.centerCellX, z: world.centerCellZ },
        materialTable: createMaterialTable(world.materials.registry),
        startRegionId: world.world.startRegionId,
        regionCount: world.world.regions.length,
        locationCount: world.locations.size,
        spawnTile: { x: spawn.tile.x, z: spawn.tile.z },
        spawnLocationId: spawn.locationId,
        terrainDigest: digest,
        chunks,
      };
    },

    restore(snapshot: ComponentSnapshot<WorldGenSnapshot>, context: RestoreContext): void {
      const data = snapshot.data;
      if (data.contractVersion !== WORLDGEN_CONTRACT_VERSION) {
        // 生成器换了就不能用旧种子重建地形：这不是「兼容性告警」，是必须拒绝
        throw new Error(
          "存档的世界生成器契约版本是 " +
            String(data.contractVersion) +
            "，当前仅支持 " +
            String(WORLDGEN_CONTRACT_VERSION) +
            "，无法重建同一张地图",
        );
      }
      if (data.generatorSignature !== generatorSignature(data.seedInput, data.contractVersion)) {
        throw new Error("存档的生成器签名自相矛盾：" + data.generatorSignature);
      }
      // 恢复出来的世界同样要能逐出：把会话区块存储与持久化端口一起装上，
      // 否则「继续冒险」之后远处的区块要么不能逐出（内存涨回去），要么逐出后无处可存。
      // 注意 store 的 runId 必须来自**存档里的种子**，不是「玩家刚才在玩的那一局」。
      const store = target.resolveChunkStore?.(runIdFor(data.seedInput, target.profileKey, target.legacySlot)) ?? target.chunkStore;
      const world = new WorldRuntime({
        seedInput: data.seedInput,
        chunkStore: store,
        persistence: store,
      });
      const check = checkMaterialTable(data.materialTable, world.materials.registry);
      if (!check.compatible) {
        throw new Error(
          "物质表不兼容：缺少 " +
            check.missingKeys.join(",") +
            (/\S/.test(check.conflicts.map((item) => item.sourceKey + "→" + item.targetKey).join(","))
              ? "；冲突 " + check.conflicts.map((item) => item.sourceKey + "→" + item.targetKey).join(",")
              : ""),
        );
      }
      if (data.layout.chunkSize !== world.grid.layout.chunkSize) {
        throw new Error(
          "区块尺寸不一致：存档 " + String(data.layout.chunkSize) + "，当前 " + String(world.grid.layout.chunkSize),
        );
      }
      if (data.chunkSizeTiles !== world.world.chunkSizeTiles) {
        throw new Error("worldgen 区块尺寸不一致：存档 " + String(data.chunkSizeTiles));
      }
      // 出生点必须解算成同一格：种子/生成器只要有一个变了，这里就会暴露
      const spawn = world.findSpawnPoint();
      if (spawn.tile.x !== data.spawnTile.x || spawn.tile.z !== data.spawnTile.z) {
        throw new Error(
          "重建世界的出生点不一致：存档 (" +
            data.spawnTile.x + "," + data.spawnTile.z + ")，重建 (" +
            spawn.tile.x + "," + spawn.tile.z + ")，世界种子或生成器版本不匹配",
        );
      }
      target.scratch.world = world;
      target.scratch.seedInput = data.seedInput;
      target.scratch.generatorSignature = data.generatorSignature;
      target.scratch.terrainDigest = data.terrainDigest;
      target.scratch.terrainChunks = data.chunks;
      target.scratch.materialRemap = check.remap.size > 0 ? (check.remap as Map<MaterialId, MaterialId>) : undefined;
      for (const chunk of data.chunks) {
        if (chunk.baseline !== null) {
          target.scratch.baselines.set(chunk.chunkX + "," + chunk.chunkZ, chunk.baseline);
        }
      }
      context.warnings.push("世界已按存档种子重建：" + data.seedInput);
    },

    validate(raw: unknown): { ok: true } | { ok: false; message: string } {
      const data = raw as WorldGenSnapshot;
      if (!data || typeof data.seedInput !== "string" || data.seedInput.length === 0) {
        return { ok: false, message: "世界种子缺失" };
      }
      if (!Array.isArray(data.chunks)) return { ok: false, message: "区块清单缺失" };
      if (typeof data.terrainDigest !== "string") return { ok: false, message: "地形摘要缺失" };
      if (!data.materialTable || !Array.isArray(data.materialTable.entries)) {
        return { ok: false, message: "物质表缺失" };
      }
      return { ok: true };
    },
  };
}
