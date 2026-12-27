import {
  MAX_REACTIONS_PER_STEP,
  REACTION_COOLDOWN_SECONDS,
  applyBurn,
  applyWet,
  statusOf,
  tickStatus,
} from "./statusEffects";
import { flightContacts, flightStart, pointAfter, scatterFragments, shapeVelocity, tryReflect } from "./flight";
import { advanceFields, frostSpeed, leaveSpellField, mend, relayChain } from "./weaveEffects";
import { resolveElementReaction } from "./reactions";
import { advanceSurfaces, catalyzeArea, depositSurface, surfaceSpeed, sweepSurfaces } from "./surfaces";
import { evaluateCast, regenerateMana, type ElementId, type PlannedProjectile } from "@spellweft/spell-core";
import { buildEnemyContext } from "./ai/context";
import { stepEnemyAi } from "./ai/controller";
import type { EnemyAttackSpec, EnemyDecision } from "./ai/types";
import { createEnemy, createPlayer, PLAYER_DEFAULTS, spawnEnemy } from "./factory";
import { clamp, vec3, vec3Distance, vec3Normalize, vec3Scale, vec3Sub, type Vec3 } from "./math";
import { createRunState, finishRun, grantXp } from "./run";
import { updateSpawner } from "./spawner";
import { guardedDamage } from "./defence";
import { CRITICAL_DEFAULTS, beginCriticalDash, enemyCriticalAt, playerCriticalFactor } from "./critical";
import {
  resolveActorMove,
  sweepTerrain,
  terrainFootprint,
  terrainPowerFromDamage,
  type TerrainService,
} from "./terrain";
import type {
  CastIntent,
  CombatEvent,
  CombatState,
  EnemyState,
  InputCommand,
  ProjectileState,
  RunSetup,
  SpellField,
  SurfaceStrike,
  SpawnConfig,
  UpgradeDefinition,
  WeaponContext,
} from "./types";

import { observations } from "./observations";
import { moveXpOrb } from "./xpMotion";

const PICKUP_RADIUS = 1.0;
const PICKUP_ORB_HEIGHT = 0.75;

/** 场上同时存在的玩家投射物上限：触发器 + 多重施法也撞不破这个数 */
export const MAX_ACTIVE_PROJECTILES = 220;
/** 单步最多激活几个触发载荷，剩下的排到下一步（避免一帧内爆炸式生成） */
const MAX_TRIGGER_ACTIVATIONS_PER_STEP = 8;
/** 待激活队列上限：超过就丢弃，宁可少一次连锁也不让队列无界增长 */
export const MAX_PENDING_TRIGGERS = 32;
/** 追踪修正的转向角速度（弧度/秒） */
const HOMING_TURN_RATE = 3.5;
/**
 * 单步最多结算多少个爆炸。
 * 爆炸会波及多个敌人，比单体命中贵得多；给它一个独立上限，
 * 保证「异常构筑在某一帧炸出一堆爆炸」时不会拖住主循环（超出的直接丢弃并计数）。
 */
const MAX_EXPLOSIONS_PER_STEP = 16;

export { PLAYER_DEFAULTS, createPlayer, createEnemy, spawnEnemy };

export interface CreateCombatStateOptions {
  /** 新规则由调用方显式启用。 */
  critical?: boolean;
  weapon: WeaponContext;
  arenaHalfSize: number;
  playerPosition?: Vec3;
  run?: RunSetup;
  /** null / 省略表示不自动刷怪（单测或沙盒） */
  spawn?: SpawnConfig | null;
  upgradePool?: UpgradeDefinition[];
  /** 可选地形；省略表示这一局没有地形（旧行为） */
  terrain?: TerrainService | null;
}

export function createCombatState(options: CreateCombatStateOptions): CombatState {
  return {
    time: 0,
    tick: 0,
    ...(options.critical && {critical:{outgoing:0,incoming:0,peak:0}}),
    boss: { spawned: false, defeated: false, enemyId: null, phase: 1 },
    player: createPlayer(options.playerPosition ?? vec3(0, 0, 0)),
    enemies: [],
    projectiles: [],
    fields: [],
    surfaces: new Map(),
    surfaceDepositsThisStep: 0,
    surfaceEventsThisStep: 0,
    pickups: [],
    weapon: options.weapon,
    events: [],
    run: createRunState(options.run),
    upgradePool: options.upgradePool ?? [],
    // 深拷贝阶段表：内容数据是共享常量，局内若被修改（调试、未来的难度事件）不能影响下一局
    spawn: options.spawn
      ? { ...options.spawn, stages: options.spawn.stages.map((stage) => ({ ...stage })) }
      : null,
    pendingTriggers: [],
    // 爆炸预算每步清零，见 MAX_EXPLOSIONS_PER_STEP
    explosionsThisStep: 0,
    maxExplosionsPerStep: MAX_EXPLOSIONS_PER_STEP,
    explosionsDropped: 0,
    reactionsThisStep: 0,
    nextProjectileId: 1,
    nextEnemyId: 1,
    nextOrbId: 1,
    arenaHalfSize: options.arenaHalfSize,
    terrain: options.terrain ?? null,
  };
}

/** 取出并清空本步事件 */
export function drainEvents(state: CombatState): CombatEvent[] {
  if (state.events.length === 0) return [];
  const events = state.events.slice();
  state.events.length = 0;
  return events;
}

/** 自动锁敌：取范围内最近的活着的敌人 */
export function findAutoTarget(state: CombatState): EnemyState | undefined {
  return nearestTarget(state,state.player.position);
}

function nearestTarget(state: CombatState, origin: Vec3, exclude?: readonly number[]): EnemyState | undefined {
  let best: EnemyState | undefined;
  // 显式标注 number：PLAYER_DEFAULTS 是 as const，否则这里会被推断成字面量类型
  let bestDistance: number = PLAYER_DEFAULTS.castRange;
  for (const enemy of state.enemies) {
    if (!enemy.alive || exclude?.includes(enemy.id)) continue;
    const distance = vec3Distance(origin, enemy.position);
    if (distance <= bestDistance) {
      bestDistance = distance;
      best = enemy;
    }
  }
  return best;
}

/**
 * 简单预瞄：按投射物速度估算飞行时间，朝目标未来位置瞄准。
 * 只用一次迭代，不做弹道求解——P-1 只需要「能打到移动中的敌人」。
 */
export function predictAimDirection(origin: Vec3, target: EnemyState, projectileSpeed: number): Vec3 {
  const distance = vec3Distance(origin, target.position);
  const flightTime = projectileSpeed > 0 ? distance / projectileSpeed : 0;
  const predicted = {
    x: target.position.x + target.velocity.x * flightTime,
    y: target.position.y + target.velocity.y * flightTime,
    z: target.position.z + target.velocity.z * flightTime,
  };
  return vec3Normalize(vec3Sub(predicted, origin));
}

/**
 * 施法起点：玩家中心 + 抬升。
 * 控制层算「鼠标方向」时也用这个点，否则贴脸瞄准会因高度差算出偏高的方向。
 */
export function castOriginOf(state: CombatState, height: number): Vec3 {
  return { x: state.player.position.x, y: state.player.position.y + height, z: state.player.position.z };
}

/** 水平距离：竞技场是平地的，忽略 Y 可以让命中判定更宽容、更好理解 */
function horizontalDistance(a: Vec3, b: Vec3): number {
  return Math.hypot(a.x - b.x, a.z - b.z);
}

function liveProjectileCount(state: CombatState): number {
  let count = 0;
  for (const projectile of state.projectiles) {
    if (projectile.alive) count += 1;
  }
  return count;
}

