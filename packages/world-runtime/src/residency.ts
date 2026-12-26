/**
 * 区块驻留调度：谁必须常驻、什么时候加载、什么时候逐出。
 *
 * ── 为什么调度器在 world-runtime，而不在 world-core ──
 * world-core 只提供「逐出/恢复」的机制（并且刻意不内置策略），
 * 「玩家周围多大范围必须常驻」「每帧最多加载几块」是游戏设计决策，属于运行时。
 *
 * ── 三条硬约束 ──
 * 1. 战斗热路径绝不碰存储：玩家周围 activeRadius 内的区块**永不逐出**，
 *    所以移动/命中/投射物碰撞永远是纯内存查询。
 * 2. 逐出必须先落盘确认再释放：`detachChunk` 之后立刻 `markChunkPersisted` 是不诚实的
 *    （IndexedDB 事务可能还没提交）。这里的顺序是「读载荷 → 暂存 → 等事务 → 释放」。
 * 3. 未加载 ≠ 空气：activeRadius 之外如果还有查询落到 evicted 区块，
 *    world-core 会报 `unloaded`，战斗层按墙处理（`resolveActorMove` 的既有约定），
 *    同时这里会立刻把它排进加载队列。
 *
 * ── 滞回 ──
 * 加载与逐出用两个不同的半径（active+prefetch / evict），中间那段是滞回带；
 * 再加上「刚加载的区块 minResidentMs 内不逐出」，玩家在区块边界来回走不会反复装卸同一块。
 */
import type { ChunkKey, StoredChunkEntry, WorldGrid } from "@spellweft/world-core";

/** 调度参数。半径单位都是「区块」。 */
export interface ResidencyConfig {
  /** 必须常驻的半径：这个范围内绝不逐出（战斗热路径的保证） */
  readonly activeRadius: number;
  /** 预加载半径：提前把区块生成好，避免玩家看到未加载边界 */
  readonly prefetchRadius: number;
  /** 逐出半径：超出这个距离才考虑逐出（必须大于 prefetchRadius，形成滞回带） */
  readonly evictRadius: number;
  /** 每帧最多加载几个区块（单块生成烘焙 4~8ms，必须分帧） */
  readonly loadBudgetPerFrame: number;
  /** 每帧最多启动几个逐出（逐出要等 IndexedDB 事务，必须限量） */
  readonly evictBudgetPerFrame: number;
  /** 同时在途的逐出上限 */
  readonly maxPendingEvictions: number;
  /** 常驻区块硬上限：超过它即便没到 evictRadius 也要按最远优先逐出（内存兜底） */
  readonly maxResidentChunks: number;
  /** 刚加载的区块在这段时间内不逐出（毫秒），防止边界抖动 */
  readonly minResidentMs: number;
}

export const DEFAULT_RESIDENCY_CONFIG: ResidencyConfig = {
  activeRadius: 2,
  prefetchRadius: 3,
  evictRadius: 5,
  loadBudgetPerFrame: 2,
  evictBudgetPerFrame: 2,
  maxPendingEvictions: 2,
  maxResidentChunks: 96,
  minResidentMs: 4000,
};

export type LoadOutcome = "resident" | "restored" | "generated" | "outside" | "blocked";

/** 持久化结果：只有 ok 才代表「事务已提交」 */
export type PersistOutcome =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: "quota" | "io" | "unknown"; readonly message: string };

/**
 * 会话内区块暂存区（异步存储的「受保护待写区」）。
 *
 * 设计要点：stage 是**同步**的，因为逐出流程不允许在帧内 await；
 * 它的语义是「这份载荷现在有主了，别再释放它」。persist 才是一次真实写入。
 * 写失败时调用方只需 discard——grid 里的区块从头到尾没被释放。
 */
export interface ChunkPersistencePort {
  stage(address: ChunkKey, payload: StoredChunkEntry): boolean;
  persist(address: ChunkKey): Promise<PersistOutcome>;
  discard(address: ChunkKey): void;
  /** 同步读回暂存载荷（玩家走回来时可以立刻恢复，不必等异步队列） */
  readStaged(address: ChunkKey): StoredChunkEntry | undefined;
}

