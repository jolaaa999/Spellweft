import { restoreChunk, serializeChunk, WORLD_FORMAT_VERSION, type SerializedChunk } from "@spellweft/world-core";
import { worldChunkId, parseWorldChunkId, type ChunkContext, type ChunkedSnapshotProvider, type ChunkInfo } from "@spellweft/save-core";
import type { WorldRuntime } from "@spellweft/world-runtime";
import { COMPONENT, type SaveTarget } from "../types.ts";
import { decodeUint16, encodeUint16, fnv1a } from "../codec.ts";
import { terrainDigest } from "../worldDigest.ts";

/** 单个区块的落盘载荷：material/damage 用 base64 装定长数组，其余字段用于自校验 */
export interface ChunkFragmentPayload {
  chunkId: string;
  formatVersion: number;
  layer: number;
  chunkX: number;
  chunkZ: number;
  size: number;
  revision: number;
  material: string;
  damage: string;
  /** 该区块未破坏时的校验和；写回后用它回填基线，保证再次保存时仍能区分 pristine/modified */
  baseline: number | null;
}

export const worldChunksProviderVersion = 1;

/**
 * 世界区块分片 provider。
 *
 * 与 envelope 的关系：这份数据不直接进 envelope，而是先由 ChunkedSaveService 写成一份
 * chunk set（片段 + manifest + 指针原子发布），envelope 里只存一个 ChunkSetRef 引用。
 * 采集/恢复时 world 的来源要区分场景，见 resolveWorld()。
 */
export class WorldChunksProvider implements ChunkedSnapshotProvider<ChunkFragmentPayload> {
  readonly id = COMPONENT.worldChunks;
  readonly version = worldChunksProviderVersion;
  readonly #target: SaveTarget;
  readonly #start = new WeakMap<ChunkContext, string>();

  constructor(target: SaveTarget) {
    this.#target = target;
  }

