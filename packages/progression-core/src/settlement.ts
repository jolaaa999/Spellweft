/**
 * 模块六：局外资源结算。
 *
 * 三种结果：
 * - 安全撤离（extracted）：材料 100% 带回；
 * - 死亡（death）：材料按比例部分保留，特殊结晶直接损失；
 * - Boss 胜利（boss-victory）：材料 100% 带回 + 额外固定奖励。
 *
 * 幂等：每一次冒险只有一个 runId，结算凭据（Receipt）存进 SettlementState.receipts，
 * 同一 runId 再来一次只会原样返回第一次的凭据，绝不会二次入账。
 * 这是「同一次冒险不可重复领取」的唯一实现点——不要在上层再写判断，否则会漏。
 */

import type { ItemCatalog } from "./inventory";
import type { ResourceWallet } from "./resources";
import { addWallet, emptyWallet, RESOURCE_IDS, walletOf } from "./resources";

export type RunOutcome = "extracted" | "death" | "boss-victory";

/** 单个结果的结算规则 */
export interface SettlementRule {
  name: string;
  /** 每种资源的保留比例（0..1） */
  retention: ResourceWallet;
  /** 额外固定奖励，不受保留比例影响（Boss 奖励走这里） */
  bonus?: Partial<ResourceWallet>;
}

export type SettlementRules = Record<RunOutcome, SettlementRule>;

/**
 * 默认结算规则。
 * 死亡保留 50% 魔晶与矿石、0% 特殊结晶：
 * 特殊结晶只可能在深层/ Boss 区获得，全损才能让「贪一波」真的有代价。
 */
export const DEFAULT_SETTLEMENT_RULES: SettlementRules = {
  extracted: {
    name: "安全撤离",
    retention: { "mana-crystal": 1, ore: 1, "special-crystal": 1 },
  },
  death: {
    name: "阵亡",
    retention: { "mana-crystal": 0.5, ore: 0.5, "special-crystal": 0 },
  },
  "boss-victory": {
    name: "Boss 胜利",
    retention: { "mana-crystal": 1, ore: 1, "special-crystal": 1 },
    bonus: { "mana-crystal": 40, "special-crystal": 2 },
  },
};

export interface SettlementHaulEntry {
  itemId: string;
  count: number;
}

export interface SettlementRequest {
  /** 冒险 id：幂等键 */
  runId: string;
  outcome: RunOutcome;
  /** 本局背包里的战利品（只有材料会折算成资源） */
  haul: SettlementHaulEntry[];
  /** 调用方已经折算好的额外资源（例如事件奖励） */
  extra?: Partial<ResourceWallet>;
}

export interface SettlementReceipt {
  runId: string;
  outcome: RunOutcome;
  /** 实际入账的资源 */
  granted: ResourceWallet;
  /** 被规则吃掉、没有入账的资源（UI 用来显示「损失」） */
  lost: ResourceWallet;
  /** 结算时间戳，由调用方传入，保持纯函数 */
  settledAt: number;
}

/**
 * 永久奖励领取记录。
 *
 * 为什么结算凭据之外还要这张表：一次冒险往往不止一笔"永久"奖励
 * （本局结算、Boss 首通、隐藏房间、任务奖励……），
 * 它们各自独立发放，只用 runId 记账挡不住"同一笔奖励被领两次"。
 * 所以幂等键是 runId + rewardId。
 */
export interface PermanentRewardClaim {
  /** 幂等键："runId:rewardId" */
  key: string;
  runId: string;
  rewardId: string;
  label?: string;
  /** 实际入账的资源（没有资源奖励时为空对象） */
  granted: Partial<ResourceWallet>;
  claimedAt: number;
}

export interface SettlementState {
  wallet: ResourceWallet;
  /** runId → 凭据；存在即代表已结算过 */
  receipts: Record<string, SettlementReceipt>;
  /** 幂等键 → 领取记录；存在即代表这笔永久奖励已经发过 */
  claims: Record<string, PermanentRewardClaim>;
}

export type SettlementFailure = "unknown-item" | "not-material";

export type SettlementResult =
  | { ok: true; applied: boolean; state: SettlementState; receipt: SettlementReceipt }
  | { ok: false; reason: SettlementFailure };

export function createSettlementState(wallet: Partial<ResourceWallet> = {}): SettlementState {
  return { wallet: walletOf(wallet), receipts: {}, claims: {} };
}

/**
 * 把外部读进来的旧状态补齐到当前形状。
 * 老存档没有 claims 字段，如果直接读会得到 undefined 并在下一次写入时崩掉，
 * 所以所有入口都先过一次补齐。
 */
export function normalizeSettlementState(state: Partial<SettlementState> | undefined): SettlementState {
  return {
    wallet: walletOf(state?.wallet ?? {}),
    receipts: { ...(state?.receipts ?? {}) },
    claims: { ...(state?.claims ?? {}) },
  };
}

/** 永久奖励的幂等键 */
export function permanentClaimKey(runId: string, rewardId: string): string {
  return runId + ":" + rewardId;
}

