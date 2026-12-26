/**
 * 边界过渡（要求 2 / 3 的核心约束）。
 *
 * 规则：
 * 1. 只有处在区域边缘 transitionBandTiles 以内的位置，才允许混入第二个生态；
 *    区域深处永远是单一 Profile，因此"森林中心长不出完整冰洞生态"。
 * 2. 允许混入的具体内容必须是**双方都显式声明过**的 id（border 交集），
 *    或者在 BIOME_PAIR_RULES 里逐对写死的清单。没有全局混合池。
 */

import type { BiomeId, RegionPlacement, TileFieldSource } from "../types.ts";
import { getProfile } from "./profiles.ts";
import { distanceToRect, distanceToRectEdge, rectContains } from "../layout/geometry.ts";

export interface TransitionRule {
  key: string;
  terrainIds: string[];
  enemyIds: string[];
  structureIds: string[];
}

/**
 * 逐对写死的过渡特例。
 * 不使用通配符，新增配对必须显式登记——这是"禁止默认全局混合"的落地方式。
 */
export const BIOME_PAIR_RULES: Record<string, TransitionRule> = {
  "forest|mine": {
    key: "forest|mine",
    terrainIds: ["forest.trail", "mine.tunnel_floor", "frontier.grit_floor"],
    enemyIds: ["frontier.stray_rail"],
    structureIds: ["scene.vein"],
  },
  "forest|ice": {
    key: "forest|ice",
    terrainIds: ["forest.moss_patch", "ice.frozen_path", "frontier.dust_floor"],
    enemyIds: ["ice.frost_gnawer"],
    structureIds: ["scene.pocket"],
  },
  "ice|mine": {
    key: "ice|mine",
    terrainIds: ["ice.frozen_path", "mine.tunnel_floor", "frontier.dust_floor"],
    enemyIds: [],
    structureIds: ["scene.hazard"],
  },
  "fungal|forest": {
    key: "fungal|forest",
    terrainIds: ["fungal.spore_trail", "forest.moss_patch", "frontier.dust_floor"],
    enemyIds: ["fungal.spore_wisp"],
    structureIds: ["scene.pocket"],
  },
  "fungal|ice": {
    key: "fungal|ice",
    terrainIds: ["fungal.spore_trail", "ice.frozen_path"],
    enemyIds: [],
    structureIds: [],
  },
  "ruins|forest": {
    key: "ruins|forest",
    terrainIds: ["ruins.paved_road", "forest.moss_patch", "frontier.broken_wall"],
    enemyIds: ["ruins.echo_wisp"],
    structureIds: ["scene.ruin"],
  },
  "abyss|ruins": {
    key: "abyss|ruins",
    terrainIds: ["abyss.void_step", "ruins.paved_road", "frontier.broken_wall"],
    enemyIds: [],
    structureIds: ["scene.hazard"],
  },
  "abyss|ice": {
    key: "abyss|ice",
    terrainIds: ["abyss.void_step", "ice.frozen_path"],
    enemyIds: [],
    structureIds: [],
  },
  "frontier|forest": {
    key: "frontier|forest",
    terrainIds: ["frontier.grit_floor", "frontier.broken_wall", "forest.moss_patch"],
    enemyIds: ["frontier.stray_hound"],
    structureIds: ["scene.pocket"],
  },
};

export function pairKey(a: BiomeId, b: BiomeId): string {
  return a < b ? a + "|" + b : b + "|" + a;
}

export interface TransitionPermission {
  terrainIds: Set<string>;
  enemyIds: Set<string>;
  structureIds: Set<string>;
}

// 权限只取决于生态对，缓存避免每 tile 反复做集合运算（缓存不涉及随机，安全）
const permissionCache = new Map<string, TransitionPermission>();

/** 查询「a 与 b 之间允许共享的内容」 */
export function permissionFor(a: BiomeId, b: BiomeId): TransitionPermission {
  const key = pairKey(a, b);
  const cached = permissionCache.get(key);
  if (cached) return cached;
  const explicit = BIOME_PAIR_RULES[key];
  let permission: TransitionPermission;
  if (explicit) {
    permission = {
      terrainIds: new Set(explicit.terrainIds),
      enemyIds: new Set(explicit.enemyIds),
      structureIds: new Set(explicit.structureIds),
    };
  } else if (a === b) {
    const profile = getProfile(a);
    permission = {
      terrainIds: new Set(profile.terrainPool.map((entry) => entry.id)),
      enemyIds: new Set(profile.enemyPool.map((entry) => entry.id)),
      structureIds: new Set(profile.structurePool.map((entry) => entry.templateId)),
    };
  } else {
    // 没有显式规则的组合：只取两边 border 声明过的交集（最多只会是荒野和"软"地形）
    const borderA = getProfile(a).border;
    const borderB = getProfile(b).border;
    const intersect = (left: string[], right: string[]) => {
      const set = new Set(right);
      return left.filter((id) => set.has(id));
    };
    permission = {
      terrainIds: new Set(intersect(borderA.terrainIds, borderB.terrainIds)),
      enemyIds: new Set(intersect(borderA.enemyIds, borderB.enemyIds)),
      structureIds: new Set(intersect(borderA.structureIds, borderB.structureIds)),
    };
  }
  permissionCache.set(key, permission);
  return permission;
}