/** 调度器对宿主的依赖（WorldRuntime 实现它；测试可以给最小假实现）。 */
export interface ResidencyHost {
  readonly grid: WorldGrid;
  /** 世界坐标 → 区块坐标（调度器用它算半径） */
  chunkOf(worldX: number, worldZ: number): { chunkX: number; chunkZ: number };
  isInsideWorld(chunkX: number, chunkZ: number): boolean;
  /** 同步加载一个区块：resident 直接返回；evicted 走暂存/生成器；ungenerated 生成并烘焙 */
  loadChunkNow(chunkX: number, chunkZ: number): LoadOutcome;
  /** 区块是否 pristine（可零存储重建） */
  isChunkPristine(chunkX: number, chunkZ: number): boolean;
  /** 同步逐出 pristine 区块（走生成器重建路径，不需要存储） */
  evictRegenerableChunk(chunkX: number, chunkZ: number): boolean;
  /** 拷贝一份载荷（不改变驻留状态）；拿不到返回 null */
  readChunkPayload(chunkX: number, chunkZ: number): StoredChunkEntry | null;
  /** 落盘确认后：释放逐格数据并标记 persisted */
  detachPersistedChunk(chunkX: number, chunkZ: number): boolean;
}

/** 一次 tick 的处理结果（测试与 HUD 都用它，避免去猜内部状态）。 */
export interface ResidencyTick {
  readonly loaded: { chunkX: number; chunkZ: number; outcome: LoadOutcome }[];
  readonly evicted: { chunkX: number; chunkZ: number }[];
  readonly startedEvictions: number;
  readonly pendingEvictions: number;
  readonly protectedChunks: number;
}

/** 运行期统计（报告用）。 */
export interface ResidencyStats {
  readonly residentChunks: number;
  readonly evictedChunks: number;
  readonly knownChunks: number;
  readonly protectedChunks: number;
  readonly pendingEvictions: number;
  readonly loadedTotal: number;
  readonly evictedTotal: number;
  readonly evictionFailures: number;
  readonly lastFailure: string | null;
  readonly loadLatencyMs: LatencySummary;
  readonly evictLatencyMs: LatencySummary;
}

export interface LatencySummary {
  readonly samples: number;
  readonly avgMs: number;
  readonly p95Ms: number;
  readonly maxMs: number;
}

/** 从样本算平均/P95/最大值（样本很少时 P95 会等于最大值，这是诚实的）。 */
function summarize(samples: readonly number[]): LatencySummary {
  if (samples.length === 0) return { samples: 0, avgMs: 0, p95Ms: 0, maxMs: 0 };
  const sorted = samples.slice().sort((a, b) => a - b);
  const sum = sorted.reduce((acc, v) => acc + v, 0);
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * 0.95) - 1));
  return {
    samples: sorted.length,
    avgMs: sum / sorted.length,
    p95Ms: sorted[index]!,
    maxMs: sorted[sorted.length - 1]!,
  };
}

/** 延迟样本上限：只保留最近 N 次，避免长局把数组撑大 */
const LATENCY_WINDOW = 256;

export class ChunkResidencyScheduler {
  readonly #config: ResidencyConfig;
  readonly #host: ResidencyHost;
  readonly #persistence: ChunkPersistencePort | null;
  /** ownerId → 受保护区块 key 集合（引用计数式：多个来源保护同一区块互不覆盖） */
  readonly #protection = new Map<string, Set<string>>();
  /** 在途逐出：key → 开始时间 */
  readonly #pending = new Map<string, number>();
  /** 区块加载时刻（毫秒），用于「刚加载不逐出」 */
  readonly #loadedAt = new Map<string, number>();
  readonly #loadSamples: number[] = [];
  readonly #evictSamples: number[] = [];
  #loadedTotal = 0;
  #evictedTotal = 0;
  #lastCenter: { x: number; z: number } = { x: 0, z: 0 };
  #evictionFailures = 0;
  #lastFailure: string | null = null;
  #paused = false;

  constructor(host: ResidencyHost, options: {
    config?: Partial<ResidencyConfig>;
    persistence?: ChunkPersistencePort | null;
  } = {}) {
    this.#host = host;
    this.#config = { ...DEFAULT_RESIDENCY_CONFIG, ...options.config };
    this.#persistence = options.persistence ?? null;
    const c = this.#config;
    // 参数关系必须在构造期就挡住：evictRadius <= prefetchRadius 会让区块刚加载就被逐出
    if (!(c.activeRadius >= 0)) throw new RangeError("activeRadius 必须 >= 0");
    if (!(c.prefetchRadius >= c.activeRadius)) throw new RangeError("prefetchRadius 必须 >= activeRadius");
    if (!(c.evictRadius > c.prefetchRadius)) throw new RangeError("evictRadius 必须 > prefetchRadius（否则没有滞回带）");
    if (!(c.loadBudgetPerFrame >= 0) || !(c.evictBudgetPerFrame >= 0)) {
      throw new RangeError("每帧预算必须 >= 0");
    }
  }

