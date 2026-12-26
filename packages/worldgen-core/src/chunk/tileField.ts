/**
 * 世界坐标上的地形标量场（要求 4 的连续性基础）。
 *
 * 关键设计：sampleTile(x, z) 是**纯函数**，只依赖 (worldSeed, 区域布局, 绝对坐标)。
 * - 不读全局 RNG，不受调用顺序影响 → Chunk 生成顺序无关。
 * - 相邻 Chunk 的边缘采样的是同一套浮点噪声，所以不可能出现"非预期断裂"。
 * - Chunk 生成器只是"把这个函数的窗口写下来"，测试可以直接对比两者。
 */

import type { BiomeId, BiomeProfile, TerrainEntry, TileFieldSource, TileKind, TileSample } from "../types.ts";
import { getProfile } from "../biome/profiles.ts";
import { allowedTerrainIds, permissionFor, resolveBiomeContext } from "../biome/transition.ts";
import { fbm2D, hash01, hashString, lerp, mix32 } from "../rng.ts";
import { isCorridorTile } from "../layout/corridor.ts";

const NOISE_SALT = {
  shape: 0x11,
  cave: 0x23,
  cavern: 0x37,
  liquid: 0x49,
  hazard: 0x5b,
  pick: 0x6d,
};

interface FieldSample {
  shape: number;
  cave: number;
  cavern: number;
  liquid: number;
  hazard: number;
}

function biomeNoiseSeed(worldSeed: number, biomeId: BiomeId, salt: number): number {
  return mix32(worldSeed, hashString("tilefield"), hashString(biomeId), salt);
}

/** 采样某个生态自己的噪声形状 */
function sampleFields(worldSeed: number, profile: BiomeProfile, x: number, z: number): FieldSample {
  const rules = profile.generationRules;
  const scale = rules.noiseScaleTiles;
  const caveScale = rules.caveScaleTiles;
  return {
    shape: fbm2D(biomeNoiseSeed(worldSeed, profile.id, NOISE_SALT.shape), x / scale, z / scale, 3),
    cave: fbm2D(biomeNoiseSeed(worldSeed, profile.id, NOISE_SALT.cave), x / caveScale, z / caveScale, 2),
    cavern: fbm2D(
      biomeNoiseSeed(worldSeed, profile.id, NOISE_SALT.cavern),
      x / (caveScale * 2.5),
      z / (caveScale * 2.5),
      2,
    ),
    liquid: fbm2D(biomeNoiseSeed(worldSeed, profile.id, NOISE_SALT.liquid), x / (scale * 1.5), z / (scale * 1.5), 2),
    hazard: fbm2D(biomeNoiseSeed(worldSeed, profile.id, NOISE_SALT.hazard), x / (caveScale * 1.2), z / (caveScale * 1.2), 2),
  };
}

/**
 * 混合两个生态的场。
 * 注意混合的是**场值**而不是噪声频率：频率随位置变化会破坏连续性，场值线性混合不会。
 */
function blendFields(own: FieldSample, other: FieldSample, weight: number): FieldSample {
  if (weight <= 0) return own;
  const t = weight;
  return {
    shape: lerp(own.shape, other.shape, t),
    cave: lerp(own.cave, other.cave, t),
    cavern: lerp(own.cavern, other.cavern, t),
    liquid: lerp(own.liquid, other.liquid, t),
    hazard: lerp(own.hazard, other.hazard, t),
  };
}

function blendNumber(a: number, b: number, t: number): number {
  return t <= 0 ? a : lerp(a, b, t);
}

/**
 * 把"目标占比"换算成噪声阈值。
 *
 * fBm 的取值集中在 0.5 附近（近似正态，标准差约 0.09），
 * 所以直接写"噪声 > 1 - density"会让配置里的 0.04 变成实际不足 0.5% 的液体。
 * 这里用正态分位数反解，配置里的 density 才真正等于"大约百分之几的格子"。
 */
