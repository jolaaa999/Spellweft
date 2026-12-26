import type { EnemyState } from "../types";
import type {
  EnemyAiParams,
  EnemyAiState,
  EnemyAttackSpec,
  EnemyBehaviorState,
  EnemyContext,
  EnemyDecision,
} from "./types";
import { planSteer, tickSteerMemory } from "./steering";

/**
 * 敌人行为状态机（任务书 §5）。
 *
 * 这一层负责「时间」和「意图」，不负责结算：
 * - 前摇/后摇/硬直/冷却全部在这里按固定 dt 推进；
 * - 每一步返回一个 EnemyDecision，Combat Core 拿它去解算位移、生成投射物、结算伤害。
 *
 * 三条硬约束（每一条都有对应单测）：
 * 1. 前摇一旦开始就必须走完（不因距离变化取消），否则预警会变成噪音；
 * 2. 冷却只能由「真的出手」重置，任何分支都不能绕过它；
 * 3. 死亡/受击的敌人不会执行攻击，也不会留下还在跑的计时器。
 */

/** 进入某个行为状态：只有真的换了状态才重置计时，避免每步都清零 */
function enter(ai: EnemyAiState, behavior: EnemyBehaviorState): void {
  if (ai.behavior === behavior) return;
  ai.behavior = behavior;
  ai.stateTime = 0;
}

function blankDecision(): EnemyDecision {
  return {
    behavior: "idle",
    moveX: 0,
    moveZ: 0,
    speedScale: 0,
    faceX: 0,
    faceZ: 0,
    startAttack: null,
    fireAttack: null,
    phaseChanged: 0,
  };
}

/**
 * 把每招的独立冷却汇总到旧字段 attackTimer。
 *
 * 这个字段在本轮之后已经没有任何读取方（web/HUD 都不再读），但它是 EnemyState 的
 * 公开字段，其他模块/调试工具可能按旧契约读它，所以保留并维持一个合理值
 * （当前所有冷却里的最小值 = 「下一次最早能出手还要多久」）。
 */
function syncAttackTimer(enemy: EnemyState): void {
  let min = Number.POSITIVE_INFINITY;
  for (const cooldown of enemy.ai.cooldowns) {
    if (cooldown < min) min = cooldown;
  }
  enemy.attackTimer = Number.isFinite(min) ? min : 0;
}

/** 当前是否处于狂暴/二阶段节奏 */
function cooldownScaleOf(enemy: EnemyState, params: EnemyAiParams): number {
  if (params.enrageAt >= 1) return 1;
  const ratio = enemy.maxHp > 0 ? enemy.hp / enemy.maxHp : 1;
  return ratio <= params.enrageAt ? params.enrageCooldownScale : 1;
}

/**
 * 选一招可用的攻击。
 *
 * 规则（全部确定性，不使用随机）：
 * - 冷却好了、距离在带内、阶段解锁、有视线才可用；
 * - 多招同时可用时按 comboStep 轮转，于是「普攻/范围」会交替出现，
 *   而不是因为列表顺序永远只放第一招。
 */
function selectAttack(enemy: EnemyState, ctx: EnemyContext): EnemyAttackSpec | null {
  const ai = enemy.ai;
  const ready: number[] = [];

  for (let index = 0; index < enemy.attacks.length; index += 1) {
    const spec = enemy.attacks[index];
    if (!spec) continue;
    if ((ai.cooldowns[index] ?? 0) > 0) continue;
    if ((spec.minPhase ?? 1) > ai.phase) continue;
    if (ctx.distance < spec.minRange || ctx.distance > spec.maxRange) continue;
    // 远程类必须先看得见：否则会隔着墙放技能（玩家只会觉得「莫名其妙掉血」）
    const needsSight = spec.kind !== "melee" && spec.kind !== "rush" && spec.kind !== "charge";
    if (needsSight && !ctx.lineOfSight) continue;
    ready.push(index);
  }

  if (ready.length === 0) return null;
  const pick = ready[ai.comboStep % ready.length];
  if (pick === undefined) return null;
  return enemy.attacks[pick] ?? null;
}

