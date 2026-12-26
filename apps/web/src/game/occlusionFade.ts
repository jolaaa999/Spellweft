/**
 * 大型场景物件遮挡渐隐（纯逻辑）
 *
 * 只做几何判定与透明度插值，不碰 Babylon 对象，方便单测。
 *
 * 判定口径：物件是否落在「相机 → 玩家」这条视线的二维投影上，且落在两者之间。
 * 只在真正遮挡时才渐隐：远处的树、玩家身后的树都不受影响。
 *
 * 注意不要用"离相机多近"这种启发式代替——那只会在玩家路过时把身边所有大件都变半透明，
 * 玩家没被挡住也会看到一片透光，反而更糟。
 */

/** 渐隐时的目标不透明度。留一点轮廓，避免物件"凭空消失"。 */
export const OCCLUDED_ALPHA = 0.28;

/**
 * 渐隐插值单帧允许的最大 dt（秒）。
 *
 * 引擎在切标签页回来、首帧编译着色器、GC 卡顿时可能一次给出几百毫秒；
 * 不截断的话这一帧的渐隐步长会变成「一帧直接跳到目标」，观感上是瞬变而不是渐隐。
 * 截断后单帧最多走剩余差距的 k = 1 - e^(-9 * 0.1) ≈ 0.5934。
 */
export const MAX_FADE_DT = 0.1;

/**
 * 把引擎原始帧间隔（秒）收进渐隐可接受的范围。
 *
 * 只是把原先写在 PropScatter.applyOcclusionFade 里的 Math.min(raw, 0.1) 提出来，
 * 行为逐字不变（含负值/NaN 原样返回，交给 approachAlpha 的 Math.max(dt, 0) 处理），
 * 目的是让「大 dt 必须被截断」这条规则可以被单测直接钉住。
 */
export function clampFadeDt(rawSeconds: number): number {
  return Math.min(rawSeconds, MAX_FADE_DT);
}

/** 投影参数允许区间：排除相机自身附近与玩家脚下，避免误判。 */
const T_MIN = 0.04;
const T_MAX = 0.97;

/**
 * 点到线段的最短距离平方（XZ 平面）。
 * 线段退化（两端重合）时退化为点距。
 */
export function segmentPointDistanceSq(
  ax: number,
  az: number,
  bx: number,
  bz: number,
  px: number,
  pz: number,
): number {
  const dx = bx - ax;
  const dz = bz - az;
  const lenSq = dx * dx + dz * dz;
  let t = 0;
  if (lenSq > 1e-9) {
    t = ((px - ax) * dx + (pz - az) * dz) / lenSq;
    if (t < 0) t = 0;
    else if (t > 1) t = 1;
  }
  const cx = ax + dx * t;
  const cz = az + dz * t;
  const ex = px - cx;
  const ez = pz - cz;
  return ex * ex + ez * ez;
}

/**
 * 物件（以 XZ 平面上的圆近似，半径 = 广告牌半宽）是否挡在相机与玩家之间。
 *
 * @param ax,az 相机位置
 * @param bx,bz 玩家位置
 * @param px,pz 物件中心
 * @param radius 物件半径（世界单位）
 */
export function occludesSegment(
  ax: number,
  az: number,
  bx: number,
  bz: number,
  px: number,
  pz: number,
  radius: number,
): boolean {
  if (radius <= 0) return false;
  const dx = bx - ax;
  const dz = bz - az;
  const lenSq = dx * dx + dz * dz;
  if (lenSq < 1e-6) return false;
  const t = ((px - ax) * dx + (pz - az) * dz) / lenSq;
  if (t <= T_MIN || t >= T_MAX) return false; // 在相机前/玩家身后，不算遮挡
  return segmentPointDistanceSq(ax, az, bx, bz, px, pz) <= radius * radius;
}

/**
 * 透明度朝目标插值一帧。
 * 用指数收敛而不是固定步长，帧率波动时观感一致；两头留死区，收敛后不再抖动。
 *
 * @param current 当前不透明度
 * @param target  目标不透明度
 * @param dt      本帧秒数
 * @param rate    收敛速度（越大越快），默认约 0.22s 完成
 */
export function approachAlpha(current: number, target: number, dt: number, rate = 9): number {
  if (Math.abs(target - current) < 0.002) return target;
  const k = 1 - Math.exp(-Math.max(dt, 0) * rate);
  const next = current + (target - current) * k;
  return Math.abs(target - next) < 0.002 ? target : next;
}

/**
 * 是否该做这一帧的遮挡扫描（分帧节流）。
 * 渐隐插值每帧都要跑（代价只有几个精灵），但遮挡判定要遍历附近物件，必须分帧。
 */
export function shouldScanFrame(frameIndex: number, everyNFrames: number): boolean {
  if (everyNFrames <= 1) return true;
  return frameIndex % everyNFrames === 0;
}
