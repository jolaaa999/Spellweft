/**
 * 地形破坏的纯数学部分：抗性削减与爆炸衰减。
 *
 * 这里刻意不含任何状态修改——真正写数组的是 WorldGrid。
 * 拆开的原因是：衰减曲线要能单独做单元测试与数值调参，
 * 而写数组的路径需要事件、脏标记、revision 一起动，混在一起会互相污染。
 *
 * ── 数值单位契约（适配层不要自己换算）───────────────
 * - `damage` / `power` 的单位是**耐久点**，与 `MaterialDefinition.durability` 同一量纲。
 *   岩石耐久 300 表示「中心承受 300 点原始破坏力」才会碎。
 * - `radius` / `distance` 的单位是**世界单位**，与 `GridLayout.cellSize` 无关：
 *   cellSize 从 1 改成 0.5 不会让同一个 radius 覆盖更多单元，只会覆盖更多格数相同的世界距离。
 *   （世界半径 → 单元数请用 `coords.worldUnitsToCells` / `cellRangeForCircle`。）
 * - 抗性只会削减伤害，不会改变半径。
 */
import { MIN_EFFECTIVE_DAMAGE } from "./units";
import type { MaterialId } from "./types";

export { MIN_EFFECTIVE_DAMAGE };

/**
 * 计算实际写入的伤害（整数）。
 * 规则：floor(原始伤害 × (1 - 抗性))，最低 1。
 * 用 floor 而不是 round：保证「抗性越高吃伤害越少」这个单调关系不会被四舍五入破坏。
 */
export function effectiveDamage(rawDamage: number, resistance: number): number {
  if (!(rawDamage > 0)) return 0;
  const clampedResistance = Math.min(Math.max(resistance, 0), 0.95);
  const scaled = rawDamage * (1 - clampedResistance);
  if (!(scaled >= MIN_EFFECTIVE_DAMAGE)) return MIN_EFFECTIVE_DAMAGE;
  return Math.floor(scaled);
}

/**
 * 爆炸距离衰减：中心 1，边缘 0，线性。
 * 边界（distance === radius）返回 0 —— 正好在半径上的单元不受影响，
 * 这让「半径」的数字意义没有歧义（可测试）。
 */
export function explosionFalloff(distance: number, radius: number): number {
  if (!(radius > 0) || !(distance >= 0)) return 0;
  const remaining = 1 - distance / radius;
  return remaining > 0 ? remaining : 0;
}

/**
 * 一次爆炸作用在某个距离/物质上的**最终伤害**（已含抗性）。
 *
 * 提供它的目的：AI、平衡数值表、测试都需要「不修改世界地估算这次爆炸会削掉多少」。
 * 如果各层自己写 `power * (1 - d/r) * (1 - res)`，迟早会和真实实现分叉。
 */
export function explosionDamage(
  distance: number,
  radius: number,
  power: number,
  resistance = 0,
): number {
  return effectiveDamage(power * explosionFalloff(distance, radius), resistance);
}

/**
 * 单次破坏没有产生变化时的原因。
 * 把「为什么没变」显式化，才能让调用方区分「打空了」和「打到了未知区域」。
 */
export type CellDamageReason =
  /** 单元被摧毁，变成空气 */
  | "destroyed"
  /** 单元掉血但仍在 */
  | "damaged"
  /** 目标格本来就是空气 */
  | "empty-cell"
  /** 目标区块尚未生成（状态未知，不要当成打空了） */
  | "unloaded-chunk"
  /** 目标区块已逐出（内存里没有数据，需要先 loadChunk 再打） */
  | "evicted-chunk"
  /** 物质不是固体（未来的气体等），本阶段不可破坏 */
  | "not-solid"
  /** 原始伤害为 0/负数，或经抗性削减后不足 1 点 */
  | "no-effective-damage";

/** 单个单元的破坏结果。 */
export interface CellDamageResult {
  readonly cellX: number;
  readonly cellZ: number;
  readonly chunkX: number;
  readonly chunkZ: number;
  readonly layer: number;
  /** 处理前的物质；removed = false 时也是当前物质 */
  readonly material: MaterialId;
  /** 经抗性削减后实际写入的伤害 */
  readonly appliedDamage: number;
  /** 处理后的累积伤害（被摧毁时为 0） */
  readonly damage: number;
  /** 剩余耐久（被摧毁时为 0） */
  readonly remaining: number;
  readonly removed: boolean;
  /** 数据是否真的发生了变化（空单元、未加载、伤害不足都会是 false） */
  readonly changed: boolean;
  /** 为什么变 / 为什么没变 */
  readonly reason: CellDamageReason;
}

/** 一次圆形爆炸的参数（世界坐标 + 世界单位半径 + 耐久点破坏力）。 */
export interface ExplosionSpec {
  /** 爆心世界坐标 */
  readonly x: number;
  readonly z: number;
  /** 世界单位 */
  readonly radius: number;
  /** 耐久点：爆心的原始破坏力（抗性与衰减之后才是实际伤害） */
  readonly power: number;
}

/** 圆形爆炸的汇总结果。 */
export interface ExplosionResult {
  readonly centerX: number;
  readonly centerZ: number;
  readonly radius: number;
  readonly power: number;
  /** 圆内被检查过的单元数（含空气） */
  readonly cellsScanned: number;
  /** 圆内落在不可判定区块（未生成或已逐出）里的单元数（这些格本轮不会被动到） */
  readonly cellsUnloaded: number;
  /** 其中落在**已逐出**区块里的单元数（cellsUnloaded 的子集） */
  readonly cellsEvicted: number;
  /** 真正受到伤害的单元数 */
  readonly cellsDamaged: number;
  /** 被摧毁的单元数 */
  readonly cellsRemoved: number;
  /** 因存在不可判定单元（未生成 / 已逐出）而「结果不完整」：需要等区块加载后重新结算 */
  readonly incomplete: boolean;
  /** 按物质统计的被摧毁数量，键是物质 ID */
  readonly removedByMaterial: Readonly<Record<number, number>>;
  /** 被波及的区块（按 layer, x, z 升序） */
  readonly damagedChunks: readonly { readonly layer: number; readonly x: number; readonly z: number }[];
}
