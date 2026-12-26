/**
 * 模块二：角色技能树。
 *
 * 规则要点：
 * - 每个角色一棵独立技能树，进度按角色 id 分开存（CharacterProgressBook），互不影响；
 * - 每个角色始终只有 E（小技能）与 Q（大招）两个主动技能，
 *   技能树只能改「已有技能的效果」，不提供新增按键的表达能力；
 * - 支持前置节点、互斥节点（excludes 与 group 两种写法）、技能点消耗。
 */

import type { EffectDescriptor, SkillEffect, SkillRuntimeStats, SkillSlot, SourcedEffect } from "./effect";
import { collectSkillStats } from "./effect";

/**
 * 操作栏固定槽位。
 * 这是「每个角色只有一个小技能 E 和一个大招 Q」在代码里的唯一真相源：
 * 装配层用它校验，任何试图产出第三个槽位的配置都会被 validateCharacterSkillTree 拦下。
 */
export const ACTION_BAR_SLOTS: readonly SkillSlot[] = ["E", "Q"];

/** 角色身上的一个主动技能（只有 E / Q） */
export interface CharacterSkillDefinition {
  slot: SkillSlot;
  id: string;
  name: string;
  description: string;
  /** 基础冷却（秒）；技能树只改倍率，不改这里的基础配置 */
  baseCooldown: number;
}

export interface SkillNodeDefinition {
  id: string;
  name: string;
  description: string;
  /** 消耗技能点 */
  cost: number;
  /** 前置节点：必须全部已解锁 */
  requires: string[];
  /** 显式互斥：解锁了其中任意一个，本节点就不能再解锁 */
  excludes: string[];
  /** 互斥组：同组节点最多只能选一个（和 excludes 二选一或并用都可以） */
  group?: string;
  /**
   * 该节点修饰哪个技能。
   * 设置后，节点内所有 skill 通道效果都会被强制改写到这个槽位，
   * 避免数据里写错槽位导致「加了大招却生效在小技能上」。
   */
  slot?: SkillSlot;
  /** 节点产出的效果 */
  effects: EffectDescriptor[];
}

export interface CharacterSkillTreeDefinition {
  id: string;
  characterId: string;
  name: string;
  /** 角色永远只有这两个主动技能 */
  skills: { E: CharacterSkillDefinition; Q: CharacterSkillDefinition };
  nodes: SkillNodeDefinition[];
  /** 每级给多少技能点 */
  pointsPerLevel: number;
}

/** 单个角色的技能树进度 */
export interface CharacterProgressState {
  characterId: string;
  level: number;
  spentPoints: number;
  /** 已解锁节点 id，按解锁顺序保存（顺序 = 效果结算顺序） */
  unlocked: string[];
}

/** 多角色进度表：key 是角色 id。这是「角色之间互不影响」的唯一依据 */
export type CharacterProgressBook = Record<string, CharacterProgressState>;

export type SkillUnlockFailure =
  | "unknown-node"
  | "already-unlocked"
  | "prerequisite"
  | "exclusive"
  | "not-enough-points";

export type SkillUnlockResult =
  | { ok: true; book: CharacterProgressBook; progress: CharacterProgressState; nodeId: string }
  | { ok: false; reason: SkillUnlockFailure; nodeId: string };

export function createCharacterProgress(tree: CharacterSkillTreeDefinition, level = 1): CharacterProgressState {
  return { characterId: tree.characterId, level: Math.max(1, Math.floor(level)), spentPoints: 0, unlocked: [] };
}

/** 拿到（必要时创建）某角色的进度 */
export function ensureCharacterProgress(
  book: CharacterProgressBook,
  tree: CharacterSkillTreeDefinition,
): CharacterProgressState {
  return book[tree.characterId] ?? createCharacterProgress(tree);
}

export function totalSkillPoints(progress: CharacterProgressState, tree: CharacterSkillTreeDefinition): number {
  return Math.max(0, Math.floor(progress.level * tree.pointsPerLevel));
}

export function availableSkillPoints(progress: CharacterProgressState, tree: CharacterSkillTreeDefinition): number {
  return Math.max(0, totalSkillPoints(progress, tree) - progress.spentPoints);
}

