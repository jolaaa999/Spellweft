import type { EnemyDefinition, SpawnConfig, SpawnStage } from "@spellweft/combat-core";
import { ENEMY_ROSTER } from "@spellweft/game-data";
import type { HarvestGrant, HarvestId } from "@spellweft/world-runtime";

/**
 * 生物群系内容接线（R43 · 工作包 A）。
 *
 * 现状（本轮盘点）：世界层早就算出了「每个群系该有什么」——
 * worldgen 的 BIOME_PROFILES.enemyPool / materialPool，以及 world-runtime 的
 * forageFor / eventForRegion。但**环境刷怪**这一条链路是全局的：
 * GameApp.createRun() 直接把 SPAWN_CONFIG 塞进 combat，于是无论玩家走到
 * 低语森林还是深渊交汇，刷新出来的都是同一套「史莱姆 55 / 弓手 30 / 法师 15」。
 *
 * 本文件把这条链路补成「按玩家所在群系选表」，并给出三样可感知的差异：
 *   1) 敌人组成（谁会出现）—— BIOME_SPAWN_TABLE
 *   2) 压力曲线（多快、多密）—— BIOME_PRESSURE，缩放默认阶段
 *   3) 精英概率（会不会突然遇到强化个体）—— BIOME_ELITE
 *
 * 设计约束：
 * - **不新增美术**：精英用既有敌人定义做数值克隆，形体仍走原 id 的精灵映射；
 * - 数据是纯表 + 纯函数，可单测；不碰 GameApp 的渲染与输入；
 * - 所有 id 都必须是 ENEMY_ROSTER 里真实存在的 key，漏一个就等于该群系少一种怪。
 */

/** 一条刷怪权重：id 是 ENEMY_ROSTER 的 key，weight 是相对权重（不是百分比） */
export interface BiomeSpawnEntry {
  readonly id: string;
  readonly weight: number;
}

/**
 * 群系 → 环境刷怪表。
 *
 * 取值理由（都围绕「这个群系逼玩家做什么」）：
 * - forest（低语森林，危险度最低）：只有近战软体。新手区不该有远程惩罚，
 *   玩家在这里学的是「贴身输出 + 走位」。
 * - mine（深凿矿脉）：近战爬虫为主、弓手压走位，少量咒缚射手。矿洞狭窄，
 *   远程会被地形挡住，所以远程权重给到 45% 仍不算过火。
 * - fungal（孢子林地）：软体 + 法师（远程范围）为主。孢子在设定里就是法术源，
 *   这里让法师成为主威胁，逼玩家学会打断。
 * - ice（霜蚀冰原）：弓手 + 咒缚射手，远程占比最高（75%）。冰原开阔，
 *   远程有射界，这是「开阔地形 = 火力压制」的表达。
 * - ruins（坍塌遗迹）：四种混编，含低概率守卫（15%）。遗迹是「精英区」，
 *   难度靠组合而不是靠数量。
 * - abyss（深渊交汇）：法师/咒缚/守卫为主，近战最少。后期区域，远程与守卫
 *   的高血量逼玩家用构筑而不是站桩。
 * - frontier（边界荒野）：过渡带，近战为主、少量远程，作为群系之间的缓冲。
 */
export const BIOME_SPAWN_TABLE: Record<string, readonly BiomeSpawnEntry[]> = {
  forest: [
    { id: "enemy.slime", weight: 70 },
    { id: "enemy.chaser", weight: 30 },
  ],
  mine: [
    { id: "enemy.chaser", weight: 45 },
    { id: "enemy.archer", weight: 31 },
    { id: "enemy.hexer", weight: 14 },
    { id: "enemy.slime", weight: 10 },
  ],
  fungal: [
    { id: "enemy.slime", weight: 40 },
    { id: "enemy.mage", weight: 34 },
    { id: "enemy.chaser", weight: 26 },
  ],
  ice: [
    { id: "enemy.archer", weight: 50 },
    { id: "enemy.hexer", weight: 25 },
    { id: "enemy.mage", weight: 25 },
  ],
  // 遗迹主题是守卫，但守卫是 Boss（isBoss），只能由 Boss 阶段战产出，
  // 所以这里不登记它——否则环境名册会和专属生成路径抢同一只怪。
  ruins: [
    { id: "enemy.archer", weight: 34 },
    { id: "enemy.chaser", weight: 26 },
    { id: "enemy.mage", weight: 25 },
  ],
  // 深渊同样不登记守卫（isBoss）：Boss 只从专属生成路径来
  abyss: [
    { id: "enemy.hexer", weight: 34 },
    { id: "enemy.mage", weight: 30 },
    { id: "enemy.chaser", weight: 10 },
  ],
  frontier: [
    { id: "enemy.chaser", weight: 45 },
    { id: "enemy.archer", weight: 35 },
    { id: "enemy.slime", weight: 20 },
  ],
};