/**
 * 按计划生成投射物。
 * 一次施法的多个投射物、以及触发弹的载荷都走这里，保证「同一份 CastPlan 语义，同一个执行路径」。
 * 每个投射物单独取瞄（重新找最近敌人），所以多重施法打出的多发各有各的预瞄。
 */
function spawnPlannedProjectiles(
  state: CombatState,
  planned: readonly PlannedProjectile[],
  origin: Vec3,
  fallbackDirection: Vec3,
  /**
   * 是否把手动瞄准方向当成唯一方向。
   * 手动模式下所有投射物朝鼠标方向飞（不做逐发重新锁敌），
   * 自动模式下保持原有行为：每发重新找最近目标，多重施法各打各的预瞄。
   */
  lockToFallback = false,
  parentId?: number,
): number {
  let spawned = 0;
  for (const item of planned) {
    if (liveProjectileCount(state) >= MAX_ACTIVE_PROJECTILES) break;

    const target = lockToFallback ? undefined : findAutoTarget(state);
    const direction = target ? predictAimDirection(origin, target, item.speed) : fallbackDirection;

    state.projectiles.push({
      id: state.nextProjectileId++,
      spellId: item.spellId,
      element: item.element,
      owner: "player",
      ...flightStart(state, item, origin, direction),
      // 天赋增伤在这里统一生效：法杖打出的所有投射物都经过这一处，
      // 不在每个法术定义里各写一遍，避免出现漏加的路径
      damage: item.damage * (state.playerMods?.damageMultiplier ?? 1),
      radius: item.radius,
      lifetime: item.lifetime,
      age: 0,
      alive: true,
      homing: item.homing,
      payload: item.onHit ?? null,
      triggered: false,
      chain: item.onHit?.chain ?? 0,
      explosion: item.explosion ?? null,
    });
    observations(state)?.launch(state.nextProjectileId - 1, item.spellId, parentId);
    spawned += 1;
  }
  return spawned;
}

/** 追踪转向：把当前速度朝目标方向旋转，限制每帧最大转角，避免瞬移式拐弯 */
function steerVelocity(velocity: Vec3, desired: Vec3, maxTurn: number): Vec3 {
  const currentAngle = Math.atan2(velocity.x, velocity.z);
  const desiredAngle = Math.atan2(desired.x, desired.z);
  let delta = desiredAngle - currentAngle;
  while (delta > Math.PI) delta -= Math.PI * 2;
  while (delta < -Math.PI) delta += Math.PI * 2;
  const clamped = Math.max(-maxTurn, Math.min(maxTurn, delta));
  const speed = Math.hypot(velocity.x, velocity.z);
  const angle = currentAngle + clamped;
  return { x: Math.sin(angle) * speed, y: velocity.y, z: Math.cos(angle) * speed };
}

/**
 * 把命中触发的载荷排进延迟队列。
 * 不在命中回调里直接生成实体：一是避免边遍历边改数组，二是让同一帧的多次触发有稳定顺序。
 */
function enqueueTrigger(state: CombatState, projectile: ProjectileState, position: Vec3): void {
  if (!projectile.payload) return;
  // 同一个触发弹只能激活一次（triggered 标记 + 队列内的防御性去重）
  if (projectile.triggered) return;
  if (state.pendingTriggers.length >= MAX_PENDING_TRIGGERS) return;
  if (state.pendingTriggers.some((pending) => pending.sourceProjectileId === projectile.id)) return;

  projectile.triggered = true;
  state.pendingTriggers.push({
    sourceProjectileId: projectile.id,
    payload: projectile.payload,
    position: { ...position },
    fallbackDirection: projectile.restingYaw !== undefined && Math.hypot(projectile.velocity.x, projectile.velocity.z) < 1e-6
      ? vec3(Math.sin(projectile.restingYaw), 0, Math.cos(projectile.restingYaw))
      : vec3Normalize(projectile.velocity),
  });
}

/** 激活本步积累的触发载荷：先进先出，每步有上限，保证顺序稳定且不会单帧失控 */
function processPendingTriggers(state: CombatState): void {
  if (state.pendingTriggers.length === 0) return;

  let budget = MAX_TRIGGER_ACTIVATIONS_PER_STEP;
  while (state.pendingTriggers.length > 0 && budget > 0) {
    const activation = state.pendingTriggers.shift();
    if (!activation) break;
    budget -= 1;

    // 载荷从命中位置开始释放，不再经过整个法杖解释器
    const spawned = spawnPlannedProjectiles(
      state,
      activation.payload.projectiles,
      activation.position,
      activation.fallbackDirection,
      false, activation.sourceProjectileId,
    );
    state.events.push({
      type: "trigger-activated",
      projectileId: activation.sourceProjectileId,
      position: { ...activation.position },
      projectileCount: spawned,
    });
  }
}

function updatePlayer(state: CombatState, command: InputCommand, dt: number): void {
  const player = state.player;
  const direction = vec3Normalize(vec3(command.moveX, 0, command.moveZ));
  const isMoving = Math.abs(direction.x) + Math.abs(direction.z) > 1e-6;

  player.dashCooldown = Math.max(0, player.dashCooldown - dt);
  player.dashTimer = Math.max(0, player.dashTimer - dt);
  player.invulnerableTimer = Math.max(0, player.invulnerableTimer - dt);

  // 只有在移动时才能冲刺，避免站着不动也消耗冷却
  if (command.dash && isMoving && player.dashCooldown === 0) {
    player.dashTimer = PLAYER_DEFAULTS.dashDuration;
    player.dashCooldown = PLAYER_DEFAULTS.dashCooldown;
    // 事件只描述"发生了冲刺"，不改变任何位移/冷却规则
    if (state.critical) beginCriticalDash(state);
    state.events.push({ type: "player-dash", position: { ...player.position } });
  }

  const dashing = player.dashTimer > 0;
  const speed =
    PLAYER_DEFAULTS.moveSpeed *
    (state.playerMods?.moveSpeedMultiplier ?? 1) *
    (dashing ? PLAYER_DEFAULTS.dashSpeedMultiplier : 1);
  player.velocity = vec3Scale(direction, isMoving ? speed : 0);
  const desired = {
    x: clamp(player.position.x + player.velocity.x * dt, -state.arenaHalfSize, state.arenaHalfSize),
    z: clamp(player.position.z + player.velocity.z * dt, -state.arenaHalfSize, state.arenaHalfSize),
  };
  // 有地形时：实心格挡住，未加载格也挡住（未知不等于可通行）
  const resolved = state.terrain
    ? resolveActorMove(state.terrain, { x: player.position.x, z: player.position.z }, desired, terrainFootprint(player.radius))
    : desired;
  player.position = { x: resolved.x, y: 0, z: resolved.z };

  if (isMoving) player.yaw = Math.atan2(direction.x, direction.z);
}

/**
 * 兼容旧调用路径的默认意图：有目标就自动开火。
 * 现有测试、节奏分析、以及浏览器 advance() 都不传 CastIntent，
 * 它们必须得到与 P0.1 完全一致的行为。
 */
export function autoCastIntent(state: CombatState): CastIntent {
  const target = findAutoTarget(state);
  return {
    wantsToFire: Boolean(target),
    aimDirection: null,
    targetId: target?.id ?? null,
    aimSource: target ? "auto" : "none",
    mode: "auto",
  };
}

/**
 * 施法：两种模式走的都是这一条管线，区别只在意图里带了什么。
 * - 带 aimDirection：手动瞄准（可以朝空地打，不做逐发锁敌）；
 * - 不带：自动锁敌 + 运动预瞄，与 P0.1 相同。
 * 冷却、充能、法力、执行预算全部仍然由 evaluateCast 判定，这里不复制任何规则。
 */
