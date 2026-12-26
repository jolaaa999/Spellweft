import type { WandBuild, WandDefinition } from "@spellweft/spell-core";

/**
 * 默认法杖。
 *
 * 数值照搬原版起始法杖 `data/scripts/gun/procedural/starting_wand.lua`（"Bolt staff"）：
 * fire_rate_wait 9–15 帧、reload_time 20–28 帧、mana_max 80–130、mana_charge_speed 25–40，
 * 取中间值并换算成秒。唯一偏离是容量：原版 2–3 槽，我们保留 5 槽，
 * 否则 P0 的五个验收构筑装不下（见 NOITA_REFERENCE.md「故意不采用的部分」）。
 */
export const APPRENTICE_WAND: WandDefinition = {
  id: "wand.apprentice",
  name: "学徒法杖",
  capacity: 5,
  shuffle: false,
  spellsPerCast: 1,
  castDelay: 12 / 60,
  rechargeTime: 24 / 60,
  manaMax: 105,
  manaRegen: 32,
  spread: 0,
};

/**
 * 验收法杖：只给调试构筑用。
 * 原版 mana 很贵（火球 70、追踪 50），A–E 这些「一次施法里塞满高消耗法术」的验收用例
 * 在起始法杖上会直接法力不足，看不出语义是否正确，所以单独给一根法力宽松的法杖。
 */
export const SANDBOX_WAND: WandDefinition = {
  id: "wand.sandbox",
  name: "验收法杖",
  capacity: 5,
  shuffle: false,
  spellsPerCast: 1,
  castDelay: 12 / 60,
  rechargeTime: 24 / 60,
  manaMax: 400,
  manaRegen: 120,
  spread: 0,
};


/**
 * 洗牌法杖（原版 `shuffle_deck_when_empty = 1`）。
 *
 * 数值完全沿用起始法杖，只把 shuffle 打开：这样「洗牌」就是唯一变量，
 * 验收时不会把数值差异误当成洗牌效果。洗牌只重排抽取顺序，
 * 不改抽取额度、修正器作用域、预算与法力规则（见 WAND_SEMANTICS.md 第 3 节）。
 */
export const GAMBLER_WAND: WandDefinition = {
  id: "wand.gambler",
  name: "骰子法杖",
  capacity: 5,
  shuffle: true,
  spellsPerCast: 1,
  castDelay: 12 / 60,
  rechargeTime: 24 / 60,
  manaMax: 105,
  manaRegen: 32,
  spread: 0,
};

/**
 * 常驻法杖：`alwaysCast` 里的卡每次施法都先读一遍，不占抽取额度。
 *
 * 槽位里仍然放普通法术：`evaluateCast` 目前在「槽位全空」时直接判 empty-wand，
 * 不看 alwaysCast，所以只放常驻卡的构筑在本轮会打不出去（已知边界，见集成报告）。
 */
export const CHANTRY_WAND: WandDefinition = {
  id: "wand.chantry",
  name: "常驻法杖",
  capacity: 3,
  shuffle: false,
  alwaysCast: ["spell.spark_bolt"],
  spellsPerCast: 1,
  castDelay: 12 / 60,
  rechargeTime: 24 / 60,
  manaMax: 160,
  manaRegen: 40,
  spread: 0,
};

/** 洗牌 + 常驻同时打开：验证两套机制互不干扰（洗牌只重排牌组，常驻不参与洗牌） */
export const CROUPIER_WAND: WandDefinition = {
  id: "wand.croupier",
  name: "荷官法杖",
  capacity: 4,
  shuffle: true,
  alwaysCast: ["spell.sharpen"],
  spellsPerCast: 1,
  castDelay: 12 / 60,
  rechargeTime: 24 / 60,
  manaMax: 200,
  manaRegen: 45,
  spread: 0,
};

/** 按 id 索引，构建 WeaponContext 时用它解析构筑指向的法杖 */
export const WANDS: Record<string, WandDefinition> = {
  [APPRENTICE_WAND.id]: APPRENTICE_WAND,
  [SANDBOX_WAND.id]: SANDBOX_WAND,
  [GAMBLER_WAND.id]: GAMBLER_WAND,
  [CHANTRY_WAND.id]: CHANTRY_WAND,
  [CROUPIER_WAND.id]: CROUPIER_WAND,
};

/**
 * 游戏内可切换的法杖变体（V 键循环）。
 *
 * 为什么要有这个列表：Spell Core 早就支持洗牌与 Always Cast，但游戏里所有法杖
 * 的 shuffle 都是 false、也没有任何 alwaysCast —— 这两套机制在游戏里从来没被执行过。
 * 这里把它们变成**玩家按一下就能体验到**的东西，同时给自动化验收一个稳定的取数入口。
 */
