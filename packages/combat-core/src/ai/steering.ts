import { terrainFootprint } from "../terrain";
import type { EnemyState } from "../types";
import type { EnemyContext } from "./types";

/**
 * 轻量避障 / 绕行（任务书 §6）。
 *
 * 为什么不做完整 A*：
 * 世界是流式加载 + 可破坏的，把地形镜像成一张静态格网再跑 EasyStar，
 * 等于给「哪里的墙能走」造了第二个权威——加载/破坏一次没同步，敌人就会穿墙。
 * 本轮改成「朝玩家的直线 + 前方探针 + 贴墙绕行 + 方向记忆」：
 * - 成本只有几次圆查询；
 * - 地形怎么变，下一探针立刻看到新地形，不需要重建任何索引；
 * - 留了 navLeft / navSign 的粘滞窗口，所以贴墙时不会左右抖。
 *
 * 真需要长距离绕路（迷宫式地形）时，应该由 world-runtime 提供一张「可走格网」
 * 查询（世界模块本来就持有地形分区与加载状态），战斗核心只消费查询结果，
 * 而不是在战斗核心里再造一套寻路索引。本轮没有做，见 ADR-0001 的遗留项。
 */

/** 探针长度：至少 0.9，保证 0.5 半径的敌人能提前一帧看到墙 */
function probeLength(enemy: EnemyState): number {
  return Math.max(0.9, enemy.radius * 2.2);
}

/** 前方是否可以站人（被挡或未知都算不可走） */
function isClear(ctx: EnemyContext, x: number, z: number, enemy: EnemyState): boolean {
  const terrain = ctx.terrain;
  if (!terrain) return true;
  const query = terrain.queryCircle(x, z, terrainFootprint(enemy.radius));
  return !query.blocked && !query.touchesUnloaded;
}

/** 沿某个方向采样 3 个点打分：能走的位置越多、离玩家越近，分越高 */
function scoreDirection(
  ctx: EnemyContext,
  enemy: EnemyState,
  dirX: number,
  dirZ: number,
): number {
  const length = probeLength(enemy);
  let score = 0;
  for (let step = 1; step <= 3; step += 1) {
    const reach = (length * step) / 3;
    const x = enemy.position.x + dirX * reach;
    const z = enemy.position.z + dirZ * reach;
    if (!isClear(ctx, x, z, enemy)) break;
    // 通路检查通过后，越接近玩家方向的通路越优
    const toPlayer = -(x - ctx.player.position.x) * dirX - (z - ctx.player.position.z) * dirZ;
    score += 1 + Math.min(1, toPlayer * 0.05 + 1) * 0.1;
  }
  return score;
}

/** 直接路可以走就用直接路（不引入任何额外偏转，保证直线追击手感） */
function directPathClear(ctx: EnemyContext, enemy: EnemyState, dirX: number, dirZ: number): boolean {
  return scoreDirection(ctx, enemy, dirX, dirZ) >= 3;
}

/**
 * 规划本步移动方向（写回 enemy.ai 的方向记忆）。
 *
 * 输入是「想去哪」的期望方向，输出是「实际怎么走」的方向。
 * 这里不改位置、不改速度——真正的位移仍然由 Combat Core 的
 * resolveActorMove 解算，因此不会出现两套碰撞。
 */
export function planSteer(ctx: EnemyContext, enemy: EnemyState, desiredX: number, desiredZ: number): void {
  const ai = enemy.ai;
  const length = Math.hypot(desiredX, desiredZ);
  if (length < 1e-6) {
    ai.navX = 0;
    ai.navZ = 0;
    ai.navLeft = 0;
    return;
  }
  const dirX = desiredX / length;
  const dirZ = desiredZ / length;

  // 没有地形 / 直线畅通：保持期望方向，并清掉绕行记忆
  if (!ctx.terrain || directPathClear(ctx, enemy, dirX, dirZ)) {
    ai.navX = dirX;
    ai.navZ = dirZ;
    ai.navLeft = 0;
    return;
  }

  // 两个切向：左旋 / 右旋。方向记忆未过期时优先沿用上一次的选择（防抖动）
  const leftX = -dirZ;
  const leftZ = dirX;
  const rightX = dirZ;
  const rightZ = -dirX;
  const leftScore = scoreDirection(ctx, enemy, leftX, leftZ);
  const rightScore = scoreDirection(ctx, enemy, rightX, rightZ);

  let sign: number;
  if (ai.navLeft > 0 && ai.navSign !== 0) {
    // 粘滞窗口内只在地形变化明显时改主意：否则贴墙时会左右横跳
    const currentScore = ai.navSign > 0 ? leftScore : rightScore;
    const otherScore = ai.navSign > 0 ? rightScore : leftScore;
    sign = otherScore > currentScore + 1 ? -ai.navSign : ai.navSign;
  } else if (leftScore === rightScore) {
    // 完全对称时用确定性随机选边：同一种子必定同一条路线。
    // 取高位而不是 % 2：LCG 的最低位周期短，直接用会让所有敌人同步左右摆。
    sign = ((ctx.rng.rng ^ (ctx.rng.rng >>> 15)) >>> 3) % 2 === 0 ? 1 : -1;
  } else {
    sign = leftScore > rightScore ? 1 : -1;
  }

  const tangentX = sign > 0 ? leftX : rightX;
  const tangentZ = sign > 0 ? leftZ : rightZ;

  // 绕行时仍然保留一点「想去的方向」，避免沿着墙一直滑到远离玩家
  const blendX = tangentX * 0.82 + dirX * 0.4;
  const blendZ = tangentZ * 0.82 + dirZ * 0.4;
  const blendLength = Math.hypot(blendX, blendZ);
  if (blendLength < 1e-6) {
    ai.navX = dirX;
    ai.navZ = dirZ;
    return;
  }

  ai.navX = blendX / blendLength;
  ai.navZ = blendZ / blendLength;
  ai.navSign = sign;
  // 0.4 秒的粘滞：60Hz 下约 24 帧，足够走过一格窄门而不会中途反向
  ai.navLeft = 0.4;
}

/** 决策层每步可调用：推进方向记忆的剩余时间 */
export function tickSteerMemory(enemy: EnemyState, dt: number): void {
  if (enemy.ai.navLeft > 0) enemy.ai.navLeft = Math.max(0, enemy.ai.navLeft - dt);
}