function tryCast(state: CombatState, intent: CastIntent): void {
  if (!intent.wantsToFire) return;

  const weapon = state.weapon;
  const evaluation = evaluateCast({
    build: weapon.build,
    wand: weapon.wand,
    catalog: weapon.catalog,
    state: weapon.state,
    time: state.time,
  });

  // 冷却、充能、法力不足都属于正常的节流，不产生事件（HUD 直接用状态显示）
  if (!evaluation.ok) return;

  let aim: Vec3 | null = intent.aimDirection;
  let target: EnemyState | undefined;
  if (!aim) {
    // 自动模式：目标来自意图（可被上层指定），没有就现找一次
    target = intent.targetId !== null
      ? state.enemies.find((enemy) => enemy.id === intent.targetId && enemy.alive)
      : findAutoTarget(state);
    if (!target) return;
  }

  weapon.state = evaluation.state;
  observations(state)?.cast(evaluation.plan.manaBill);

  const origin = castOriginOf(state, PLAYER_DEFAULTS.castOriginHeight);
  const firstSpeed = evaluation.plan.projectiles[0]?.speed ?? 30;
  const direction = aim ?? predictAimDirection(origin, target as EnemyState, firstSpeed);

  // 手动瞄准时角色朝施法方向转身（纯表现，Spell Core 不读角色朝向）
  if (aim) state.player.yaw = Math.atan2(aim.x, aim.z);

  const spawned = spawnPlannedProjectiles(
    state,
    evaluation.plan.projectiles,
    origin,
    direction,
    aim !== null,
  );

  state.events.push({
    type: "cast",
    projectileCount: spawned,
    ...(state.critical && {drawnSlots:evaluation.plan.manaBill.map(row=>row.slotIndex)}),
    manaCost: evaluation.plan.manaCost,
    position: origin,
    // 元素只用于表现层分辨音色/特效；没有投射物（纯修正器空放）时为 null
    element: evaluation.plan.projectiles[0]?.element ?? null,
    mode: intent.mode,
    aimSource: intent.aimSource,
    targetId: intent.targetId,
  });
}

function applyPlayerDamage(
  state: CombatState,
  sourceId: number,
  damage: number,
  sourceKind: "melee" | "projectile" | "area",
  armed = false,
): void {
  const player = state.player;
  // 受击后的短暂无敌：避免同一帧被围攻打成「看不懂的瞬间死亡」
  if (!player.alive || player.invulnerableTimer > 0) return;

  // 减伤只改真正扣掉的血量，事件里报的也必须是扣除后的值，
  // 否则 HUD/日志会和血条对不上（表现层不许自己再算一遍）
  const base = damage * (state.playerMods?.damageTakenMultiplier ?? 1);
  const critical = armed && !!state.critical && base>0;
  const taken = base*(critical ? CRITICAL_DEFAULTS.enemyMultiplier : 1);
  if (critical && state.critical) state.critical.incoming++;
  player.hp = Math.max(0, player.hp - taken);
  player.invulnerableTimer = PLAYER_DEFAULTS.hitInvulnerability;
  state.events.push({ type: "player-hit", sourceId, damage: taken, sourceKind, ...(critical && {critical:true,position:{...player.position}}) });

  if (player.hp === 0) {
    player.alive = false;
    // 敌方弹可能排在击杀守卫的玩家弹之前。立即标死以免重复受击，
    // 但投射物批次结束前不能固化失败，否则 finishRun 的终态保护会吞掉胜利。
    if (sourceKind !== "projectile") finishRun(state, state.run.bossDefeated ? "victory" : "gameover");
  }
}

/** 地图机关没有敌人实体，用 0 标明环境来源。沿用实际减伤、无敌帧与终态保护。 */
export function triggerTrap(state: CombatState, damage: number): number {
  if (state.run.phase !== "playing" || !Number.isFinite(damage) || damage <= 0) return 0;
  const before = state.player.hp;
  applyPlayerDamage(state, 0, damage, "area");
  return before - state.player.hp;
}

function killEnemy(state: CombatState, enemy: EnemyState): void {
  // 幂等：直击与爆炸可能在同一帧先后打到同一只怪，Boss 结算事件绝不能发两次
  if (!enemy.alive) return;
  enemy.alive = false;
  enemy.ai.behavior = "dead";
  state.run.kills += 1;
  observations(state)?.defeat();
  state.events.push({
    type: "enemy-died",
    enemyId: enemy.id,
    position: { ...enemy.position },
    xp: enemy.xp,
    definitionId: enemy.definitionId,
  });

  // Boss 结算：把「打赢了」固化成事件 + 局级状态 + 结算数据三处，
  // 因为敌人数组里马上就看不到它了（updateEnemies 会把死的过滤掉）
  if (enemy.isBoss) {
    state.boss.defeated = true;
    state.boss.enemyId = enemy.id;
    state.boss.phase = enemy.ai.phase;
    state.run.bossDefeated = true;
    state.run.bossName = enemy.name;
    // **正式胜利规则**：最终 Boss 由战斗系统的真实死亡判定击败 → 立刻进入 Victory。
    // 这里必须是权威结果：`isBoss` 只有最终 Boss 才为真（精英复用同一套 AI 但不置该标记），
    // 且这段代码只在敌人 HP 归零、被 killEnemy 处理时执行，视野外卸载/消失不会走到这里。
    // finishRun 自带终态守卫（已 victory/gameover 直接返回），因此重复的死亡事件不会二次结算。
    finishRun(state, "victory");
    state.events.push({
      type: "boss-defeated",
      enemyId: enemy.id,
      name: enemy.name,
      position: { ...enemy.position },
      phase: enemy.ai.phase,
      elapsed: state.run.elapsed,
      kills: state.run.kills,
      level: state.run.level,
    });
  }

  // 终态（victory/gameover）之后不再掉落经验球：避免结算界面还在刷战利品，
  // 也避免"同一 Tick 先死亡后升级"把结束状态盖成 levelup。
  if (!state.player.alive || !state.run.progressionEnabled || state.run.phase !== "playing") return;

  state.pickups.push({
    id: state.nextOrbId++,
    position: { x: enemy.position.x, y: PICKUP_ORB_HEIGHT, z: enemy.position.z },
    value: enemy.xp,
    age: 0,
    alive: true,
  });
}

/** 用同一个入口处理直击、法术场和连锁伤害，避免旁路死亡、反应和经验结算。 */
function strikeSpell(
  state: CombatState, source: ProjectileState | SpellField | SurfaceStrike, enemy: EnemyState, damage: number, from?: Vec3,
): void {
  if (!enemy.alive) return;
  const direct = "owner" in source && !from;
  const base=guardedDamage(state,enemy,damage,source.element,from??("position" in source ? source.position : undefined),
    direct && "owner" in source ? source.velocity : undefined);
  const factor=playerCriticalFactor(state,source.id,enemy.id,base,!("owner" in source));
  const taken=base*factor;
  const dealt = Math.max(0, Math.min(enemy.hp, taken));
  observations(state)?.damage(enemy.id, enemy.hp, taken, source.id, factor > 1);
  enemy.hp -= taken;
  // 元素状态、连锁衰减、击退始终使用原强度，避免子伤害再次放大倍数。
  applyElementHit(state, enemy, source.element, damage, source.id, "surface" in source);
  if (direct) {
    const hitDirection = vec3Normalize(vec3(source.velocity.x, 0, source.velocity.z));
    applyEnemyHit(enemy, hitDirection.x, hitDirection.z, damage * 0.4 + (source.weave?.push ?? 0) * 5);
    if (source.weave?.leech) mend(state, dealt * source.weave.leech);
  }
  state.events.push({
    type: "projectile-hit", projectileId: source.id, enemyId: enemy.id, damage:taken,
    ...(factor>1 && {critical:true,targetPosition:{...enemy.position}}),
    position: { ...(direct ? source.position : enemy.position) }, element: source.element, spellId: source.spellId,
    source: direct ? "direct" : from ? "chain" : "surface" in source ? "surface" : "field",
    ...(from ? { from: { ...from } } : {}),
  });
  if (enemy.hp <= 0) killEnemy(state, enemy);
}