function fractionToThreshold(fraction: number, noise: { mean: number; std: number }): number {
  if (fraction <= 0) return Number.POSITIVE_INFINITY;
  // p 直接就是"上尾概率"：P(噪声 > 阈值) = fraction
  const p = Math.min(0.499, Math.max(1e-6, fraction));
  // Abramowitz-Stegun 26.2.23 的正态分位数近似，精度足够做地形密度控制
  const t = Math.sqrt(-2 * Math.log(p));
  const z = t - (2.30753 + 0.27061 * t) / (1 + 0.99229 * t + 0.04481 * t * t);
  return noise.mean + noise.std * z;
}

/**
 * 实测的各噪声场分布（均值/标准差）。
 * 这些常数是用 400x400 采样统计出来的；fBm 的分形叠加决定了分布只与倍频数有关，
 * 与具体生态无关，所以全生态共用一套常数即可让 openFraction 之类配置保持"可读"。
 */
const NOISE_DISTRIBUTION = {
  shape: { mean: 0.513, std: 0.147 },
  cave: { mean: 0.5015, std: 0.166 },
  cavern: { mean: 0.5054, std: 0.1726 },
  liquid: { mean: 0.466, std: 0.172 },
  hazard: { mean: 0.4893, std: 0.1702 },
};

/** 由噪声场判定 tile 的可通行类型 */
function classify(fields: FieldSample, profile: BiomeProfile, other: BiomeProfile | null, weight: number): TileKind {
  const rules = profile.generationRules;
  const otherRules = (other ?? profile).generationRules;
  // 先混合占比再解阈值：占比随位置连续变化，阈值也随之连续，边界带不会出现硬跳变
  const openFraction = blendNumber(rules.openFraction, otherRules.openFraction, weight);
  const caveFraction = blendNumber(rules.caveFraction, otherRules.caveFraction, weight);
  const cavernFraction = blendNumber(rules.cavernFraction, otherRules.cavernFraction, weight);
  const liquidDensity = blendNumber(rules.liquidDensity, otherRules.liquidDensity, weight);
  const hazardDensity = blendNumber(rules.hazardDensity, otherRules.hazardDensity, weight);

  const isOpen =
    fields.shape > fractionToThreshold(openFraction, NOISE_DISTRIBUTION.shape) ||
    fields.cave > fractionToThreshold(caveFraction, NOISE_DISTRIBUTION.cave) ||
    fields.cavern > fractionToThreshold(cavernFraction, NOISE_DISTRIBUTION.cavern);
  if (!isOpen) return "solid";
  if (liquidDensity > 0 && fields.liquid > fractionToThreshold(liquidDensity, NOISE_DISTRIBUTION.liquid)) return "liquid";
  if (hazardDensity > 0 && fields.hazard > fractionToThreshold(hazardDensity, NOISE_DISTRIBUTION.hazard)) return "hazard";
  return "open";
}

interface WeightedTerrain {
  entry: TerrainEntry;
  weight: number;
}

/**
 * 组装候选地形条目：主生态全部可选，外来内容按显式权限并乘以混合权重。
 * 权重随距离连续变化，因此外来内容在区域深处权重恰好为 0（不会"淡入"到中心）。
 */
function buildCandidates(
  context: ReturnType<typeof resolveBiomeContext>,
  primaryProfile: BiomeProfile,
): WeightedTerrain[] {
  const candidates: WeightedTerrain[] = primaryProfile.terrainPool.map((entry) => ({ entry, weight: entry.weight }));
  if (context.weight <= 0.02) return candidates;
  const allowed = allowedTerrainIds(context);
  const sources: BiomeId[] = [];
  if (context.secondary) sources.push(context.secondary);
  if (context.frontierNeighborBiome && context.frontierNeighborBiome !== context.secondary) {
    sources.push(context.frontierNeighborBiome);
  }
  for (const sourceId of sources) {
    const sourceProfile = getProfile(sourceId);
    const permission = permissionFor(context.primary, sourceId);
    for (const entry of sourceProfile.terrainPool) {
      if (!allowed.has(entry.id)) continue;
      if (!permission.terrainIds.has(entry.id)) continue;
      candidates.push({ entry, weight: entry.weight * context.weight });
    }
  }
  return candidates;
}

