/**
 * 统一效果描述符（EffectDescriptor）。
 *
 * 设计约束（来自本轮任务书的并行开发限制）：
 * - 天赋 / 技能树 / 遗物 / 物品全部只产出「数据」，绝不直接调用 Combat Core，也不改法术语义；
 * - 描述符按通道（channel）分类，整合层按通道决定落到哪里；
 * - 「世界作用请求」只是请求，本包不执行、不验证运行结果，避免写出无法测试的跨模块联动。
 *
 * 因此这里没有任何伤害计算、实体创建或施法逻辑。
 */

import type { ResourceId } from "./resources";

/** 效果通道：告诉整合层这条描述符该交给谁 */
export type EffectChannel = "stat" | "skill" | "item" | "relic-trigger" | "world";

/**
 * 基础属性键。
 * 刻意只列「整合层能一对一映射到现有战斗数值」的量，不发明 Combat Core 不认识的概念。
 */
export type StatKey =
  | "maxHealth"
  | "maxMana"
  | "manaRegen"
  | "damageMultiplier"
  | "moveSpeed"
  | "pickupRadius"
  | "damageReduction"
  | "luck"
  | "relicSlots";

/** 全部基础属性键（外部数据校验与调试面板共用） */
export const STAT_KEYS: readonly StatKey[] = [
  "maxHealth",
  "maxMana",
  "manaRegen",
  "damageMultiplier",
  "moveSpeed",
  "pickupRadius",
  "damageReduction",
  "luck",
  "relicSlots",
];

/**
 * 倍率类属性的中性基线。
 * 结算 mul 时先并入这份基线，避免「基础值缺失导致倍率被静默吞掉」。
 */
export const DEFAULT_BASE_STATS: Readonly<Partial<Record<StatKey, number>>> = {
  maxHealth: 0,
  maxMana: 0,
  manaRegen: 0,
  damageMultiplier: 1,
  moveSpeed: 1,
  pickupRadius: 0,
  damageReduction: 1,
  luck: 0,
  relicSlots: 0,
};

/** 基础属性修正 */
export interface StatEffect {
  channel: "stat";
  stat: StatKey;
  /** add 全部先加，mul 全部后乘：结算结果与来源顺序无关 */
  op: "add" | "mul";
  value: number;
  /** 来源说明（天赋 id / 遗物 id），只用于 UI 与日志，不参与计算 */
  source?: string;
}

/**
 * 角色技能槽。
 * 只有 E（小技能）和 Q（大招）两个——技能树可以改效果，
 * 但刻意不提供「新增一个主动技能键」的表达能力。
 */
export type SkillSlot = "E" | "Q";

/** 技能修正：只描述「怎么改」，具体数值由整合层套到 Combat Core 的技能状态上 */
export type SkillModifier =
  | { kind: "cooldown"; multiplier: number }
  | { kind: "damage"; multiplier: number }
  | { kind: "radius"; multiplier: number }
  | { kind: "duration"; multiplier: number }
  | { kind: "charges"; add: number }
  | { kind: "flag"; flag: string };

/** 角色技能修正 */
export interface SkillEffect {
  channel: "skill";
  slot: SkillSlot;
  modifier: SkillModifier;
  source?: string;
}

/** 物品效果：发放或消耗物品，不涉及战斗数值 */
export interface ItemEffect {
  channel: "item";
  kind: "grant" | "consume";
  itemId: string;
  count: number;
  source?: string;
}

/** 遗物作用阶段。数据里声明阶段，运行时按阶段取用，UI 也能直接展示 */
export type RelicTriggerPhase =
  | "run-start"
  | "combat-start"
  | "on-cast"
  | "on-hit"
  | "on-kill"
  | "on-damage-taken"
  | "on-pickup"
  | "on-room-clear"
  | "run-end";

/**
 * 世界作用请求。
 * 本包的职责到此为止：生成请求，交给整合层去执行（生成掉落、打范围伤害、开裂缝等）。
 */
