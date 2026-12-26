/**
 * 事件驱动效果处理接口。
 *
 * 把「Combat Core 什么时候通知成长系统」写成一份明确契约：
 * - 事件由 Combat Core 产生，带唯一 eventId 与链深 depth；
 * - 成长系统只做「按阶段取触发 → 受预算约束 → 产出 WorldRequest」；
 * - 同一个 eventId 重复投递只生效一次（幂等），且重复投递不消耗任何预算；
 * - 效果派生的事件必须 depth + 1，超过上限直接拒绝。
 *
 * 事件名 / 数据结构 / 触发阶段 / 幂等约束的完整说明见 INTEGRATION.md。
 */

import type {
  EffectDescriptor,
  RelicTriggerPhase,
  SkillSlot,
  SkillRuntimeStats,
  StatKey,
  WorldRequest,
} from "./effect";
import { collectSkillStats, itemEffects, resolveStats, triggersFor, worldEffects } from "./effect";
import {
  beginEvent,
  consumeActions,
  consumeExtraAttacks,
  consumeTriggeredEvents,
  isDepthAllowed,
  recordThrottle,
  remainingExtraAttacks,
  type EffectBudgetState,
  type ThrottleReason,
} from "./budget";

/** Combat Core 需要广播的事件种类（与 RelicTriggerPhase 一一对应） */
export type CombatEventKind =
  | "run-start"
  | "combat-start"
  | "cast"
  | "hit"
  | "kill"
  | "damage-taken"
  | "pickup"
  | "room-clear"
  | "run-end";

/** 事件种类 → 效果触发阶段 */
export const COMBAT_EVENT_PHASES: Readonly<Record<CombatEventKind, RelicTriggerPhase>> = {
  "run-start": "run-start",
  "combat-start": "combat-start",
  cast: "on-cast",
  hit: "on-hit",
  kill: "on-kill",
  "damage-taken": "on-damage-taken",
  pickup: "on-pickup",
  "room-clear": "on-room-clear",
  "run-end": "run-end",
};

export const COMBAT_EVENT_KINDS: readonly CombatEventKind[] = [
  "run-start",
  "combat-start",
  "cast",
  "hit",
  "kill",
  "damage-taken",
  "pickup",
  "room-clear",
  "run-end",
];

/**
 * 一个战斗事件。
 * eventId 必须在一局内唯一（推荐 "runId:kind:seq"），这是幂等的唯一依据；
 * depth 由派生方 +1，Combat Core 自己产生的事件恒为 0。
 */
export interface CombatEvent {
  eventId: string;
  runId: string;
  kind: CombatEventKind;
  /** 单调递增的模拟帧 / 逻辑步，用于调试与排序 */
  tick: number;
  /** 事件链深度，Combat Core 原生事件为 0 */
  depth?: number;
  /** 标量（伤害值、击杀数、拾取数量） */
  amount?: number;
  /** 标签（元素、暴击、来源技能等） */
  tags?: string[];
  /** 目标 id（被打的敌人 / 拾取的物品） */
  targetId?: string;
  /** 来源 id（技能 id / 法术 id） */
  sourceId?: string;
}

export function eventPhaseOf(kind: CombatEventKind): RelicTriggerPhase {
  return COMBAT_EVENT_PHASES[kind];
}

/**
 * 事件去重账本。
 * 用「数组 + 上限」而不是 Set：数组能直接进 JSON 存档，超限淘汰最老的，
 * 保证跑很久也不会把存档撑爆；被淘汰的都是很久以前的事件，
 * 万一真的重复投递，结算层还有幂等兜底（第二层保险）。
 */
export interface EventLedger {
  capacity: number;
  seen: string[];
}

export const DEFAULT_EVENT_LEDGER_CAPACITY = 256;

export function createEventLedger(capacity = DEFAULT_EVENT_LEDGER_CAPACITY): EventLedger {
  return { capacity: Math.max(1, Math.floor(capacity)), seen: [] };
}

