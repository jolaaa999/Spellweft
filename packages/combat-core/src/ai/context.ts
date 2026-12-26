import type { CombatState, EnemyState } from "../types";
import type { EnemyAiParams, EnemyContext } from "./types";

/**
 * 每步构建决策层需要的世界快照。
 *
 * 为什么要单独一层：状态机本身必须是纯函数（只读 ctx，写自己的 ai 状态），
 * 这样单测可以直接喂一个人造 ctx，不需要造整个世界。
 */

/** 视线重算间隔：地形射线不便宜，用它把采样频率压到 6~8Hz */
function shouldRefreshSight(enemy: EnemyState): boolean {
  return enemy.ai.thinkLeft <= 0;
}

/**
 * 直线视线判定。
 *
 * 用 TerrainService.castRay：射线命中 = 中间有墙/未知区域。
 * 未加载区块按「看不见」处理——「不知道」不能被当成「视野通畅」，
 * 否则弓手会隔着还没生成的区块对玩家射击。
 */
function computeLineOfSight(state: CombatState, enemy: EnemyState, distance: number): boolean {
  const terrain = state.terrain;
  if (!terrain) return true;
  if (distance <= 1e-3) return true;
  // 终点退回玩家半径，避免射线打到玩家脚下的地面格
  const maxDistance = Math.max(0, distance - state.player.radius * 0.5);
  if (maxDistance <= 0) return true;
  const hit = terrain.castRay(
    { x: enemy.position.x, z: enemy.position.z },
    { x: state.player.position.x - enemy.position.x, z: state.player.position.z - enemy.position.z },
    maxDistance,
  );
  if (!hit) return true;
  return false;
}

/** 同伴排斥：把周围过近的敌人推开，避免一队人完全重叠成一个点 */
function computeSeparation(state: CombatState, enemy: EnemyState, params: EnemyAiParams): { x: number; z: number } {
  if (params.separation <= 0) return { x: 0, z: 0 };
  let pushX = 0;
  let pushZ = 0;
  for (const other of state.enemies) {
    if (!other.alive || other.id === enemy.id) continue;
    const dx = enemy.position.x - other.position.x;
    const dz = enemy.position.z - other.position.z;
    const minGap = params.separation + enemy.radius + other.radius;
    const squared = dx * dx + dz * dz;
    if (squared > minGap * minGap || squared < 1e-8) continue;
    const gap = Math.sqrt(squared);
    // 越近推力越大；除以 gap 顺便归一化方向
    const strength = (minGap - gap) / minGap;
    pushX += (dx / gap) * strength;
    pushZ += (dz / gap) * strength;
  }
  const length = Math.hypot(pushX, pushZ);
  if (length < 1e-6) return { x: 0, z: 0 };
  // 归一化并夹住长度：一群人的推力不应该把单个敌人推到脱离战斗
  const clamped = Math.min(1, length);
  return { x: (pushX / length) * clamped, z: (pushZ / length) * clamped };
}

export function buildEnemyContext(
  state: CombatState,
  enemy: EnemyState,
  params: EnemyAiParams,
  dt: number,
): EnemyContext {
  const player = state.player;
  const dx = player.position.x - enemy.position.x;
  const dz = player.position.z - enemy.position.z;
  const distance = Math.hypot(dx, dz);
  const inverse = distance > 1e-6 ? 1 / distance : 0;

  const ai = enemy.ai;
  if (shouldRefreshSight(enemy)) {
    ai.lineOfSight = computeLineOfSight(state, enemy, distance);
    ai.thinkLeft = Math.max(0.02, params.thinkInterval);
  } else {
    ai.thinkLeft -= dt;
  }

  const separation = computeSeparation(state, enemy, params);

  return {
    tick: state.tick,
    dt,
    player: {
      position: player.position,
      velocity: player.velocity,
      hp: player.hp,
      maxHp: player.maxHp,
      radius: player.radius,
      alive: player.alive,
    },
    distance,
    toPlayerX: dx * inverse,
    toPlayerZ: dz * inverse,
    lineOfSight: ai.lineOfSight,
    separationX: separation.x,
    separationZ: separation.z,
    terrain: state.terrain,
    rng: state.run,
  };
}
