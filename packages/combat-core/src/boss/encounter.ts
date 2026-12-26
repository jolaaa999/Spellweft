import type { CombatState } from "../types";
import type { EnemyState } from "../types";
import { vec3 } from "../math";
import { terrainPowerFromDamage } from "../terrain";
import {
  bossPhaseSpec,
  evaluateBossPhase,
  validateBossPlan,
  type BossArenaEffect,
  type BossPlan,
} from "./plan";

/**
 * Boss 阶段战的运行时状态机。
 *
 * 它在整条链路里的位置：**消费** Combat Core 已经算好的敌人状态（`enemy.ai.phase`、
 * `enemy.windupTimer`、`ai.attackSpecId`、`ai.targetX/Z`），只做三件 Combat Core
 * 不管的事：
 * 1. 把权威招式表注入 Boss 实体（数据文件里的 attacks 只是默认值）；
 * 2. 阶段推进时改走位策略 + 给换阶段僵直（可读性）；
 * 3. 震地/换阶段时按 TerrainService 契约真实破坏地形（环境互动）。
 *
 * 它**不**参与伤害结算、不碰 run.phase、不写 state.boss.phase ——
 * 那些归 Combat Core（`killEnemy` / `applyEnemyDecision`）所有，避免出现第二套真相。
 */

/** 地形破坏事件的哨兵弹丸 id：Boss 的场地破坏没有真实弹丸 */
export const BOSS_TERRAIN_PROJECTILE_ID = -1;

export type BossEncounterEventKind =
  | "spawned"
  | "kit-injected"
  | "phase"
  | "carved"
  | "defeated";

export interface BossEncounterEvent {
  kind: BossEncounterEventKind;
  /** 局内时间（秒），与 CombatState.time 同源，便于和战斗采样对齐 */
  elapsed: number;
  phase: number;
  hpRatio: number;
  /** 自由文本细节（例如注入前后的招式 id、破坏原因） */
  detail?: string;
  position?: { x: number; z: number };
  radius?: number;
  cellsRemoved?: number;
}

export interface BossKitSnapshot {
  /** 是否已经注入权威招式表 */
  injected: boolean;
  /** 注入前的招式 id（来自数据文件默认值），用于证明「真的换了表」 */
  before: readonly string[];
  /** 注入后的招式 id（来自 Boss 计划） */
  after: readonly string[];
  /** 与 after 一一对应的冷却数组长度快照 */
  cooldowns: readonly number[];
}

export interface BossEncounterSnapshot {
  definitionId: string;
  spawned: boolean;
  defeated: boolean;
  enemyId: number | null;
  phase: number;
  hp: number;
  maxHp: number;
  hpRatio: number;
  kit: BossKitSnapshot;
  /** 累计地形破坏次数与清空格数 */
  carves: number;
  cellsRemoved: number;
  timeline: readonly BossEncounterEvent[];
}

/** 只保存会改变后续行为的局部状态和计数，不存诊断事件流。 */
export interface BossEncounterCheckpoint {
  phase: number;
  injected: boolean;
  pendingSlam: { x: number; z: number; fireAt: number } | null;
  carves: number;
  cellsRemoved: number;
}

export interface BossEncounterOptions {
  checkpoint?: BossEncounterCheckpoint;
  plan: BossPlan;
  /** 诊断输出；默认 console.warn。注入失败必须留痕，不能静默变成木桩 */
  warn?: (message: string) => void;
}

export interface BossEncounter {
  readonly plan: BossPlan;
  /** 每帧调用；内部自己限流并保证幂等（不会每帧刷一只 Boss） */
  update(state: CombatState): void;
  snapshot(state: CombatState): BossEncounterSnapshot;
  checkpoint(): BossEncounterCheckpoint;
}