/** 群系压力参数：难度曲线的三个旋钮 */
export interface BiomePressure {
  /** 阶段目标人数加成（+1 = 同时间点上多一只在场） */
  readonly targetBonus: number;
  /** 补员间隔缩放（<1 更快补员） */
  readonly intervalScale: number;
  /** 精英（强化个体）在被选中时的替换概率 0~1 */
  readonly eliteChance: number;
  /** 精英生命倍率 */
  readonly eliteHpScale: number;
  /** 精英伤害倍率 */
  readonly eliteDamageScale: number;
  /** 面向玩家的危险度档位（地图/HUD 用） */
  readonly tier: 1 | 2 | 3 | 4;
}

/**
 * 取值理由：
 * - tier 1（森林）：目标 -1、间隔 ×1.15、精英 6% —— 新手区，允许「打得慢一点」。
 * - tier 2（边界/矿洞）：基线，精英 10%。
 * - tier 3（菌林/冰原）：目标 +1、间隔 ×0.9、精英 14% —— 中期压力。
 * - tier 4（遗迹/深渊）：目标 +2、间隔 ×0.82、精英 18%，且精英血量 ×2.0 ——
 *   后期用「少而硬」制造决策点，避免同屏人海把帧数和手感一起拖垮。
 */
export const BIOME_PRESSURE: Record<string, BiomePressure> = {
  forest: { targetBonus: -1, intervalScale: 1.15, eliteChance: 0.06, eliteHpScale: 1.7, eliteDamageScale: 1.2, tier: 1 },
  frontier: { targetBonus: 0, intervalScale: 1.0, eliteChance: 0.1, eliteHpScale: 1.7, eliteDamageScale: 1.2, tier: 2 },
  mine: { targetBonus: 0, intervalScale: 1.0, eliteChance: 0.1, eliteHpScale: 1.7, eliteDamageScale: 1.25, tier: 2 },
  fungal: { targetBonus: 1, intervalScale: 0.9, eliteChance: 0.14, eliteHpScale: 1.8, eliteDamageScale: 1.25, tier: 3 },
  ice: { targetBonus: 1, intervalScale: 0.9, eliteChance: 0.14, eliteHpScale: 1.8, eliteDamageScale: 1.25, tier: 3 },
  ruins: { targetBonus: 2, intervalScale: 0.82, eliteChance: 0.18, eliteHpScale: 2.0, eliteDamageScale: 1.3, tier: 4 },
  abyss: { targetBonus: 2, intervalScale: 0.82, eliteChance: 0.18, eliteHpScale: 2.0, eliteDamageScale: 1.3, tier: 4 },
};

/** 拿不到群系（世界还没加载 / 未知区域）时用的兜底档位 */
const DEFAULT_PRESSURE: BiomePressure = {
  targetBonus: 0,
  intervalScale: 1,
  eliteChance: 0,
  eliteHpScale: 1.7,
  eliteDamageScale: 1.2,
  tier: 2,
};

/** 精英定义的缓存：同一 base + 同一档位只造一次，避免每帧 new 对象 */
const eliteCache = new Map<string, EnemyDefinition>();

/**
 * 造一个精英定义。
 *
 * 刻意**沿用原 id 作为精灵查找依据**：精灵表按 definition.id 映射（见
 * characterSprites.ts 的 ENEMY_LOOKS），所以精英 id 用 "<baseId>.elite"，
 * 并在 ENEMY_LOOKS 里登记同样的外形——不新增任何美术资源。
 */