interface Excavation { at: Vec3; radius: number; power: number }

function terminalImpact(state: CombatState, p: ProjectileState, dig?: Excavation, airContact?: Vec3) {
  p.alive = false;
  if (p.payload?.conditions?.some(c => c.kind === "expire")) enqueueTrigger(state, p, p.position);
  if (p.weave?.medium) depositSurface(state, p);
  resolveExplosion(state, p, p.position, dig, airContact);
  if (p.weave?.field) leaveSpellField(state, p);
  if (p.weave?.split) scatterFragments(state, p, MAX_ACTIVE_PROJECTILES - liveProjectileCount(state));
}

function releaseOnImpact(state: CombatState, p: ProjectileState) {
  if (p.payload && (!p.payload.conditions?.length || p.payload.conditions.some(c => c.kind === "hit"))) {
    enqueueTrigger(state, p, p.position);
  }
}

/** 先到者优先。用区间插值定位计时点，低帧率下也不能跑到墙后释放。 */
function releaseByTime(state: CombatState, p: ProjectileState, start: Vec3, elapsed: number, unloaded = false) {
  if (!p.payload || p.triggered) return;
  const clock = p.payload.conditions?.find(c => c.kind === "timer")?.atSeconds;
  if (clock === undefined || p.age + elapsed + 1e-7 < clock) return;
  if (unloaded && clock >= p.age + elapsed - 1e-7) return;
  enqueueTrigger(state, p, pointAfter(start, p.velocity, clamp(clock - p.age, 0, elapsed)));
}

function emitBeam(state: CombatState, p: ProjectileState, start: Vec3) {
  if (p.weave?.motion !== "beam") return;
  state.events.push({
    type: "weave-beam", projectileId: p.id, element: p.element, from: { ...start }, position: { ...p.position },
  });
}

function updateProjectiles(state: CombatState, dt: number): void {
  // 分裂碎片与待激活载荷一样从下一步起推进。不能让同帧加入的子弹多走一步。
  const initialCount = state.projectiles.length;
  for (let index = 0; index < initialCount; index++) {
    const projectile = state.projectiles[index];
    if (!projectile.alive) continue;

    if (projectile.homing && projectile.owner === "player") {
      // 已有命中记录的追弹从自身位置另找目标，避免掉头追逐永远无法再次命中的对象。
      const used = projectile.struckEnemyIds;
      const target = state.critical && used?.length
        ? nearestTarget(state,projectile.position,used) : findAutoTarget(state);
      if (target) {
        const desired = vec3Normalize(
          vec3Sub({ x: target.position.x, y: projectile.position.y, z: target.position.z }, projectile.position),
        );
        projectile.velocity = steerVelocity(projectile.velocity, desired, HOMING_TURN_RATE * dt);
      }
    }

    // 旧弹按整个 Tick 判定超时，只有织法弹道和载荷需要精确到步内的终点。
    const exactEnd = !!(projectile.weave || projectile.payload || projectile.struckEnemyIds);
    if (!exactEnd && projectile.age + dt > projectile.lifetime) {
      projectile.alive = false;
      resolveExplosion(state, projectile, projectile.position);
      continue;
    }
    if (projectile.weave) shapeVelocity(projectile, state.player.position, dt);
    const beam = projectile.weave?.motion === "beam";
    const remaining = Math.max(0, projectile.lifetime - projectile.age);
    const duration = beam ? remaining : Math.min(dt, remaining);
    const start = projectile.position;
    const velocity = projectile.velocity;
    const terrain = state.terrain;
    const sweep = terrain ? sweepTerrain(terrain, start, velocity, duration) : null;
    const elapsed = sweep ? Math.min(duration, sweep.distance / Math.max(1e-7, Math.hypot(velocity.x, velocity.z))) : duration;

    if (projectile.owner === "player") {
      const hits = flightContacts(state, projectile, elapsed, !!sweep);
      for (const { enemy, time } of hits) {
        if (!enemy.alive) continue;
        releaseByTime(state, projectile, start, time);
        projectile.position = pointAfter(start, velocity, time);
        strikeSpell(state, projectile, enemy, projectile.damage);
        releaseOnImpact(state, projectile);
        if (projectile.weave) {
          (projectile.struckEnemyIds ??= []).push(enemy.id);
          relayChain(state, projectile, enemy, strikeSpell);
        }
        if (projectile.weave?.pierce && projectile.weave.pierce > 0) {
          projectile.weave.pierce -= 1;
          continue;
        }
        sweepSurfaces(state, projectile.element, start, projectile.position);
        emitBeam(state, projectile, start);
        terminalImpact(state, projectile);
        break;
      }
      if (!projectile.alive) continue;
      releaseByTime(state, projectile, start, elapsed, sweep?.crossedUnloaded);
    }

    projectile.age += elapsed;
    projectile.position = pointAfter(start, velocity, elapsed);
    if (projectile.owner === "player" && state.surfaces.size) {
      sweepSurfaces(state, projectile.element, start, projectile.position);
    }
    emitBeam(state, projectile, start);
    if (terrain && sweep) {
      projectile.position.x = sweep.x;
      projectile.position.z = sweep.z;
      state.events.push({
        type: "terrain-hit", projectileId: projectile.id, position: { ...projectile.position },
        normalX: sweep.normalX, normalZ: sweep.normalZ, owner: projectile.owner,
        blockedByUnloaded: sweep.crossedUnloaded,
      });
      if (sweep.crossedUnloaded || projectile.owner === "enemy") {
        projectile.alive = false;
        continue;
      }
      const power = terrainPowerFromDamage(projectile.damage);
      terrain.damageCell(sweep.x, sweep.z, power);
      const dig = projectile.weave?.dig
        ? { at: projectile.position, radius: projectile.weave.dig, power: Math.max(480, power) }
        : undefined;
      // WorldRuntime 的 x/z 是被破坏的格心。反弹和载荷从空气侧的实际交点继续，避免陷入墙中。
      let airContact: Vec3 | undefined;
      if (projectile.weave || projectile.payload || (projectile.explosion && state.surfaces.size)) {
        airContact = pointAfter(start, velocity, elapsed);
        airContact.x += sweep.normalX * 0.001;
        airContact.z += sweep.normalZ * 0.001;
        // 旧式爆炸仍以实体格心计算伤害、范围和挖掘。只将遮挡射线移出墙内。
        if (projectile.weave || projectile.payload) projectile.position = airContact;
      }
      releaseOnImpact(state, projectile);
      if (projectile.age + 1e-7 < projectile.lifetime && tryReflect(projectile, sweep.normalX, sweep.normalZ)) {
        if (dig && reserveBlast(state)) affectTerrain(state, terrain, projectile, dig.at, dig.radius, dig.power);
        continue;
      }
      terminalImpact(state, projectile, dig, airContact);
      continue;
    }

    const limit = state.arenaHalfSize + 4;
    if (Math.abs(projectile.position.x) > limit || Math.abs(projectile.position.z) > limit || projectile.position.y < -1) {
      projectile.alive = false;
      continue;
    }
    if (projectile.owner === "enemy") {
      if (horizontalDistance(projectile.position, state.player.position) <= projectile.radius + state.player.radius) {
        projectile.alive = false;
        applyPlayerDamage(state, projectile.id, projectile.damage, "projectile",projectile.critical);
      }
    } else if (exactEnd && projectile.age + 1e-7 >= projectile.lifetime) {
      terminalImpact(state, projectile);
    }
  }
  state.projectiles = state.projectiles.filter((projectile) => projectile.alive);
}

