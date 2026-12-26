import type { WandDefinition } from "@spellweft/spell-core";

/**
 * 世界掉落法杖生成（Wand & Spell 0.3）。
 *
 * 三条硬约束：
 * 1. **纯函数**：只用 (seed, locationId, kind) 推导，绝不用 Math.random —— 存档重进、
 *    刷新页面都必须算出**同一把**法杖；否则「刷新不出新法杖」无法保证。
 * 2. **属性必须有真实效果**：这里改的每个字段（capacity / manaMax / manaRegen /
 *    castDelay / rechargeTime / shuffle / spellsPerCast / alwaysCast）都由
 *    spell-core 的解释器实际读取，不是展示字段。
 * 3. **数值自研**：不照搬 Noita 的数字，按本项目的法术消耗（火球 70、挖掘 45 等）重新定标尺。
 */

export type WandArchetype = "rapid" | "chain" | "demolition";

export type WandRarity = "common" | "fine" | "rare";

/** 掉落结果：可直接转成 combat-core 的 WandInstance（state 由 createWandState 生成） */
export interface WandLoot {
  /** 稳定 id，形如 wand.loot.<短哈希>；同一地点永远同一 id */
  id: string;
  archetype: WandArchetype;
  rarity: WandRarity;
  name: string;
  wand: WandDefinition;
  /** 初装法术（长度等于 wand.capacity） */
  slots: (string | null)[];
  /** 稀有度/来源说明，给 UI 和日志用 */
  source: string;
}

export interface WandLootOptions {
  /** 世界种子（RunState.seed） */
  seed: number;
  /** 地点唯一 id —— 同一地点只能产出一把法杖 */
  locationId: string;
  /** 地点种类：ore_vein / arcane_ruin / hidden_vault / elite_nest */
  kind?: string;
  /** 群系（可选，P1 群系倾向）：forest / mine / ruin ... */
  biome?: string;
  /** 危险等级 0~3，越高越容易出高品质与 Always Cast */
  danger?: number;
}

interface ArchetypeSpec {
  readonly archetype: WandArchetype;
  readonly title: string;
  readonly capacity: number;
  readonly shuffle: boolean;
  readonly spellsPerCast: number;
  /** 帧（60fps），生成时带抖动 */
  readonly castDelayFrames: number;
  readonly rechargeFrames: number;
  readonly manaMax: number;
  readonly manaRegen: number;
  readonly spread: number;
  /** 每行是一套可立即施放的顺序装配。首行为常见组合。 */
  readonly kits: readonly (readonly string[])[];
}

/**
 * 三种原型，差异都落在解释器真读的字段上：
 * - rapid：castDelay 4 帧几乎瞬发；代价是法力池浅，适合挂轻量法术。
 * - chain：spellsPerCast 2 + capacity 8，天生适合触发器/多重施法，施法间隔更长。
 * - demolition：法力池 210 但回蓝慢，专门喂火球/挖掘这类高耗法术。
 */
