/**
 * 世界修改事件。
 *
 * 设计取向：世界核心不认识粒子、音效、网格重建，它只把「发生了什么」排进队列，
 * 由表现层/整合层自己 drain。这样世界核心可以完全脱离 Babylon 与 DOM 运行。
 */
import type { ChunkRecovery, MaterialId } from "./types";

/** 修改来源：让表现层可以按来源决定特效强度（挖掘 vs 爆炸）。 */
export type WorldEventCause = "damage" | "explosion" | "edit";

interface BaseCellEvent {
  readonly layer: number;
  readonly chunkX: number;
  readonly chunkZ: number;
  readonly cellX: number;
  readonly cellZ: number;
  /** 单元中心的世界坐标：表现层可以直接拿它放粒子，不要自己再算一遍 */
  readonly worldX: number;
  readonly worldZ: number;
  readonly cause: WorldEventCause;
  /**
   * 事件来自微单元层时的微单元地址（World Micro 0.2）。
   * 整格事件不写这两个字段；表现层仍只用 worldX/worldZ，迁移成本为零。
   */
  readonly microX?: number;
  readonly microZ?: number;
}

/** 单元被削掉一部分耐久，但仍然存在。 */
export interface CellDamagedEvent extends BaseCellEvent {
  readonly kind: "cell-damaged";
  readonly material: MaterialId;
  readonly appliedDamage: number;
  /** 处理后的累积伤害 */
  readonly damage: number;
  readonly remaining: number;
}

/** 单元被摧毁，地形变成空气。 */
export interface CellRemovedEvent extends BaseCellEvent {
  readonly kind: "cell-removed";
  /** 被摧毁前的物质（表现层用它决定碎屑颜色） */
  readonly material: MaterialId;
  readonly appliedDamage: number;
}

/** 玩家/世界生成器直接放置了物质。 */
export interface CellPlacedEvent extends BaseCellEvent {
  readonly kind: "cell-placed";
  readonly material: MaterialId;
  readonly previous: MaterialId;
}

/** 区块被创建（首次写入或显式生成）。 */
export interface ChunkCreatedEvent {
  readonly kind: "chunk-created";
  readonly layer: number;
  readonly chunkX: number;
  readonly chunkZ: number;
}

/**
 * 一个**已逐出**的区块被读回内存（数据来自存储或确定性重建）。
 * 与 chunk-created 分开：表现层对「新区域」和「旧区域回来了」的处理通常不同
 * （后者往往已经有存档里的玩家痕迹，需要一致的地形，不该当新地图播特效）。
 */
export interface ChunkLoadedEvent {
  readonly kind: "chunk-loaded";
  readonly layer: number;
  readonly chunkX: number;
  readonly chunkZ: number;
  /** 从哪里恢复的：确定性重建 / 外部存储 */
  readonly recovery: ChunkRecovery;
}

/**
 * 区块被逐出（内存已释放）。
 * 注意它也是**可丢弃**的逐格/逐区块通知：需要「一定知道」的整合层请用
 * WorldGrid.drainEvictedChunks()（去重、不丢）。
 */
export interface ChunkEvictedEvent {
  readonly kind: "chunk-evicted";
  readonly layer: number;
  readonly chunkX: number;
  readonly chunkZ: number;
}

export type WorldEvent =
  | CellDamagedEvent
  | CellRemovedEvent
  | CellPlacedEvent
  | ChunkCreatedEvent
  | ChunkLoadedEvent
  | ChunkEvictedEvent;

/** 默认事件队列上限：一次大爆炸几百条事件，6.5 万足够覆盖整帧，超了就是有人忘了 drain。 */
export const DEFAULT_MAX_QUEUED_EVENTS = 65536;

/**
 * 有界事件队列。
 *
 * 为什么有界：玩家在同一个位置连炸 100 次、或整合层忘了 drain 时，
 * 无界队列会直接把内存吃穿。溢出时丢弃「最新」的并计数，
 * 这样「先发生的事件」永远不丢，且丢弃行为是确定性的（可测试）。
 */
export class WorldEventQueue {
  private readonly buffer: WorldEvent[] = [];
  private readonly limit: number;
  private droppedCount = 0;

  constructor(limit: number = DEFAULT_MAX_QUEUED_EVENTS) {
    if (!Number.isInteger(limit) || limit < 1) {
      throw new RangeError(`事件队列上限必须是正整数，收到 ${String(limit)}`);
    }
    this.limit = limit;
  }

  push(event: WorldEvent): void {
    if (this.buffer.length >= this.limit) {
      this.droppedCount += 1;
      return;
    }
    this.buffer.push(event);
  }

  /** 取走全部事件并清空队列（顺序 = 产生顺序，天然确定）。 */
  drain(): WorldEvent[] {
    if (this.buffer.length === 0) return [];
    const drained = this.buffer.slice();
    this.buffer.length = 0;
    return drained;
  }

  /** 只看不取，便于调试。 */
  peek(): readonly WorldEvent[] {
    return this.buffer;
  }

  get size(): number {
    return this.buffer.length;
  }

  get dropped(): number {
    return this.droppedCount;
  }

  clear(): void {
    this.buffer.length = 0;
    this.droppedCount = 0;
  }
}