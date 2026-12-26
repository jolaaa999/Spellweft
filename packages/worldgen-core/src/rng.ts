/**
 * 确定性随机数工具。
 *
 * 设计原则（对应任务要求 4 / 8）：
 * - 所有随机都必须来自「显式种子」，禁止模块级全局 RNG 状态。
 * - 同一组 (seed, 标识...) 永远得到同一串随机数，与调用顺序无关。
 *   这是「Chunk 生成顺序无关」与「确定性存档恢复」的基础。
 */

/** 32 位种子化随机流（mulberry32 变体，单状态、无全局副作用） */
export interface Rng {
  /** 当前 RNG 的种子，便于派生子 RNG 时保持可追溯 */
  readonly seed: number;
  /** [0, 1) 浮点 */
  next(): number;
  /** 32 位无符号整数 */
  uint32(): number;
  /** 闭区间整数 [min, max] */
  int(min: number, max: number): number;
  /** 半开区间浮点 [min, max) */
  range(min: number, max: number): number;
  /** 以概率 p 命中 */
  chance(p: number): boolean;
  /** 等概率取一个元素（空数组会抛错，避免静默产出 undefined） */
  pick<T>(items: readonly T[]): T;
  /** 洗牌，返回新数组，不改动入参 */
  shuffle<T>(items: readonly T[]): T[];
  /** 按权重取一个元素；总权重为 0 时退化为等概率 */
  weighted<T>(items: readonly T[], weightOf: (item: T) => number): T;
  /** 派生子 RNG：同一父种子下多个互不干扰的随机流 */
  fork(label: string): Rng;
}

/** FNV-1a 32 位字符串哈希：把可读标签（如 "topology"）稳定映射为数值种子 */
export function hashString(input: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

/**
 * 把若干整数混合成一个新种子。
 * 使用 xorshift + 乘法雪崩，保证相邻输入（如相邻 chunk 坐标）也能得到差异明显的结果，
 * 否则相邻 Chunk 会拿到高度相关的随机流，地形出现肉眼可见的重复。
 */
export function mix32(...values: number[]): number {
  let hash = 0x9e3779b9;
  for (const value of values) {
    hash = (hash ^ Math.imul(value | 0, 0x85ebca6b)) >>> 0;
    hash = (hash ^ (hash >>> 13)) >>> 0;
    hash = Math.imul(hash, 0xc2b2ae35) >>> 0;
    hash = (hash ^ (hash >>> 16)) >>> 0;
    hash = (hash + 0x7f4a7c15) >>> 0;
  }
  return hash >>> 0;
}

/** 世界种子归一化：字符串走哈希，数字取整取模，保证「同输入同世界」 */
export function toSeedNumber(seed: string | number): number {
  if (typeof seed === "number") {
    if (!Number.isFinite(seed)) {
      throw new RangeError("worldSeed 必须是有限数字或字符串");
    }
    // 归一到 uint32，负号通过取反参与混合，避免 -1 与 4294967295 撞种子
    const normalized = Math.abs(Math.trunc(seed)) >>> 0;
    return seed < 0 ? mix32(normalized, 0x5bf03635) : normalized;
  }
  if (seed.length === 0) {
    throw new RangeError("worldSeed 不能是空字符串");
  }
  return hashString(seed);
}

const UINT32_MAX = 4294967296;

/** 由种子创建随机流 */
export function createRng(seed: number): Rng {
  let state = (seed >>> 0) || 0x9e3779b9;
  const nextUint = (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1) >>> 0;
    t = (t ^ (t + Math.imul(t ^ (t >>> 7), t | 61))) >>> 0;
    return (t ^ (t >>> 14)) >>> 0;
  };
  const rng: Rng = {
    seed: seed >>> 0,
    next: () => nextUint() / UINT32_MAX,
    uint32: nextUint,
    int(min, max) {
      const lo = Math.min(min, max);
      const hi = Math.max(min, max);
      return lo + Math.floor(rng.next() * (hi - lo + 1));
    },
    range(min, max) {
      return min + rng.next() * (max - min);
    },
    chance(p) {
      if (p <= 0) return false;
      if (p >= 1) return true;
      return rng.next() < p;
    },
    pick(items) {
      if (items.length === 0) throw new RangeError("pick 不能对空数组调用");
      return items[rng.int(0, items.length - 1)]!;
    },
    shuffle(items) {
      const copy = items.slice();
      for (let i = copy.length - 1; i > 0; i -= 1) {
        const j = rng.int(0, i);
        const tmp = copy[i]!;
        copy[i] = copy[j]!;
        copy[j] = tmp;
      }
      return copy;
    },
    weighted(items, weightOf) {
      if (items.length === 0) throw new RangeError("weighted 不能对空数组调用");
      const total = items.reduce((sum, item) => sum + Math.max(0, weightOf(item)), 0);
      if (total <= 0) return rng.pick(items);
      let roll = rng.next() * total;
      for (const item of items) {
        roll -= Math.max(0, weightOf(item));
        if (roll <= 0) return item;
      }
      return items[items.length - 1]!;
    },
    fork(label) {
      return createRng(mix32(seed, hashString(label)));
    },
  };
  return rng;
}

/** 位置哈希：同一 (seed, x, y) 恒定得到同一个 uint32（Chunk 边缘连续性的基础） */
export function hashCoords(seed: number, x: number, y: number): number {
  return mix32(seed, x | 0, y | 0);
}

/** 位置哈希归一化到 [0, 1) */
export function hash01(seed: number, x: number, y: number): number {
  return hashCoords(seed, x, y) / UINT32_MAX;
}

export function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

export function clamp01(value: number): number {
  return clamp(value, 0, 1);
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/** 五点平滑：noise 插值使用，保证采样场 C1 连续，相邻 Chunk 边缘不会出现硬折痕 */
export function smoothstep01(t: number): number {
  const x = clamp01(t);
  return x * x * x * (x * (x * 6 - 15) + 10);
}

/** 双线性插值 value noise，返回 [0, 1) */
export function valueNoise2D(seed: number, x: number, y: number): number {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const tx = smoothstep01(x - x0);
  const ty = smoothstep01(y - y0);
  const v00 = hash01(seed, x0, y0);
  const v10 = hash01(seed, x0 + 1, y0);
  const v01 = hash01(seed, x0, y0 + 1);
  const v11 = hash01(seed, x0 + 1, y0 + 1);
  return lerp(lerp(v00, v10, tx), lerp(v01, v11, tx), ty);
}

/** 分形叠加噪声（fBm），返回 [0, 1) */
export function fbm2D(
  seed: number,
  x: number,
  y: number,
  octaves = 3,
  lacunarity = 2,
  gain = 0.5,
): number {
  let amplitude = 1;
  let frequency = 1;
  let sum = 0;
  let normalization = 0;
  for (let i = 0; i < octaves; i += 1) {
    sum += valueNoise2D(mix32(seed, i + 1), x * frequency, y * frequency) * amplitude;
    normalization += amplitude;
    amplitude *= gain;
    frequency *= lacunarity;
  }
  return normalization > 0 ? sum / normalization : 0;
}
