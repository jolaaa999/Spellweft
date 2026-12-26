/**
 * 效果预算：把「额外攻击 / 追加触发 / 递归链」这三类最容易失控的产出掐死。
 *
 * 为什么需要单独一层：
 * - 遗物是玩家叠加的，叠得越多单次事件的扇出越大；
 * - 效果通过 WorldRequest 派生新的战斗事件（范围伤害 → 受伤事件 → 又触发遗物），
 *   这是一条真正的递归链，光靠类型约束挡不住（类型只挡住了「触发里嵌触发」）；
 * - 所以必须在运行时按「单事件 / 单局 / 链深」三个维度记账。
 *
 * 状态放在局内（RunProgressionState.budget），跨局不累计，随局销毁。
 */

/** 预算配置：数值全部集中在数据里，方便平衡而不改代码 */
export interface EffectBudgetConfig {
  /** 单次事件最多派发多少条动作 */
  perEventActions: number;
  /** 一局最多允许「被效果派生出来的事件」多少个（追加触发走这里） */
  perRunTriggeredEvents: number;
  /** 事件链最大深度：效果派生的事件 depth 必须 +1，超过即拒绝 */
  maxChainDepth: number;
  /** 单次事件最多追加几次攻击 */
  extraAttacksPerEvent: number;
  /** 一局最多追加几次攻击 */
  extraAttacksPerRun: number;
}

export const DEFAULT_EFFECT_BUDGET: EffectBudgetConfig = {
  perEventActions: 32,
  perRunTriggeredEvents: 256,
  maxChainDepth: 4,
  extraAttacksPerEvent: 2,
  extraAttacksPerRun: 20,
};

/** 被预算挡下的原因，直接进调试日志与测试断言 */
export type ThrottleReason =
  | "event-actions"
  | "run-triggered-events"
  | "chain-depth"
  | "extra-attacks-event"
  | "extra-attacks-run"
  | "duplicate-event";

export interface ThrottleRecord {
  reason: ThrottleReason;
  detail: string;
}

/** 预算状态：纯 JSON，可进存档 */
export interface EffectBudgetState {
  config: EffectBudgetConfig;
  actionsUsed: number;
  triggeredEventsUsed: number;
  attacksUsed: number;
  /** 只保留最近若干条，避免一局下来日志无限膨胀 */
  throttled: ThrottleRecord[];
  /** 因为日志上限被丢弃的条数 */
  throttledOverflow: number;
}

/** 调试日志上限：够定位问题，又不会把存档撑大 */
export const THROTTLE_LOG_LIMIT = 64;

export function createEffectBudgetState(config: Partial<EffectBudgetConfig> = {}): EffectBudgetState {
  const merged: EffectBudgetConfig = { ...DEFAULT_EFFECT_BUDGET, ...config };
  return {
    // 全部夹到非负整数：外部传负数会让「剩余额度」判断恒真
    config: {
      perEventActions: Math.max(0, Math.floor(merged.perEventActions)),
      perRunTriggeredEvents: Math.max(0, Math.floor(merged.perRunTriggeredEvents)),
      maxChainDepth: Math.max(0, Math.floor(merged.maxChainDepth)),
      extraAttacksPerEvent: Math.max(0, Math.floor(merged.extraAttacksPerEvent)),
      extraAttacksPerRun: Math.max(0, Math.floor(merged.extraAttacksPerRun)),
    },
    actionsUsed: 0,
    triggeredEventsUsed: 0,
    attacksUsed: 0,
    throttled: [],
    throttledOverflow: 0,
  };
}

/** 记一条被拦截记录（就地修改，日志有上限） */
export function recordThrottle(budget: EffectBudgetState, reason: ThrottleReason, detail: string): void {
  if (budget.throttled.length >= THROTTLE_LOG_LIMIT) {
    budget.throttledOverflow += 1;
    return;
  }
  budget.throttled.push({ reason, detail });
}

export function remainingActions(budget: EffectBudgetState): number {
  return Math.max(0, budget.config.perEventActions - budget.actionsUsed);
}

/**
 * 消耗动作额度，返回真正批准的数量。
 * 不抛异常：调用方拿到 0 就跳过这条动作并记账，
 * 这样「预算耗尽」是一条可观测的正常路径，而不是崩溃路径。
 */
export function consumeActions(budget: EffectBudgetState, count = 1): number {
  const want = Math.max(0, Math.floor(count));
  const granted = Math.min(want, remainingActions(budget));
  budget.actionsUsed += granted;
  return granted;
}

/** 每派发一次事件就重置单事件动作额度（单事件的判定边界由此处的调用方保证） */
export function beginEvent(budget: EffectBudgetState): void {
  budget.actionsUsed = 0;
}

export function remainingTriggeredEvents(budget: EffectBudgetState): number {
  return Math.max(0, budget.config.perRunTriggeredEvents - budget.triggeredEventsUsed);
}

export function consumeTriggeredEvents(budget: EffectBudgetState, count = 1): number {
  const want = Math.max(0, Math.floor(count));
  const granted = Math.min(want, remainingTriggeredEvents(budget));
  budget.triggeredEventsUsed += granted;
  return granted;
}

export function remainingExtraAttacks(budget: EffectBudgetState): number {
  return Math.max(0, budget.config.extraAttacksPerRun - budget.attacksUsed);
}

export function consumeExtraAttacks(budget: EffectBudgetState, count = 1): number {
  const want = Math.max(0, Math.floor(count));
  const granted = Math.min(want, remainingExtraAttacks(budget));
  budget.attacksUsed += granted;
  return granted;
}

/** 链深是否还在允许范围内 */
export function isDepthAllowed(budget: EffectBudgetState, depth: number): boolean {
  return Math.max(0, Math.floor(depth)) <= budget.config.maxChainDepth;
}

/** 供 UI / 调试面板展示的摘要 */
export interface BudgetSummary {
  actionsUsed: number;
  actionsLimit: number;
  triggeredEventsUsed: number;
  triggeredEventsLimit: number;
  attacksUsed: number;
  attacksLimit: number;
  throttledCount: number;
  throttledOverflow: number;
}

export function summarizeBudget(budget: EffectBudgetState): BudgetSummary {
  return {
    actionsUsed: budget.actionsUsed,
    actionsLimit: budget.config.perEventActions,
    triggeredEventsUsed: budget.triggeredEventsUsed,
    triggeredEventsLimit: budget.config.perRunTriggeredEvents,
    attacksUsed: budget.attacksUsed,
    attacksLimit: budget.config.extraAttacksPerRun,
    throttledCount: budget.throttled.length,
    throttledOverflow: budget.throttledOverflow,
  };
}