export type WorldRequest =
  | { kind: "spawn-pickup"; pickup: string; amount: number }
  | { kind: "damage-area"; radius: number; damage: number; element?: string }
  | { kind: "reveal-area"; radius: number }
  | { kind: "heal"; amount: number }
  | { kind: "open-rift"; riftId: string }
  | { kind: "reroll-reward"; count: number }
  | { kind: "grant-resource"; resource: ResourceId; amount: number }
  // 下面两种请求消耗预算配额，不是无限可发的（见 budget.ts）
  | { kind: "extra-attack"; count: number; tag?: string }
  | { kind: "extra-trigger"; triggerId: string };

/** 世界作用请求描述符 */
export interface WorldEffect {
  channel: "world";
  request: WorldRequest;
  source?: string;
}

/** 全部触发阶段（外部数据校验与事件映射共用） */
export const RELIC_TRIGGER_PHASES: readonly RelicTriggerPhase[] = [
  "run-start",
  "combat-start",
  "on-cast",
  "on-hit",
  "on-kill",
  "on-damage-taken",
  "on-pickup",
  "on-room-clear",
  "run-end",
];

/** 触发动作：触发时机到点后真正要做的事（刻意不含 relic-trigger，从结构上断掉递归） */
export type EffectAction = StatEffect | SkillEffect | ItemEffect | WorldEffect;

/**
 * 遗物触发描述符：把「在某个时机做某些事」包成一条纯数据。
 * actions 的类型是 EffectAction（不含 RelicTriggerEffect），所以不存在「触发里再挂触发」的写法；
 * 运行时还有一层事件预算，防止多件遗物在同一次事件里扇出过多动作。
 */
export interface RelicTriggerEffect {
  channel: "relic-trigger";
  on: RelicTriggerPhase;
  actions: EffectAction[];
  source?: string;
}

export type EffectDescriptor = EffectAction | RelicTriggerEffect;

/** 事件上下文：触发时能看到的只读标量，不含任何引擎对象 */
export interface TriggerEvent {
  phase: RelicTriggerPhase;
  /** 本次事件的标量（伤害值、击杀数等），由整合层填 */
  amount?: number;
  /** 事件标签（元素、是否暴击等），由整合层填 */
  tags?: string[];
  /** 事件唯一 id：用于重复投递去重（见 events.ts） */
  eventId?: string;
  /** 事件链深度：由效果派生出的事件必须 +1，用于掐断递归 */
  depth?: number;
}

/* ------------------------------------------------------------------ */
/* 效果执行阶段与来源层                                                */
/* ------------------------------------------------------------------ */

/**
 * 效果执行阶段。整合层按阶段决定「什么时候把这条效果拿出来用」：
 * - meta：只影响账号面板与下次进局的装配（天赋 / 永久库），进局后不再变化；
 * - run-start：进局装配那一刻结算一次（基础属性、技能倍率、开局发放）；
 * - live：局内事件驱动，进入事件派发（遗物触发）；
 * - run-end：结算期，只产出一局结束时的一次性请求。
 */
export type EffectPhase = "meta" | "run-start" | "live" | "run-end";

/**
 * 效果来源层。层的先后就是「谁先被装配」的先后，
 * 数值上因为 add/mul 分段结算而与顺序无关，
 * 但标签顺序、世界请求顺序、以及同键冲突时谁生效，都按层序决定。
 */
export type EffectLayerId = "account-talent" | "character-tree" | "run-relic" | "run-item";

/** 层序：账号天赋 → 角色技能树 → 局内遗物 → 背包物品 */
export const EFFECT_LAYER_ORDER: readonly EffectLayerId[] = [
  "account-talent",
  "character-tree",
  "run-relic",
  "run-item",
];

/** 层序的数值化表示，排序用 */
export function layerRank(layer: EffectLayerId): number {
  const index = EFFECT_LAYER_ORDER.indexOf(layer);
  return index < 0 ? EFFECT_LAYER_ORDER.length : index;
}

/** 带来源的效果条目：各模块统一用这个形状汇报自己产出的效果 */
export interface SourcedEffect {
  /** 来源 id（天赋节点 / 技能节点 / 遗物 / 物品） */
  sourceId: string;
  /** 同一来源内的声明顺序 */
  ordinal: number;
  effect: EffectDescriptor;
}