function eliteOf(base: EnemyDefinition, pressure: BiomePressure): EnemyDefinition {
  // 精英化不得作用于 Boss：Boss 的强度与阶段战语义由专属生成者掌管，
  // 这里再挡一层，避免以后有人绕过 rosterForBiome 的过滤直接调用。
  if (base.isBoss === true) return base;
  const key = base.id + "|" + String(pressure.tier);
  const cached = eliteCache.get(key);
  if (cached) return cached;
  const elite: EnemyDefinition = {
    ...base,
    id: base.id + ".elite",
    name: "精英·" + base.name,
    maxHp: Math.round(base.maxHp * pressure.eliteHpScale),
    attackDamage: Math.max(1, Math.round(base.attackDamage * pressure.eliteDamageScale)),
    // 精英出手略快：只快 8%，再多会变成"读不出来"的惩罚
    attackCooldown: base.attackCooldown * 0.92,
  };
  eliteCache.set(key, elite);
  return elite;
}

/** 刷怪表 → combat-core 的 roster（权重换算成精英替换后的最终权重） */
export function rosterForBiome(biomeId: string | null): SpawnConfig["roster"] {
  if (!biomeId) return undefined;
  const table = BIOME_SPAWN_TABLE[biomeId];
  if (!table || table.length === 0) return undefined;
  const pressure = pressureForBiome(biomeId);
  const roster: NonNullable<SpawnConfig["roster"]> = [];
  for (const entry of table) {
    const base = ENEMY_ROSTER[entry.id];
    // 表里写了不存在的 id 属于内容错误：跳过而不是抛，避免整局刷不出怪
    if (!base) continue;
    // Boss 只能由专属生成路径（Boss 阶段战）产出，不进环境名册：
    // 否则遗迹会把 480HP 的守卫当普通怪刷，还会克隆出「精英 Boss」抢语义。
    if (base.isBoss === true) continue;
    const eliteWeight = Math.round(entry.weight * pressure.eliteChance);
    const normalWeight = entry.weight - eliteWeight;
    if (normalWeight > 0) roster.push({ definition: base, weight: normalWeight });
    if (eliteWeight > 0) {
      roster.push({ definition: eliteOf(base, pressure), weight: eliteWeight });
    }
  }
  return roster.length > 0 ? roster : undefined;
}

/** 按群系缩放默认难度阶段：只动目标人数与补员间隔，不放大单只强度 */
export function stagesForBiome(stages: readonly SpawnStage[], biomeId: string | null): SpawnStage[] {
  const pressure = pressureForBiome(biomeId);
  if (pressure.targetBonus === 0 && pressure.intervalScale === 1) return [...stages];
  return stages.map((stage) => ({
    ...stage,
    target: Math.max(1, stage.target + pressure.targetBonus),
    interval: Math.round(stage.interval * pressure.intervalScale * 1000) / 1000,
  }));
}

/** 群系压力参数（未知群系回落到默认档位，绝不让刷怪停摆） */
export function pressureForBiome(biomeId: string | null): BiomePressure {
  if (!biomeId) return DEFAULT_PRESSURE;
  return BIOME_PRESSURE[biomeId] ?? DEFAULT_PRESSURE;
}

/** 该群系会出现的敌人显示名（地图/区域信息用；精英不单列，避免图例变长） */
export function biomeEnemyLabels(biomeId: string | null): string[] {
  if (!biomeId) return [];
  const table = BIOME_SPAWN_TABLE[biomeId];
  if (!table) return [];
  const labels: string[] = [];
  for (const entry of table) {
    const base = ENEMY_ROSTER[entry.id];
    if (base) labels.push(base.name);
  }
  return labels;
}

/** 有奖励的守卫小队只替换队长。普通刷怪表与最终首领保持分离。 */
export function keeperForBiome(biomeId: string | null): EnemyDefinition | null {
  switch (biomeId) {
    case "ruins": case "mine": case "ice": return ENEMY_ROSTER["enemy.crystal_brute"];
    case "forest": case "fungal": case "abyss": return ENEMY_ROSTER["enemy.fungal_queen"];
    default: return null;
  }
}

/** 一条掉落规则：chance 是单次击杀的独立概率，count 区间按种子确定 */
export interface DropRule {
  readonly id: HarvestId;
  readonly chance: number;
  readonly min: number;
  readonly max: number;
}