  /**
   * 采集时用「当前正在玩的世界」，恢复时用「刚按存档种子重建出来的世界」。
   * 之所以靠 scratch 判断：分片 provider 的 digest() 在保存与恢复两条路径上都会被调用，
   * 两条路径面对的必须是不同的世界实例，否则恢复后的 digest 会拿旧世界去算，
   * 于是「摘要一致」永远成立 —— 那等于没校验。
   */
  #resolveWorld(): WorldRuntime {
    const world = this.#target.scratch.world ?? this.#target.world;
    return world;
  }

  enumerateChunks(context: ChunkContext): readonly ChunkInfo[] {
    const world = this.#resolveWorld();
    const chunks: ChunkInfo[] = [];
    // 必须是「常驻 ∪ 已逐出」：逐出的区块仍然属于这个世界，
    // 把被炸过的区块漏掉，等价于在存档里悄悄删掉玩家的地形。
    for (const chunk of world.knownChunks()) {
      chunks.push({
        chunkId: worldChunkId(chunk.chunkX, chunk.chunkZ),
        // isChunkPristine 在「没有基线」时返回 false：宁可多存一块，也不能把被破坏的地形当可重建。
        // 已逐出区块由 adapter 按 recovery 判定（regenerate = pristine）。
        kind: world.isChunkPristine(chunk.chunkX, chunk.chunkZ) ? "pristine" : "modified",
        chunkVersion: WORLD_FORMAT_VERSION,
      });
    }
    this.#start.set(context, terrainDigest(world));
    const resident = chunks.length - world.grid.evictedChunkCount;
    context.warnings.push(
      "枚举到 " + String(chunks.length) + " 个区块（常驻 " + String(resident) + " / 已逐出 " + String(world.grid.evictedChunkCount) + "）",
    );
    return chunks;
  }

  captureChunk(chunkId: string, context: ChunkContext): ChunkFragmentPayload {
    void context;
    // serializeChunk 内部走 readEvictedChunkData：常驻直接拷贝，已逐出按 recovery 现读/现算，
    // 所以「已逐出的被炸过的区块」也能原样写进存档，不必先把它读回内存（那样存档时内存会翻倍）。
    const coords = parseWorldChunkId(chunkId);
    if (!coords) throw new Error("非法区块 id：" + chunkId);
    const world = this.#resolveWorld();
    const serialized: SerializedChunk = serializeChunk(world.grid, coords.x, coords.y);
    return {
      chunkId,
      formatVersion: serialized.formatVersion,
      layer: serialized.layer,
      chunkX: serialized.chunkX,
      chunkZ: serialized.chunkZ,
      size: serialized.size,
      revision: serialized.revision,
      material: encodeUint16(serialized.material),
      damage: encodeUint16(serialized.damage),
      baseline: world.baselineChunkChecksum(coords.x, coords.y),
    };
  }

  restoreChunk(chunkId: string, data: ChunkFragmentPayload, context: ChunkContext): void {
    const world = this.#requireScratchWorld();
    const coords = parseWorldChunkId(chunkId);
    if (!coords) throw new Error("非法区块 id：" + chunkId);
    if (data.chunkId !== chunkId || data.chunkX !== coords.x || data.chunkZ !== coords.y ||
        data.layer !== 0 || data.size !== world.grid.layout.chunkSize || data.formatVersion !== WORLD_FORMAT_VERSION) {
      throw new Error("区块数据坐标与 id 不一致：" + chunkId);
    }
    const baseline = this.#target.scratch.baselines.get(coords.x + "," + coords.y);
    if (data.baseline === null || data.baseline !== baseline) {
      throw new Error("已改造区块缺少原始校验和，或与世界记录不一致：" + chunkId);
    }
    const cells = data.size * data.size;
    const serialized: SerializedChunk = {
      formatVersion: data.formatVersion,
      layer: data.layer,
      chunkX: data.chunkX,
      chunkZ: data.chunkZ,
      size: data.size,
      revision: data.revision,
      material: decodeUint16(data.material, cells),
      damage: decodeUint16(data.damage, cells),
    };
    restoreChunk(world.grid, serialized, { materialRemap: this.#target.scratch.materialRemap });
    world.markChunkBaked(data.chunkX, data.chunkZ);
    // 已改造区块不能在续玩后的下一次存盘中被当作可以按种子重建的原始区块。
    if (world.currentChunkChecksum(coords.x, coords.y) === baseline) {
      throw new Error("改造区块内容与原始校验和相同，无法确认分片状态：" + chunkId);
    }
    world.setChunkBaseline(data.chunkX, data.chunkZ, baseline);
    context.warnings.push("写回 modified 区块 " + chunkId);
  }

  regenerateChunk(chunk: ChunkInfo, context: ChunkContext): void {
    const world = this.#requireScratchWorld();
    const coords = parseWorldChunkId(chunk.chunkId);
    if (!coords) throw new Error("非法区块 id：" + chunk.chunkId);
    world.ensureChunk(coords.x, coords.y);
    const expected = this.#target.scratch.baselines.get(coords.x + "," + coords.y) ?? null;
    const actual = world.currentChunkChecksum(coords.x, coords.y);
    if (expected === null) {
      throw new Error("区块 " + chunk.chunkId + " 在存档里没有原始校验和，无法确认重建结果");
    }
    if (actual !== expected) {
      // 这是「种子 + 生成器版本」最硬的一道校验：重建出来的地形和存档记的原始地形不一致
      throw new Error(
        "区块 " + chunk.chunkId + " 重新生成后与存档记录的原始地形不一致（" +
          String(actual) + " ≠ " + String(expected) + "）：世界种子或生成器版本不匹配",
      );
    }
    context.warnings.push("按种子重建 pristine 区块 " + chunk.chunkId);
  }

  digest(context: ChunkContext): string {
    // 只依赖区块内容，与遍历顺序无关：terrainDigest 内部按坐标排序后混合
    const digest = terrainDigest(this.#resolveWorld());
    const before = this.#start.get(context);
    if (before !== undefined && before !== digest) {
      throw Error("采集期间地形发生变化，拒绝发布不完整的分片清单");
    }
    return digest;
  }

  #requireScratchWorld(): WorldRuntime {
    const world = this.#target.scratch.world;
    if (!world) {
      throw new Error("恢复顺序错误：world.chunks 之前必须先由 world.gen 建好世界");
    }
    return world;
  }
}

/** 区块摘要（诊断/一致性核对用）：与 WorldChunksProvider.digest 同源 */
export function chunkDigestOf(world: WorldRuntime): string {
  return fnv1a(terrainDigest(world));
}