export function findSkillNode(tree: CharacterSkillTreeDefinition, nodeId: string): SkillNodeDefinition | undefined {
  return tree.nodes.find((node) => node.id === nodeId);
}

/**
 * 查找互斥冲突。
 * 两种互斥写法都支持：
 * - 本节点的 excludes 命中已解锁节点；
 * - 已解锁节点与本节点同 group。
 * 两条都查是刻意的：前者适合「明确点名」的少量互斥，后者适合成组的抉择。
 */
export function findExclusiveConflict(
  tree: CharacterSkillTreeDefinition,
  progress: CharacterProgressState,
  nodeId: string,
): string | undefined {
  const node = findSkillNode(tree, nodeId);
  if (node === undefined) return undefined;

  for (const unlockedId of progress.unlocked) {
    if (node.excludes.includes(unlockedId)) return unlockedId;
    const unlockedNode = findSkillNode(tree, unlockedId);
    if (unlockedNode === undefined) continue;
    if (unlockedNode.excludes.includes(nodeId)) return unlockedId;
    if (node.group !== undefined && unlockedNode.group === node.group) return unlockedId;
  }
  return undefined;
}

/** 未满足的前置节点（空数组表示全部满足） */
export function missingPrerequisites(
  tree: CharacterSkillTreeDefinition,
  progress: CharacterProgressState,
  nodeId: string,
): string[] {
  const node = findSkillNode(tree, nodeId);
  if (node === undefined) return [];
  return node.requires.filter((requiredId) => !progress.unlocked.includes(requiredId));
}

/**
 * 解锁一个技能节点。
 * 校验顺序固定：存在 → 重复 → 前置 → 互斥 → 技能点，
 * 保证同一个非法请求永远给出同一个原因。
 */
export function unlockSkillNode(
  book: CharacterProgressBook,
  tree: CharacterSkillTreeDefinition,
  nodeId: string,
): SkillUnlockResult {
  const node = findSkillNode(tree, nodeId);
  if (node === undefined) return { ok: false, reason: "unknown-node", nodeId };

  const progress = ensureCharacterProgress(book, tree);
  if (progress.unlocked.includes(nodeId)) return { ok: false, reason: "already-unlocked", nodeId };
  if (missingPrerequisites(tree, progress, nodeId).length > 0) return { ok: false, reason: "prerequisite", nodeId };
  if (findExclusiveConflict(tree, progress, nodeId) !== undefined) return { ok: false, reason: "exclusive", nodeId };
  if (availableSkillPoints(progress, tree) < node.cost) return { ok: false, reason: "not-enough-points", nodeId };

  const nextProgress: CharacterProgressState = {
    ...progress,
    unlocked: [...progress.unlocked, nodeId],
    spentPoints: progress.spentPoints + node.cost,
  };
  // 写回时只替换这一个角色的条目，其它角色的进度对象原样保留
  const nextBook: CharacterProgressBook = { ...book, [tree.characterId]: nextProgress };
  return { ok: true, book: nextBook, progress: nextProgress, nodeId };
}

/** 提升某角色等级（技能点由等级 × pointsPerLevel 推导） */
export function setCharacterLevel(
  book: CharacterProgressBook,
  tree: CharacterSkillTreeDefinition,
  level: number,
): CharacterProgressBook {
  const progress = ensureCharacterProgress(book, tree);
  return { ...book, [tree.characterId]: { ...progress, level: Math.max(1, Math.floor(level)) } };
}

/**
 * 汇总某角色技能树产出的效果。
 * node.slot 存在时会强制改写 skill 通道的槽位，这是「技能树只能改 E/Q」的兜底。
 */
export function collectCharacterLayeredEffects(
  tree: CharacterSkillTreeDefinition,
  progress: CharacterProgressState,
): SourcedEffect[] {
  const result: SourcedEffect[] = [];
  for (const nodeId of progress.unlocked) {
    const node = findSkillNode(tree, nodeId);
    if (node === undefined) continue;
    node.effects.forEach((effect, index) => {
      const finalEffect =
        node.slot !== undefined && effect.channel === "skill"
          ? { ...(effect as SkillEffect), slot: node.slot }
          : effect;
      result.push({ sourceId: node.id, ordinal: index, effect: finalEffect });
    });
  }
  return result;
}

