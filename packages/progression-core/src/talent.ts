/**
 * 模块一：全局天赋（所有角色共享的永久天赋）。
 *
 * 关键设计：
 * - 天赋状态是「账号级」的单一份数据（TalentState），不挂在角色上；
 * - 三条分支：生存 / 魔法 / 探索，分支只是分类，节点靠 requires 串成 DAG；
 * - 每个节点有等级上限（maxRank）、每级消耗、前置节点、账号等级门槛；
 * - 所有写操作返回新状态，不修改入参——这样 Save Core 只需要存快照。
 */

import type { EffectDescriptor, SourcedEffect } from "./effect";

export type TalentBranchId = "survival" | "magic" | "exploration";

export interface TalentBranchDefinition {
  id: TalentBranchId;
  name: string;
  description: string;
}

/** 前置条件：某个节点至少点到 rank 级 */
export interface TalentRequirement {
  nodeId: string;
  rank: number;
}

export interface TalentNodeDefinition {
  id: string;
  branch: TalentBranchId;
  name: string;
  description: string;
  /** 等级上限：该节点最多点几级 */
  maxRank: number;
  /** 每点一级消耗的天赋点 */
  costPerRank: number;
  /** 解锁所需的账号等级 */
  requiresLevel: number;
  /** 前置节点（DAG，可多个） */
  requires: TalentRequirement[];
  /** 每一级都会再叠一份的效果 */
  effects: EffectDescriptor[];
  /** 分支内展示顺序 */
  order: number;
}

export interface TalentTreeDefinition {
  id: string;
  name: string;
  branches: TalentBranchDefinition[];
  nodes: TalentNodeDefinition[];
}

/** 账号级天赋状态（所有角色共享这一份） */
export interface TalentState {
  /** 账号等级：决定总天赋点 */
  level: number;
  /** 节点 id → 已点等级 */
  ranks: Record<string, number>;
  /** 已消耗天赋点；单独记账，避免每次都全表重算 */
  spent: number;
  /** 重置加点的次数，仅统计用 */
  respecCount: number;
}

export type TalentFailure =
  | "unknown-node"
  | "max-rank"
  | "not-enough-points"
  | "prerequisite"
  | "level-requirement";

export type TalentAllocateResult =
  | { ok: true; state: TalentState; nodeId: string; rank: number; spentPoints: number }
  | { ok: false; reason: TalentFailure; nodeId: string };

export type TalentRespecResult = {
  state: TalentState;
  /** 退回的天赋点 */
  refunded: number;
};

/** 每级账号等级给 1 点天赋点；1 级就有 1 点，让首局也能点出差异 */
export function totalTalentPoints(level: number): number {
  return Math.max(0, Math.floor(level));
}

export function createTalentState(level = 1): TalentState {
  return { level: Math.max(1, Math.floor(level)), ranks: {}, spent: 0, respecCount: 0 };
}

/** 当前可用天赋点 = 等级给的点 - 已花掉的点 */
export function availableTalentPoints(state: TalentState): number {
  return Math.max(0, totalTalentPoints(state.level) - state.spent);
}

/** 某个节点已点等级 */
export function talentRank(state: TalentState, nodeId: string): number {
  return state.ranks[nodeId] ?? 0;
}

/** 前置条件是否全部满足 */
export function meetsTalentRequirements(state: TalentState, node: TalentNodeDefinition): boolean {
  return node.requires.every((requirement) => talentRank(state, requirement.nodeId) >= requirement.rank);
}

/** 某个分支上已经花掉多少点（UI 展示用） */
export function branchSpentPoints(tree: TalentTreeDefinition, state: TalentState): Record<TalentBranchId, number> {
  const result: Record<TalentBranchId, number> = { survival: 0, magic: 0, exploration: 0 };
  for (const node of tree.nodes) {
    const rank = talentRank(state, node.id);
    if (rank <= 0) continue;
    result[node.branch] += rank * node.costPerRank;
  }
  return result;
}

export function findTalentNode(tree: TalentTreeDefinition, nodeId: string): TalentNodeDefinition | undefined {
  return tree.nodes.find((node) => node.id === nodeId);
}

/**
 * 点一级天赋。
 * 校验顺序刻意固定为：节点存在 → 等级上限 → 账号等级 → 前置 → 点数，
 * 这样同一个非法请求永远返回同一个原因，前端提示稳定、测试也好断言。
 */
export function allocateTalent(state: TalentState, tree: TalentTreeDefinition, nodeId: string): TalentAllocateResult {
  const node = findTalentNode(tree, nodeId);
  if (node === undefined) return { ok: false, reason: "unknown-node", nodeId };

  const current = talentRank(state, nodeId);
  if (current >= node.maxRank) return { ok: false, reason: "max-rank", nodeId };
  if (state.level < node.requiresLevel) return { ok: false, reason: "level-requirement", nodeId };
  if (!meetsTalentRequirements(state, node)) return { ok: false, reason: "prerequisite", nodeId };
  if (availableTalentPoints(state) < node.costPerRank) return { ok: false, reason: "not-enough-points", nodeId };

  const next: TalentState = {
    ...state,
    ranks: { ...state.ranks, [nodeId]: current + 1 },
    spent: state.spent + node.costPerRank,
  };
  return { ok: true, state: next, nodeId, rank: current + 1, spentPoints: next.spent };
}

/** 提升账号等级并发放对应的天赋点（这里只调等级，可用点数由 totalTalentPoints 推导） */
export function setAccountLevel(state: TalentState, level: number): TalentState {
  return { ...state, level: Math.max(1, Math.floor(level)) };
}

/**
 * 重置加点：清空全部等级，点数全额退回。
 * 之所以「全额退回 + 重新推导可用点」而不是记录负数，
 * 是因为 spent 是唯一真相源，重置就不可能残留脏数据。
 */
export function respecTalents(state: TalentState): TalentRespecResult {
  const refunded = state.spent;
  return {
    state: { level: state.level, ranks: {}, spent: 0, respecCount: state.respecCount + 1 },
    refunded,
  };
}

/**
 * 汇总天赋产出的全部效果。
 * 每一级都重复一份节点效果，所以 maxRank=5 的 "+8 最大生命" 会产出 5 条 add 效果，
 * 交给 resolveStats 去累加——规则层不需要知道「等级」这个概念。
 */
export function collectTalentLayeredEffects(tree: TalentTreeDefinition, state: TalentState): SourcedEffect[] {
  const result: SourcedEffect[] = [];
  for (const node of tree.nodes) {
    const rank = talentRank(state, node.id);
    for (let level = 0; level < rank; level += 1) {
      node.effects.forEach((effect, index) => {
        // ordinal 把「第几级 × 节点内第几条」编码进序号，保证同节点内顺序稳定
        result.push({ sourceId: node.id, ordinal: level * node.effects.length + index, effect });
      });
    }
  }
  return result;
}

export function collectTalentEffects(tree: TalentTreeDefinition, state: TalentState): EffectDescriptor[] {
  return collectTalentLayeredEffects(tree, state).map((entry) => entry.effect);
}
