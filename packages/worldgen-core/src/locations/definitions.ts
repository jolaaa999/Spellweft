/**
 * 特殊地点（POI）的数据定义表（WorldGen-0.2）。
 *
 * 设计原则：**生成算法不认识具体地点种类**。
 * 想加一种新地点（比如"古代祭坛"）只需要在这里加一条数据 + 一个场景模板，
 * 规划器（planner.ts）不需要改一行代码。这样"内容密度"是可调的策划参数，
 * 而不是散落在生成逻辑里的 if-else。
 *
 * 每种地点的三条硬边界都在这里声明：
 * - 数量规则（按区域深度 / 角色 / 生态微调）
 * - 抵达要求（必须普通可达，还是允许挖进来、最多挖多厚）
 * - 内容规则（敌人/资源/事件数量，全部取自所属区域的 BiomeProfile）
 */

import type { BiomeId, GeneratedRegion, RegionRole, SpecialLocationKind } from "../types.ts";
import type { Rng } from "../rng.ts";

/** 数量规则：基础区间 + 深度加成 + 角色加成 + 全局上限 */
export interface LocationCountRule {
  base: { min: number; max: number };
  /** 区域深度达到这个值时获得加成（越深的地方越"有东西"） */
  depthBonusAt: number;
  /** 深度加成值 */
  depthBonus: number;
  /** 角色加成：例如隐藏区域必有一个宝库 */
  roleBonus: Partial<Record<RegionRole, number>>;
  /** 全世界数量上限；undefined = 不限 */
  worldCap?: number;
}

/** 内容规则：数量区间。敌人/资源/事件的实际 id 由所属区域的内容池挑 */
export interface LocationContentRule {
  normalEnemies: { min: number; max: number };
  /** 精英级单位数量（从敌人池里危险度最高的条目里挑） */
  eliteEnemies: { min: number; max: number };
  resources: { min: number; max: number };
  events: { min: number; max: number };
  /** 是否在 content.materials 里列出区域专属材质（矿脉用） */
  listMaterials: boolean;
}

export interface LocationDefinition {
  kind: SpecialLocationKind;
  displayName: string;
  /** 承载地形结构的模板 id（见 templates/registry.ts） */
  sceneTemplateId: string;
  tags: string[];
  hidden: boolean;
  safe: boolean;
  safeRadius: number;
  /**
   * open_required = 必须存在普通通行路线（出生区 / Boss / 撤离点这类"不能卡住玩家"的地点）
   * any = 允许被地形封住，靠挖掘进入（宝库、矿脉这类"值得挖"的地点）
   */
  access: "open_required" | "any";
  /** 允许的最大挖掘格数（还会被 config.locations.maxDigDepthTiles 再收紧一次） */
  maxDigTiles: number;
  /**
   * 画完模板后，是否从入口沿直线打通到锚点。
   * 关键地点（出生区/Boss/撤离点）打开它，保证"站在锚点上"一定可达；
   * 封闭式地点（宝库）关掉它，保留"要自己开个口子"的体验。
   */
  carveToAnchor: boolean;
  /** 危险度系数：地点危险度 = 区域危险度 × 该系数 */
  dangerMultiplier: number;
  count: LocationCountRule;
  content: LocationContentRule;
}

/** 规划顺序：先放"必须存在"的地点，再放探索类，最后放刷怪类 */
export const LOCATION_KIND_ORDER: SpecialLocationKind[] = [
  "spawn",
  "boss_lair",
  "extraction",
  "hidden_vault",
  "arcane_ruin",
  "ore_vein",
  "elite_nest",
];

const baseCount = (min: number, max: number, depthBonusAt = 2, depthBonus = 1): LocationCountRule => ({
  base: { min, max },
  depthBonusAt,
  depthBonus,
  roleBonus: {},
});

