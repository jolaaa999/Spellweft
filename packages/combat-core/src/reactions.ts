/**
 * 元素互动规则（纯函数）：给定「命中元素 + 目标当前状态」，算出这次命中应该发生什么。
 *
 * 设计边界（很重要，别在这里加第二条伤害通路）：
 * - 本模块**不扣血、不杀敌、不发事件**，只返回一份「反应计划」；
 *   真正结算统一走 combat.ts 里那份唯一的伤害结算路径。
 * - 反应伤害一律视为**非元素伤害**，因此不会再次触发任何反应 →
 *   结构上杜绝「蒸汽触发蒸汽」的无限递归爆炸。
 * - 每步反应次数受 MAX_REACTIONS_PER_STEP 限制，单次反应目标数与伤害都有上限。
 * - 所有半径/伤害都是世界单位与线性缩放，和现有 explosion 标定一致。
 */
import type { ElementId } from "@spellweft/spell-core";
import type { Vec3 } from "./math";
import type { EnemyState } from "./types";
import { type EnemyStatus } from "./statusEffects";

export type ReactionKind = "steam-burst" | "conductive-chain" | "thermal-shock";

export interface ReactionTarget {
  enemy: EnemyState;
  amount: number;
}

export interface ReactionPlan {
  kind: ReactionKind;
  /** 反应中心（用于特效与范围判定） */
  position: Vec3;
  /** 影响半径，0 表示只打单体 */
  radius: number;
  targets: ReactionTarget[];
  /** 反应后要清掉的状态：蒸汽同时清掉水与火，导电只清玩家造成的潮湿 */
  clearsWet: boolean;
  clearsBurn: boolean;
}

/** 蒸汽爆发：水火相激，范围伤害 + 清掉两端状态 */
export const STEAM_RADIUS = 2.4;
export const STEAM_DAMAGE_RATIO = 0.8;
export const MAX_STEAM_DAMAGE = 60;

/** 导电连锁：潮湿目标被雷击后向附近敌人传导 */
export const CHAIN_RADIUS = 4.5;
export const CHAIN_MAX_TARGETS = 3;
export const CHAIN_DAMAGE_RATIO = 0.5;
export const MAX_CHAIN_DAMAGE = 45;

/** 温差冲击：冰打燃烧目标（淬火），单体高伤并清掉燃烧 */
export const THERMAL_DAMAGE_RATIO = 0.6;
export const MAX_THERMAL_DAMAGE = 50;

function horizontalDistance(a: Vec3, b: Vec3): number {
  return Math.hypot(a.x - b.x, a.z - b.z);
}

function scaleDamage(incoming: number, ratio: number, cap: number): number {
  // 命中伤害本身可能是 0（纯修正器不会直接命中），此时反应也不该凭空产生高伤
  return Math.min(cap, Math.max(0, incoming) * ratio);
}

/**
 * 判断这次命中是否构成元素反应；不构成则返回 null，由调用方走普通的状态施加。
 *
 * 触发条件（明确、可测）：
 * - 蒸汽爆发 = 火 命中 **潮湿** 目标
 * - 导电连锁 = 雷 命中 **潮湿** 目标
 * - 温差冲击 = 冰 命中 **燃烧** 目标
 * 其余组合（含毒、奥术）本轮不产生反应，避免凭空编造规则。
 */
export function resolveElementReaction(
  enemies: readonly EnemyState[],
  target: EnemyState,
  element: ElementId,
  incomingDamage: number,
  status: EnemyStatus,
): ReactionPlan | null {
  // 冷却期内只允许施加状态，不允许再次结算反应
  if (status.reactionCooldown > 0) return null;

  if (element === "fire" && status.wetSeconds > 0) {
    const amount = scaleDamage(incomingDamage, STEAM_DAMAGE_RATIO, MAX_STEAM_DAMAGE);
    const targets: ReactionTarget[] = [];
    for (const enemy of enemies) {
      if (!enemy.alive) continue;
      if (horizontalDistance(enemy.position, target.position) > STEAM_RADIUS + enemy.radius) continue;
      // 中心目标吃全额，其他目标按到中心的距离线性衰减
      const falloff =
        enemy === target
          ? 1
          : Math.max(0, 1 - horizontalDistance(enemy.position, target.position) / STEAM_RADIUS);
      const scaled = amount * falloff;
      if (scaled <= 0.01) continue;
      targets.push({ enemy, amount: scaled });
    }
    if (targets.length === 0) return null;
    return {
      kind: "steam-burst",
      position: { ...target.position },
      radius: STEAM_RADIUS,
      targets,
      clearsWet: true,
      clearsBurn: true,
    };
  }

  if (element === "lightning" && status.wetSeconds > 0) {
    const amount = scaleDamage(incomingDamage, CHAIN_DAMAGE_RATIO, MAX_CHAIN_DAMAGE);
    const candidates = enemies
      .filter((enemy) => enemy.alive && enemy !== target)
      .filter((enemy) => horizontalDistance(enemy.position, target.position) <= CHAIN_RADIUS)
      .sort((a, b) => horizontalDistance(a.position, target.position) - horizontalDistance(b.position, target.position))
      .slice(0, CHAIN_MAX_TARGETS);
    if (candidates.length === 0) return null;
    return {
      kind: "conductive-chain",
      position: { ...target.position },
      radius: CHAIN_RADIUS,
      targets: candidates.map((enemy) => ({ enemy, amount })),
      clearsWet: true,
      clearsBurn: false,
    };
  }

  if (element === "ice" && status.burnSeconds > 0) {
    const amount = scaleDamage(incomingDamage, THERMAL_DAMAGE_RATIO, MAX_THERMAL_DAMAGE);
    if (amount <= 0.01) return null;
    return {
      kind: "thermal-shock",
      position: { ...target.position },
      radius: 0,
      targets: [{ enemy: target, amount }],
      clearsWet: false,
      clearsBurn: true,
    };
  }

  return null;
}