export function hasSeenEvent(ledger: EventLedger, eventId: string): boolean {
  return ledger.seen.includes(eventId);
}

/** 记账并返回新账本（不修改入参，方便快照与回滚） */
export function markEventSeen(ledger: EventLedger, eventId: string): EventLedger {
  if (hasSeenEvent(ledger, eventId)) return ledger;
  const seen = [...ledger.seen, eventId];
  const overflow = seen.length - ledger.capacity;
  return { capacity: ledger.capacity, seen: overflow > 0 ? seen.slice(overflow) : seen };
}

export interface EventDispatchResult {
  eventId: string;
  kind: CombatEventKind;
  phase: RelicTriggerPhase;
  /** 事件是否被受理（重复投递或超深时为 false） */
  accepted: boolean;
  /** 是否因为 eventId 重复被丢弃 */
  duplicate: boolean;
  /** 拒绝原因（accepted=false 时有值） */
  reason?: ThrottleReason;
  depth: number;
  /** 按声明顺序产出的世界请求（含被批准的追加攻击 / 追加触发） */
  requests: WorldRequest[];
  /** 实际批准的追加攻击次数 */
  extraAttacks: number;
  /** 实际批准的追加触发次数 */
  extraTriggers: number;
  stats: Partial<Record<StatKey, number>>;
  skills: Record<SkillSlot, SkillRuntimeStats>;
  items: ReturnType<typeof itemEffects>;
  /** 派发的动作条数 */
  fired: number;
  /** 被预算挡下的动作条数 */
  dropped: number;
  /** 本事件产生的拦截记录（便于测试直接断言） */
  throttled: { reason: ThrottleReason; detail: string }[];
  /** 记账后的新账本 */
  ledger: EventLedger;
}

export interface DispatchCombatEventOptions {
  /** 已装配的效果（含 relic-trigger），一般来自 assembleProgression(...).effects */
  effects: readonly EffectDescriptor[];
  event: CombatEvent;
  ledger: EventLedger;
  /** 局内预算状态，就地记账 */
  budget: EffectBudgetState;
}

/** 组装一个「什么都没发生」的结果，避免三处重复构造 */
function rejectedResult(
  options: DispatchCombatEventOptions,
  reason: ThrottleReason,
  duplicate: boolean,
  detail: string,
  logToBudget: boolean,
): EventDispatchResult {
  const { event, ledger, budget } = options;
  // 重复投递属于"去重"而不是"预算被吃"，所以只写进本次结果，不污染预算日志；
  // 这样"同一事件重复投递对整个存档零副作用"才字面成立。
  if (logToBudget) recordThrottle(budget, reason, detail);
  return {
    eventId: event.eventId,
    kind: event.kind,
    phase: eventPhaseOf(event.kind),
    accepted: false,
    duplicate,
    reason,
    depth: Math.max(0, Math.floor(event.depth ?? 0)),
    requests: [],
    extraAttacks: 0,
    extraTriggers: 0,
    stats: {},
    skills: collectSkillStats([]),
    items: [],
    fired: 0,
    dropped: 0,
    throttled: [{ reason, detail }],
    ledger,
  };
}

/**
 * 派发一个战斗事件。
 *
 * 顺序固定：查重 → 查链深 → 重置单事件动作额度 → 逐条动作记账 → 记账本。
 * 前两步任一被拒都直接返回，且**不消耗任何额度**，
 * 保证「同一个事件重复投递」对世界与预算都完全无副作用。
 */