/** 起手：锁定方向与落点，交给 Combat Core 播预警 */
function beginWindup(
  enemy: EnemyState,
  ctx: EnemyContext,
  spec: EnemyAttackSpec,
  decision: EnemyDecision,
): void {
  const ai = enemy.ai;
  ai.attackSpecId = spec.id;
  ai.attackKind = spec.kind;
  ai.comboStep += 1;
  // 前摇开始时锁定「朝哪打 / 打哪」：玩家看到预警之后移动就该能躲开
  ai.aimX = ctx.toPlayerX;
  ai.aimZ = ctx.toPlayerZ;
  ai.targetX = ctx.player.position.x;
  ai.targetZ = ctx.player.position.z;
  ai.lungeHit = false;

  enemy.windupDuration = Math.max(0.01, spec.windup);
  enemy.windupTimer = enemy.windupDuration;
  ai.behavior = "windup";
  ai.stateTime = 0;
  decision.startAttack = spec;
}

/** 前摇结束：真正出手，并重置这一招的冷却 */
function fire(enemy: EnemyState, spec: EnemyAttackSpec, cooldownScale: number, decision: EnemyDecision): void {
  const ai = enemy.ai;
  const index = enemy.attacks.indexOf(spec);
  if (index >= 0) ai.cooldowns[index] = Math.max(0, spec.cooldown * cooldownScale);
  ai.recoveryLeft = Math.max(0, spec.recovery ?? 0.18);

  if (spec.kind === "rush" || spec.kind === "charge") {
    ai.lungeLeft = Math.max(0.05, spec.dashDuration ?? 0.25);
    ai.lungeSpeed = Math.max(enemy.speed, spec.dashSpeed ?? enemy.speed * 2.4);
    ai.lungeHit = false;
    // 每段突进都要重新等一次「收尾」：否则扑空事件只可能发第一次
    ai.lungeResolved = false;
    ai.lungeKind = spec.kind;
  }
  if (spec.followUpId && ai.phase >= (spec.followUpMinPhase ?? 2)) {
    ai.pendingFollowUp = spec.followUpId;
  }

  decision.fireAttack = spec;
  ai.behavior = "attack";
  ai.stateTime = 0;
}

/** 巡游目标：没有目标时用确定性随机挑一个出生点附近的点 */
function stepPatrol(enemy: EnemyState, ctx: EnemyContext, params: EnemyAiParams, decision: EnemyDecision): void {
  const ai = enemy.ai;
  const toTargetX = ai.wanderX - enemy.position.x;
  const toTargetZ = ai.wanderZ - enemy.position.z;
  const reached = Math.hypot(toTargetX, toTargetZ) < 0.7;

  if (reached || (ai.wanderX === 0 && ai.wanderZ === 0)) {
    // 用局内种子挑巡游点：同种子 + 同输入 = 同一条巡游路线
    const angle = nextAngle(ctx);
    const radius = 1 + nextUnit(ctx) * Math.max(0.5, params.patrolRadius);
    ai.wanderX = enemy.position.x + Math.cos(angle) * radius;
    ai.wanderZ = enemy.position.z + Math.sin(angle) * radius;
    enter(ai, "patrol");
    decision.behavior = "patrol";
    return;
  }

  planSteer(ctx, enemy, toTargetX, toTargetZ);
  decision.moveX = ai.navX;
  decision.moveZ = ai.navZ;
  decision.speedScale = 0.45;
  decision.faceX = ai.navX;
  decision.faceZ = ai.navZ;
  enter(ai, "patrol");
  decision.behavior = "patrol";
}

/**
 * 巡游随机：**不用 Math.random**。
 * 直接读 muji 状态位再哈希，避免在「决策层」里消耗战斗随机序列——
 * 巡游不应该改变「这一局下一次暴击/掉落」的随机结果。
 */
