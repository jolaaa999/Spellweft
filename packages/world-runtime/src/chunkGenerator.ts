/**
 * WorldGen → world-core `ChunkGenerator` 适配。
 *
 * 为什么必须有它：区块被逐出后，「没被玩法改过」的区块要靠确定性重建回来。
 * 如果这里写一个「简化版基础地形生成器」，重建出来的区块会缺特殊地点、道路与矿脉——
 * 玩家走回来会发现营地消失、矿脉搬家，而 checksum 校验只能报出「不一致」，没法把地形变回原样。
 * 所以这里**只**复用 world-runtime 自己的烘焙路径（`generateChunk` + 同一套物质映射），
 * 让「首次烘焙」与「逐出后重建」永远是同一段代码、同一份数据。
 *
 * 生成器 id 必须同时带契约版本与种子：
 * - 换种子 = 换一整张地图，两个世界不能互相重建；
 * - 换契约版本 = POI 规划规则变了，重建结果也会变。
 * world-core 会比对 id，不一致时直接抛错，而不是悄悄生成出另一块地形。
 */
import {
  chunkOriginCell,
  EMPTY_MATERIAL,
  type ChunkGenerator,
  type ChunkKey,
  type ChunkSink,
  type MaterialId,
} from "@spellweft/world-core";
import { generateChunk, type GeneratedWorld, type TileKind } from "@spellweft/worldgen-core";
import type { WorldMaterials } from "./materials.ts";

/** 生成器标识：worldgen 契约版本 + 种子（两者任一变化都不能互相重建） */
export function worldGeneratorId(world: GeneratedWorld): string {
  return "worldgen-core@" + String(world.contractVersion) + "#" + world.seedInput;
}

/**
 * 地形条目 → 物质 ID。
 *
 * 只有实心地形占格：open / liquid / hazard 都不落地（沿用烘焙路径的约定）。
 * 抽成公共函数是为了让「烘焙」与「重建」不可能用不同的映射规则——
 * 两处各写一份的话，迟早有一处先改，然后表现为「某些区块重建后校验和不符」。
 */
export function tileMaterial(
  materials: WorldMaterials,
  tile: { kind: TileKind; materialId: string } | undefined,
): MaterialId {
  if (!tile) return EMPTY_MATERIAL;
  if (tile.kind === "open") return EMPTY_MATERIAL;
  const id = materials.idOf(tile.materialId);
  if (!materials.isSolid(id)) return EMPTY_MATERIAL;
  return id;
}

/**
 * 用真实世界生成流程重建单个区块。
 *
 * 与 `WorldRuntime.bakeChunk` 的差别只有一个：这里写进 world-core 的 `ChunkSink`（逐出恢复用），
 * 那边写进 `WorldGrid.setMaterial`（首次烘焙用）。两者遍历顺序、物质映射、坐标换算完全一致，
 * 因此同一区块两条路径产出的逐格数据必然相同（有测试钉住）。
 */
export class WorldgenChunkGenerator implements ChunkGenerator {
  readonly id: string;
  readonly #world: GeneratedWorld;
  readonly #materials: WorldMaterials;

  constructor(world: GeneratedWorld, materials: WorldMaterials) {
    this.id = worldGeneratorId(world);
    this.#world = world;
    this.#materials = materials;
  }

  generate(address: ChunkKey, sink: ChunkSink): void {
    const generated = generateChunk(this.#world, address.chunkX, address.chunkZ);
    const size = generated.size;
    const originX = chunkOriginCell(address.chunkX, size);
    const originZ = chunkOriginCell(address.chunkZ, size);
    for (let localZ = 0; localZ < size; localZ += 1) {
      for (let localX = 0; localX < size; localX += 1) {
        const paletteIndex = generated.tiles[localZ * size + localX] ?? 0;
        const material = tileMaterial(this.#materials, generated.palette[paletteIndex]);
        // 空气是新建区块的默认值，跳过它既省写操作，也避免把「全空区块」与「未加载」混淆
        if (material === EMPTY_MATERIAL) continue;
        sink.setCell(originX + localX, originZ + localZ, material);
      }
    }
  }
}
