/**
 * 确定性随机源。
 *
 * 为什么单独抽一层：洗牌必须可复现（同种子 ⇒ 同顺序），而解释器本身不能持有全局状态，
 * 也不允许直接调用 Math.random()（那样会让「同种子复现」和预览/实战一致性同时失效）。
 * 所以这里只提供两样东西：
 * 1. 一个最小接口 CastRng —— 外部（战斗侧 RunState.rng、测试）注入自己的实现；
 * 2. 一个可持久化状态的默认实现 —— 状态是 32 位整数，能直接写回 WandRuntimeState，
 *    于是「洗牌洗到一半」的存档也能原样恢复。
 */

/** 解释器唯一允许使用的随机接口 */
export interface CastRng {
  /** 返回 [0, 1) 的确定性随机数 */
  next(): number;
}

/** 带可持久化状态的默认实现 */
export interface SeededRng extends CastRng {
  /** 当前内部状态；写回法杖状态即可让随机序列跟着存档走 */
  readonly state: number;
}

/**
 * mulberry32：32 位状态、无浮点累积误差、实现短小。
 * 与战斗侧 RunState.rng 属于同一族算法，便于「一个种子复现整局」。
 */
export function createSeededRng(seed: number): SeededRng {
  let state = seed >>> 0;
  return {
    get state() {
      return state;
    },
    next() {
      state = (state + 0x6d2b79f5) >>> 0;
      let t = state;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    },
  };
}

/**
 * 由法杖 id 派生的初始种子。
 *
 * 为什么要一个「默认种子」：解释器是纯函数，没人注入 rng 时也必须给出确定结果，
 * 否则同一根法杖每次运行都会洗出不同顺序，预览和实战就会对不上。
 * 注意：它只保证「同 id ⇒ 同序列」，并不提供每局不同的随机性——
 * 需要每局不同时，由调用方注入 RunState.rng（见 evaluator 的 params.rng）。
 */
export function deriveWandSeed(key: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < key.length; index += 1) {
    hash ^= key.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

/**
 * Fisher–Yates 洗牌（从后往前），返回新数组，不改动入参。
 *
 * 用 Fisher–Yates 而不是「随机排序」的理由：每一步只依赖一次 rng.next()，
 * 抽取次数固定为 n-1，序列完全由种子决定，才好写「同种子一致 / 不同种子不同」的测试。
 */
export function shuffleWith<T>(items: readonly T[], rng: CastRng): T[] {
  const result = items.slice();
  for (let index = result.length - 1; index > 0; index -= 1) {
    const swapWith = Math.floor(rng.next() * (index + 1));
    const carried = result[index] as T;
    result[index] = result[swapWith] as T;
    result[swapWith] = carried;
  }
  return result;
}
