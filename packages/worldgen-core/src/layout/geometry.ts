/** 矩形几何工具。全部使用闭区间 tile 包围盒，避免"差一"导致的边界裂缝。 */

import type { TileBounds, Vec2 } from "../types.ts";

export function rectWidth(bounds: TileBounds): number {
  return bounds.maxX - bounds.minX + 1;
}

export function rectHeight(bounds: TileBounds): number {
  return bounds.maxZ - bounds.minZ + 1;
}

export function rectContains(bounds: TileBounds, x: number, z: number): boolean {
  return x >= bounds.minX && x <= bounds.maxX && z >= bounds.minZ && z <= bounds.maxZ;
}

export function rectCenter(bounds: TileBounds): Vec2 {
  return {
    x: bounds.minX + Math.floor(rectWidth(bounds) / 2),
    z: bounds.minZ + Math.floor(rectHeight(bounds) / 2),
  };
}

/** 两矩形是否重叠（闭区间，共边也算重叠，用于严格保证"区域不互相覆盖"） */
export function rectsOverlap(a: TileBounds, b: TileBounds): boolean {
  return !(a.maxX < b.minX || b.maxX < a.minX || a.maxZ < b.minZ || b.maxZ < a.minZ);
}

/** 外扩 pad（可为负，用于内缩） */
export function inflateRect(bounds: TileBounds, pad: number): TileBounds {
  return {
    minX: bounds.minX - pad,
    minZ: bounds.minZ - pad,
    maxX: bounds.maxX + pad,
    maxZ: bounds.maxZ + pad,
  };
}

/** 点到矩形的距离；在矩形内部返回 0 */
export function distanceToRect(bounds: TileBounds, x: number, z: number): number {
  const dx = x < bounds.minX ? bounds.minX - x : x > bounds.maxX ? x - bounds.maxX : 0;
  const dz = z < bounds.minZ ? bounds.minZ - z : z > bounds.maxZ ? z - bounds.maxZ : 0;
  return Math.sqrt(dx * dx + dz * dz);
}

/** 内部点到最近边的距离；在矩形外返回 0（调用方应先判定包含关系） */
export function distanceToRectEdge(bounds: TileBounds, x: number, z: number): number {
  return Math.min(x - bounds.minX, bounds.maxX - x, z - bounds.minZ, bounds.maxZ - z);
}

export function unionRect(a: TileBounds | null, b: TileBounds): TileBounds {
  if (!a) return { ...b };
  return {
    minX: Math.min(a.minX, b.minX),
    minZ: Math.min(a.minZ, b.minZ),
    maxX: Math.max(a.maxX, b.maxX),
    maxZ: Math.max(a.maxZ, b.maxZ),
  };
}

export function chunkBoundsToTiles(
  bounds: { minChunkX: number; minChunkZ: number; maxChunkX: number; maxChunkZ: number },
  chunkSizeTiles: number,
): TileBounds {
  return {
    minX: bounds.minChunkX * chunkSizeTiles,
    minZ: bounds.minChunkZ * chunkSizeTiles,
    maxX: (bounds.maxChunkX + 1) * chunkSizeTiles - 1,
    maxZ: (bounds.maxChunkZ + 1) * chunkSizeTiles - 1,
  };
}
