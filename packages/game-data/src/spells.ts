import { WEAVE_SPELLS } from "./weaveSpells";
export { WEAVE_SPELLS };

import type {
  ModifierSpellDefinition,
  MulticastSpellDefinition,
  ProjectileSpellDefinition,
  SpellCatalog,
  TriggerSpellDefinition,
} from "@spellweft/spell-core";

/**
 * 法术内容。
 *
 * 数值来源分两类，逐条写在注释里：
 * - 「原版」：直接取自 Noita 的法术表 `data/scripts/gun/gun_actions.lua`，
 *   mana 与帧数**照搬原值**，换算方式见文件顶部常量与 NOITA_REFERENCE.md；
 * - 「原创」：Noita 里没有对应法术（或对应物机制完全不同），数值由我们自己定。
 *
 * 伤害不能照搬原版：Noita 的投射物 XML 里 damage 只表示撞击伤害，
 * 火球之类的主要伤害在爆炸组件里，两边血量体系也不同。
 * 所以伤害是手工标定的：先按「mana 效率排序」定相对强弱（便宜法术单位法力更划算、
 * 贵的法术单发爆发更高），再用节奏分析把「一轮打出的总伤害」校准回 P-1.2 的水平，
 * 避免对齐原版数值把手感一起改掉。
 */

// ==== 原版换算常量 ====
// 原版所有时间字段都是 60fps 的帧；速度和半径是像素，我们的竞技场只有 64 单位宽，必须缩放。
const FRAME = 1 / 60;
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const frames = (count: number) => Math.round(count * FRAME * 1000) / 1000;
// 以火球（180 px/帧）落在 20 附近为锚点，线性映射到我们的速度域并夹在 18–42
const speed = (pxPerFrame: number) => Math.round(clamp(14 + pxPerFrame / 28, 18, 42));
const radius = (px: number) => Math.round(clamp(px / 160, 0.2, 0.7) * 100) / 100;
// 存活时间同样按帧换算，×1.6 是因为我们的竞技场推进速度比原版慢
const lifetime = (frameCount: number) => Math.round((frameCount / 60) * 1.6 * 100) / 100;

// ==== 原版投射物 ====

/** 原版 LIGHT_BULLET「Spark bolt」：mana 5、fire_rate_wait +3 帧、speed 350–450、lifetime 40 帧 */
const sparkBolt: ProjectileSpellDefinition = {
  description: "轻快的雷弹，适合接在冰锥之后。",
  id: "spell.spark_bolt",
  name: "火花弹",
  kind: "projectile",
  manaCost: 5,
  castDelayDelta: frames(3),
  rechargeDelta: 0,
  element: "lightning",
  damage: 10,
  speed: speed(400),
  radius: radius(48),
  lifetime: lifetime(40),
};

/** 原版 SPITTER「Spitter bolt」：mana 5、fire_rate_wait −1 帧、speed 600–800、lifetime 30 帧 */
const spitter: ProjectileSpellDefinition = {
  description: "高速短射，略微缩短施法间隔。",
  id: "spell.spitter",
  name: "喷吐弹",
  kind: "projectile",
  manaCost: 5,
  castDelayDelta: frames(-1),
  rechargeDelta: 0,
  element: "arcane",
  damage: 12,
  speed: speed(700),
  radius: radius(80),
  lifetime: lifetime(30),
};

/** 原版 RUBBER_BALL「Rubber ball」：mana 5、fire_rate_wait −10 帧、碰壁反弹两次 */
const rubber: ProjectileSpellDefinition = {
  description: "碰壁反弹两次，出手间隔短。",
  id: "spell.rubber",
  weave: { bounces: 2 },
  name: "橡胶弹",
  kind: "projectile",
  manaCost: 5,
  castDelayDelta: frames(-10),
  rechargeDelta: 0,
  element: "arcane",
  damage: 6,
  speed: 23,
  radius: radius(15),
  lifetime: 2,
};

/** 原版 HEAVY_BULLET「Energy bolt」：mana 30、fire_rate_wait +7 帧、speed 180–240、lifetime 50 帧 */
const heavy: ProjectileSpellDefinition = {
  description: "直击威力大，适合攻击单个目标。",
  id: "spell.heavy",
  name: "能量弹",
  kind: "projectile",
  manaCost: 30,
  castDelayDelta: frames(7),
  rechargeDelta: 0,
  element: "arcane",
  damage: 30,
  speed: speed(210),
  radius: radius(100),
  lifetime: lifetime(50),
};

