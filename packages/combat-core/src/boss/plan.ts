import type { EnemyAttackSpec } from "../ai/types";

/**
 * Boss 阶段战的纯数据契约（不依赖任何运行时对象，方便单测与审计）。
 *
 * 设计约束：
 * - 阶段只进不退：血量比例回落（例如玩家读档或回血）不允许把 Boss 打回上一阶段，
 *   否则阶段演出、地形破坏与招式解锁都会重复触发。
 * - 阶段差异必须落在**可观测行为**上：招式集合、走位策略、换阶段僵直、场地效果；
 *   只改颜色/名字不算阶段。
 */

/** 场地效果：真的挖掉一块地形（必须走 TerrainService，不允许直接改地图数据） */
export interface BossArenaEffect {
  /** 破坏半径（世界单位）；与预警圈半径保持一致，玩家看到的圈就是会被炸掉的圈 */
  radius: number;
  /**
   * 等效法术伤害。经 `terrainPowerFromDamage` 换算成耐久破坏力，
   * 这样 Boss 的破坏力与世界物质耐久是同一量纲，不会出现「无视硬度」的魔法挖掘。
   */
  equivalentDamage: number;
}

export interface BossPhaseSpec {
  /** 阶段号，从 1 开始 */
  phase: number;
  /** HP 比例 <= 该值时进入本阶段（阶段 1 通常写 1） */
  enterAtHpRatio: number;
  /**
   * 换阶段僵直（秒）：期间 AI 不出招。
   * 这既是演出窗口，也是玩家的安全窗口——没有它，换阶段等于白送一次连招。
   */
  ritualSeconds: number;
  /** 本阶段希望保持的交战距离（写入 enemy.ai.preferredRange，控制器每帧读） */
  preferredRange: number;
  /** 本阶段横向绕行强度（写入 enemy.ai.strafe） */
  strafe: number;
  /** 本阶段开放的招式 id；必须是 plan.attacks 里存在的招式 */
  attackIds: readonly string[];
  /** 进入本阶段时的场地演出（可选）：例如二阶段把掩体炸开，战斗空间随之改变 */
  onEnter?: BossArenaEffect;
}

export interface BossPlan {
  /** 必须是某个 EnemyDefinition.id，用于校验注入目标 */
  definitionId: string;
  /**
   * 权威招式表：运行时注入到 Boss 实体，数据文件里的 `attacks` 只是默认值。
   *
   * 注意本计划**不负责生成 Boss**：生成者只有 combat-core 的刷怪器
   * （配置在 `game-data/src/spawn.ts` 的 `spawn.boss`，150 秒进场）。
   * 这里只接管「已经出现的 Boss」的招式、阶段与地形互动，保证全场只有一个生成者。
   */
  attacks: readonly EnemyAttackSpec[];
  phases: readonly BossPhaseSpec[];
  /** 这些招式落地的瞬间会炸开地形，落点取预警圈圆心 */
  terrainBreakerAttackIds: readonly string[];
}

/** 取当前阶段定义；找不到时回退到第一阶段，保证永远不会出现「无阶段可用」 */
export function bossPhaseSpec(plan: BossPlan, phase: number): BossPhaseSpec {
  const exact = plan.phases.find((spec) => spec.phase === phase);
  if (exact) return exact;
  const first = plan.phases[0];
  if (!first) throw new Error(`Boss 计划 ${plan.definitionId} 没有任何阶段定义`);
  return first;
}

/**
 * 根据血量比例推导目标阶段。
 *
 * 只向前推进：`currentPhase` 是下限，保证阶段演出与地形破坏都只发生一次。
 */
export function evaluateBossPhase(
  plan: BossPlan,
  hpRatio: number,
  currentPhase: number,
): number {
  let target = currentPhase;
  for (const spec of plan.phases) {
    if (spec.phase <= target) continue;
    if (hpRatio <= spec.enterAtHpRatio) target = spec.phase;
  }
  return target;
}

/** 某阶段实际可用的招式（按 plan.attacks 顺序，用于审计与测试断言） */
export function attacksOfPhase(plan: BossPlan, phase: number): EnemyAttackSpec[] {
  const spec = bossPhaseSpec(plan, phase);
  const allowed = new Set(spec.attackIds);
  return plan.attacks.filter((attack) => allowed.has(attack.id));
}

/** 校验计划自洽：阶段引用的招式必须存在，否则注入会得到一只「没有招式」的木桩 */
export function validateBossPlan(plan: BossPlan): string[] {
  const problems: string[] = [];
  const known = new Set(plan.attacks.map((attack) => attack.id));
  for (const spec of plan.phases) {
    if (spec.attackIds.length === 0) problems.push(`阶段 ${spec.phase} 没有任何招式`);
    for (const id of spec.attackIds) {
      if (!known.has(id)) problems.push(`阶段 ${spec.phase} 引用了不存在的招式 ${id}`);
    }
  }
  for (const id of plan.terrainBreakerAttackIds) {
    if (!known.has(id)) problems.push(`地形破坏招式 ${id} 不在招式表里`);
  }
  return problems;
}