const ARCHETYPES: Record<WandArchetype, ArchetypeSpec> = {
  rapid: {
    archetype: "rapid",
    title: "速射法杖",
    capacity: 4,
    shuffle: false,
    spellsPerCast: 1,
    castDelayFrames: 4,
    rechargeFrames: 12,
    manaMax: 72,
    manaRegen: 46,
    spread: 2,
    kits: [
      ["spell.icicle", "spell.wire_swift", "spell.spark_bolt"],
      ["spell.kiln_pin", "spell.rime_thread", "spell.spark"],
      ["spell.glass_skip", "spell.tram_lines", "spell.thorn_whip", "spell.rubber"],
      ["spell.quiet_well", "spell.flash_shear", "spell.arc_knot", "spell.spark_bolt"],
      ["spell.frost_letter", "spell.wire_swift", "spell.icicle"],
      ["spell.tide_lock", "spell.spark", "spell.water_coat", "spell.icicle"],
      ["spell.resin_pearl", "spell.pine_glass", "spell.sap_halo"],
    ],
  },
  chain: {
    archetype: "chain",
    title: "连锁法杖",
    capacity: 8,
    shuffle: false,
    spellsPerCast: 2,
    castDelayFrames: 16,
    rechargeFrames: 32,
    manaMax: 150,
    manaRegen: 30,
    spread: 3,
    kits: [
      ["spell.trigger", "spell.gull_wings", "spell.icicle", "spell.wire_swift", "spell.kiln_pin", "spell.spark"],
      ["spell.fuse_braid", "spell.floe_disc", "spell.crackle_fan", "spell.blue_comet"],
      ["spell.winter_case", "spell.flash_shear", "spell.ember_skein", "spell.rime_thread"],
      ["spell.lunar_clock", "spell.cardinal_star", "spell.spark", "spell.spark_bolt", "spell.thorn", "spell.thorn_whip", "spell.rubber", "spell.icicle"],
      ["spell.quartz_key", "spell.tram_lines", "spell.rime_thread", "spell.wire_swift", "spell.mirror_skein"],
      ["spell.viper_seal", "spell.ember_skein", "spell.adder_net", "spell.kiln_pin"],
      ["spell.amber_case", "spell.icicle", "spell.lamp_fuse", "spell.gull_wings", "spell.kiln_pin", "spell.ember_skein", "spell.red_tithe"],
    ],
  },
  demolition: {
    archetype: "demolition",
    title: "爆破法杖",
    capacity: 5,
    shuffle: false,
    spellsPerCast: 1,
    castDelayFrames: 20,
    rechargeFrames: 40,
    manaMax: 210,
    manaRegen: 22,
    spread: 4,
    kits: [
      ["spell.quarry", "spell.cinder_clasp"],
      ["spell.forge_hammer", "spell.glass_chisel", "spell.heavy"],
      ["spell.hollow_pearl", "spell.rift_scribe", "spell.fault_star"],
      ["spell.rock_teeth", "spell.fireball", "spell.ember_skein"],
      ["spell.fulgurite", "spell.root_saw", "spell.stair_key"],
      ["spell.seep_drill", "spell.lamp_fuse", "spell.fireball", "spell.wick_wheel"],
    ],
  },
};

/** 名称前缀池：同原型在不同地点也能看出区别（纯文本，不依赖美术资源） */
const NAME_PREFIX: Record<WandArchetype, readonly string[]> = {
  rapid: ["柳枝", "桦木", "雀羽"],
  chain: ["符文", "星辉", "织线"],
  demolition: ["矿工", "熔渣", "凿岩"],
};

/** Always Cast 候选：只放**能单独生效**的法术，触发器单独无目标会空放 */
const ALWAYS_CAST_POOL = ["spell.spark", "spell.bolt", "spell.icicle", "spell.spore", "spell.thorn"];