/**
 * 原版 FIREBALL「Fireball」：mana 70、reload_time +50 帧、speed 160–200、lifetime 70 帧、
 * max_uses 15（原版有限次数，我们未实现次数系统）、爆炸半径 10（fireball.xml 的 explosion_radius）。
 *
 * 伤害模型改动（P0.1）：原版火球的伤害以爆炸为主，直击只占很小一部分。
 * 我们把 70 点总伤害拆成「直击 30 + 爆炸中心 40」，单体总伤害与改动前一致，
 * 但靠近的其它敌人会吃到衰减后的溅射——这既是原版行为，也不悄悄改整体难度。
 */
const fireball: ProjectileSpellDefinition = {
  description: "命中或消散时爆炸，中心伤害最高。",
  id: "spell.fireball",
  name: "火球",
  kind: "projectile",
  manaCost: 70,
  castDelayDelta: 0,
  rechargeDelta: frames(50),
  element: "fire",
  damage: 30,
  speed: speed(180),
  radius: radius(80),
  lifetime: lifetime(70),
  // 半径 2.4 是按竞技场尺度标定的：原版 explosion_radius 10 用的是像素单位，
  // 换算过来不足 0.1 个世界单位，直接照搬等于没有爆炸。
  explosion: { radius: 2.4, damage: 40, falloff: 0.4 },
};

/**
 * 原版 LIGHT_BULLET_TRIGGER「Spark bolt with trigger」：mana 15，
 * 用 add_projectile_trigger_hit_world(xml, 1) 声明「命中后释放 1 张载荷」。
 */
/**
 * 碎石爆破：专门用来挖墙的低耗法术。
 *
 * 为什么加它：学徒初始构筑只有电系弹丸，打不穿岩壁，玩家会被地形卡住（可玩性缺陷）。
 * 它走的是同一条爆炸/破地形链路（explosion → terrain.explode），没有新增破坏规则；
 * 元素取 arcane 是为了让「挖墙」不顺手点燃目标，避免把工具法术变成战斗主力。
 * 获取途径：升级池（高权重）+ 大厅研究表，都是正常流程，不依赖 DEV 指令。
 */
const quarry: ProjectileSpellDefinition = {
  description: "炸开一条通道，直击与爆炸分别结算。",
  id: "spell.quarry",
  name: "碎石爆破",
  kind: "projectile",
  manaCost: 18,
  castDelayDelta: 0,
  rechargeDelta: frames(20),
  element: "arcane",
  damage: 18,
  speed: speed(150),
  radius: radius(90),
  lifetime: lifetime(50),
  // 半径 2.2 足以炸出比玩家碰撞体更宽的通道，详见 docs/WORKLOG.md 的通行性实测
  explosion: { radius: 2.2, damage: 26, falloff: 0.35 },
};

const trigger: TriggerSpellDefinition = {
  description: "命中敌人或地形时释放一发载荷。",
  id: "spell.trigger",
  name: "命中触发弹",
  kind: "trigger",
  manaCost: 15,
  castDelayDelta: frames(3),
  rechargeDelta: 0,
  element: "arcane",
  damage: 10,
  speed: speed(400),
  radius: radius(48),
  lifetime: lifetime(40),
  hook: "on-hit",
  payloadDraws: 1,
};

// ==== 原创投射物（Noita 无对应） ====

const icicle: ProjectileSpellDefinition = {
  description: "以冰刺打湿目标，便于雷系跟进。",
  id: "spell.icicle",
  name: "冰锥",
  kind: "projectile",
  manaCost: 8,
  castDelayDelta: 0,
  rechargeDelta: 0,
  element: "ice",
  damage: 11,
  speed: 34,
  radius: 0.35,
  lifetime: 1.6,
};

const bolt: ProjectileSpellDefinition = {
  description: "中等消耗的强力奥术直击。",
  id: "spell.bolt",
  name: "奥术弹",
  kind: "projectile",
  manaCost: 15,
  castDelayDelta: 0,
  rechargeDelta: 0,
  element: "arcane",
  damage: 26,
  speed: 30,
  radius: 0.5,
  lifetime: 1.8,
};

const spark: ProjectileSpellDefinition = {
  description: "高速雷击，可引爆潮湿目标的导电反应。",
  id: "spell.spark",
  name: "雷弧",
  kind: "projectile",
  manaCost: 7,
  castDelayDelta: 0,
  rechargeDelta: 0,
  element: "lightning",
  damage: 8,
  speed: 46,
  radius: 0.28,
  lifetime: 1.2,
};

/**
 * 毒/自然（原创）：Noita 没有对应法术。
 * 定位是"便宜、慢、持续感强"：荆棘刺用来补射速，孢子球用来铺一片毒雾。
 * 数值与冰锥/奥术弹同档标定，不引入新的强度台阶。
 */
