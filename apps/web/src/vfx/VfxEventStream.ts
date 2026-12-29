/** 同一事件有且只有一份表现。渲染帧与模拟步分开记账。 */
import type { VfxEvent, VfxEventIdentity, VfxHitAtlasStats, VfxTier, VfxVec3 } from "./types";

/** 轻量耗时统计：环形缓冲 + 分位数，几乎零开销 */
export class VfxProfiler {
  private readonly capacity: number;
  private readonly samples: number[] = [];
  private head = 0;

  constructor(capacity = 120) {
    this.capacity = Math.max(8, capacity);
  }

  push(milliseconds: number): void {
    if (this.samples.length < this.capacity) {
      this.samples.push(milliseconds);
      return;
    }
    this.samples[this.head] = milliseconds;
    this.head = (this.head + 1) % this.capacity;
  }

  get average(): number {
    if (this.samples.length === 0) return 0;
    let sum = 0;
    for (const value of this.samples) sum += value;
    return round(sum / this.samples.length);
  }

  get p95(): number {
    if (this.samples.length === 0) return 0;
    const sorted = [...this.samples].sort((left, right) => left - right);
    const index = Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95));
    return round(sorted[index]);
  }

  reset(): void {
    this.samples.length = 0;
    this.head = 0;
  }
}

function round(value: number): number {
  return Math.round(value * 100) / 100;
}

export function nowMs(): number {
  return typeof performance !== "undefined" ? performance.now() : Date.now();
}

export abstract class VfxEventStream {
  /**
   * **渲染帧**计数：只在 update() 真正推进时 +1（暂停不推进）。
   * 这是「画面推进了几帧」，**不是模拟 tick**：一帧渲染可能对应 0 帧或 N 帧模拟步，
   * 掉帧、dt 夹紧、暂停都会让两者错开（ISSUE-20261029-077）。
   * 它只用于两件本地事务：① 指数退避式的去重键清理；② 兜底内容指纹的「同一帧内」判重。
   */
  protected renderFrame = 0;
  /**
   * 上游透传的模拟 tick（`VfxEventIdentity.simulationTick`）：VFX **不产生**模拟 tick，
   * 只记录最近一次从 CombatEvent 身份里读到的值。上游从未提供过身份时为 null（＝未提供），
   * 绝不回退成 renderFrame——否则 `getStats().simulationTick` 会变成「伪冒充的模拟步」。
   */
  protected lastUpstreamSimulationTick: number | null = null;
  /** 已经消费过的事件**对象**（同一对象再出现必然是集成层重复投递） */
  protected consumedObjects = new WeakSet<object>();
  /**
   * 稳定去重键 → 首次出现时的「域 + 戳」。
   * 域必须分开记：上游模拟 tick 与本地渲染帧是两套互不相干的计数器，
   * 混在一个数字里比较会出现「渲染帧 42」与「模拟 tick 42」被误判成同一帧（ISSUE-20261029-077）。
   */
  protected readonly seenKeys = new Map<string, SeenKeyStamp>();
  private readonly expiry = {
    render: new ExpiryBuckets("render"),
    upstream: new ExpiryBuckets("upstream"),
  };
  protected dedupedEvents = 0;
  /** 靠「同一对象引用」判定的重复次数 */
  protected dedupedByReference = 0;
  /** 靠「稳定键 / 同 tick 指纹」判定的重复次数 */
  protected dedupedByTick = 0;

  abstract consumeEvent(event: VfxEvent): void;

  /** 批量消费事件（渲染层每帧把 combat.events 整批丢进来即可） */
  consumeEvents(events: readonly VfxEvent[]): void {
    for (const event of events) this.consumeEvent(event);
    // 过期判定仍在整批投递后进行。两种时钟独立推进，不能用渲染帧清除上游标记。
    if (this.seenKeys.size > 512) {
      this.expiry.render.expire(this.renderFrame - 600, this.seenKeys);
      if (this.lastUpstreamSimulationTick !== null)
        this.expiry.upstream.expire(this.lastUpstreamSimulationTick - 600, this.seenKeys);
    }
  }