function nextUnit(ctx: EnemyContext): number {
  let x = ctx.rng.rng ^ 0x9e3779b9;
  x ^= x >>> 16;
  x = Math.imul(x, 0x21f0aaad);
  x ^= x >>> 15;
  x = Math.imul(x, 0x735a2d97);
  x ^= x >>> 15;
  return (x >>> 0) / 4294967296;
}

function nextAngle(ctx: EnemyContext): number {
  return nextUnit(ctx) * Math.PI * 2;
}

/** 主入口：推进一只敌人的行为一步 */
export function stepEnemyAi(enemy: EnemyState, params: EnemyAiParams, ctx: EnemyContext): EnemyDecision {
  const ai = enemy.ai;
  const decision = blankDecision();
  const dt = ctx.dt;

  ai.stateTime += dt;
  tickSteerMemory(enemy, dt);
  for (let index = 0; index < ai.cooldowns.length; index += 1) {
    const current = ai.cooldowns[index] ?? 0;
    ai.cooldowns[index] = Math.max(0, current - dt);
  }
  syncAttackTimer(enemy);

  // 死亡：停掉一切（Combat Core 会把它过滤掉）
  if (!enemy.alive || enemy.hp <= 0) {
    enter(ai, "dead");
    decision.behavior = "dead";
    return decision;
  }

  // 受击硬直：优先级高于一切行为，但不会取消已经起手的前摇
  if (ai.hurtLeft > 0) {
    ai.hurtLeft = Math.max(0, ai.hurtLeft - dt);
    enter(ai, "hurt");
    decision.behavior = "hurt";
    decision.faceX = ctx.toPlayerX;
    decision.faceZ = ctx.toPlayerZ;
    return decision;
  }

  // Boss 阶段：生命阈值触发，只切一次
  if (params.archetype === "guardian" && params.enrageAt < 1) {
    const ratio = enemy.maxHp > 0 ? enemy.hp / enemy.maxHp : 1;
    const nextPhase = ratio <= params.enrageAt ? 2 : 1;
    if (nextPhase !== ai.phase) {
      ai.phase = nextPhase;
      decision.phaseChanged = nextPhase;
      // 阶段切换给一个短硬直：让玩家能读到「它换形态了」，而不是瞬间被连招打死
      ai.recoveryLeft = Math.max(ai.recoveryLeft, 0.45);
      ai.hurtLeft = 0;
    }
  }

  const cooldownScale = cooldownScaleOf(enemy, params);

  // 突进中：沿锁定方向冲刺，位移交给 Combat Core
  if (ai.lungeLeft > 0) {
    ai.lungeLeft = Math.max(0, ai.lungeLeft - dt);
    enter(ai, "attack");
    // 突进也是「attack」行为：combat.ts 靠它判定突进撞墙时是否要挖墙逼近
    decision.behavior = "attack";
    decision.moveX = ai.aimX;
    decision.moveZ = ai.aimZ;
    decision.speedScale = enemy.speed > 0 ? ai.lungeSpeed / enemy.speed : 1;
    decision.faceX = ai.aimX;
    decision.faceZ = ai.aimZ;
    if (ai.lungeLeft === 0) {
      // 冲刺结束接连招（Phase 2 的技能组合）
      if (ai.pendingFollowUp) {
        const followUp = enemy.attacks.find((attack) => attack.id === ai.pendingFollowUp);
        ai.pendingFollowUp = null;
        if (followUp) beginWindup(enemy, ctx, followUp, decision);
      }
    }
    return decision;
  }

  // 前摇：站定，走完才出手
  if (enemy.windupTimer > 0) {
    enemy.windupTimer = Math.max(0, enemy.windupTimer - dt);
    enter(ai, "windup");
    decision.behavior = "windup";
    decision.faceX = ai.aimX;
    decision.faceZ = ai.aimZ;
    if (enemy.windupTimer === 0) {
      const spec = enemy.attacks.find((attack) => attack.id === ai.attackSpecId) ?? null;
      if (spec) {
        fire(enemy, spec, cooldownScale, decision);
      } else {
        ai.attackSpecId = null;
        ai.attackKind = null;
      }
    }
    return decision;
  }

  // 后摇
  if (ai.recoveryLeft > 0) {
    ai.recoveryLeft = Math.max(0, ai.recoveryLeft - dt);
    enter(ai, "recovery");
    decision.behavior = "recovery";
    decision.faceX = ctx.toPlayerX;
    decision.faceZ = ctx.toPlayerZ;
    return decision;
  }

  // 仇恨：进入后不再因为绕柱短暂断视线而丢失
  if (!ai.aggro) {
    /**
     * 只有远程原型（archer / mage）需要视线才进入战斗：
     * 它们打不到墙后的目标，隔着岩石「发现自己被瞄准了」也没有意义。
     * 近战原型（melee / ranged / slime / guardian）按距离仇恨——旧原型在 P0 就是这样，
     * 隔着墙也会一路挖过来（World-Runtime 的地形集成测试钉住了这条契约）。
     */
    const needsSight = params.archetype === "archer" || params.archetype === "mage";
    const sees = ctx.distance <= params.aggroRange && (!needsSight || ctx.lineOfSight);
    if (sees) {
      ai.aggro = true;
      ai.stateTime = 0;
      enter(ai, "chase");
      decision.behavior = "chase";
    } else {
      if (params.patrol) {
        stepPatrol(enemy, ctx, params, decision);
      } else {
        enter(ai, "idle");
        decision.behavior = "idle";
      }
      return decision;
    }
  } else if (ctx.distance > params.leashRange) {
    // 追太远就放弃：玩家可以靠跑图脱战，而不是被一整队敌人永久追着
    ai.aggro = false;
    ai.pendingFollowUp = null;
    enter(ai, "idle");
    decision.behavior = "idle";
    return decision;
  }

  // 选招：可用就起手，攻击范围/冷却/视线都在 selectAttack 里判定
  const spec = selectAttack(enemy, ctx);
  if (spec) {
    beginWindup(enemy, ctx, spec, decision);
    decision.behavior = "windup";
    decision.faceX = ctx.toPlayerX;
    decision.faceZ = ctx.toPlayerZ;
    return decision;
  }

  // 没得打：按原型走位
  const behavior = stepMovement(enemy, params, ctx, decision);
  decision.behavior = behavior;
  return decision;
}