/** 再叠上来源层的效果：装配后的统一形态 */
export interface LayeredEffect extends SourcedEffect {
  layer: EffectLayerId;
}

/**
 * 按层序稳定排序。
 * 用「层序 → 输入顺序」两级排序且保持稳定，保证同一份输入永远得到同一份输出顺序，
 * 这是「事件重复执行结果一致」的前提之一。
 */
export function orderLayeredEffects(list: readonly LayeredEffect[]): LayeredEffect[] {
  return list
    .map((item, index) => ({ item, index }))
    .sort((a, b) => {
      const rankDiff = layerRank(a.item.layer) - layerRank(b.item.layer);
      if (rankDiff !== 0) return rankDiff;
      return a.index - b.index;
    })
    .map((entry) => entry.item);
}

/** 一条效果属于哪个执行阶段（由通道与触发时机推导，不额外配置） */
export function effectPhase(effect: EffectDescriptor): EffectPhase {
  if (effect.channel === "relic-trigger") {
    if (effect.on === "run-start" || effect.on === "combat-start") return "run-start";
    if (effect.on === "run-end") return "run-end";
    return "live";
  }
  return "run-start";
}

/** 取某个阶段的全部效果 */
export function effectsForPhase(effects: readonly EffectDescriptor[], phase: EffectPhase): EffectDescriptor[] {
  return effects.filter((effect) => effectPhase(effect) === phase);
}

/* ------------------------------------------------------------------ */
/* 通道筛选                                                            */
/* ------------------------------------------------------------------ */

export function statEffects(effects: readonly EffectDescriptor[]): StatEffect[] {
  return effects.filter((effect): effect is StatEffect => effect.channel === "stat");
}

export function skillEffects(effects: readonly EffectDescriptor[]): SkillEffect[] {
  return effects.filter((effect): effect is SkillEffect => effect.channel === "skill");
}

export function itemEffects(effects: readonly EffectDescriptor[]): ItemEffect[] {
  return effects.filter((effect): effect is ItemEffect => effect.channel === "item");
}

export function worldEffects(effects: readonly EffectDescriptor[]): WorldEffect[] {
  return effects.filter((effect): effect is WorldEffect => effect.channel === "world");
}

/** 取出指定阶段的全部遗物触发（不执行，只筛选） */
export function triggersFor(effects: readonly EffectDescriptor[], phase: RelicTriggerPhase): RelicTriggerEffect[] {
  return effects.filter(
    (effect): effect is RelicTriggerEffect => effect.channel === "relic-trigger" && effect.on === phase,
  );
}

/**
 * 静态校验：动作列表里不允许出现 relic-trigger。
 * 类型系统已经挡住大部分写法，这个函数用于校验来自 JSON / 存档的外部数据。
 */
export function hasNestedTrigger(actions: readonly unknown[]): boolean {
  return actions.some((action) => {
    if (typeof action !== "object" || action === null) return false;
    return (action as { channel?: unknown }).channel === "relic-trigger";
  });
}

/* ------------------------------------------------------------------ */
/* 基础属性结算                                                        */
/* ------------------------------------------------------------------ */

export interface StatResolution {
  /** 结算后的属性值（只含被效果触及的键） */
  stats: Partial<Record<StatKey, number>>;
  adds: Partial<Record<StatKey, number>>;
  muls: Partial<Record<StatKey, number>>;
}

/**
 * 两段式结算：先累加全部 add，再连乘全部 mul。
 * 之所以分两段而不是按顺序逐条套用，是为了让「先拿到哪件遗物」不影响最终数值——
 * 否则顺序就会变成隐藏的强度来源，多人测试时很难解释。
 */
export function resolveStats(
  effects: readonly EffectDescriptor[],
  base: Readonly<Partial<Record<StatKey, number>>> = DEFAULT_BASE_STATS,
): StatResolution {
  const stats: Partial<Record<StatKey, number>> = { ...base };
  const adds: Partial<Record<StatKey, number>> = {};
  const muls: Partial<Record<StatKey, number>> = {};

  for (const effect of statEffects(effects)) {
    if (effect.op === "add") {
      adds[effect.stat] = (adds[effect.stat] ?? 0) + effect.value;
    } else {
      muls[effect.stat] = (muls[effect.stat] ?? 1) * effect.value;
    }
  }

  for (const key of Object.keys(adds) as StatKey[]) {
    stats[key] = (stats[key] ?? 0) + (adds[key] ?? 0);
  }
  for (const key of Object.keys(muls) as StatKey[]) {
    const current = stats[key];
    // 没有基础值时倍率无效：mul 是「放大已有数值」，不能凭空造出属性
    if (current === undefined) continue;
    stats[key] = current * (muls[key] ?? 1);
  }

  return { stats, adds, muls };
}