function affectTerrain(state: CombatState, terrain: TerrainService, p: ProjectileState, origin: Vec3, radius: number, power: number) {
  const outcome = terrain.explode(origin.x, origin.z, radius, power);
  if (outcome.cellsRemoved > 0 || outcome.incomplete) {
    state.events.push({
      type: "terrain-explosion", projectileId: p.id, position: { ...origin }, radius, element: p.element,
      cellsRemoved: outcome.cellsRemoved, incomplete: outcome.incomplete,
    });
  }
}

/** 范围开凿和爆破共用逐步上限，单格直击不占这个额度。 */
function reserveBlast(state: CombatState): boolean {
  if (state.explosionsThisStep >= state.maxExplosionsPerStep) {
    state.explosionsDropped += 1;
    return false;
  }
  state.explosionsThisStep += 1;
  return true;
}

/**
 * 结算一次范围爆炸。
 *
 * 设计要点（都是被测试钉住的）：
 * - 只用一次遍历：同一目标在一次爆炸里最多受伤一次，不需要额外的去重表；
 * - 先用平方距离粗筛，再开根算衰减，敌人多时省掉大量 sqrt；
 * - 伤害按距离线性衰减到 falloff 倍，所以「贴脸」和「擦边」结果不同；
 * - 遍历顺序 = state.enemies 顺序，纯函数、无随机，同种子可复现；
 * - 只伤害敌人，不伤玩家（原版 `explosion_dont_damage_shooter="0"` 会自伤，这里刻意关掉友伤）；
 * - 每步爆炸数量有上限，超出直接丢弃并计数，避免一帧爆炸风暴。
 */
function resolveExplosion(state: CombatState, projectile: ProjectileState, origin: Vec3,
  dig?: Excavation, airContact?: Vec3): void {
  const spec = projectile.explosion;
  if (projectile.owner !== "player" || (!spec && !dig) || !reserveBlast(state)) return;
  if (!spec) {
    if (dig && state.terrain) affectTerrain(state, state.terrain, projectile, dig.at, dig.radius, dig.power);
    return;
  }

  catalyzeArea(state, projectile.element, origin, spec.radius, airContact);
  let affected = 0;
  for (const enemy of state.enemies) {
    if (!enemy.alive) continue;
    const dx = enemy.position.x - origin.x;
    const dz = enemy.position.z - origin.z;
    const reach = spec.radius + enemy.radius;
    const distanceSquared = dx * dx + dz * dz;
    if (distanceSquared > reach * reach) continue;

    const distance = Math.sqrt(distanceSquared);
    // t=0 在圆心，t=1 在半径边缘；边缘只保留 falloff 比例的伤害
    const t = spec.radius <= 0 ? 1 : Math.min(1, distance / spec.radius);
    const damage = spec.damage * (1 - t * (1 - spec.falloff));

    const base=guardedDamage(state,enemy,damage,projectile.element,origin);
    const factor=playerCriticalFactor(state,projectile.id,enemy.id,base);
    observations(state)?.damage(enemy.id, enemy.hp, base * factor, projectile.id, factor > 1);
    enemy.hp -= base*factor;
    if (distance > 1e-6) applyEnemyHit(enemy, dx / distance, dz / distance, damage * 0.3);
    affected += 1;
    state.events.push({
      type: "projectile-hit",
      projectileId: projectile.id,
      enemyId: enemy.id,
      damage:base*factor,
      ...(factor>1 && {critical:true,targetPosition:{...enemy.position}}),
      position: { ...enemy.position },
      element: projectile.element,
      // 爆炸继承母弹的法术 id：这样「火球炸出来的伤害」还能归到火球头上
      spellId: projectile.spellId,
      source: "explosion",
    });
    if (enemy.hp <= 0) killEnemy(state, enemy);
  }

  state.events.push({
    type: "explosion",
    projectileId: projectile.id,
    position: { ...origin },
    radius: spec.radius,
    affected,
    element: projectile.element,
  });

  // 地形破坏：与「敌人受伤」是两个独立结算对象，同一次爆炸只写一次地形。
  // 顺序上先结算实体伤害、再写地形，两者互不读取对方的中间结果；
  // 地形写完之后，后续任何碰撞查询读到的都已经是新地形（破坏立即生效）。
  const terrain = state.terrain;
  if (terrain) {
    affectTerrain(state, terrain, projectile, dig?.at ?? origin, Math.max(spec.radius, dig?.radius ?? 0),
      Math.max(terrainPowerFromDamage(spec.damage), dig?.power ?? 0));
  }
}

/**
 * 让角色主动技能（E/Q 大招）复用同一套范围爆炸结算。
 *
 * 为什么不复制一份范围伤害逻辑：爆炸的衰减、上限、事件形状都被测试钉住了，
 * 第二份实现迟早会漂移。这里构造一个「纯载体」投射物交给 resolveExplosion，
 * 它立即在 origin 结算，伤害/事件/击杀都走原有权威路径。
 *
 * 返回这次爆炸的实际命中数（由事件流统计，便于上层做 HUD 与自测断言）。
 */
export function detonatePlayerArea(
  state: CombatState,
  origin: Vec3,
  spec: {
    radius: number; damage: number; falloff: number;
    field?: { kind: SpellField["kind"]; lifetime: number };
  },
  spellId: string,
  element: ElementId = "fire",
): number {
  const before = state.events.length;
  const carrier: ProjectileState = {
    id: state.nextProjectileId++,
    spellId,
    element,
    owner: "player",
    position: { ...origin },
    velocity: { x: 0, y: 0, z: 0 },
    damage: 0,
    radius: 0,
    lifetime: 0,
    age: 0,
    alive: false,
    homing: false,
    payload: null,
    triggered: false,
    chain: 0,
    explosion: { radius: spec.radius, damage: spec.damage, falloff: spec.falloff },
  };
  resolveExplosion(state, carrier, origin);
  if (spec.field) {
    leaveSpellField(state, {
      id: carrier.id, spellId, position: carrier.position, damage: spec.damage, weave: { field: spec.field.kind },
    }, spec.field.lifetime);
  }
  let hits = 0;
  for (let i = before; i < state.events.length; i += 1) {
    if (state.events[i]?.type === "projectile-hit") hits += 1;
  }
  return hits;
}

/** 生成一发玩家技能的投射物（与法杖走同一套投射物运行时，便于统一表现与命中结算） */
export function spawnSkillProjectile(
  state: CombatState,
  options: {
    spellId: string;
    element: ElementId;
    origin: Vec3;
    direction: Vec3;
    speed: number;
    damage: number;
    radius: number;
    lifetime: number;
    explosion: { radius: number; damage: number; falloff: number } | null;
  },
): ProjectileState {
  const projectile: ProjectileState = {
    id: state.nextProjectileId++,
    spellId: options.spellId,
    element: options.element,
    owner: "player",
    position: { ...options.origin },
    velocity: vec3Scale(options.direction, options.speed),
    damage: options.damage,
    radius: options.radius,
    lifetime: options.lifetime,
    age: 0,
    alive: true,
    homing: false,
    payload: null,
    triggered: false,
    chain: 0,
    explosion: options.explosion,
  };
  state.projectiles.push(projectile);
  return projectile;
}

/* ------------------------------------------------------------------ 敌人行为（AI 0.1） */

/**
 * 受击反馈：硬直 + 击退。
 *
 * 只写状态量，不改位置——位移统一由下一步的地形解算处理，
 * 所以击退不会把敌人推进墙里（这是「两套碰撞」最容易翻车的地方）。
 * 前摇/突进期间不打断：预警一旦发出就必须走完，否则玩家看到的是假预警。
 */