/**
 * 无攻击可用时的走位。
 *
 * 每个原型只改「想要什么距离 / 是否绕圈」，
 * 真正的避障与碰撞解算仍然复用同一套 planSteer + resolveActorMove。
 */
function stepMovement(
  enemy: EnemyState,
  params: EnemyAiParams,
  ctx: EnemyContext,
  decision: EnemyDecision,
): EnemyBehaviorState {
  const ai = enemy.ai;
  const distance = ctx.distance;
  let desiredX = 0;
  let desiredZ = 0;
  let behavior: EnemyBehaviorState = "chase";
  let speedScale = 1;

  const strafeSign = ai.comboStep % 2 === 0 ? 1 : -1;
  // 侧移方向：与「指向玩家」垂直
  const strafeX = -ctx.toPlayerZ * strafeSign;
  const strafeZ = ctx.toPlayerX * strafeSign;

  switch (params.archetype) {
    case "slime": {
      // 史莱姆：只有「还够不着」才追；够得着但招式在冷却时原地压迫
      if (distance > params.preferredRange) {
        desiredX = ctx.toPlayerX;
        desiredZ = ctx.toPlayerZ;
        behavior = "chase";
      } else {
        behavior = "idle";
        speedScale = 0;
      }
      break;
    }
    case "archer": {
      if (distance < params.retreatRange) {
        // 过近后撤，并带一点侧移，避免和玩家保持同一条直线
        desiredX = -ctx.toPlayerX + strafeX * 0.55;
        desiredZ = -ctx.toPlayerZ + strafeZ * 0.55;
        behavior = "reposition";
        speedScale = 0.9;
      } else if (distance > params.preferredRange * 1.15) {
        desiredX = ctx.toPlayerX;
        desiredZ = ctx.toPlayerZ;
        behavior = "chase";
      } else if (!ctx.lineOfSight) {
        // 被挡住：横向换位找射击线路，而不是原地站着干耗
        desiredX = strafeX + ctx.toPlayerX * 0.35;
        desiredZ = strafeZ + ctx.toPlayerZ * 0.35;
        behavior = "reposition";
        speedScale = 0.85;
      } else {
        // 距离合适且有视线：小幅绕圈，逼玩家调整走位
        desiredX = strafeX * params.strafe;
        desiredZ = strafeZ * params.strafe;
        behavior = "reposition";
        speedScale = 0.45;
      }
      break;
    }
    case "mage": {
      if (distance < params.retreatRange) {
        desiredX = -ctx.toPlayerX + strafeX * 0.7;
        desiredZ = -ctx.toPlayerZ + strafeZ * 0.7;
        behavior = "reposition";
      } else if (distance > params.preferredRange * 1.25) {
        desiredX = ctx.toPlayerX;
        desiredZ = ctx.toPlayerZ;
        behavior = "chase";
      } else if (!ctx.lineOfSight) {
        desiredX = strafeX + ctx.toPlayerX * 0.4;
        desiredZ = strafeZ + ctx.toPlayerZ * 0.4;
        behavior = "reposition";
        speedScale = 0.85;
      } else {
        desiredX = strafeX * params.strafe;
        desiredZ = strafeZ * params.strafe;
        behavior = "reposition";
        speedScale = 0.5;
      }
      break;
    }
    case "guardian": {
      if (distance > params.preferredRange) {
        desiredX = ctx.toPlayerX;
        desiredZ = ctx.toPlayerZ;
        behavior = "chase";
      } else {
        desiredX = strafeX * params.strafe;
        desiredZ = strafeZ * params.strafe;
        behavior = "reposition";
        speedScale = 0.5;
      }
      break;
    }
    case "ranged": {
      // 旧远程行为：太近后退 / 太远靠近 / 其他情况站定
      const preferred = enemy.preferredRange;
      if (distance < preferred * 0.7) {
        desiredX = -ctx.toPlayerX;
        desiredZ = -ctx.toPlayerZ;
        behavior = "reposition";
      } else if (distance > enemy.attackRange) {
        desiredX = ctx.toPlayerX;
        desiredZ = ctx.toPlayerZ;
        behavior = "chase";
      } else {
        behavior = "idle";
        speedScale = 0;
      }
      break;
    }
    case "melee":
    default: {
      // 旧近战行为：一直追，进入攻击距离就停
      if (distance > enemy.attackRange) {
        desiredX = ctx.toPlayerX;
        desiredZ = ctx.toPlayerZ;
        behavior = "chase";
      } else {
        behavior = "idle";
        speedScale = 0;
      }
      break;
    }
  }

  if (behavior === "chase" || behavior === "reposition") {
    // 同伴排斥只在实际移动时叠加：站着不动的人不该被邻居推着走
    planSteer(ctx, enemy, desiredX + ctx.separationX * 0.8, desiredZ + ctx.separationZ * 0.8);
    decision.moveX = ai.navX;
    decision.moveZ = ai.navZ;
    decision.speedScale = speedScale;
  } else {
    planSteer(ctx, enemy, 0, 0);
    decision.moveX = 0;
    decision.moveZ = 0;
    decision.speedScale = 0;
  }
  decision.faceX = ctx.toPlayerX;
  decision.faceZ = ctx.toPlayerZ;
  enter(ai, behavior);
  return behavior;
}