/* ------------------------------------------------------------------ */
/* 技能修正结算                                                        */
/* ------------------------------------------------------------------ */

/** 一个技能槽结算后的运行时修正 */
export interface SkillRuntimeStats {
  cooldownMultiplier: number;
  damageMultiplier: number;
  radiusMultiplier: number;
  durationMultiplier: number;
  /** 额外充能次数 */
  charges: number;
  /** 语义标签（例如 ignite），由整合层解释 */
  flags: string[];
}

export function emptySkillStats(): SkillRuntimeStats {
  return {
    cooldownMultiplier: 1,
    damageMultiplier: 1,
    radiusMultiplier: 1,
    durationMultiplier: 1,
    charges: 0,
    flags: [],
  };
}

/** 把一条修正套到统计对象上（就地修改传入的副本） */
export function applySkillModifier(stats: SkillRuntimeStats, modifier: SkillModifier): void {
  switch (modifier.kind) {
    case "cooldown":
      stats.cooldownMultiplier *= modifier.multiplier;
      return;
    case "damage":
      stats.damageMultiplier *= modifier.multiplier;
      return;
    case "radius":
      stats.radiusMultiplier *= modifier.multiplier;
      return;
    case "duration":
      stats.durationMultiplier *= modifier.multiplier;
      return;
    case "charges":
      stats.charges += modifier.add;
      return;
    case "flag":
      // 标签去重但保留首次出现顺序，方便 UI 稳定展示
      if (!stats.flags.includes(modifier.flag)) stats.flags.push(modifier.flag);
      return;
  }
}

/** 只结算某一个槽位的技能修正 */
export function skillStatsFor(slot: SkillSlot, effects: readonly EffectDescriptor[]): SkillRuntimeStats {
  const stats = emptySkillStats();
  for (const effect of skillEffects(effects)) {
    if (effect.slot !== slot) continue;
    applySkillModifier(stats, effect.modifier);
  }
  return stats;
}

/** 一次性结算 E / Q 两个槽位——返回值恒为两个键，不会冒出第三个技能 */
export function collectSkillStats(effects: readonly EffectDescriptor[]): Record<SkillSlot, SkillRuntimeStats> {
  return {
    E: skillStatsFor("E", effects),
    Q: skillStatsFor("Q", effects),
  };
}

/* ------------------------------------------------------------------ */
/* 有界触发派发                                                        */
/* ------------------------------------------------------------------ */

/** 事件预算：一次事件最多派发多少条动作，防止多件遗物叠加后单帧爆炸 */
export interface TriggerBudget {
  remaining: number;
}

export function createTriggerBudget(limit = 32): TriggerBudget {
  // 取整并夹到非负：外部传负数时若直接比较，预算判断会恒定成立
  return { remaining: Math.max(0, Math.floor(limit)) };
}

export interface TriggerDispatchResult {
  stats: Partial<Record<StatKey, number>>;
  skills: Record<SkillSlot, SkillRuntimeStats>;
  items: ItemEffect[];
  requests: WorldRequest[];
  /** 实际派发的动作条数 */
  fired: number;
  /** 因预算耗尽被丢弃的动作条数 */
  dropped: number;
}

export function dispatchTriggers(
  effects: readonly EffectDescriptor[],
  event: TriggerEvent,
  budget: TriggerBudget = createTriggerBudget(32),
): TriggerDispatchResult {
  const actions: EffectAction[] = [];
  let fired = 0;
  let dropped = 0;

  for (const trigger of triggersFor(effects, event.phase)) {
    for (const action of trigger.actions) {
      if (budget.remaining <= 0) {
        dropped += 1;
        continue;
      }
      budget.remaining -= 1;
      actions.push(action);
      fired += 1;
    }
  }

  return {
    stats: resolveStats(actions, {}).stats,
    skills: collectSkillStats(actions),
    items: itemEffects(actions),
    requests: worldEffects(actions).map((effect) => effect.request),
    fired,
    dropped,
  };
}