const thorn: ProjectileSpellDefinition = {
  description: "轻巧的自然系尖刺，适合连射。",
  id: "spell.thorn",
  name: "荆棘刺",
  kind: "projectile",
  manaCost: 9,
  castDelayDelta: frames(2),
  rechargeDelta: 0,
  element: "poison",
  damage: 9,
  speed: 32,
  radius: 0.34,
  lifetime: 1.5,
};

const spore: ProjectileSpellDefinition = {
  description: "缓慢飞行，末端爆开孢子。",
  id: "spell.spore",
  name: "孢子球",
  kind: "projectile",
  manaCost: 24,
  castDelayDelta: frames(6),
  rechargeDelta: frames(20),
  element: "poison",
  damage: 14,
  speed: 22,
  radius: 0.6,
  lifetime: 2.2,
  explosion: { radius: 1.8, damage: 18, falloff: 0.5 },
};

// ==== 修正器 ====

/** 原版 HOMING「Homing」：mana 50，原版是给射击加 homing 实体，我们是给投射物打开转向标记 */
const homing: ModifierSpellDefinition = {
  description: "后续同层弹体转向附近敌人。",
  id: "spell.homing",
  name: "追踪修正",
  kind: "modifier",
  manaCost: 50,
  castDelayDelta: 0,
  rechargeDelta: 0,
  homing: true,
};

/**
 * 原版 SPEED「Speed+」：mana 40，`c.speed_multiplier = c.speed_multiplier * 2.5`。
 * 之前这里写的是 1.7，是 P0 时没有核对原表留下的手滑值，P0.1 按原值改为 2.5。
 */
const haste: ModifierSpellDefinition = {
  description: "后续同层弹速提升至 2.5 倍。",
  id: "spell.haste",
  name: "加速修正",
  kind: "modifier",
  manaCost: 40,
  castDelayDelta: 0,
  rechargeDelta: 0,
  speedMultiplier: 2.5,
};

/**
 * 原版 DAMAGE「Damage」：mana 5、max_uses 50、`c.damage_projectile + 0.4`、`c.fire_rate_wait + 5`。
 * 原版是「平加」伤害，我们的伤害是手标定的绝对量，所以用倍率表达同样的「后面抽到的更强」；
 * 但 `fire_rate_wait + 5` 没有换算余地，P0.1 按原值补上（之前漏了这条，等于白送 5 帧施法速度）。
 */
const sharpen: ModifierSpellDefinition = {
  description: "直击增强 60%，弹体半径增加 20%。",
  id: "spell.sharpen",
  name: "伤害增强",
  kind: "modifier",
  manaCost: 5,
  castDelayDelta: frames(5),
  rechargeDelta: 0,
  damageMultiplier: 1.6,
  radiusMultiplier: 1.2,
};

// ==== 多重施法 ====

/** 原版 BURST_2「Burst (2)」：mana 0，draw_actions(2, true) = 再抽 2 张 → 我们 +1 次抽取（本体那一抽算在内） */
const doubleCast: MulticastSpellDefinition = {
  description: "同层额外抽取一发。",
  id: "spell.double",
  name: "双重施法",
  kind: "multicast",
  manaCost: 0,
  castDelayDelta: 0,
  rechargeDelta: 0,
  drawCount: 1,
};

/** 原版 BURST_3「Burst (3)」：mana 2，再抽 3 张 → 我们 +2 次抽取 */
const tripleCast: MulticastSpellDefinition = {
  description: "同层额外抽取两发。",
  id: "spell.triple",
  name: "三重施法",
  kind: "multicast",
  manaCost: 2,
  castDelayDelta: 0,
  rechargeDelta: 0,
  drawCount: 2,
};

export const SPELLS: SpellCatalog = {
  [quarry.id]: quarry,
  [sparkBolt.id]: sparkBolt,
  [spitter.id]: spitter,
  [rubber.id]: rubber,
  [heavy.id]: heavy,
  [fireball.id]: fireball,
  [trigger.id]: trigger,
  [icicle.id]: icicle,
  [bolt.id]: bolt,
  [spark.id]: spark,
  [thorn.id]: thorn,
  [spore.id]: spore,
  [homing.id]: homing,
  [haste.id]: haste,
  [sharpen.id]: sharpen,
  [doubleCast.id]: doubleCast,
  [tripleCast.id]: tripleCast,
  ...Object.fromEntries(WEAVE_SPELLS.map(spell => [spell.id, spell])),
};

/**
 * 开局构筑。
 * 照着原版起始法杖（LIGHT_BULLET / SPITTER / RUBBER_BALL 里随机 1–3 个）来做：
 * 三张便宜投射物，没有修正器——修正器靠升级拿，这样「第一次拿到修正器」才有分量。
 */
export const STARTING_SLOTS: (string | null)[] = [
  "spell.spark_bolt",
  "spell.spitter",
  "spell.rubber",
  null,
  null,
];
