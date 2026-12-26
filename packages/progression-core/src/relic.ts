/**
 * 模块四：数据驱动遗物系统。
 *
 * 规则要点：
 * - 遗物只有数据（RelicDefinition），效果靠 EffectDescriptor 表达，
 *   所以遗物代码里没有一行会去改 Spell Core 或 Combat Core；
 * - 唯一 ID：relicId 即唯一键，同一个 id 在一局里只占一条 RelicEntry；
 * - 叠加规则：unique / stackable / tiered 三档；
 * - 重复获得：由 onDuplicate 决定是忽略、叠加、升阶还是折算成资源；
 * - 作用阶段：每条效果自带 phase（或包在 relic-trigger 里），运行时不猜；
 * - 本局结束清理：clearRunRelics 直接把条目清空（遗物是局内状态）。
 *
 * 禁止无上限递归的两道保险：
 * 1) relic-trigger.actions 的类型不含 relic-trigger，结构上无法嵌套；
 * 2) 派发时带事件预算（见 effect.ts 的 dispatchTriggers）。
 */

import type { EffectDescriptor, RelicTriggerEffect, RelicTriggerPhase, SourcedEffect, TriggerEvent } from "./effect";
import { dispatchTriggers, hasNestedTrigger, triggersFor, type TriggerBudget, type TriggerDispatchResult } from "./effect";
import type { ResourceId } from "./resources";

export type RelicStackingMode = "unique" | "stackable" | "tiered";

/** 重复获得时的处理策略 */
export type RelicDuplicatePolicy = "ignore" | "stack" | "upgrade" | "convert";

/** 遗物档位：tiered 遗物每次重复获得升一档；其它类型只有一档 */
export interface RelicTier {
  /** 该档位的效果描述（UI 直接展示） */
  description: string;
  effects: EffectDescriptor[];
}

export interface RelicDefinition {
  id: string;
  name: string;
  description: string;
  stacking: RelicStackingMode;
  /** 叠加上限：unique 恒为 1；tiered 必须等于 tiers.length */
  maxStacks: number;
  tiers: RelicTier[];
  /** 作用阶段（UI 与管理界面用；运行时以效果自身的 phase 为准） */
  phases: RelicTriggerPhase[];
  onDuplicate: RelicDuplicatePolicy;
  /** convert 策略下的转化奖励 */
  duplicateReward?: { resource: ResourceId; amount: number };
  tags?: string[];
}

export type RelicCatalog = Readonly<Record<string, RelicDefinition>>;

/** 局内获得记录：一个遗物一条 */
export interface RelicEntry {
  relicId: string;
  /** 层数：stackable 用；unique / tiered 恒为 1 */
  stacks: number;
  /** 档位：tiered 用（从 1 开始）；其它恒为 1 */
  tier: number;
}

/** 本局遗物容器：只存在于一局之内，结束时清理 */
export interface RunRelicBag {
  runId: string;
  /** 按获得顺序保存；顺序即效果结算顺序，保证可复现 */
  entries: RelicEntry[];
}

/** 默认遗物槽位（可被背包里的「遗物容器」道具加宽） */
export const DEFAULT_RELIC_CAPACITY = 4;

export type RelicAcquireOutcome = "added" | "stacked" | "upgraded" | "converted" | "ignored";

export type RelicAcquireFailure = "unknown-relic" | "no-capacity";

export interface RelicAcquireResultOk {
  ok: true;
  bag: RunRelicBag;
  relicId: string;
  outcome: RelicAcquireOutcome;
  stacks: number;
  tier: number;
  capacity: number;
  /** 折算成资源时返回，整合层负责真正入账 */
  reward?: { resource: ResourceId; amount: number };
}

export interface RelicAcquireResultFailed {
  ok: false;
  relicId: string;
  reason: RelicAcquireFailure;
}

export type RelicAcquireResult = RelicAcquireResultOk | RelicAcquireResultFailed;

export function createRunRelicBag(runId: string): RunRelicBag {
  return { runId, entries: [] };
}