export function hasClaimed(state: SettlementState, runId: string, rewardId: string): boolean {
  return state.claims[permanentClaimKey(runId, rewardId)] !== undefined;
}

export interface ClaimRewardRequest {
  runId: string;
  /** 同一局内不同的奖励要给不同 id，例如 "settlement" / "boss-first-clear" */
  rewardId: string;
  label?: string;
  /** 附带的资源奖励；不写就只记账（法术/物品等由整合层发放） */
  resources?: Partial<ResourceWallet>;
  now?: number;
}

export type ClaimRewardResult = {
  ok: true;
  /** 本次是否真的发了奖（重复领取时为 false） */
  applied: boolean;
  state: SettlementState;
  claim: PermanentRewardClaim;
};

/**
 * 发放一笔永久奖励（幂等）。
 * 重复调用只会返回第一次的记录，钱包一个子儿都不会多——
 * 这是"同一个 runId 的结算不会重复发放永久奖励"的唯一实现点。
 */
export function claimPermanentReward(state: SettlementState, request: ClaimRewardRequest): ClaimRewardResult {
  const normalized = normalizeSettlementState(state);
  const key = permanentClaimKey(request.runId, request.rewardId);
  const existing = normalized.claims[key];
  if (existing !== undefined) {
    return { ok: true, applied: false, state: normalized, claim: existing };
  }

  const granted = walletOf(request.resources ?? {});
  const claim: PermanentRewardClaim = {
    key,
    runId: request.runId,
    rewardId: request.rewardId,
    ...(request.label === undefined ? {} : { label: request.label }),
    granted,
    claimedAt: request.now ?? 0,
  };
  return {
    ok: true,
    applied: true,
    state: {
      wallet: addWallet(normalized.wallet, granted),
      receipts: normalized.receipts,
      claims: { ...normalized.claims, [key]: claim },
    },
    claim,
  };
}

export function hasSettled(state: SettlementState, runId: string): boolean {
  return state.receipts[runId] !== undefined;
}

/** 把战利品折算成原始资源（不含保留比例），未知/非材料物品直接报错，避免静默吞掉玩家的东西 */
function foldHaul(
  haul: readonly SettlementHaulEntry[],
  catalog: ItemCatalog,
): { ok: true; wallet: ResourceWallet } | { ok: false; reason: SettlementFailure } {
  const wallet = emptyWallet();
  for (const entry of haul) {
    const definition = catalog[entry.itemId];
    if (definition === undefined) return { ok: false, reason: "unknown-item" };
    if (definition.settlesTo === undefined) return { ok: false, reason: "not-material" };
    const amount = Math.max(0, Math.floor(entry.count)) * definition.settlesTo.amountPerUnit;
    wallet[definition.settlesTo.resource] += Math.max(0, Math.floor(amount));
  }
  return { ok: true, wallet };
}

/**
 * 结算一局。
 * 步骤固定为：幂等检查 → 折算战利品 → 套保留比例 → 叠加固定奖励 → 入账 + 存凭据。
 * 幂等检查放在最前面，是为了让「重复调用」连折算都不做，避免任何副作用。
 */
export function settleRun(
  state: SettlementState,
  request: SettlementRequest,
  options: { catalog: ItemCatalog; rules?: SettlementRules; now?: number },
): SettlementResult {
  const normalized = normalizeSettlementState(state);
  const existing = normalized.receipts[request.runId];
  if (existing !== undefined) {
    return { ok: true, applied: false, state: normalized, receipt: existing };
  }

  const rules = options.rules ?? DEFAULT_SETTLEMENT_RULES;
  const rule = rules[request.outcome];

  const folded = foldHaul(request.haul, options.catalog);
  if (!folded.ok) return { ok: false, reason: folded.reason };

  const raw = addWallet(folded.wallet, request.extra ?? {});

  // 每种资源的保留比例可以不同，所以逐项结算，不能整体乘一个系数
  const granted = emptyWallet();
  const lostTotal = emptyWallet();
  for (const id of RESOURCE_IDS) {
    const amount = raw[id];
    const keep = Math.floor(amount * Math.min(1, Math.max(0, rule.retention[id])));
    granted[id] = keep;
    lostTotal[id] = amount - keep;
  }
  const bonusWallet = walletOf(rule.bonus ?? {});
  for (const id of RESOURCE_IDS) {
    granted[id] += bonusWallet[id];
  }

  const receipt: SettlementReceipt = {
    runId: request.runId,
    outcome: request.outcome,
    granted,
    lost: lostTotal,
    settledAt: options.now ?? 0,
  };

  return {
    ok: true,
    applied: true,
    state: {
      wallet: addWallet(normalized.wallet, granted),
      receipts: { ...normalized.receipts, [request.runId]: receipt },
      // 结算本身也是一笔永久奖励，顺手记一笔，Boss 等额外奖励另用自己的 rewardId
      claims: {
        ...normalized.claims,
        [permanentClaimKey(request.runId, "settlement")]: {
          key: permanentClaimKey(request.runId, "settlement"),
          runId: request.runId,
          rewardId: "settlement",
          label: rule.name,
          granted,
          claimedAt: options.now ?? 0,
        },
      },
    },
    receipt,
  };
}