function applyEnemyHit(enemy: EnemyState, dirX: number, dirZ: number, strength: number): void {
  const resist = clamp(enemy.params.knockbackResist, 0, 1);
  const scale = 1 - resist;
  if (scale > 0 && strength > 0) {
    enemy.knockbackX += dirX * strength * scale;
    enemy.knockbackZ += dirZ * strength * scale;
    enemy.knockbackLeft = Math.max(enemy.knockbackLeft, 0.18);
  }
  const busy = enemy.windupTimer > 0 || enemy.ai.lungeLeft > 0;
  if (!busy) enemy.ai.hurtLeft = Math.max(enemy.ai.hurtLeft, enemy.params.hurtStagger * scale);
}

/**
 * 播预警。
 *
 * 一次前摇只发一次事件（不是每帧刷），事件里带形状/方向/落点：
 * - 圆：近战落点
 * - 直线/扇形：弓手/法师的射击方向
 * - 环：范围技能的落点（玩家看到之后走出去就能躲开）
 */
function telegraphOf(enemy: EnemyState, spec: EnemyAttackSpec): Extract<CombatEvent, { type: "enemy-telegraph" }> {
  const isArea = spec.kind === "aoe";
  const center = isArea
    ? { x: enemy.ai.targetX, y: 0, z: enemy.ai.targetZ }
    : { x: enemy.position.x, y: 0, z: enemy.position.z };
  return {
    type: "enemy-telegraph",
    ...(enemy.critical && {critical:true}),
    enemyId: enemy.id,
    position: center,
    kind: enemy.behavior,
    radius: spec.telegraphRadius,
    duration: Math.max(0.01, spec.windup),
    attack: spec.kind,
    shape: spec.shape,
    aimX: enemy.ai.aimX,
    aimZ: enemy.ai.aimZ,
    originX: enemy.position.x,
    originZ: enemy.position.z,
    count: spec.count,
    spread: spec.spread,
  };
}

function pushTelegraph(state: CombatState, enemy: EnemyState, spec: EnemyAttackSpec): void {
  if (state.critical && enemyCriticalAt(state.run.seed,enemy.id,enemy.ai.comboStep)) enemy.critical=true;
  else if (enemy.critical) delete enemy.critical;
  state.events.push(telegraphOf(enemy, spec));
}

/** 读档时恢复未完成的预警。只取当前锁定信息，不重发战斗事件和音效。 */
export function pendingTelegraphs(state: CombatState) {
  const pending = new Set(state.events.filter(e => e.type === "enemy-telegraph").map(e => e.enemyId));
  return state.enemies.flatMap(enemy => {
    if (!enemy.alive || !(enemy.windupTimer > 0) || pending.has(enemy.id)) return [];
    const spec = enemy.attacks.find(a => a.id === enemy.ai.attackSpecId);
    if (!spec) return [];
    const event = telegraphOf(enemy, spec);
    const age = Math.max(0, event.duration - enemy.windupTimer);
    return [{ event, age, remaining: enemy.windupTimer }];
  });
}

/**
 * 敌人投射物。
 *
 * 刻意复用同一条 ProjectileState + updateProjectiles 结算路径：
 * 命中判定、地形扫掠、无敌帧全部沿用既有规则，不新增第二套结算。
 */
function spawnEnemyProjectile(
  state: CombatState,
  enemy: EnemyState,
  spec: EnemyAttackSpec,
  dirX: number,
  dirZ: number,
  spawnIndex: number,
): Vec3 {
  // 多发弹幕沿射击线横向展开一点，避免所有弹丸从同一个点出生后互相重叠
  const lateral = (spawnIndex % 3) * 0.18 - 0.18;
  const origin: Vec3 = { x: enemy.position.x - dirZ * lateral, y: 1, z: enemy.position.z + dirX * lateral };
  const projectileSpec = spec.projectile;
  const projectile: ProjectileState = {
    id: state.nextProjectileId++,
    spellId: "enemy.bolt",
    ...(enemy.critical && {critical:true}),
    element: "arcane",
    owner: "enemy",
    position: origin,
    velocity: vec3Scale({ x: dirX, y: 0, z: dirZ }, projectileSpec?.speed ?? 14),
    damage: projectileSpec?.damage ?? spec.damage,
    radius: projectileSpec?.radius ?? 0.35,
    lifetime: projectileSpec?.lifetime ?? 3,
    age: 0,
    alive: true,
    homing: false,
    payload: null,
    triggered: false,
    chain: 0,
    // 敌人弹丸不爆炸：范围伤害只属于玩家构筑，避免「死亡来得毫无预警」；
    // 范围攻击走 enemy-aoe 这条显式路径（有预警、有落点）。
    explosion: null,
  };
  state.projectiles.push(projectile);
  return origin;
}

/**
 * 结算一次敌人攻击。
 *
 * 所有攻击都只是「选择既有结算路径」：
 * 近战/范围 → applyPlayerDamage；远程/弹幕 → spawnEnemyProjectile + updateProjectiles。
 * 这里不新增任何伤害公式、也不自己做碰撞。
 */
function executeEnemyAttack(state: CombatState, enemy: EnemyState, spec: EnemyAttackSpec): void {
  const aimX = enemy.ai.aimX;
  const aimZ = enemy.ai.aimZ;

  switch (spec.kind) {
    case "melee": {
      // 出手时重新判定距离：玩家在前摇期间跑开就算躲掉
      const distance = horizontalDistance(state.player.position, enemy.position);
      // 旧原型带 whiffRange（= P0 的 attackRange * 1.25），新攻击按「命中半径 + 玩家半径」
      const reach = spec.whiffRange ?? spec.radius + state.player.radius + 0.12;
      if (distance > reach) {
        state.events.push({ type: "enemy-attack-missed", enemyId: enemy.id, position: { ...enemy.position } });
        return;
      }
      applyPlayerDamage(state, enemy.id, spec.damage, "melee",enemy.critical);
      return;
    }
    case "shoot":
    case "bolt": {
      const origin = spawnEnemyProjectile(state, enemy, spec, aimX, aimZ, 0);
      state.events.push({ type: "enemy-fired", enemyId: enemy.id, position: origin, ...(enemy.critical && {critical:true}) });
      return;
    }
    case "barrage": {
      const count = Math.max(1, spec.count ?? 1);
      const spread = Math.max(0, spec.spread ?? 0);
      for (let index = 0; index < count; index += 1) {
        // 扇角均匀分布；count === 1 时正好落在锁定方向
        const t = count === 1 ? 0.5 : index / (count - 1);
        const angle = (t - 0.5) * spread;
        const cos = Math.cos(angle);
        const sin = Math.sin(angle);
        const dirX = aimX * cos - aimZ * sin;
        const dirZ = aimX * sin + aimZ * cos;
        spawnEnemyProjectile(state, enemy, spec, dirX, dirZ, index);
      }
      state.events.push({
        type: "enemy-fired",
        ...(enemy.critical && {critical:true}),
        enemyId: enemy.id,
        position: { x: enemy.position.x, y: 1, z: enemy.position.z },
      });
      return;
    }
    case "aoe": {
      // 落点是前摇开始时锁定的位置：玩家在预警期间离开圈就安全
      const dx = state.player.position.x - enemy.ai.targetX;
      const dz = state.player.position.z - enemy.ai.targetZ;
      const hit = Math.hypot(dx, dz) <= spec.radius + state.player.radius;
      if (hit) applyPlayerDamage(state, enemy.id, spec.damage, "area",enemy.critical);
      state.events.push({
        type: "enemy-aoe",
        ...(state.critical&&{listenerAt:{...state.player.position}}),
        ...(enemy.critical && {critical:true}),
        enemyId: enemy.id,
        position: { x: enemy.ai.targetX, y: 0, z: enemy.ai.targetZ },
        radius: spec.radius,
        damage: spec.damage*(enemy.critical ? CRITICAL_DEFAULTS.enemyMultiplier : 1),
        hit,
      });
      return;
    }
    case "rush":
    case "charge": {
      // 位移已经在 lunge 阶段完成；这里只处理「冲锋结束时已经贴脸」的情况
      const distance = horizontalDistance(state.player.position, enemy.position);
      if (!enemy.ai.lungeHit && distance <= spec.radius + state.player.radius + 0.35) {
        enemy.ai.lungeHit = true;
        applyPlayerDamage(state, enemy.id, spec.damage, "melee",enemy.critical);
      }
      return;
    }
    default: {
      return;
    }
  }
}

