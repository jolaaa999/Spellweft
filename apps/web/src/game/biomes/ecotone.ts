import type { WorldRuntime } from "@spellweft/world-runtime";
import { valueNoise } from "../noise";
import { biomeOfChunk, type RegionLike } from "../terrainArt";

export interface BiomeWeight { id: string; weight: number }

/** Worldgen 的矩形和矩形之间的荒野均可取色，整个过程不碰格子或驻留表。 */
export function soilAtChunk(runtime: WorldRuntime, regions: readonly RegionLike[], x: number, z: number): string | undefined {
  const inside = runtime.isInsideWorld?.(x, z);
  if (inside === false) return;
  return biomeOfChunk(regions, x, z) ?? (inside ? "frontier" : undefined);
}

/** 每一轴沿最近的边线统一从负方向往正方向取权重。支持半径始终小于半块。 */
function slope(d: number, along: number, scale: number, seed: number): number {
  if (Math.abs(d) >= 7.88 * scale) return d < 0 ? 0 : 1;
  const lobes = valueNoise(along * .145, d * .104, seed) - .5;
  const cuts = valueNoise(along * .46 + d * .19, d * .32, seed + 7) - .5;
  const grain = valueNoise(along * 1.23, d * .67, seed + 17) - .5;
  const r = 4.1 + 1.12 * valueNoise(along * .21, d * .11, seed + 23);
  const u = .5 + .5 * (d / scale + lobes * 3.44 + cuts * 1.35 + grain * .5) / r;
  return u <= 0 ? 0 : u >= 1 ? 1 : u * u * (3 - 2 * u);
}

/**
 * 角色、树丛和地面在世界坐标采同一过渡。沿两轴相乘后按群系合并，四块交点
 * 不依赖遍历顺序。世界边沿去掉外侧权重再归一化，不为黑幕外补地表。
 */
export function ecotoneAt(
  runtime: WorldRuntime, regions: readonly RegionLike[], wx: number, wz: number,
): BiomeWeight[] {
  const n = runtime.world.chunkSizeTiles;
  const x = wx - (runtime.cellToWorldX(0) - .5), z = wz - (runtime.cellToWorldZ(0) - .5);
  if (runtime.isInsideWorld?.(Math.floor(x / n), Math.floor(z / n)) === false) return [];
  const cx = Math.round(x / n), cz = Math.round(z / n);
  const scale = Math.min(1, n / 16);
  const u = slope(x - cx * n, wz + cx * 31.74, scale, 2693);
  const v = slope(z - cz * n, wx + cz * 29.16, scale, 2741);
  const result: BiomeWeight[] = [];
  let sum = 0;
  for (let j = 0; j < 2; j++) for (let i = 0; i < 2; i++) {
    const weight = (i ? u : 1 - u) * (j ? v : 1 - v);
    if (!weight) continue;
    const id = soilAtChunk(runtime, regions, cx + i - 1, cz + j - 1);
    if (!id) continue;
    sum += weight;
    const other = result.find(w => w.id === id);
    if (other) other.weight += weight;
    else result.push({ id, weight });
  }
  for (const item of result) item.weight /= sum;
  return result.sort((a, b) => b.weight - a.weight || (a.id < b.id ? -1 : 1));
}
