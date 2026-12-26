/**
 * VFX 专用伪随机（mulberry32）。
 *
 * 为什么不用 Math.random：
 * - 同一个种子要能复现同一串特效（回归对比、录像核对、性能测量都要可重复）；
 * - 战斗规则层的随机数在 combat-core 里，表现层绝不能去碰它——
 *   单独一条流既保证互不干扰，也不会因为"这次多打了几颗火星"改变游戏结果。
 */
export class Rng {
  private state: number;

  constructor(seed: number) {
    // 0 会让 xor-shift 退化，兜底成 0x9e3779b9
    this.state = (seed >>> 0) || 0x9e3779b9;
  }

  /** [0, 1) */
  next(): number {
    this.state = (this.state + 0x6d2b79f5) >>> 0;
    let t = this.state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  range(min: number, max: number): number {
    return min + (max - min) * this.next();
  }

  /** 以 0 为中心的对称抖动 */
  jitter(amount: number): number {
    return (this.next() * 2 - 1) * amount;
  }

  sign(): number {
    return this.next() < 0.5 ? -1 : 1;
  }
}