  /**
   * 事件去重判定（三层，从严到宽）。
   *
   * ① 对象引用：同一个事件对象被消费第二次 → 必然是集成层重复投递（真实事件每次都是新对象），
   *    这条规则**不会误伤**「两次合法的快速命中」；
   * ② 稳定 eventId（上游提供时）：跨对象、跨帧都按同一 id 去重；
   * ③ 兜底内容指纹：同类型 + 同主体 + 同量化位置 + sequence（上游给了就并进键）。
   *
   * 「同一帧」这一维**只认上游 simulationTick**（ISSUE-20261029-077）：
   *   - 上游给了 simulationTick → 戳记域 = upstream，只有当两条事件的上游 tick 完全相等才算重复。
   *     渲染多帧而模拟未前进时（掉帧后连跑多帧渲染、暂停恢复前的补帧），上游 tick 不变，
   *     同帧等价事件仍然合并；上游 tick 一变，合法事件各自表演，不会被渲染帧吞掉。
   *   - 上游没给（本分支基线的现状）→ 戳记域 = render，**仅在同一渲染帧内**去重。
   *     这是保守策略：掉帧会让一帧里塞进多个模拟步，宁可多演一次，也不把跨帧的合法事件
   *     并成一次（跨帧事件必然落在不同渲染帧，因此不会被合并）。
   * 两个域永不互相比较：见 seenKeys 的注释（否则「渲染帧 42」会撞上「模拟 tick 42」）。
   *
   * 为什么不用 0.1 秒滑窗：暂停时计数器不推进，恢复后第一条合法事件不会被
   * 「上一次爆炸还没过期」误判掉；也不会出现「恢复后重放旧爆炸」。
   *
   * 已知限制：上游既没有 eventId 也没有 sequence 时，同一颗弹在**同一计数器刻度**、同一量化位置上
   * 命中两次会被合并成一次闪光（纯视觉，不影响玩法）；有 eventId/sequence 时不会发生。
   */
  protected isDuplicateEvent(event: VfxEvent): boolean {
    if (this.consumedObjects.has(event)) {
      this.dedupedEvents += 1;
      this.dedupedByReference += 1;
      return true;
    }
    this.consumedObjects.add(event);

    const identity = event as VfxEvent & VfxEventIdentity;
    // 模拟 tick 只认上游：有就透传（getStats 会如实报它），没有就落到渲染帧域——
    // 两个域分别记账，绝不把渲染帧当成模拟 tick 使用（ISSUE-20261029-077）。
    // 非有限数（NaN / Infinity）一律按「上游未提供」处理：NaN 与任何数比较都是 false，
    // 既会让 stats.simulationTick 报出一个假数字，也会让戳记比较永远不相等（TMP-vfxrev2-20261030-07）。
    const upstreamTick = upstreamTickOf(event);
    if (upstreamTick !== null) this.lastUpstreamSimulationTick = upstreamTick;
    const domain = upstreamTick === null ? "render" : "upstream";
    const time = upstreamTick ?? this.renderFrame;
    const key = identity.eventId
      ? "event|" + identity.eventId
      : (() => {
          const content = dedupeKeyOf(event);
          if (!content) return null;
          return identity.sequence !== undefined ? content + "|seq" + identity.sequence : content;
        })();
    if (!key) return false;

    const seen = this.seenKeys.get(key);
    // 有稳定 eventId 时，「见过即重复」与 tick 无关（同一事件可能被跨帧重投）；
    // 内容指纹则只在**同一域同一刻度**内算重复（跨帧的同位置命中是真实的第二次命中）。
    const duplicate = identity.eventId
      ? seen !== undefined
      : seen !== undefined && seen.domain === domain && seen.stamp === time;
    if (duplicate) {
      this.dedupedEvents += 1;
      this.dedupedByTick += 1;
      return true;
    }
    // 同一内容跨帧再次出现时，旧时间桶不再拥有该键。
    if (seen) this.expiry[seen.domain].remove(seen, key);
    this.seenKeys.set(key, this.expiry[domain].add(time, key));
    return false;
  }
  protected resetEventHistory(): void {
    this.renderFrame = 0;
    this.lastUpstreamSimulationTick = null;
    this.consumedObjects = new WeakSet<object>();
    this.seenKeys.clear();
    this.expiry.render.clear();
    this.expiry.upstream.clear();
    this.dedupedEvents = 0;
    this.dedupedByReference = 0;
    this.dedupedByTick = 0;
  }
}