export const LOCATION_DEFINITIONS: Record<SpecialLocationKind, LocationDefinition> = {
  spawn: {
    kind: "spawn",
    displayName: "旅者营地",
    sceneTemplateId: "scene.sanctuary",
    tags: ["safe", "start", "story"],
    hidden: false,
    safe: true,
    safeRadius: 6,
    access: "open_required",
    maxDigTiles: 0,
    carveToAnchor: true,
    dangerMultiplier: 0,
    count: { ...baseCount(1, 1), roleBonus: { start: 1 } },
    content: {
      normalEnemies: { min: 0, max: 0 },
      eliteEnemies: { min: 0, max: 0 },
      resources: { min: 1, max: 2 },
      events: { min: 0, max: 1 },
      listMaterials: false,
    },
  },
  boss_lair: {
    kind: "boss_lair",
    displayName: "最终 Boss 巢穴",
    sceneTemplateId: "scene.lair",
    tags: ["boss", "climax", "danger"],
    hidden: false,
    safe: false,
    safeRadius: 0,
    access: "open_required",
    maxDigTiles: 0,
    carveToAnchor: true,
    dangerMultiplier: 1,
    count: { ...baseCount(1, 1), roleBonus: { boss: 1 } },
    content: {
      normalEnemies: { min: 0, max: 2 },
      eliteEnemies: { min: 1, max: 1 },
      resources: { min: 0, max: 2 },
      events: { min: 1, max: 1 },
      listMaterials: false,
    },
  },
  extraction: {
    kind: "extraction",
    displayName: "撤离信标",
    sceneTemplateId: "scene.beacon",
    tags: ["safe", "evac", "utility"],
    hidden: false,
    safe: true,
    safeRadius: 4,
    access: "open_required",
    maxDigTiles: 0,
    carveToAnchor: true,
    dangerMultiplier: 0.5,
    count: {
      base: { min: 0, max: 1 },
      depthBonusAt: 99,
      depthBonus: 0,
      roleBonus: { normal: 1 },
      worldCap: 3,
    },
    content: {
      normalEnemies: { min: 0, max: 0 },
      eliteEnemies: { min: 0, max: 0 },
      resources: { min: 0, max: 1 },
      events: { min: 0, max: 0 },
      listMaterials: false,
    },
  },
  hidden_vault: {
    kind: "hidden_vault",
    displayName: "封印宝库",
    sceneTemplateId: "scene.vault_chamber",
    tags: ["loot", "hidden", "reward"],
    hidden: true,
    safe: false,
    safeRadius: 0,
    access: "any",
    maxDigTiles: 8,
    carveToAnchor: false,
    dangerMultiplier: 0.6,
    count: { ...baseCount(0, 1, 4, 1), roleBonus: { hidden: 1 } },
    content: {
      normalEnemies: { min: 0, max: 1 },
      eliteEnemies: { min: 0, max: 0 },
      resources: { min: 2, max: 4 },
      events: { min: 0, max: 1 },
      listMaterials: false,
    },
  },
  arcane_ruin: {
    kind: "arcane_ruin",
    displayName: "魔法遗迹",
    sceneTemplateId: "scene.ruin_hall",
    tags: ["lore", "loot", "magic"],
    hidden: false,
    safe: false,
    safeRadius: 0,
    access: "any",
    maxDigTiles: 6,
    carveToAnchor: false,
    dangerMultiplier: 0.8,
    count: baseCount(1, 1),
    content: {
      normalEnemies: { min: 0, max: 2 },
      eliteEnemies: { min: 0, max: 0 },
      resources: { min: 1, max: 3 },
      events: { min: 0, max: 1 },
      listMaterials: false,
    },
  },
  ore_vein: {
    kind: "ore_vein",
    displayName: "专属矿脉",
    sceneTemplateId: "scene.ore_body",
    tags: ["mining", "resource"],
    hidden: false,
    safe: false,
    safeRadius: 0,
    access: "any",
    maxDigTiles: 12,
    carveToAnchor: false,
    dangerMultiplier: 0.7,
    count: baseCount(1, 1, 2, 1),
    content: {
      normalEnemies: { min: 0, max: 1 },
      eliteEnemies: { min: 0, max: 0 },
      resources: { min: 2, max: 4 },
      events: { min: 0, max: 0 },
      listMaterials: true,
    },
  },
  elite_nest: {
    kind: "elite_nest",
    displayName: "精英巢穴",
    sceneTemplateId: "scene.nest",
    tags: ["combat", "elite"],
    hidden: false,
    safe: false,
    safeRadius: 0,
    access: "any",
    maxDigTiles: 6,
    carveToAnchor: false,
    dangerMultiplier: 1,
    count: baseCount(0, 1, 2, 1),
    content: {
      normalEnemies: { min: 0, max: 2 },
      eliteEnemies: { min: 1, max: 1 },
      resources: { min: 0, max: 2 },
      events: { min: 0, max: 0 },
      listMaterials: false,
    },
  },
};

