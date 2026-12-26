import { createAiState, resolveAiParams, resolveArchetype, resolveAttacks } from "./ai/profiles";
import type { EnemyAiParams } from "./ai/types";
import { vec3, type Vec3 } from "./math";
import type { CombatState, EnemyDefinition, EnemyState, PlayerState } from "./types";

/** 玩家基础数值：P-1.1 仍然只有一个角色，但生命与受击保护需要支撑 5 分钟单局 */
export const PLAYER_DEFAULTS = {
  maxHp: 130,
  radius: 0.55,
  moveSpeed: 6.5,
  dashSpeedMultiplier: 3,
  dashDuration: 0.16,
  dashCooldown: 0.9,
  /** 受击后的无敌时间，避免多只怪同帧叠死造成「突然死亡」 */
  hitInvulnerability: 0.6,
  /** 自动锁敌的最大距离 */
  castRange: 26,
  /** 施法起点相对角色中心的高度 */
  castOriginHeight: 1.2,
} as const;

export function createPlayer(position: Vec3 = vec3(0, 0, 0)): PlayerState {
  return {
    position: { ...position },
    velocity: vec3(),
    hp: PLAYER_DEFAULTS.maxHp,
    maxHp: PLAYER_DEFAULTS.maxHp,
    radius: PLAYER_DEFAULTS.radius,
    yaw: 0,
    dashTimer: 0,
    dashCooldown: 0,
    invulnerableTimer: 0,
    alive: true,
  };
}

export function createEnemy(id: number, definition: EnemyDefinition, position: Vec3): EnemyState {
  // 初始攻击计时错开一点，避免同一帧刷出来的一群敌人同时出手
  const initialAttackTimer = 0.4 + (id % 5) * 0.12;
  const archetype = resolveArchetype(definition);
  // 攻击表在实体创建时解析一次：决策层每 Tick 都读它，不能在热路径里重建数组
  const attacks = resolveAttacks(definition);

  return {
    id,
    definitionId: definition.id,
    position: { ...position },
    velocity: vec3(),
    hp: definition.maxHp,
    maxHp: definition.maxHp,
    radius: definition.radius,
    speed: definition.speed,
    attackDamage: definition.attackDamage,
    attackRange: definition.attackRange,
    attackCooldown: definition.attackCooldown,
    attackTimer: initialAttackTimer,
    windupTimer: 0,
    windupDuration: definition.windup ?? 0.45,
    behavior: definition.behavior ?? "melee",
    preferredRange: definition.preferredRange ?? definition.attackRange,
    projectile: definition.projectile ?? null,
    color: definition.color,
    name: definition.name,
    xp: definition.xp ?? 8,
    alive: true,
    archetype,
    attacks,
    ai: createAiState(attacks, initialAttackTimer),
    params: enemyAiParams(definition),
    isBoss: definition.isBoss ?? archetype === "guardian",
    knockbackX: 0,
    knockbackZ: 0,
    knockbackLeft: 0,
  };
}

/**
 * 解析后的行为参数缓存。
 * 决策层每 Tick 都要读参数，逐帧合并对象会产生大量临时对象；按定义 id 缓存一份即可。
 * 缓存键是 definition.id，内容来自 definition —— 单测改了定义要显式清缓存。
 */
const paramsCache = new Map<string, EnemyAiParams>();

export function enemyAiParams(definition: EnemyDefinition): EnemyAiParams {
  const cached = paramsCache.get(definition.id);
  if (cached) return cached;
  const params = resolveAiParams(definition);
  paramsCache.set(definition.id, params);
  return params;
}

/** 测试专用：丢掉参数缓存，保证改了定义对象之后能重新解析 */
export function clearEnemyAiParamsCache(): void {
  paramsCache.clear();
}

/**
 * 生成一只敌人。
 *
 * Boss 会顺手点亮 state.boss：Boss 的存在是「局级状态」，不能只靠扫 enemies 数组——
 * 敌人死了就从数组里过滤掉了，那样「Boss 已击杀」这条信息会跟着一起消失。
 */
export function spawnEnemy(state: CombatState, definition: EnemyDefinition, position: Vec3): EnemyState {
  const enemy = createEnemy(state.nextEnemyId++, definition, position);
  state.enemies.push(enemy);
  if (enemy.isBoss) {
    state.boss.spawned = true;
    state.boss.enemyId = enemy.id;
    state.boss.phase = 1;
  }
  return enemy;
}