/**
 * 敌人 → 材料掉落表。
 *
 * 现状：击杀只给经验与结算金币用途的掉落（progressionAdapter 的 kills），
 * **没有任何材料来源**。这里补的是「打怪能拿到本群系的材料」，让 A3 的
 * 「掉落 → 背包 → 带出结算」链路在战斗端也有入口，而不只是靠采样点。
 *
 * 概率取值理由：普通怪平均 0.45~0.6 次/只的期望产出，一分钟打 20 只左右
 * 约拿到 9~12 份材料，与采样点（一次 2~4 份）量级相当，不会把经济打崩。
 */
const DROP_TABLE: Record<string, readonly DropRule[]> = {
  "enemy.slime": [{ id: "mana-crystal", chance: 0.55, min: 1, max: 1 }],
  "enemy.chaser": [{ id: "ore", chance: 0.5, min: 1, max: 2 }],
  "enemy.archer": [
    { id: "ore", chance: 0.35, min: 1, max: 1 },
    { id: "mana-crystal", chance: 0.25, min: 1, max: 1 },
  ],
  "enemy.hexer": [
    { id: "mana-crystal", chance: 0.35, min: 1, max: 2 },
    { id: "special-crystal", chance: 0.1, min: 1, max: 1 },
  ],
  "enemy.mage": [
    { id: "mana-crystal", chance: 0.4, min: 1, max: 2 },
    { id: "special-crystal", chance: 0.2, min: 1, max: 1 },
  ],
  "enemy.crystal_brute": [
    { id: "ore", chance: 1, min: 1, max: 2 },
    { id: "mana-crystal", chance: .35, min: 1, max: 1 },
  ],
  "enemy.fungal_queen": [
    { id: "mana-crystal", chance: 1, min: 1, max: 2 },
    { id: "special-crystal", chance: .12, min: 1, max: 1 },
  ],
  "enemy.guardian": [
    { id: "special-crystal", chance: 0.55, min: 1, max: 2 },
    { id: "ore", chance: 0.5, min: 2, max: 3 },
  ],
};

/**
 * 群系加成：让"在哪打"也影响"打到什么"。
 * 这是 A3「材料有来源」之外的第二个可感知差异，且不新增资源种类。
 */
const BIOME_DROP_BONUS: Record<string, readonly DropRule[]> = {
  mine: [{ id: "ore", chance: 0.3, min: 1, max: 1 }],
  ice: [{ id: "mana-crystal", chance: 0.2, min: 1, max: 1 }],
  ruins: [{ id: "special-crystal", chance: 0.08, min: 1, max: 1 }],
  abyss: [{ id: "special-crystal", chance: 0.12, min: 1, max: 1 }],
};

/** 32 位整数哈希（FNV-1a）：把「本局种子 + 敌人 id」压成一个可复现的随机源 */
function hashSeed(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** mulberry32：小、快、可复现，够掉落用 */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * 一次击杀的材料产出。
 *
 * 纯函数：同样的 (敌人定义, 群系, 种子, 敌人序号) 永远得到同样的结果，
 * 这样才能写单测、才能在复盘时解释"为什么这局没出魔晶"。
 */
export function enemyDrops(
  definitionId: string,
  biomeId: string | null,
  runSeed: number,
  enemyId: number,
): HarvestGrant[] {
  const baseId = definitionId.replace(/\.elite$/, "");
  const elite = baseId !== definitionId;
  const rules = DROP_TABLE[baseId];
  if (!rules) return [];
  const bonus = (biomeId ? BIOME_DROP_BONUS[biomeId] : undefined) ?? [];
  const rng = mulberry32(hashSeed(baseId + "|" + (biomeId ?? "-") + "|" + String(runSeed) + "|" + String(enemyId)));
  const grants: HarvestGrant[] = [];
  // 精英必掉一份，且区间取上限：强化个体值得玩家绕路去打
  for (const rule of rules) {
    const hit = elite ? true : rng() < rule.chance;
    if (!hit) continue;
    const span = Math.max(0, rule.max - rule.min);
    const count = elite ? rule.max : rule.min + Math.floor(rng() * (span + 1));
    if (count > 0) grants.push({ id: rule.id, count });
  }
  for (const rule of bonus) {
    if (rng() >= rule.chance) continue;
    const span = Math.max(0, rule.max - rule.min);
    const count = rule.min + Math.floor(rng() * (span + 1));
    if (count > 0) grants.push({ id: rule.id, count });
  }
  return grants;
}
