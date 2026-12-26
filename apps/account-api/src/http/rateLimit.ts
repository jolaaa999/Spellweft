/**
 * 进程内固定窗口速率限制。
 *
 * 说明：状态保存在单进程内存里，适合单实例小规模部署；多实例横向扩展时
 * 需要替换成 Redis 等共享存储（接口保持一致即可），README 的部署章节有说明。
 */
export interface RateLimitResult {
  allowed: boolean;
  retryAfterSeconds: number;
}

interface Window {
  count: number;
  resetAt: number;
}

export class RateLimiter {
  private readonly windows = new Map<string, Window>();

  constructor(
    private readonly limit: number,
    private readonly windowMs: number,
    private readonly now: () => number = Date.now,
  ) {}

  hit(key: string): RateLimitResult {
    if (this.limit <= 0) return { allowed: true, retryAfterSeconds: 0 };

    const current = this.now();
    const existing = this.windows.get(key);
    if (!existing || existing.resetAt <= current) {
      this.windows.set(key, { count: 1, resetAt: current + this.windowMs });
      // 顺手清理过期窗口，避免长跑进程的 Map 无界增长
      this.prune(current);
      return { allowed: true, retryAfterSeconds: 0 };
    }

    existing.count += 1;
    if (existing.count > this.limit) {
      return {
        allowed: false,
        retryAfterSeconds: Math.max(1, Math.ceil((existing.resetAt - current) / 1000)),
      };
    }
    return { allowed: true, retryAfterSeconds: 0 };
  }

  reset(): void {
    this.windows.clear();
  }

  private prune(current: number): void {
    if (this.windows.size < 1024) return;
    for (const [key, window] of this.windows) {
      if (window.resetAt <= current) this.windows.delete(key);
    }
  }
}