/** 生态微调：让"矿区多矿脉、遗迹区多遗迹"这类风格来自数据，而不是硬编码 */
export interface LocationBiomeTuning {
  sceneTemplateId?: string;
  countDelta?: number;
  maxDigTiles?: number;
  dangerMultiplier?: number;
  tags?: string[];
}

export const LOCATION_BIOME_TUNING: Partial<
  Record<BiomeId, Partial<Record<SpecialLocationKind, LocationBiomeTuning>>>
> = {
  forest: {
    arcane_ruin: { countDelta: 1, tags: ["overgrown"] },
  },
  mine: {
    ore_vein: { countDelta: 1, maxDigTiles: 10 },
    elite_nest: { countDelta: 1 },
  },
  fungal: {
    elite_nest: { countDelta: 1, dangerMultiplier: 1.1 },
    ore_vein: { countDelta: -1 },
  },
  ice: {
    hidden_vault: { maxDigTiles: 12, tags: ["frozen"] },
  },
  ruins: {
    arcane_ruin: { countDelta: 1, tags: ["ancient"] },
    hidden_vault: { countDelta: 1 },
  },
  abyss: {
    elite_nest: { countDelta: 1, dangerMultiplier: 1.2, tags: ["abyssal"] },
    ore_vein: { countDelta: -1 },
  },
  frontier: {},
};

/** 合并基础定义与生态微调，得到某生态下的实际定义（不修改基础表） */
export function resolveLocationDefinition(kind: SpecialLocationKind, biomeId: BiomeId): LocationDefinition {
  const base = LOCATION_DEFINITIONS[kind];
  const tuning = LOCATION_BIOME_TUNING[biomeId]?.[kind];
  if (!tuning) return base;
  return {
    ...base,
    sceneTemplateId: tuning.sceneTemplateId ?? base.sceneTemplateId,
    maxDigTiles: tuning.maxDigTiles ?? base.maxDigTiles,
    dangerMultiplier: tuning.dangerMultiplier ?? base.dangerMultiplier,
    tags: tuning.tags ? [...base.tags, ...tuning.tags] : base.tags,
    count: {
      ...base.count,
      roleBonus: { ...base.count.roleBonus },
      base: {
        min: Math.max(0, base.count.base.min + (tuning.countDelta ?? 0)),
        max: Math.max(0, base.count.base.max + (tuning.countDelta ?? 0)),
      },
    },
  };
}

/**
 * 某个区域里该种类地点应该有几个。
 *
 * 唯一地点（出生区 / Boss 巢穴）不受随机影响：它们必须存在，否则世界不可通关。
 */
export function countForRegion(def: LocationDefinition, region: GeneratedRegion, rng: Rng): number {
  if (def.kind === "spawn" || def.kind === "boss_lair") return 1;
  let count = rng.int(def.count.base.min, def.count.base.max);
  if (region.depth >= def.count.depthBonusAt) count += def.count.depthBonus;
  count += def.count.roleBonus[region.role] ?? 0;
  return Math.max(0, count);
}
