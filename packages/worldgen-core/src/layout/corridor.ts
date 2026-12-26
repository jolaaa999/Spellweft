/**
 * 主通路线（corridor）。
 *
 * 逻辑图里的一条边 → 世界坐标里的一条可通行走廊。
 * 它同时承担两件事：
 * 1. 让"区域之间可连接"不只是逻辑承诺，而是真实地形里能走通。
 * 2. 为特殊场景提供"不可覆盖区"（pathMask），防止宝库把通路堵死。
 */

import type { CorridorPath, RegionEdgeKind, TileBounds, Vec2 } from "../types.ts";
import { createRng, hashString, lerp, mix32 } from "../rng.ts";

const SEGMENT_SAMPLES = 6;

/** 点到线段距离 */
export function distanceToSegment(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
  const dx = bx - ax;
  const dz = bz - az;
  const lengthSq = dx * dx + dz * dz;
  if (lengthSq === 0) return Math.hypot(px - ax, pz - az);
  let t = ((px - ax) * dx + (pz - az) * dz) / lengthSq;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  return Math.hypot(px - (ax + t * dx), pz - (az + t * dz));
}

/**
 * 生成一条带自然弯折的折线。
 * 弯折幅度由 (两个区域 id, 世界种子) 决定，因此同种子恒定，且不会在区域中心直穿而过。
 */
export function buildCorridorPath(
  edge: { id: string; from: string; to: string; kind: RegionEdgeKind },
  from: Vec2,
  to: Vec2,
  seed: number,
  radiusTiles: number,
): CorridorPath {
  const rng = createRng(mix32(seed, hashString("corridor"), hashString(edge.id)));
  const dx = to.x - from.x;
  const dz = to.z - from.z;
  const length = Math.hypot(dx, dz) || 1;
  const nx = -dz / length;
  const nz = dx / length;
  const amplitude = length * rng.range(0.08, 0.2);
  const phase = rng.range(0, Math.PI * 2);

  const points: Vec2[] = [{ x: from.x, z: from.z }];
  for (let i = 1; i < SEGMENT_SAMPLES; i += 1) {
    const t = i / SEGMENT_SAMPLES;
    // 两端收敛到 0（必须精确落在区域中心），中间起伏，形成"蜿蜒但不乱跑"的走廊
    const envelope = Math.sin(Math.PI * t);
    const wave =
      0.65 * Math.sin(phase + i * 1.7) + 0.35 * Math.sin(phase * 1.3 + i * 2.9);
    const offset = amplitude * envelope * wave;
    points.push({
      x: Math.round(lerp(from.x, to.x, t) + nx * offset),
      z: Math.round(lerp(from.z, to.z, t) + nz * offset),
    });
  }
  points.push({ x: to.x, z: to.z });

  let bounds: TileBounds = {
    minX: points[0]!.x,
    minZ: points[0]!.z,
    maxX: points[0]!.x,
    maxZ: points[0]!.z,
  };
  for (const point of points) {
    bounds = {
      minX: Math.min(bounds.minX, point.x),
      minZ: Math.min(bounds.minZ, point.z),
      maxX: Math.max(bounds.maxX, point.x),
      maxZ: Math.max(bounds.maxZ, point.z),
    };
  }
  bounds = {
    minX: bounds.minX - radiusTiles,
    minZ: bounds.minZ - radiusTiles,
    maxX: bounds.maxX + radiusTiles,
    maxZ: bounds.maxZ + radiusTiles,
  };

  return { edgeId: edge.id, from: edge.from, to: edge.to, kind: edge.kind, radiusTiles, points, bounds };
}

/** 到走廊中线的距离（tile） */
export function corridorDistance(corridor: CorridorPath, x: number, z: number): number {
  let best = Number.POSITIVE_INFINITY;
  for (let i = 0; i < corridor.points.length - 1; i += 1) {
    const a = corridor.points[i]!;
    const b = corridor.points[i + 1]!;
    const distance = distanceToSegment(x, z, a.x, a.z, b.x, b.z);
    if (distance < best) best = distance;
    if (best === 0) break;
  }
  return best;
}

/** 该 tile 是否属于某条走廊（先用包围盒粗筛，避免每个 tile 都算所有线段） */
export function isCorridorTile(corridors: CorridorPath[], x: number, z: number): boolean {
  for (const corridor of corridors) {
    const bounds = corridor.bounds;
    if (x < bounds.minX || x > bounds.maxX || z < bounds.minZ || z > bounds.maxZ) continue;
    if (corridorDistance(corridor, x, z) <= corridor.radiusTiles) return true;
  }
  return false;
}