export function findRelicEntry(bag: RunRelicBag, relicId: string): RelicEntry | undefined {
  return bag.entries.find((entry) => entry.relicId === relicId);
}

export function relicStacks(bag: RunRelicBag, relicId: string): number {
  return findRelicEntry(bag, relicId)?.stacks ?? 0;
}

export function relicSlotsUsed(bag: RunRelicBag): number {
  return bag.entries.length;
}

/**
 * 静态校验一条遗物定义。
 * 返回问题列表而不是抛异常：内容配置错误（比如 unique 却写了 maxStacks=3）
 * 应该在数据加载时一次性报出来，而不是等玩家吃到遗物才崩。
 */
export function validateRelicDefinition(definition: RelicDefinition): string[] {
  const problems: string[] = [];
  if (definition.tiers.length === 0) problems.push("missing-tiers");

  if (definition.stacking === "unique" && definition.maxStacks !== 1) {
    problems.push("unique-relic-must-have-max-stacks-1");
  }
  if (definition.stacking === "tiered" && definition.maxStacks !== definition.tiers.length) {
    problems.push("tiered-relic-max-stacks-must-equal-tier-count");
  }
  if (definition.stacking === "stackable" && definition.maxStacks < 2) {
    problems.push("stackable-relic-needs-max-stacks-2-or-more");
  }
  // 策略与叠加模式必须自洽，否则「重复获得」的行为会随实现细节漂移
  if (definition.stacking === "unique" && definition.onDuplicate === "stack") {
    problems.push("unique-relic-cannot-stack");
  }
  if (definition.stacking === "stackable" && definition.onDuplicate === "upgrade") {
    problems.push("stackable-relic-cannot-upgrade");
  }
  if (definition.stacking === "tiered" && definition.onDuplicate === "stack") {
    problems.push("tiered-relic-cannot-stack");
  }
  if (definition.onDuplicate === "convert" && definition.duplicateReward === undefined) {
    problems.push("convert-policy-needs-duplicate-reward");
  }

  for (const tier of definition.tiers) {
    for (const effect of tier.effects) {
      if (effect.channel === "relic-trigger" && hasNestedTrigger(effect.actions)) {
        problems.push("nested-trigger-is-not-allowed");
      }
    }
  }

  return problems;
}

export function validateRelicCatalog(catalog: RelicCatalog): string[] {
  const problems: string[] = [];
  for (const definition of Object.values(catalog)) {
    for (const problem of validateRelicDefinition(definition)) {
      problems.push(definition.id + ": " + problem);
    }
  }
  return problems;
}

/**
 * 本局获得一件遗物。
 *
 * 处理顺序：
 * 未知 id → 失败；
 * 第一次获得 → 占一个遗物槽（容量不足直接失败，不做「静默丢弃」）；
 * 已有同 id → 按 stacking 决定 stacked / upgraded / converted / ignored。
 */