export function dispatchCombatEvent(options: DispatchCombatEventOptions): EventDispatchResult {
  const { effects, event, ledger, budget } = options;
  const phase = eventPhaseOf(event.kind);
  const depth = Math.max(0, Math.floor(event.depth ?? 0));

  if (hasSeenEvent(ledger, event.eventId)) {
    return rejectedResult(options, "duplicate-event", true, event.eventId, false);
  }
  if (!isDepthAllowed(budget, depth)) {
    return rejectedResult(options, "chain-depth", false, event.eventId + "@" + String(depth), true);
  }

  // 单事件动作额度按事件重置；单局额度（追加攻击 / 追加触发）继续累计
  beginEvent(budget);

  const actions: EffectDescriptor[] = [];
  const requests: WorldRequest[] = [];
  const throttled: { reason: ThrottleReason; detail: string }[] = [];
  let extraAttacks = 0;
  let extraTriggers = 0;
  let attacksThisEvent = 0;
  let fired = 0;
  let dropped = 0;

  const note = (reason: ThrottleReason, detail: string) => {
    throttled.push({ reason, detail });
    recordThrottle(budget, reason, detail);
  };

  for (const trigger of triggersFor(effects, phase)) {
    const sourceId = trigger.source ?? "unknown-source";
    for (const action of trigger.actions) {
      if (action.channel === "world" && action.request.kind === "extra-attack") {
        const wanted = Math.max(0, Math.floor(action.request.count));
        const eventRoom = Math.max(0, budget.config.extraAttacksPerEvent - attacksThisEvent);
        // 先取三道上限（请求量 / 单事件剩余 / 单局剩余）里最小的一档，再记账：
        // 否则"单事件只放 2 次、单局 3 次"会被第一件事一次性吃掉 3 次额度，第二件事一次也拿不到
        const planned = Math.min(wanted, eventRoom, remainingExtraAttacks(budget));
        const grant = consumeExtraAttacks(budget, planned);
        if (grant <= 0) {
          dropped += 1;
          note(eventRoom <= 0 ? "extra-attacks-event" : "extra-attacks-run", sourceId);
          continue;
        }
        attacksThisEvent += grant;
        extraAttacks += grant;
        fired += 1;
        requests.push({ ...action.request, count: grant });
        continue;
      }

      if (action.channel === "world" && action.request.kind === "extra-trigger") {
        if (consumeTriggeredEvents(budget, 1) <= 0) {
          dropped += 1;
          note("run-triggered-events", action.request.triggerId);
          continue;
        }
        extraTriggers += 1;
        fired += 1;
        requests.push(action.request);
        continue;
      }

      if (consumeActions(budget, 1) <= 0) {
        dropped += 1;
        note("event-actions", event.eventId);
        continue;
      }

      actions.push(action);
      fired += 1;
    }
  }

  for (const effect of worldEffects(actions)) requests.push(effect.request);

  return {
    eventId: event.eventId,
    kind: event.kind,
    phase,
    accepted: true,
    duplicate: false,
    depth,
    requests,
    extraAttacks,
    extraTriggers,
    stats: resolveStats(actions, {}).stats,
    skills: collectSkillStats(actions),
    items: itemEffects(actions),
    fired,
    dropped,
    throttled,
    ledger: markEventSeen(ledger, event.eventId),
  };
}

/**
 * 派生事件：depth + 1，eventId 由父事件 + 序号确定。
 * 用固定格式而不是随机 id，是为了「同一条链重复跑一遍结果完全一致」，
 * 也让日志能一眼看出某个事件是从哪儿冒出来的。
 */
export function deriveEvent(
  parent: CombatEvent,
  child: {
    kind: CombatEventKind;
    index: number;
    amount?: number;
    tags?: string[];
    targetId?: string;
    sourceId?: string;
  },
): CombatEvent {
  return {
    eventId: parent.eventId + ">" + child.kind + "#" + String(child.index),
    runId: parent.runId,
    kind: child.kind,
    tick: parent.tick,
    depth: Math.max(0, Math.floor(parent.depth ?? 0)) + 1,
    ...(child.amount === undefined ? {} : { amount: child.amount }),
    ...(child.tags === undefined ? {} : { tags: child.tags }),
    ...(child.targetId === undefined ? {} : { targetId: child.targetId }),
    ...(child.sourceId === undefined ? {} : { sourceId: child.sourceId }),
  };
}