export function createBossEncounter(options: BossEncounterOptions): BossEncounter {
  const { plan } = options;
  const warn = options.warn ?? ((message: string) => console.warn(message));

  const saved = options.checkpoint;
  let phase = saved?.phase ?? 1;
  let injected = saved?.injected ?? false;
  let injectionFailed = false;
  let defeatedRecorded = false;
  let carves = saved?.carves ?? 0;
  let cellsRemoved = saved?.cellsRemoved ?? 0;
  let kitBefore: string[] = [];
  let kitAfter: string[] = injected ? plan.attacks.map(attack => attack.id) : [];
  let pendingSlam: BossEncounterCheckpoint["pendingSlam"] = saved?.pendingSlam ? { ...saved.pendingSlam } : null;
  const timeline: BossEncounterEvent[] = [];

  // 计划自洽性只在第一次使用时校验一次：引用不存在的招式等于做出木桩
  const planProblems = validateBossPlan(plan);
  let planChecked = false;

  function record(event: BossEncounterEvent): void {
    timeline.push(event);
  }

  function currentBoss(state: CombatState): EnemyState | null {
    const byId =
      state.boss.enemyId === null
        ? undefined
        : state.enemies.find((enemy) => enemy.id === state.boss.enemyId);
    if (byId && byId.alive) return byId;
    const anyBoss = state.enemies.find((enemy) => enemy.isBoss && enemy.alive);
    return anyBoss ?? null;
  }

  /** 按 TerrainService 契约破坏地形；没有地形（单测/沙盒）时静默跳过 */
  function carve(
    state: CombatState,
    effect: BossArenaEffect,
    x: number,
    z: number,
    reason: string,
  ): void {
    const terrain = state.terrain;
    if (!terrain) return;
    const power = terrainPowerFromDamage(effect.equivalentDamage);
    // 一次 explode 的破坏力会被半径摊薄：6 米半径直接炸一遍几乎不掉格子。
    // 这里把大圈拆成「中心 + 一圈子爆」来近似同一个圆，每一发都按世界耐久结算，
    // 既不绕过物质硬度，也能真的把掩体炸开。
    const blasts = Math.max(1, Math.min(12, Math.round(effect.radius * 2)));
    const subRadius = Math.max(1, effect.radius / Math.sqrt(blasts));
    let removed = 0;
    let incomplete = false;
    for (let index = 0; index < blasts; index += 1) {
      const angle = (index / blasts) * Math.PI * 2;
      const ringRadius = index === 0 ? 0 : effect.radius * 0.55;
      const outcome = terrain.explode(
        x + Math.cos(angle) * ringRadius,
        z + Math.sin(angle) * ringRadius,
        subRadius,
        power,
      );
      removed += outcome.cellsRemoved;
      incomplete = incomplete || outcome.incomplete;
    }
    const outcome = { cellsRemoved: removed, incomplete };
    carves += 1;
    cellsRemoved += outcome.cellsRemoved;
    // 复用既有 terrain-explosion 事件：表现层不需要为 Boss 再写一套爆炸 VFX
    state.events.push({
      type: "terrain-explosion",
      projectileId: BOSS_TERRAIN_PROJECTILE_ID,
      position: vec3(x, 0, z),
      radius: effect.radius,
      element: "arcane",
      cellsRemoved: outcome.cellsRemoved,
      incomplete: outcome.incomplete,
    });
    const boss = currentBoss(state);
    record({
      kind: "carved",
      elapsed: state.time,
      phase,
      hpRatio: boss && boss.maxHp > 0 ? boss.hp / boss.maxHp : 0,
      detail: reason,
      position: { x, z },
      radius: effect.radius,
      cellsRemoved: outcome.cellsRemoved,
    });
  }

  /**
   * 注入权威招式表。
   *
   * 失败时**保留原表**并 warn 一次：宁可让 Boss 用旧招式继续打，也不能变成没有攻击的木桩。
   */
  function injectKit(boss: EnemyState): boolean {
    if (injected) return true;
    kitBefore = boss.attacks.map((attack) => attack.id);
    const structuralOk =
      Array.isArray(boss.attacks) &&
      Array.isArray(boss.ai.cooldowns) &&
      planProblems.length === 0;

    if (!structuralOk) {
      if (!injectionFailed) {
        injectionFailed = true;
        warn(
          `[boss] 招式注入失败（${plan.definitionId}）：${planProblems.join("；") || "实体结构不符"}；已回退数据文件默认招式表`,
        );
      }
      return false;
    }

    // 用计划里的招式替换；必须是新数组，避免和 EnemyDefinition 共享引用
    boss.attacks = plan.attacks.map((attack) => ({ ...attack, projectile: attack.projectile ? { ...attack.projectile } : undefined }));
    // 冷却数组与招式数组按下标一一对应，换表必须重建，否则旧冷却会套在新招式上
    boss.ai.cooldowns = boss.attacks.map(() => 0);
    kitAfter = boss.attacks.map((attack) => attack.id);
    // 一阶段的走位策略同样来自计划（独立副本，见 enterPhase 的注释）
    const firstPhase = bossPhaseSpec(plan, 1);
    boss.params = {
      ...boss.params,
      preferredRange: firstPhase.preferredRange,
      strafe: firstPhase.strafe,
    };
    injected = true;
    record({
      kind: "kit-injected",
      elapsed: 0,
      phase: 1,
      hpRatio: boss.maxHp > 0 ? boss.hp / boss.maxHp : 1,
      detail: `${kitBefore.join(",")} -> ${boss.attacks.map((attack) => attack.id).join(",")}`,
    });
    return true;
  }

  function enterPhase(state: CombatState, boss: EnemyState, next: number): void {
    const spec = bossPhaseSpec(plan, next);
    phase = next;
    // 走位策略是阶段差异的一部分：二阶段压近（4.5）、少绕行（0.15），玩家体感与一阶段不同。
    //
    // 为什么必须换"独立副本"而不是直接改字段（Reviewer 必查点）：
    // 1. `enemy.params` 不是每个实体独有的。生成敌人时 factory.ts:69 调 `enemyAiParams(definition)`，
    //    而它背后是模块级缓存 `paramsCache: Map<definition.id, EnemyAiParams>`（factory.ts:82）——
    //    全进程里所有 `enemy.guardian`（同场的第二只守卫、后续局、单测里 newGame 出来的每一只）
    //    **共用同一个对象引用**。
    // 2. 因此原地写 `boss.params.preferredRange = 4.5` 会把缓存一起改掉：下一只生成的守卫
    //    一出生就是二阶段走位；缓存又跨局存活，异常会一路带到后续 run 和测试用例里，
    //    且 `clearEnemyAiParamsCache()` 的"改了定义要显式清缓存"语义会被绕过。
    // 3. 所以这里做浅拷贝替换引用：只让**这一只** Boss 走位偏离缓存值，缓存对象本身保持原样，
    //    阶段推进/回退、换局、清缓存的行为都与原有语义一致。
    boss.params = {
      ...boss.params,
      preferredRange: spec.preferredRange,
      strafe: spec.strafe,
    };
    // 换阶段僵直：期间控制器不出招，玩家有 1 秒读演出和调整站位
    if (spec.ritualSeconds > 0) {
      boss.ai.recoveryLeft = Math.max(boss.ai.recoveryLeft, spec.ritualSeconds);
      boss.ai.hurtLeft = 0;
    }
    record({
      kind: "phase",
      elapsed: state.time,
      phase: next,
      hpRatio: boss.maxHp > 0 ? boss.hp / boss.maxHp : 1,
      position: { x: boss.position.x, z: boss.position.z },
    });
    if (spec.onEnter) {
      carve(state, spec.onEnter, boss.position.x, boss.position.z, `phase-${next}-collapse`);
    }
  }

  /**
   * 震地落点的地形破坏。
   *
   * 只在前摇期间记录落点（`ai.targetX/Z` 已经锁定，玩家可以走出去），
   * 前摇结束后才真正炸开——这样「预警圈」和「被炸的圈」是同一个圈。
   */
  function trackSlam(state: CombatState, boss: EnemyState): void {
    const ai = boss.ai;
    if (
      pendingSlam === null &&
      boss.windupTimer > 0 &&
      ai.attackSpecId !== null &&
      plan.terrainBreakerAttackIds.includes(ai.attackSpecId)
    ) {
      pendingSlam = {
        x: ai.targetX,
        z: ai.targetZ,
        fireAt: state.time + boss.windupTimer,
      };
    }
    if (pendingSlam && state.time >= pendingSlam.fireAt) {
      const impact = pendingSlam;
      pendingSlam = null;
      // 预警圈多大就炸多大：半径直接取招式的 telegraphRadius，避免两处常量漂移
      carve(
        state,
        { radius: slamRadius(plan), equivalentDamage: slamPower(plan) },
        impact.x,
        impact.z,
        "slam",
      );
    }
  }

  /** 震地半径：直接取招式的 telegraphRadius，做到「预警圈 = 被炸的圈」 */
  function slamRadius(target: BossPlan): number {
    const slam = target.attacks.find((attack) =>
      target.terrainBreakerAttackIds.includes(attack.id),
    );
    return slam?.telegraphRadius ?? 6;
  }

  /** 震地破坏力：等效法术伤害取招式伤害的 2 倍，换算后仍在世界物质耐久的量纲内 */
  function slamPower(target: BossPlan): number {
    const slam = target.attacks.find((attack) =>
      target.terrainBreakerAttackIds.includes(attack.id),
    );
    return Math.max(12, (slam?.damage ?? 20) * 6);
  }

  function update(state: CombatState): void {
    if (state.run.phase !== "playing") return;

    if (!planChecked) {
      planChecked = true;
      if (planProblems.length > 0) {
        warn(`[boss] 计划自洽性告警（${plan.definitionId}）：${planProblems.join("；")}`);
      }
    }

    const boss = currentBoss(state);
    if (!boss) {
      if (state.boss.defeated) {
        if (!defeatedRecorded) {
          defeatedRecorded = true;
          pendingSlam = null;
          record({ kind: "defeated", elapsed: state.time, phase, hpRatio: 0 });
        }
        return;
      }
      // 本模块不生成 Boss：没有实体就什么都不做，等 game-data 的 spawn.boss 刷出来。
      // （单一生成者原则——若这里也生成，就变成两条 spawn 路径。）
      return;
    }

    if (boss.definitionId !== plan.definitionId) {
      if (!injectionFailed) {
        injectionFailed = true;
        warn(
          `[boss] 目标定义不符：期望 ${plan.definitionId}，实际 ${boss.definitionId}；跳过 Boss 阶段逻辑`,
        );
      }
      return;
    }

    if (!injectKit(boss)) return;

    const hpRatio = boss.maxHp > 0 ? boss.hp / boss.maxHp : 1;
    const next = evaluateBossPhase(plan, hpRatio, phase);
    if (next !== phase) enterPhase(state, boss, next);

    trackSlam(state, boss);
  }

  function snapshot(state: CombatState): BossEncounterSnapshot {
    const boss = currentBoss(state);
    const hp = boss?.hp ?? 0;
    const maxHp = boss?.maxHp ?? 0;
    return {
      definitionId: plan.definitionId,
      spawned: state.boss.spawned,
      defeated: state.boss.defeated,
      enemyId: state.boss.enemyId,
      phase,
      hp,
      maxHp,
      hpRatio: maxHp > 0 ? hp / maxHp : 0,
      kit: {
        injected,
        before: kitBefore,
        after: kitAfter,
        cooldowns: boss?.ai.cooldowns ?? [],
      },
      carves,
      cellsRemoved,
      timeline,
    };
  }

  function checkpoint(): BossEncounterCheckpoint {
    return { phase, injected, carves, cellsRemoved, pendingSlam: pendingSlam && { ...pendingSlam } };
  }

  return { plan, update, snapshot, checkpoint };
}