/**
 * 敌人主动移动：方向 × 速度 × dt 过地形解算。
 *
 * 返回「有没有被挡住」——追击时靠它决定挖墙。
 * 速度用**真实位移**反算，所以贴墙时 velocity≈0：
 * 渲染层不会出现「顶着墙角原地跑步」的假动作。
 */
function moveEnemy(
  state: CombatState,
  enemy: EnemyState,
  dirX: number,
  dirZ: number,
  speed: number,
  dt: number,
): boolean {
  const fromX = enemy.position.x;
  const fromZ = enemy.position.z;
  const targetX = fromX + dirX * speed * dt;
  const targetZ = fromZ + dirZ * speed * dt;
  const resolved = state.terrain
    ? resolveActorMove(state.terrain, { x: fromX, z: fromZ }, { x: targetX, z: targetZ }, terrainFootprint(enemy.radius))
    : { x: targetX, z: targetZ };

  enemy.position = { x: resolved.x, y: 0, z: resolved.z };
  enemy.velocity = dt > 0 ? { x: (resolved.x - fromX) / dt, y: 0, z: (resolved.z - fromZ) / dt } : vec3();
  return Math.hypot(resolved.x - targetX, resolved.z - targetZ) > 1e-6;
}

/** 击退位移：与主动移动共用地形解算，因此不会把敌人推进墙里 */
function applyKnockback(state: CombatState, enemy: EnemyState, dt: number): void {
  if (enemy.knockbackLeft <= 0) return;

  const from = { x: enemy.position.x, z: enemy.position.z };
  const desired = { x: from.x + enemy.knockbackX * dt, z: from.z + enemy.knockbackZ * dt };
  const resolved = state.terrain
    ? resolveActorMove(state.terrain, from, desired, terrainFootprint(enemy.radius))
    : desired;
  enemy.position = { x: resolved.x, y: 0, z: resolved.z };

  enemy.knockbackLeft = Math.max(0, enemy.knockbackLeft - dt);
  // 指数衰减：击退是「被推一下」，不是被持续加速
  const decay = Math.exp(-dt * 11);
  enemy.knockbackX *= decay;
  enemy.knockbackZ *= decay;
  if (enemy.knockbackLeft === 0) {
    enemy.knockbackX = 0;
    enemy.knockbackZ = 0;
  }
}

/** 把决策层的结果应用到实体上：位移、事件、伤害（伤害仍走既有结算函数） */
function applyEnemyDecision(
  state: CombatState,
  enemy: EnemyState,
  decision: EnemyDecision,
  dt: number,
): void {
  const ai = enemy.ai;

  // 击退先于主动移动：两者都过地形解算，最终位置只由最后一步决定
  applyKnockback(state, enemy, dt);

  const moveLength = Math.hypot(decision.moveX, decision.moveZ);
  if (moveLength > 1e-6 && decision.speedScale > 0) {
    const dirX = decision.moveX / moveLength;
    const dirZ = decision.moveZ / moveLength;
    const traction = Math.min(frostSpeed(state, enemy), surfaceSpeed(state, enemy));
    const blocked = moveEnemy(state, enemy, dirX, dirZ, enemy.speed * decision.speedScale * traction, dt);
    /**
     * 贴墙追人时敌人会挖墙：没有长距离寻路的前提下，这是近战敌人接近玩家的唯一方式。
     * 按 dt 给破坏力（≈ 每秒一次攻击的量），硬岩要挖几秒，而不是一帧穿墙。
     * 只有追击/突进才挖：绕位（reposition）的敌人不应该顺手拆掉玩家用来挡箭的掩体。
     *
     * 挖掘方向必须是「朝玩家」，而不是本步的绕行方向：
     * 绕墙时 steering 会给出切向，沿着切向挖只会把墙两侧啃出两个洞，
     * 挡在中间那格永远不动——World-Runtime 的地形集成测试正是钉住这条 P0 契约。
     */
    if (blocked && state.terrain && (decision.behavior === "chase" || decision.behavior === "attack")) {
      const toPlayerX = state.player.position.x - enemy.position.x;
      const toPlayerZ = state.player.position.z - enemy.position.z;
      const toPlayerLength = Math.hypot(toPlayerX, toPlayerZ);
      if (toPlayerLength > 1e-6) {
        const reach = enemy.radius + 0.35;
        state.terrain.damageCell(
          enemy.position.x + (toPlayerX / toPlayerLength) * reach,
          enemy.position.z + (toPlayerZ / toPlayerLength) * reach,
          terrainPowerFromDamage(enemy.attackDamage) * dt,
        );
      }
    }
  } else {
    enemy.velocity = vec3();
  }

  // 起手：预警（一次前摇只播一次）
  if (decision.startAttack) pushTelegraph(state, enemy, decision.startAttack);
  // 前摇结束：真正出手
  if (decision.fireAttack) executeEnemyAttack(state, enemy, decision.fireAttack);

  // 突进接触伤害：一次突进最多结算一次
  if (ai.lungeLeft > 0 && !ai.lungeHit) {
    const spec = enemy.attacks.find((attack) => attack.id === ai.attackSpecId);
    if (spec) {
      const distance = horizontalDistance(state.player.position, enemy.position);
      if (distance <= enemy.radius + state.player.radius + 0.35) {
        ai.lungeHit = true;
        applyPlayerDamage(state, enemy.id, spec.damage, "melee",enemy.critical);
      }
    }
  }

  // 突进收尾：没撞到就补一条「扑空」，让玩家知道这一下躲掉了
  if (ai.lungeLeft <= 0 && !ai.lungeResolved && (ai.lungeKind === "rush" || ai.lungeKind === "charge")) {
    ai.lungeResolved = true;
    ai.lungeKind = null;
    if (!ai.lungeHit) {
      state.events.push({ type: "enemy-attack-missed", enemyId: enemy.id, position: { ...enemy.position } });
    }
  }

  // 发射的弹丸已独立继承预警。冲刺碰撞前和新的连段蓄力中仍保留锁定。
  if (enemy.critical && enemy.windupTimer<=0 && ai.lungeLeft<=0) delete enemy.critical;

  // Boss 阶段切换：事件里带名字与阶段，表现层/音频层不需要知道是哪个 id
  if (decision.phaseChanged > 0) {
    state.boss.phase = decision.phaseChanged;
    state.boss.enemyId = enemy.id;
    state.events.push({
      type: "boss-phase",
      enemyId: enemy.id,
      phase: decision.phaseChanged,
      name: enemy.name,
      position: { ...enemy.position },
    });
  }
}

/**
 * 敌人主循环。
 *
 * 三层结构，边界很硬：
 * 1. buildEnemyContext：只读世界快照（距离/视线/同伴排斥）；
 * 2. stepEnemyAi：纯状态机，产出意图，不碰伤害；
 * 3. applyEnemyDecision：把意图变成位移与既有伤害结算。
 *
 * 死亡过滤放在最后：这样本步已经结算完的攻击不会被中途打断，
 * 死亡敌人也不会在下一帧继续执行行为（状态机里也会直接返回 dead）。
 */