/**
 * 上游身份里的模拟 tick，只接受**有限数**。
 * NaN / Infinity / 非数字一律返回 null（＝上游未提供），调用方据此决定「透传」还是「报未提供」。
 */
export function upstreamTickOf(event: VfxEvent): number | null {
  const tick = (event as VfxEvent & VfxEventIdentity).simulationTick;
  return typeof tick === "number" && Number.isFinite(tick) ? tick : null;
}

/**
 * 事件去重 key：类型 + 主要 id + 量化到 0.25 世界单位的位置。
 * 位置量化是为了让「同一位置重复上报的同一事件」落在同一个 key 上，
 * 而「同一颗弹在别处又炸了一次」仍然是不同 key。
 */
export function dedupeKeyOf(event: VfxEvent): string | null {
  const quantize = (value: number) => Math.round(value * 4) / 4;
  const positionOf = (position: VfxVec3) => quantize(position.x) + "," + quantize(position.y) + "," + quantize(position.z);
  switch (event.type) {
    case "explosion":
      return "explosion|" + event.projectileId + "|" + positionOf(event.position);
    case "weave-beam":
      return "beam|" + event.projectileId + "|" + positionOf(event.from) + "|" + positionOf(event.position);
    case "projectile-hit":
      return "hit|" + event.projectileId + "|" + event.enemyId + "|" + positionOf(event.position) +
        (event.source === "chain" || event.source === "field" || event.source === "surface" ? "|" + event.source : "");
    case "terrain-explosion":
      return "terrain-explosion|" + event.projectileId + "|" + positionOf(event.position);
    case "terrain-hit":
      return "terrain-hit|" + event.projectileId + "|" + positionOf(event.position);
    case "trigger-activated":
      return "trigger|" + event.projectileId + "|" + positionOf(event.position);
    case "cast":
      return null;
    default:
      return null;
  }
}

/**
 * 去重键戳记：`domain` 标明这个数字属于哪套计数器。
 * 上游模拟 tick（upstream）与本地渲染帧（render）互不相等、互不比较（ISSUE-20261029-077）。
 */
interface SeenKeyStamp {
  domain: "upstream" | "render";
  stamp: number;
  keys: Set<string>;
}

/** 按帧共享戳记。正常输入有序，清理到第一组仍有效的键即可。 */
class ExpiryBuckets {
  private readonly groups = new Map<number, SeenKeyStamp>();
  private last = -Infinity;
  private ordered = true;

  constructor(private readonly domain: SeenKeyStamp["domain"]) {}

  add(stamp: number, key: string): SeenKeyStamp {
    let group = this.groups.get(stamp);
    if (!group) {
      group = { domain: this.domain, stamp, keys: new Set<string>() };
      this.groups.set(stamp, group);
      if (stamp < this.last) this.ordered = false;
      this.last = stamp;
    }
    group.keys.add(key);
    return group;
  }

  remove(group: SeenKeyStamp, key: string): void {
    group.keys.delete(key);
    if (!group.keys.size) this.groups.delete(group.stamp);
  }

  expire(before: number, seen: Map<string, SeenKeyStamp>): void {
    let last = -Infinity, ordered = true;
    for (const [stamp, group] of this.groups) {
      if (stamp >= before) {
        if (this.ordered) return;
        // 乱序重投时只扫描时间桶，待剩余桶重新有序后恢复快速路径。
        if (stamp < last) ordered = false;
        last = stamp;
        continue;
      }
      for (const key of group.keys) seen.delete(key);
      this.groups.delete(stamp);
    }
    this.ordered = ordered;
    this.last = last;
  }

  clear(): void {
    this.groups.clear();
    this.last = -Infinity;
    this.ordered = true;
  }
}

/** 供调试：把档位字符串转成中文标签 */
export function tierLabel(tier: VfxTier): string {
  if (tier === "full") return "满配";
  if (tier === "lite") return "轻量";
  return "核心";
}

/** 历史面板仍读取这个字段。实战永远不创建资源，不能伪造播放次数。 */
export function noFrames(): VfxHitAtlasStats {
  return {
    manifestSource: "off", effects: {}, active: 0, played: 0, evicted: 0, skippedNotReady: 0,
    failedLoads: [], lastPlayed: null, lastPlayFrames: null, lastPosition: null,
  };
}