  get config(): ResidencyConfig {
    return this.#config;
  }

  /**
   * 暂停调度（存档采集期间调用）。
   * 采集窗口里不允许改变驻留状态：否则快照的枚举对象会在采集途中变化。
   */
  pause(): void {
    this.#paused = true;
  }

  resume(): void {
    this.#paused = false;
  }

  get paused(): boolean {
    return this.#paused;
  }

  /** 注册受保护区块（玩家/投射物/传送目标/战斗事件引用）。ownerId 相同则覆盖。 */
  protect(ownerId: string, chunks: readonly { chunkX: number; chunkZ: number }[]): void {
    const set = new Set<string>();
    for (const chunk of chunks) set.add(chunk.chunkX + "," + chunk.chunkZ);
    if (set.size === 0) this.#protection.delete(ownerId);
    else this.#protection.set(ownerId, set);
  }

  release(ownerId: string): void {
    this.#protection.delete(ownerId);
  }

  isProtected(chunkX: number, chunkZ: number): boolean {
    const key = chunkX + "," + chunkZ;
    for (const set of this.#protection.values()) if (set.has(key)) return true;
    return false;
  }

  /**
   * 每帧一次：加载（近 → 远，带预算）→ 然后逐出（远 → 近，带预算）。
   * 顺序按 world-core 文档的建议：先保住玩家附近，最后才释放远处。
   */
  tick(center: { x: number; z: number }, nowMs: number): ResidencyTick {
    // 记住中心：forceEvict（验收用）要按「离玩家最远优先」逐出，否则它挑出来的都是
    // 玩家脚下那些 pristine 区块，验不出「被改过的区块能不能安全离开内存」。
    this.#lastCenter = { x: center.x, z: center.z };
    const loaded: { chunkX: number; chunkZ: number; outcome: LoadOutcome }[] = [];
    if (this.#paused) {
      return { loaded, evicted: [], startedEvictions: 0, pendingEvictions: this.#pending.size, protectedChunks: this.#protection.size };
    }
    const host = this.#host;
    const config = this.#config;
    const origin = host.chunkOf(center.x, center.z);

    // ── 1) 加载：active 内必须先到位，再看 prefetch ──
    const wanted = this.#collectLoadCandidates(origin);
    let budget = config.loadBudgetPerFrame;
    for (const target of wanted) {
      if (budget <= 0) break;
      // 加载耗时由 host.loadChunkNow 自己在「真的做了工作」时取样（见 adapter.noteLoadLatency）：
      // 这里如果再用 nowMs 前后相减，样本恒为 0，还会把 resident 命中的近零样本混进统计。
      const outcome = host.loadChunkNow(target.chunkX, target.chunkZ);
      if (outcome === "resident" || outcome === "outside" || outcome === "blocked") continue;
      budget -= 1;
      this.#loadedTotal += 1;
      this.#loadedAt.set(target.chunkX + "," + target.chunkZ, nowMs);
      loaded.push({ chunkX: target.chunkX, chunkZ: target.chunkZ, outcome });
    }

    // ── 2) 逐出：只有「距离 > evictRadius 且不受保护」才是候选 ──
    const evicted: { chunkX: number; chunkZ: number }[] = [];
    let evictBudget = config.evictBudgetPerFrame;
    let startedEvictions = 0;
    if (this.#pending.size < config.maxPendingEvictions && evictBudget > 0) {
      const candidates = this.#collectEvictCandidates(origin, nowMs);
      for (const candidate of candidates) {
        if (evictBudget <= 0) break;
        if (this.#pending.size >= config.maxPendingEvictions) break;
        const key = candidate.chunkX + "," + candidate.chunkZ;
        if (this.#pending.has(key)) continue;
        evictBudget -= 1;
        startedEvictions += 1;
        const status = this.#startEviction(candidate.chunkX, candidate.chunkZ, key, nowMs);
        if (status === "evicted") {
          evicted.push({ chunkX: candidate.chunkX, chunkZ: candidate.chunkZ });
          this.#evictedTotal += 1;
          this.#loadedAt.delete(key);
        }
      }
    }

    return {
      loaded,
      evicted,
      startedEvictions,
      pendingEvictions: this.#pending.size,
      protectedChunks: this.#protection.size,
    };
  }

  /** 统计快照（HUD / 报告用） */
  /**
   * 记录一次**同步**加载的耗时。
   *
   * 为什么需要它：玩家走到新区域时，加载是 GameApp 直接调 host.loadChunkNow 完成的
   * （同步、零等待），不经过 tick 的异步队列。不计这一部分，「区块加载平均/P95」
   * 就只剩队列里那几次样本，等于没测。
   */
  noteLoadLatency(ms: number): void {
    this.#pushSample(this.#loadSamples, Math.max(0, ms));
  }

  stats(): ResidencyStats {
    const grid = this.#host.grid;
    const usage = grid.memoryUsage();
    return {
      residentChunks: usage.residentChunkCount,
      evictedChunks: usage.evictedChunkCount,
      knownChunks: grid.knownChunkCount,
      protectedChunks: this.#protection.size,
      pendingEvictions: this.#pending.size,
      loadedTotal: this.#loadedTotal,
      evictedTotal: this.#evictedTotal,
      evictionFailures: this.#evictionFailures,
      lastFailure: this.#lastFailure,
      loadLatencyMs: summarize(this.#loadSamples),
      evictLatencyMs: summarize(this.#evictSamples),
    };
  }

  /**
   * 强制逐出一批区块（**调试与验收专用**，不参与正常调度）。
   *
   * 为什么不放手给调用方直接 evictChunk：那会绕过「先落盘再释放」。
   * 这里仍然走同一套 #startEviction，只是跳过半径判断，
   * 用来在验收脚本里把「逐出 → 走回 → 恢复」这条路走完整。
   */
  async forceEvict(count: number): Promise<{ evicted: number; pending: number; failures: number }> {
    const targets: { chunkX: number; chunkZ: number }[] = [];
    this.#host.grid.forEachChunk((chunk) => {
      if (!this.isProtected(chunk.chunkX, chunk.chunkZ)) targets.push({ chunkX: chunk.chunkX, chunkZ: chunk.chunkZ });
    });
    const centerChunk = this.#host.chunkOf(this.#lastCenter.x, this.#lastCenter.z);
    // 远优先 + 坐标次序兜底：既贴近真实调度（先扔最远的），又保证同一状态下的结果可复现
    targets.sort((a, b) => {
      const da = Math.hypot(a.chunkX - centerChunk.chunkX, a.chunkZ - centerChunk.chunkZ);
      const db = Math.hypot(b.chunkX - centerChunk.chunkX, b.chunkZ - centerChunk.chunkZ);
      return db - da || a.chunkX - b.chunkX || a.chunkZ - b.chunkZ;
    });
    const failuresBefore = this.#evictionFailures;
    let evicted = 0;
    const nowMs = typeof performance !== "undefined" ? performance.now() : Date.now();
    for (const target of targets.slice(0, Math.max(0, count))) {
      const key = target.chunkX + "," + target.chunkZ;
      if (this.#pending.has(key)) continue;
      if (this.#startEviction(target.chunkX, target.chunkZ, key, nowMs) === "evicted") {
        evicted += 1;
        this.#evictedTotal += 1;
      }
    }
    // 等在途写入收敛（验收脚本读的是「稳定后的状态」，不是「刚发起时的状态」）
    for (let guard = 0; guard < 200 && this.#pending.size > 0; guard += 1) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
    return { evicted, pending: this.#pending.size, failures: this.#evictionFailures - failuresBefore };
  }

  // ── 内部实现 ──

  /** 候选加载列表：active 优先、其次 prefetch，彼此按距离升序 */
  #collectLoadCandidates(origin: { chunkX: number; chunkZ: number }): { chunkX: number; chunkZ: number }[] {
    const host = this.#host;
    const config = this.#config;
    const list: { chunkX: number; chunkZ: number; distance: number; tier: number }[] = [];
    const radius = config.prefetchRadius;
    for (let chunkX = origin.chunkX - radius; chunkX <= origin.chunkX + radius; chunkX += 1) {
      for (let chunkZ = origin.chunkZ - radius; chunkZ <= origin.chunkZ + radius; chunkZ += 1) {
        if (!host.isInsideWorld(chunkX, chunkZ)) continue;
        const distance = Math.hypot(chunkX - origin.chunkX, chunkZ - origin.chunkZ);
        if (distance > radius) continue;
        const tier = distance <= config.activeRadius ? 0 : 1;
        list.push({ chunkX, chunkZ, distance, tier });
      }
    }
    list.sort((a, b) => a.tier - b.tier || a.distance - b.distance || a.chunkX - b.chunkX || a.chunkZ - b.chunkZ);
    return list;
  }

  /** 候选逐出列表：距离降序（远的先走），受保护 / 太新 / 在途 / active 内的都排除 */
  #collectEvictCandidates(origin: { chunkX: number; chunkZ: number }, nowMs: number): { chunkX: number; chunkZ: number; distance: number }[] {
    const host = this.#host;
    const config = this.#config;
    const list: { chunkX: number; chunkZ: number; distance: number }[] = [];
    const resident: { layer: number; chunkX: number; chunkZ: number }[] = [];
    host.grid.forEachChunk((chunk) => {
      resident.push({ layer: chunk.layer, chunkX: chunk.chunkX, chunkZ: chunk.chunkZ });
    });
    const overLimit = resident.length > config.maxResidentChunks;
    for (const chunk of resident) {
      const distance = Math.hypot(chunk.chunkX - origin.chunkX, chunk.chunkZ - origin.chunkZ);
      if (distance <= config.activeRadius) continue;
      if (this.isProtected(chunk.chunkX, chunk.chunkZ)) continue;
      const key = chunk.chunkX + "," + chunk.chunkZ;
      if (this.#pending.has(key)) continue;
      const loadedAt = this.#loadedAt.get(key);
      if (loadedAt !== undefined && nowMs - loadedAt < config.minResidentMs) continue;
      // 正常路径：超出逐出半径；兜底路径：常驻数超上限时，连滞回带里的也一起按最远优先逐出
      if (distance > config.evictRadius || overLimit) {
        list.push({ chunkX: chunk.chunkX, chunkZ: chunk.chunkZ, distance });
      }
    }
    list.sort((a, b) => b.distance - a.distance || a.chunkX - b.chunkX || a.chunkZ - b.chunkZ);
    return list;
  }

  /**
   * 启动一次逐出。
   *
   * 顺序是刻意写成这样的：**先落盘，再释放**。
   * pristine 区块走生成器重建路径（零存储、同步、无需等事务）；
   * 被改过的区块必须先拿到载荷、进暂存区，并且等 IndexedDB 事务真的提交。
   */
  #startEviction(chunkX: number, chunkZ: number, key: string, nowMs: number): "evicted" | "pending" | "skipped" {
    const host = this.#host;
    if (host.isChunkPristine(chunkX, chunkZ)) {
      return host.evictRegenerableChunk(chunkX, chunkZ) ? "evicted" : "skipped";
    }
    const persistence = this.#persistence;
    // 没有暂存区就绝不逐出被改过的区块：那等于「内存里没有、存储里也没有」
    if (!persistence) return "skipped";
    const payload = host.readChunkPayload(chunkX, chunkZ);
    if (!payload) return "skipped";
    const address: ChunkKey = { layer: 0, chunkX, chunkZ };
    if (!persistence.stage(address, payload)) return "skipped";
    const startedAtMs = nowMs;
    this.#pending.set(key, nowMs);
    // 异步写入；这里刻意不 await（帧内不允许等 IndexedDB）
    // 两个分支都必须清 #pending：漏掉任何一条，这个 key 会永久占住 maxPendingEvictions 的名额，
    // 之后整局都不再逐出（内存只涨不降），而且拒绝会被当成 unhandled rejection 吞掉。
    const settle = (failed: boolean, message: string): void => {
      this.#pending.delete(key);
      if (!failed) return;
      persistence.discard(address);
      this.#evictionFailures += 1;
      this.#lastFailure = message;
    };
    void persistence.persist(address).then(
      (outcome) => {
        if (!outcome.ok) {
          // 写失败：grid 从来没释放过这块数据，只需清掉暂存副本
          settle(true, "逐出取消（" + outcome.reason + "）：" + outcome.message);
          return;
        }
        // 逐出耗时 = 从拨出载荷到事务提交；用单调时钟，避免系统时间跳变污染样本
        const finishedAt = typeof performance !== "undefined" ? performance.now() : startedAtMs;
        this.#pushSample(this.#evictSamples, Math.max(0, finishedAt - startedAtMs));
        if (!host.detachPersistedChunk(chunkX, chunkZ)) {
          // 拒绝释放：暂存里那份副本已经过期（窗口内区块又被写过），一并丢掉，
          // 下次调度会重新 stage 一份新的；绝不能留着旧副本假装自己已经落盘。
          settle(
            true,
            "逐出失败：区块已不常驻，或暂存副本与当前内容不一致（layer=0 x=" +
              String(chunkX) +
              " z=" +
              String(chunkZ) +
              "）",
          );
          return;
        }
        this.#evictedTotal += 1;
        this.#loadedAt.delete(key);
        settle(false, "");
      },
      (error: unknown) => {
        const message = error instanceof Error ? error.message : String(error);
        settle(true, "逐出取消（写入异常）：" + message);
      },
    );
    return "pending";
  }

  #pushSample(target: number[], value: number): void {
    target.push(value);
    if (target.length > LATENCY_WINDOW) target.shift();
  }
}