/** FNV-1a 32 位：把任意字符串稳定映射成种子 */
function hash32(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** mulberry32：小、快、确定；同种子序列固定 */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * 地点种类 → 原型（P1 最小群系差异）。只做**倾向**不做绝对，
 * 避免玩法被地点类型锁死（同一地点类型也能刷出不同手感）。
 */
export function archetypeForLocation(kind?: string, biome?: string): WandArchetype {
  const k = (kind ?? "").toLowerCase();
  const b = (biome ?? "").toLowerCase();
  if (b.includes("mine") || k === "ore_vein") return "demolition";
  if (b.includes("ruin") || k === "arcane_ruin" || k === "hidden_vault") return "chain";
  if (b.includes("forest") || k === "elite_nest" || k === "nest") return "rapid";
  return "chain";
}

/** 主入口：给定地点与种子，算出唯一且可重现的掉落 */
export function generateWandLoot(options: WandLootOptions): WandLoot {
  const danger = Math.max(0, Math.min(3, Math.round(options.danger ?? 0)));
  const tag = options.seed + ":" + options.locationId;
  const rng = mulberry32(hash32(tag));

  const base = ARCHETYPES[archetypeForLocation(options.kind, options.biome)];
  // 20% 概率换成别的原型：同一种地点也能刷出不同手感
  let archetype = base.archetype;
  if (rng() < 0.2) {
    const others = (Object.keys(ARCHETYPES) as WandArchetype[]).filter((a) => a !== archetype);
    archetype = others[Math.floor(rng() * others.length)];
  }
  const spec = ARCHETYPES[archetype];

  // ---- 稀有度：危险等级抬下限，不完全靠运气 ----
  const roll = rng() + danger * 0.12;
  const rarity: WandRarity = roll > 0.86 ? "rare" : roll > 0.55 ? "fine" : "common";
  const qualityBonus = rarity === "rare" ? 1.18 : rarity === "fine" ? 1.08 : 1;

  // ---- 数值抖动：±8%，并落到解释器能感知的粒度 ----
  const jitter = (spread: number) => 1 - spread / 2 + rng() * spread;
  const frames = (n: number) => Math.max(2, Math.round(n * jitter(0.16)));

  const capacity = Math.max(2, Math.round(spec.capacity * (rarity === "rare" ? 1.25 : 1)));
  const roll_id = "wand.loot." + hash32(tag).toString(36);
  const wand: WandDefinition = {
    id: roll_id,
    name: spec.title,
    capacity,
    shuffle: spec.shuffle,
    spellsPerCast: rarity === "rare" ? spec.spellsPerCast + 1 : spec.spellsPerCast,
    castDelay: frames(spec.castDelayFrames) / 60,
    rechargeTime: frames(spec.rechargeFrames) / 60,
    manaMax: Math.round(spec.manaMax * qualityBonus * jitter(0.1)),
    manaRegen: Math.round(spec.manaRegen * qualityBonus * jitter(0.1)),
    spread: Math.max(0, Math.round(spec.spread * jitter(0.5))),
  };

  // ---- Always Cast：只有稀有法杖才有 ----
  if (rarity === "rare") {
    const count = danger >= 2 ? 2 : 1;
    const alwaysCast: (string | null)[] = [];
    for (let i = 0; i < count; i += 1) {
      const pick = ALWAYS_CAST_POOL[Math.floor(rng() * ALWAYS_CAST_POOL.length)];
      if (!alwaysCast.includes(pick)) alwaysCast.push(pick);
    }
    wand.alwaysCast = alwaysCast;
  }

  // 只替换新杖初装。保留旧的随机调用次数，确保旧档用地点重新推导出的名称、
  // 常驻法术与杖属性一致。触发卡至少配一个载荷，修正卡不落在牌尾。
  const kitIndex = rng() < 0.55 ? 1 + Math.floor(rng() * (spec.kits.length - 1)) : 0;
  const kit = spec.kits[kitIndex];
  const slots = Array.from({ length: capacity }, (_, index) => kit[index] ?? null);

  const prefixes = NAME_PREFIX[archetype];
  const prefix = prefixes[Math.floor(rng() * prefixes.length)];
  const name = prefix + spec.title;

  return {
    id: roll_id,
    archetype,
    rarity,
    name,
    wand: { ...wand, name },
    slots,
    source:
      "seed " +
      options.seed +
      " + 地点 " +
      options.locationId +
      (options.kind ? "（" + options.kind + "）" : "") +
      " · 危险 " +
      danger,
  };
}

/** 稀有度中文标签（UI 与日志共用，避免各处各写一套） */
export function rarityLabel(rarity: WandRarity): string {
  if (rarity === "rare") return "稀有";
  if (rarity === "fine") return "精良";
  return "普通";
}

/** 原型中文说明（比较面板里解释「这把杖适合什么」） */
export function archetypeLabel(archetype: WandArchetype): string {
  if (archetype === "rapid") return "高频速射";
  if (archetype === "chain") return "连锁触发";
  return "爆破挖掘";
}