/** 清空缓存：仅测试/热重载时使用 */
export function clearTransitionCache(): void {
  permissionCache.clear();
}

export interface BiomeContext {
  /** 决定 chunk 归属与内容池的主生态 */
  primary: BiomeId;
  /** 参与边界混合的次生态；null 表示纯主生态 */
  secondary: BiomeId | null;
  /** 次生态权重 0..1 */
  weight: number;
  /** 归属区域 id；边界带为 null */
  regionId: string | null;
  /** 到区域边界的距离（tile），边界带为 null */
  edgeDistanceTiles: number | null;
  /** 跨过这条边界最近的另一个区域生态，用于挑选显式的配对过渡内容 */
  frontierNeighborBiome: BiomeId | null;
}

/**
 * 解析某个世界坐标属于哪个生态上下文。
 *
 * 这里是「逻辑区域 → 真实地形」的唯一桥梁：
 * - 区域内部：primary = 该区域生态，深处 weight = 0。
 * - 区域边缘带：primary = 该区域生态，secondary = frontier（物理上就在边上的生态），
 *   weight 随深度线性衰减，同时记录跨界邻居生态供配对规则使用。
 * - cell 之间的缝隙：primary = frontier，secondary = 最近的区域生态。
 */
export function resolveBiomeContext(world: TileFieldSource, x: number, z: number): BiomeContext {
  const band = world.config.transitionBandTiles;
  const placements = world.layout.placements;
  let owner: RegionPlacement | null = null;
  let edgeDistance = Number.POSITIVE_INFINITY;
  for (const placement of placements) {
    if (rectContains(placement.tileBounds, x, z)) {
      const distance = distanceToRectEdge(placement.tileBounds, x, z);
      if (distance < edgeDistance) {
        edgeDistance = distance;
        owner = placement;
      }
    }
  }
  if (owner) {
    const neighbor = nearestOtherBiome(placements, owner, x, z);
    if (band > 0 && edgeDistance < band) {
      // 越靠近边界，荒野成分越多；到边界处刚好 0.5（对半过渡，视觉上才自然）
      const weight = 0.5 * (1 - edgeDistance / band);
      return {
        primary: owner.biomeId,
        secondary: "frontier",
        weight,
        regionId: owner.regionId,
        edgeDistanceTiles: edgeDistance,
        frontierNeighborBiome: neighbor,
      };
    }
    return {
      primary: owner.biomeId,
      secondary: null,
      weight: 0,
      regionId: owner.regionId,
      edgeDistanceTiles: edgeDistance,
      frontierNeighborBiome: neighbor,
    };
  }
  // 边界带：找最近的两个区域，按距离比例混入最近的那个
  let first: { placement: RegionPlacement; distance: number } | null = null;
  let secondDistance = Number.POSITIVE_INFINITY;
  for (const placement of placements) {
    const distance = distanceToRect(placement.tileBounds, x, z);
    if (!first || distance < first.distance) {
      if (first) secondDistance = Math.min(secondDistance, first.distance);
      first = { placement, distance };
    } else if (distance < secondDistance) {
      secondDistance = distance;
    }
  }
  if (!first) {
    return {
      primary: "frontier",
      secondary: null,
      weight: 0,
      regionId: null,
      edgeDistanceTiles: null,
      frontierNeighborBiome: null,
    };
  }
  const total = first.distance + secondDistance;
  const ratio = total > 0 && Number.isFinite(secondDistance) ? secondDistance / total : 0.5;
  // 上限 0.75：边界带始终以荒野为主，邻接生态只是"渗入"
  const weight = Math.min(0.75, Math.max(0.2, ratio * 0.9));
  return {
    primary: "frontier",
    secondary: first.placement.biomeId,
    weight,
    regionId: null,
    edgeDistanceTiles: null,
    frontierNeighborBiome: first.placement.biomeId,
  };
}

function nearestOtherBiome(
  placements: RegionPlacement[],
  owner: RegionPlacement,
  x: number,
  z: number,
): BiomeId | null {
  let best: { biomeId: BiomeId; distance: number } | null = null;
  for (const placement of placements) {
    if (placement.regionId === owner.regionId) continue;
    const distance = distanceToRect(placement.tileBounds, x, z);
    if (!best || distance < best.distance) best = { biomeId: placement.biomeId, distance };
  }
  return best ? best.biomeId : null;
}

/**
 * 计算该上下文允许使用的地形 id 集合。
 * 主生态自己的内容永远允许；外来内容按显式规则放行。
 */
export function allowedTerrainIds(context: BiomeContext): Set<string> {
  const allowed = new Set<string>(getProfile(context.primary).terrainPool.map((entry) => entry.id));
  if (context.weight <= 0.02) return allowed;
  if (context.secondary) {
    for (const id of permissionFor(context.primary, context.secondary).terrainIds) allowed.add(id);
  }
  if (context.frontierNeighborBiome && context.frontierNeighborBiome !== context.secondary) {
    for (const id of permissionFor(context.primary, context.frontierNeighborBiome).terrainIds) allowed.add(id);
  }
  return allowed;
}