/* ------------------------------------------------------------------ */
/* 外部数据校验                                                        */
/* ------------------------------------------------------------------ */

const SKILL_MODIFIER_KINDS: readonly string[] = [
  "cooldown",
  "damage",
  "radius",
  "duration",
  "charges",
  "flag",
];

const WORLD_REQUEST_KINDS: readonly string[] = [
  "spawn-pickup",
  "damage-area",
  "reveal-area",
  "heal",
  "open-rift",
  "reroll-reward",
  "grant-resource",
  "extra-attack",
  "extra-trigger",
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/**
 * 校验一条效果描述符（面向来自 JSON / 外部配置 / 存档的未知数据）。
 *
 * 为什么类型系统不够：内容可能是策划从表格导出的 JSON，
 * 编译期类型在运行时并不存在。这个函数把"能不能用"变成一份可读的问题清单，
 * 让加载期一次性报错，而不是等玩家吃到那件遗物才崩。
 */
export function validateEffectDescriptor(value: unknown, path = "effect"): string[] {
  const issues: string[] = [];
  if (!isRecord(value)) return [path + ":not-an-object"];

  const channel = value.channel;
  if (channel === "stat") {
    if (!STAT_KEYS.includes(value.stat as StatKey)) issues.push(path + ":unknown-stat");
    if (value.op !== "add" && value.op !== "mul") issues.push(path + ":unknown-op");
    if (typeof value.value !== "number") issues.push(path + ":value-must-be-number");
    return issues;
  }
  if (channel === "skill") {
    if (value.slot !== "E" && value.slot !== "Q") issues.push(path + ":skill-slot-must-be-E-or-Q");
    const modifier = value.modifier;
    if (!isRecord(modifier)) {
      issues.push(path + ":missing-modifier");
      return issues;
    }
    if (!SKILL_MODIFIER_KINDS.includes(modifier.kind as string)) issues.push(path + ":unknown-modifier-kind");
    if (modifier.kind === "flag") {
      if (typeof modifier.flag !== "string") issues.push(path + ":flag-must-be-string");
    } else if (typeof modifier.multiplier !== "number" && typeof modifier.add !== "number") {
      issues.push(path + ":modifier-needs-number");
    }
    return issues;
  }
  if (channel === "item") {
    if (value.kind !== "grant" && value.kind !== "consume") issues.push(path + ":item-kind-must-be-grant-or-consume");
    if (typeof value.itemId !== "string") issues.push(path + ":item-id-must-be-string");
    if (typeof value.count !== "number") issues.push(path + ":count-must-be-number");
    return issues;
  }
  if (channel === "world") {
    const request = value.request;
    if (!isRecord(request)) {
      issues.push(path + ":missing-request");
      return issues;
    }
    if (!WORLD_REQUEST_KINDS.includes(request.kind as string)) issues.push(path + ":unknown-request-kind");
    return issues;
  }
  if (channel === "relic-trigger") {
    if (!RELIC_TRIGGER_PHASES.includes(value.on as RelicTriggerPhase)) issues.push(path + ":unknown-phase");
    const actions = value.actions;
    if (!Array.isArray(actions)) {
      issues.push(path + ":actions-must-be-array");
      return issues;
    }
    if (hasNestedTrigger(actions)) issues.push(path + ":nested-trigger-is-not-allowed");
    actions.forEach((action, index) => {
      issues.push(...validateEffectDescriptor(action, path + ".actions[" + String(index) + "]"));
    });
    return issues;
  }
  issues.push(path + ":unknown-channel");
  return issues;
}

/** 批量校验 */
export function validateEffectList(values: readonly unknown[], path = "effects"): string[] {
  const issues: string[] = [];
  values.forEach((value, index) => {
    issues.push(...validateEffectDescriptor(value, path + "[" + String(index) + "]"));
  });
  return issues;
}
