/**
 * 可复现随机数（mulberry32 + FNV-1a 种子折叠）。
 *
 * 为什么本包自己实现一份而不是依赖 combat-core：
 * 1) 成长系统要求「不依赖、不修改原有 Combat Core」，必须能单独跑测试；
 * 2) 随机流必须留在本包内部，才能保证「同一账号 + 同一种子 = 同一套起始法术」。
 * 算法与 combat-core/src/random.ts 完全一致，整合 Agent 可以用同一个种子对齐两边的随机流。
 */

/** 32 位随机状态载体；直接以纯数据保存，方便塞进 Save Core 的快照 */
export interface RngState {
  state: number;
}

/** 把数字或字符串种子折叠成 32 位状态。字符串走 FNV-1a，避免不同平台 charCode 差异 */
export function createRngState(seed: number | string): RngState {
  if (typeof seed === "number") {
    // 先混合一次常量，避免相邻种子（1、2、3）产生高度相似的序列
    return { state: (seed ^ 0x9e3779b9) >>> 0 };
  }
  let hash = 0x811c9dc5;
  for (let index = 0; index < seed.length; index += 1) {
    hash ^= seed.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return { state: hash >>> 0 };
}

/** 推进一次随机流，返回 [0, 1)。注意：会修改传入的载体（这是为了能跨帧保存状态） */
export function nextRandom(rng: RngState): number {
  const a = (rng.state + 0x6d2b79f5) | 0;
  rng.state = a;
  let t = Math.imul(a ^ (a >>> 15), 1 | a);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

/** 取 [0, maxExclusive) 的整数 */
export function randomInt(rng: RngState, maxExclusive: number): number {
  if (maxExclusive <= 0) return 0;
  return Math.min(maxExclusive - 1, Math.floor(nextRandom(rng) * maxExclusive));
}

/** 取 [min, max) 的浮点 */
export function randomRange(rng: RngState, min: number, max: number): number {
  return min + nextRandom(rng) * (max - min);
}

/**
 * Fisher-Yates 洗牌，返回新数组（不改动入参）。
 * 用于「本局起始法术抽样」这类需要可复现顺序的场合。
 */
export function shuffle<T>(rng: RngState, items: readonly T[]): T[] {
  const result = items.slice();
  for (let index = result.length - 1; index > 0; index -= 1) {
    const swapIndex = randomInt(rng, index + 1);
    const temp = result[index];
    result[index] = result[swapIndex];
    result[swapIndex] = temp;
  }
  return result;
}

/** 深拷贝一份随机状态，用于「预览不消耗随机流」的场景 */
export function cloneRngState(rng: RngState): RngState {
  return { state: rng.state };
}
