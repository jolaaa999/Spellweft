/**
 * 可复现随机数（mulberry32）。
 * 状态直接存在 RunState.rng 里，因此「同一个种子 + 同一串输入」可以完整重放一局。
 */
export interface RngCarrier {
  rng: number;
}

export function nextRandom(carrier: RngCarrier): number {
  let a = (carrier.rng + 0x6d2b79f5) | 0;
  carrier.rng = a;
  let t = Math.imul(a ^ (a >>> 15), 1 | a);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

export function randomRange(carrier: RngCarrier, min: number, max: number): number {
  return min + nextRandom(carrier) * (max - min);
}

export function randomInt(carrier: RngCarrier, maxExclusive: number): number {
  return Math.min(maxExclusive - 1, Math.floor(nextRandom(carrier) * maxExclusive));
}

/** 按权重抽取索引，权重需为非负数 */
export function weightedIndex(carrier: RngCarrier, weights: number[]): number {
  const total = weights.reduce((sum, weight) => sum + Math.max(0, weight), 0);
  if (total <= 0) return 0;
  let roll = nextRandom(carrier) * total;
  for (let index = 0; index < weights.length; index += 1) {
    roll -= Math.max(0, weights[index] ?? 0);
    if (roll <= 0) return index;
  }
  return weights.length - 1;
}