export function collectCharacterSkillEffects(
  tree: CharacterSkillTreeDefinition,
  progress: CharacterProgressState,
): EffectDescriptor[] {
  return collectCharacterLayeredEffects(tree, progress).map((entry) => entry.effect);
}

/** 结算出角色当前 E / Q 的运行时修正（整合层直接拿去套 Combat Core 的技能状态） */
export function computeSkillRuntime(
  tree: CharacterSkillTreeDefinition,
  progress: CharacterProgressState,
): Record<SkillSlot, SkillRuntimeStats> {
  return collectSkillStats(collectCharacterSkillEffects(tree, progress));
}

/**
 * 校验角色技能树的配置是否合法。
 * 返回问题列表而不是抛异常：内容配置错误应该在加载期一次性报出来。
 */
export function validateCharacterSkillTree(tree: CharacterSkillTreeDefinition): string[] {
  const problems: string[] = [];
  const slots = Object.keys(tree.skills) as string[];
  for (const required of ACTION_BAR_SLOTS) {
    if (tree.skills[required] === undefined) problems.push("missing-skill-" + required);
  }
  for (const slot of slots) {
    // 出现 E / Q 之外的槽位，等于偷偷加了操作键，直接判非法
    if (!ACTION_BAR_SLOTS.includes(slot as SkillSlot)) problems.push("unexpected-slot-" + slot);
  }

  const ids = new Set<string>();
  for (const node of tree.nodes) {
    if (ids.has(node.id)) problems.push("duplicate-node-" + node.id);
    ids.add(node.id);
    if (node.slot !== undefined && !ACTION_BAR_SLOTS.includes(node.slot)) {
      problems.push("node-targets-unknown-slot-" + node.id);
    }
    if (node.cost <= 0) problems.push("node-cost-must-be-positive-" + node.id);
  }

  for (const node of tree.nodes) {
    for (const requiredId of node.requires) {
      if (!ids.has(requiredId)) problems.push("unknown-requirement-" + node.id + ">" + requiredId);
    }
    for (const excludedId of node.excludes) {
      if (excludedId === node.id) problems.push("self-exclusive-" + node.id);
      if (!ids.has(excludedId)) problems.push("unknown-exclusion-" + node.id + ">" + excludedId);
    }
  }
  return problems;
}

/** 操作栏的一格：整合层直接拿它去建 E / Q 按钮 */
export interface ActionBarEntry {
  slot: SkillSlot;
  skillId: string;
  name: string;
  description: string;
  baseCooldown: number;
  /** 套用技能树与遗物修正后的实际冷却 */
  cooldown: number;
  runtime: SkillRuntimeStats;
}

/**
 * 生成操作栏。
 * 返回值长度恒为 2 且顺序恒为 E → Q：这是本模块对「不许出现第三个主动技能」的运行时保证，
 * 上层不需要也不应该再自己拼操作栏。
 */
export function actionBarFor(
  tree: CharacterSkillTreeDefinition,
  progress: CharacterProgressState,
  extraEffects: readonly EffectDescriptor[] = [],
): ActionBarEntry[] {
  const characterEffects = collectCharacterSkillEffects(tree, progress);
  const merged = [...characterEffects, ...extraEffects];
  return ACTION_BAR_SLOTS.map((slot) => {
    const skill = tree.skills[slot];
    const runtime = collectSkillStats(merged)[slot];
    return {
      slot,
      skillId: skill.id,
      name: skill.name,
      description: skill.description,
      baseCooldown: skill.baseCooldown,
      cooldown: skill.baseCooldown * runtime.cooldownMultiplier,
      runtime,
    };
  });
}

/** 结算出技能的实际冷却，便于 UI 展示「技能树带来了多少收益」 */
export function skillCooldown(
  tree: CharacterSkillTreeDefinition,
  progress: CharacterProgressState,
  slot: SkillSlot,
): number {
  const base = tree.skills[slot].baseCooldown;
  return base * computeSkillRuntime(tree, progress)[slot].cooldownMultiplier;
}