/**
 * 采样单个世界坐标的地形。
 *
 * 该函数是 Chunk 生成的唯一地形来源；测试会用它对拍 Chunk 内容，
 * 从而证明"Chunk 只是场的窗口"，顺序无关与边缘连续都是自动成立的。
 */
export function sampleTile(world: TileFieldSource, x: number, z: number): TileSample {
  const context = resolveBiomeContext(world, x, z);
  const primaryProfile = getProfile(context.primary);
  const secondaryProfile = context.secondary ? getProfile(context.secondary) : null;
  const ownFields = sampleFields(world.seed, primaryProfile, x, z);
  const fields = secondaryProfile
    ? blendFields(ownFields, sampleFields(world.seed, secondaryProfile, x, z), context.weight)
    : ownFields;

  let kind = classify(fields, primaryProfile, secondaryProfile, context.weight);
  let blendWeight = context.weight;

  const path = isCorridorTile(world.layout.corridors, x, z);
  if (path) {
    // 主通路优先：任何生态/噪声都不能把通路封死，否则"区域之间可连接"就只是逻辑上的
    kind = "open";
    blendWeight = context.weight;
    const corridorEntry =
      primaryProfile.terrainPool.find((entry) => entry.id === primaryProfile.generationRules.corridorTerrainId) ??
      primaryProfile.terrainPool[0]!;
    return {
      kind: "open",
      terrainId: corridorEntry.id,
      materialId: corridorEntry.materialId,
      color: corridorEntry.color,
      regionId: context.regionId,
      biomeId: context.primary,
      secondaryBiomeId: context.secondary,
      blendWeight,
      path: true,
      hazard: 0,
    };
  }

  const candidates = buildCandidates(context, primaryProfile);
  const sameKind = candidates.filter((candidate) => candidate.entry.kind === kind);
  const pool = sameKind.length > 0
    ? sameKind
    : candidates.filter((candidate) => candidate.entry.kind === "open" || candidate.entry.kind === "solid");
  const entry = pickWeighted(pool, world.seed, x, z);
  kind = entry.kind;

  return {
    kind,
    terrainId: entry.id,
    materialId: entry.materialId,
    color: entry.color,
    regionId: context.regionId,
    biomeId: context.primary,
    secondaryBiomeId: context.secondary,
    blendWeight,
    path: false,
    hazard: fields.hazard,
  };
}

function pickWeighted(pool: WeightedTerrain[], worldSeed: number, x: number, z: number): TerrainEntry {
  if (pool.length === 0) throw new Error("地形候选池为空：BiomeProfile 配置有误");
  let total = 0;
  for (const item of pool) total += Math.max(0, item.weight);
  if (total <= 0) return pool[0]!.entry;
  const roll = hash01(mix32(worldSeed, hashString("tile-pick"), NOISE_SALT.pick), x, z) * total;
  let cursor = 0;
  for (const item of pool) {
    cursor += Math.max(0, item.weight);
    if (roll <= cursor) return item.entry;
  }
  return pool[pool.length - 1]!.entry;
}

/** 便捷判断：该世界坐标是否可通行（open/liquid 视为可走，hazard 可走但掉血） */
export function isTileWalkable(world: TileFieldSource, x: number, z: number): boolean {
  const sample = sampleTile(world, x, z);
  return sample.kind !== "solid";
}

/** 该世界坐标是否属于主通路 */
export function isPathTile(world: TileFieldSource, x: number, z: number): boolean {
  return isCorridorTile(world.layout.corridors, x, z);
}