export function acquireRelic(
  bag: RunRelicBag,
  catalog: RelicCatalog,
  relicId: string,
  capacity = DEFAULT_RELIC_CAPACITY,
): RelicAcquireResult {
  const definition = catalog[relicId];
  if (definition === undefined) return { ok: false, relicId, reason: "unknown-relic" };

  const existing = findRelicEntry(bag, relicId);
  if (existing === undefined) {
    if (bag.entries.length >= capacity) return { ok: false, relicId, reason: "no-capacity" };
    const entry: RelicEntry = { relicId, stacks: 1, tier: 1 };
    return {
      ok: true,
      bag: { ...bag, entries: [...bag.entries, entry] },
      relicId,
      outcome: "added",
      stacks: 1,
      tier: 1,
      capacity,
    };
  }

  // 未到上限：按 stacking 模式叠加
  if (existing.stacks < definition.maxStacks && definition.onDuplicate === "stack") {
    const entries = bag.entries.map((entry) =>
      entry.relicId === relicId ? { ...entry, stacks: entry.stacks + 1 } : entry,
    );
    return {
      ok: true,
      bag: { ...bag, entries },
      relicId,
      outcome: "stacked",
      stacks: existing.stacks + 1,
      tier: existing.tier,
      capacity,
    };
  }
  if (existing.tier < definition.maxStacks && definition.onDuplicate === "upgrade") {
    const entries = bag.entries.map((entry) =>
      entry.relicId === relicId ? { ...entry, tier: entry.tier + 1, stacks: 1 } : entry,
    );
    return {
      ok: true,
      bag: { ...bag, entries },
      relicId,
      outcome: "upgraded",
      stacks: 1,
      tier: existing.tier + 1,
      capacity,
    };
  }

  // 已到上限：convert 折算资源，其余按忽略处理（状态不变）
  if (definition.onDuplicate === "convert" && definition.duplicateReward !== undefined) {
    return {
      ok: true,
      bag,
      relicId,
      outcome: "converted",
      stacks: existing.stacks,
      tier: existing.tier,
      capacity,
      reward: definition.duplicateReward,
    };
  }
  return {
    ok: true,
    bag,
    relicId,
    outcome: "ignored",
    stacks: existing.stacks,
    tier: existing.tier,
    capacity,
  };
}

/**
 * 展开本局所有生效中的效果。
 * stackable 遗物的效果按层数重复；tiered 遗物只取当前档位。
 * 顺序 = 获得顺序（层内按 tiers 里写的顺序），所以同一次事件的效果顺序完全可复现。
 */
export function activeRelicLayeredEffects(bag: RunRelicBag, catalog: RelicCatalog): SourcedEffect[] {
  const result: SourcedEffect[] = [];
  for (const entry of bag.entries) {
    const definition = catalog[entry.relicId];
    if (definition === undefined) continue;
    const tierIndex = Math.min(Math.max(0, entry.tier - 1), definition.tiers.length - 1);
    const tier = definition.tiers[tierIndex];
    if (tier === undefined) continue;
    const repeat = Math.max(1, entry.stacks);
    for (let stack = 0; stack < repeat; stack += 1) {
      tier.effects.forEach((effect, index) => {
        result.push({ sourceId: entry.relicId, ordinal: stack * tier.effects.length + index, effect });
      });
    }
  }
  return result;
}

export function activeRelicEffects(bag: RunRelicBag, catalog: RelicCatalog): EffectDescriptor[] {
  return activeRelicLayeredEffects(bag, catalog).map((entry) => entry.effect);
}

/** 静态效果（不依赖事件时机的那部分，例如 run-start 就生效的属性修正） */
export function staticRelicEffects(bag: RunRelicBag, catalog: RelicCatalog): EffectDescriptor[] {
  return activeRelicEffects(bag, catalog).filter((effect) => effect.channel !== "relic-trigger");
}

/** 指定阶段会响应的触发描述符 */
export function relicTriggersAt(
  bag: RunRelicBag,
  catalog: RelicCatalog,
  phase: RelicTriggerPhase,
): RelicTriggerEffect[] {
  return triggersFor(activeRelicEffects(bag, catalog), phase);
}

/**
 * 派发一次事件给全部遗物。
 * 有界：预算耗尽后多出来的动作会被丢弃并计入 dropped，绝不会无限连锁。
 */
export function dispatchRelicTriggers(
  bag: RunRelicBag,
  catalog: RelicCatalog,
  event: TriggerEvent,
  budget?: TriggerBudget,
): TriggerDispatchResult {
  return dispatchTriggers(activeRelicEffects(bag, catalog), event, budget);
}

/**
 * 本局结束：清理遗物容器。
 * 返回新的空容器 + 被清理掉的 id 列表（日志/结算界面需要展示「这局带出了什么」）。
 */
export function clearRunRelics(bag: RunRelicBag): { bag: RunRelicBag; cleared: string[] } {
  return {
    bag: { runId: bag.runId, entries: [] },
    cleared: bag.entries.map((entry) => entry.relicId),
  };
}