export interface WandVariant {
  id: string;
  /** 切杖后 HUD 上显示的说明 */
  label: string;
  wandId: string;
}

export const WAND_VARIANTS: WandVariant[] = [
  { id: "variant.apprentice", label: "学徒法杖（起始）", wandId: APPRENTICE_WAND.id },
  { id: "variant.gambler", label: "骰子法杖（洗牌）", wandId: GAMBLER_WAND.id },
  { id: "variant.chantry", label: "常驻法杖（Always Cast）", wandId: CHANTRY_WAND.id },
  { id: "variant.croupier", label: "荷官法杖（洗牌 + 常驻）", wandId: CROUPIER_WAND.id },
];

export interface WandPreset {
  id: string;
  /** HUD 上显示的名字，直接写清楚这根法杖想验证什么 */
  label: string;
  build: WandBuild;
}

/**
 * 调试预设（数字键 6–9）。
 * 覆盖 P-1 关心的三件事：基准射速、修正器生效、修正器被浪费。
 */
export const WAND_PRESETS: WandPreset[] = [
  {
    id: "preset.plain",
    label: "纯火花弹",
    build: {
      wandId: APPRENTICE_WAND.id,
      slots: ["spell.spark_bolt", "spell.spark_bolt", "spell.spark_bolt", "spell.spark_bolt"],
    },
  },
  {
    id: "preset.haste",
    label: "加速 + 火花弹（修正器在前）",
    build: { wandId: APPRENTICE_WAND.id, slots: ["spell.haste", "spell.spark_bolt", null, null] },
  },
  {
    id: "preset.wasted",
    label: "火花弹 + 加速（修正器在后，会浪费）",
    build: { wandId: APPRENTICE_WAND.id, slots: ["spell.spark_bolt", "spell.haste", null, null] },
  },
  {
    id: "preset.mixed",
    label: "伤害增强 + 能量弹 + 喷吐弹",
    build: {
      wandId: APPRENTICE_WAND.id,
      slots: ["spell.sharpen", "spell.heavy", "spell.spitter", null, null],
    },
  },
];

export interface SpellEngineBuild {
  id: string;
  label: string;
  wandId: string;
  slots: (string | null)[];
}

/**
 * P0 验收构筑（A–E）。
 * 单独放在一份数据里而不是塞进 WAND_PRESETS：这些是「语义验证用例」，
 * 需要和 SPELLS 的 id 一起被测试与浏览器验证引用。
 * 全部挂在验收法杖上（法力 400），理由见 SANDBOX_WAND 的注释。
 */
export const SPELL_ENGINE_BUILDS: SpellEngineBuild[] = [
  {
    id: "build.a",
    label: "A 火球",
    wandId: SANDBOX_WAND.id,
    slots: ["spell.fireball", "spell.fireball", "spell.fireball", "spell.fireball", "spell.fireball"],
  },
  {
    id: "build.b",
    label: "B 追踪 + 火球",
    wandId: SANDBOX_WAND.id,
    slots: ["spell.homing", "spell.fireball", "spell.homing", "spell.fireball", "spell.fireball"],
  },
  {
    id: "build.c",
    label: "C 双重施法 + 火球 + 冰锥",
    wandId: SANDBOX_WAND.id,
    slots: ["spell.double", "spell.fireball", "spell.icicle", "spell.double", "spell.fireball"],
  },
  {
    id: "build.d",
    label: "D 命中触发弹 + 火球（载荷）",
    wandId: SANDBOX_WAND.id,
    // 触发弹与其载荷各占一个槽位：读一次就是「弹 + 载荷」两格
    slots: ["spell.trigger", "spell.fireball", "spell.trigger", "spell.fireball", "spell.fireball"],
  },
  {
    id: "build.f",
    label: "F 五元素巡礼（火/冰/雷/奥术/毒）",
    wandId: SANDBOX_WAND.id,
    // 五格刚好一种元素一发，按顺序循环，用来逐个核对元素表现是否真的不同
    slots: ["spell.fireball", "spell.icicle", "spell.spark", "spell.bolt", "spell.thorn"],
  },
  {
    id: "build.e",
    label: "E 追踪 + 触发弹 + 双重施法 + 火球 + 冰锥",
    wandId: SANDBOX_WAND.id,
    slots: ["spell.homing", "spell.trigger", "spell.double", "spell.fireball", "spell.icicle"],
  },
];