function updateEnemies(state: CombatState, dt: number): void {
  for (const enemy of state.enemies) {
    if (!enemy.alive) continue;
    const context = buildEnemyContext(state, enemy, enemy.params, dt);
    const decision = stepEnemyAi(enemy, enemy.params, context);
    applyEnemyDecision(state, enemy, decision, dt);
  }

  state.enemies = state.enemies.filter((enemy) => enemy.alive);
}

function updatePickups(state: CombatState, dt: number): void {
  if (!state.run.progressionEnabled) {
    state.pickups.length = 0;
    return;
  }

  for (const orb of state.pickups) {
    if (!orb.alive) continue;
    orb.age += dt;

    const distance = horizontalDistance(orb.position, state.player.position);
    // 拾取半径来自局外永久成长（pickupRadius 天赋），默认 0 增量 = 原行为
    if (distance <= PICKUP_RADIUS + (state.playerMods?.pickupRadiusBonus ?? 0)) {
      orb.alive = false;
      state.events.push({ type: "xp-picked", amount: orb.value, position: { ...orb.position } });
      grantXp(state, orb.value);
      continue;
    }

    moveXpOrb(orb, state, distance, dt);
  }

  state.pickups = state.pickups.filter((orb) => orb.alive);
}

/**
 * 时长检查（**不再**是胜利条件）。
 *
 * 正式规则：击败最终 Boss 才胜利，见 `killEnemy` 里的 `finishRun(state, "victory")`。
 * `durationSeconds` 现在只作为计时/成绩参数（结算里的 `survivedSeconds` 仍会夹到该值），
 * 时间到不会结束这一局，也不会刷出"时间到自动胜利"。
 */
function checkVictory(state: CombatState): void {
  void state;
}

/**
 * 推进一步战斗模拟。
 * 调用方必须传固定 dt（应用层用累积器保证这一点），否则法力恢复、冷却与命中判定都会漂移。
 * 非 playing 阶段（暂停 / 升级 / 结算）直接返回，保证暂停期间模拟时间不推进。
 */
/**
 * 推进所有敌人的元素状态（燃烧 dot / 潮湿与反应冷却倒计时）。
 *
 * 为什么放在 stepCombat 的开头：燃烧伤害必须与模拟时间同步（暂停时不掉血、
 * 读档后按剩余秒数继续烧），并且要在投射物更新之前结算，这样同一帧里
 * 「先烧掉血 → 再判定命中反应」的顺序是确定的、可复现的。
 */
function tickEnemyStatuses(state: CombatState, dt: number): void {
  for (const enemy of state.enemies) {
    if (!enemy.alive) continue;
    if (!enemy.status) continue; // 没有状态的敌人不分配对象，避免无意义的内存抖动
    const damage = tickStatus(enemy.status, dt);
    if (damage <= 0) continue;
    observations(state)?.damage(enemy.id, enemy.hp, damage);
    enemy.hp -= damage;
    if (enemy.hp <= 0) killEnemy(state, enemy);
  }
}

/**
 * 一次元素命中的完整结算入口：施加状态 + （满足条件时）触发元素反应。
 *
 * 三条不变式（改这里之前先读）：
 * 1. 只有这里会新增状态或发起反应；反应伤害本身是非元素的，不会再回到本函数 →
 *    不存在「反应触发反应」的无限递归。
 * 2. 反应的扣血、击杀、事件全部走本文件既有的结算方式，没有第二套伤害系统。
 * 3. 每步反应次数受 MAX_REACTIONS_PER_STEP 约束；超预算时只施加状态，不结算反应。
 */
function applyElementHit(
  state: CombatState,
  enemy: EnemyState,
  element: ElementId,
  damage: number,
  sourceId: number,
  surface = false,
): void {
  if (!enemy.alive) return;
  const status = statusOf(enemy);

  // 由地表引起的二次放电、汽爆只沿畅通路径传播。普通弹体保持已有反应规则。
  const terrain = state.terrain;
  const candidates = surface && terrain && status.wetSeconds > 0 && status.reactionCooldown <= 0 &&
    (element === "fire" || element === "lightning")
    ? state.enemies.filter(other => other === enemy || (other.alive &&
      !sweepTerrain(terrain, enemy.position, vec3Sub(other.position, enemy.position), 1)))
    : state.enemies;
  const plan = resolveElementReaction(candidates, enemy, element, damage, status);
  if (plan && state.reactionsThisStep < MAX_REACTIONS_PER_STEP) {
    state.reactionsThisStep += 1;
    if (plan.clearsWet) status.wetSeconds = 0;
    if (plan.clearsBurn) {
      status.burnSeconds = 0;
      status.burnDps = 0;
    }
    status.reactionCooldown = REACTION_COOLDOWN_SECONDS;
    let total = 0;
    for (const hit of plan.targets) {
      if (!hit.enemy.alive) continue;
      observations(state)?.damage(hit.enemy.id, hit.enemy.hp, hit.amount, sourceId);
      hit.enemy.hp -= hit.amount;
      total += hit.amount;
      if (hit.enemy.hp <= 0) killEnemy(state, hit.enemy);
    }
    state.events.push({
      type: "element-reaction",
      kind: plan.kind,
      position: plan.position,
      radius: plan.radius,
      element,
      damage: total,
      enemyIds: plan.targets.map((hit) => hit.enemy.id),
    });
    return;
  }

  // 没有反应（或在冷却中/超出预算）：只施加本元素的状态
  switch (element) {
    case "fire": {
      const oldPower = status.burnDps;
      applyBurn(status, damage);
      // 弱火只刷新持续时间，保留原强火的伤害归属。
      if (status.burnDps > oldPower) observations(state)?.burn(enemy.id, sourceId);
      break;
    }
    case "ice":
      applyWet(status);
      break;
    default:
      // 雷/毒/奥术目前不单独留状态：雷只有在潮湿目标上才有额外效果（见 reactions.ts）
      break;
  }
}

export function stepCombat(state: CombatState, command: InputCommand, dt: number): void {
  if (state.run.phase !== "playing") return;

  // Tick 先 +1：一次 stepCombat 恰好推进 1 Tick，与 dt 的取值无关，
  // 这样固定步长的调用方（游戏主循环、快进）与测试都共享同一个整数坐标
  state.run.tick += 1;
  state.time += dt;
  state.tick += 1;
  state.run.elapsed += dt;
  // 爆炸预算按步清零：暂停/升级/结算期间 stepCombat 直接返回，不会推进任何爆炸伤害
  state.explosionsThisStep = 0;
  state.reactionsThisStep = 0;
  state.surfaceDepositsThisStep = 0;
  state.surfaceEventsThisStep = 0;

  tickEnemyStatuses(state, dt);
  updatePlayer(state, command, dt);
  regenerateMana(state.weapon.wand, state.weapon.state, dt);
  // 没有意图就退回「有目标就自动开火」，保证旧调用方行为不变
  tryCast(state, command.cast ?? autoCastIntent(state));
  advanceSurfaces(state, dt, strikeSpell, enemy => applyWet(statusOf(enemy)));
  advanceFields(state, dt, strikeSpell, applyEnemyHit);
  updateProjectiles(state, dt);
  if (!state.player.alive && state.run.phase === "playing") {
    finishRun(state, state.run.bossDefeated ? "victory" : "gameover");
  }
  // 触发载荷在投射物结算之后统一激活：同一帧内的多次触发按命中顺序先进先出，
  // 避免在遍历投射物数组时插入新实体（也会让重复伤害变得可解释）
  processPendingTriggers(state);
  updateEnemies(state, dt);
  updateSpawner(state, dt);
  updatePickups(state, dt);
  checkVictory(state);
}
