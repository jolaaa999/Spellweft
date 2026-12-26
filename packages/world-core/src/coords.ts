/**
 * 坐标转换：世界坐标 ↔ 单元 ↔ 区块。
 *
 * 所有转换都是纯函数、无状态，并且集中在这里，
 * 目的是让「边界行为」只有一处定义、可以单独测试——可破坏地形里
 * 90% 的诡异 bug 都来自负数坐标或单元边界上的 floor 方向不一致。
 *
 * 单位契约（适配层必须先读这段，不要自己乘除 cellSize）：
 * - **世界单位**：所有对外 API 的坐标、半径、距离、射线长度都用世界单位（float）。
 * - **单元**：纯整数索引，只在本模块、Chunk 内部和 `*AtCell` 方法里出现。
 * - 唯一的换算比例是 `GridLayout.cellSize`，且只能通过本模块的
 *   `worldToCell` / `worldUnitsToCells` / `cellsToWorldUnits` / `cellRangeForCircle` 换算。
 *   适配层写死 `* 64` / `/ 1` 这类比例会在支持多种 cellSize 时立刻出错。
 */
import type { CellCoord, ChunkCoord } from "./types";

/** 默认区块边长（单元数）。64 是单个 Uint16Array 20KB 左右、射线/爆炸扫描都比较友好的规模。 */
export const DEFAULT_CHUNK_SIZE = 64;
/** 默认单元边长（世界单位）。1 世界单位 = 1 单元，方便美术与关卡数值直接对齐。 */
export const DEFAULT_CELL_SIZE = 1;
/** v1 只有一层；这个常量存在的意义是让代码里不出现魔法数字 1。 */
export const DEFAULT_LAYER_COUNT = 1;
/** 区块边长上限：再大 TypedArray 的单块内存与序列化成本就不划算，也容易越界。 */
export const MAX_CHUNK_SIZE = 256;

/**
 * 网格布局：决定「一个单元多大、一个区块装多少单元、有几层」。
 * 它是 WorldGrid 的不可变配置，序列化时也必须带上，否则快照恢复会错位。
 */
export interface GridLayout {
  readonly chunkSize: number;
  readonly cellSize: number;
  readonly layerCount: number;
}

/** 构造并校验一份布局；未提供的字段用默认值。 */
export function createGridLayout(overrides: Partial<GridLayout> = {}): GridLayout {
  const chunkSize = overrides.chunkSize ?? DEFAULT_CHUNK_SIZE;
  const cellSize = overrides.cellSize ?? DEFAULT_CELL_SIZE;
  const layerCount = overrides.layerCount ?? DEFAULT_LAYER_COUNT;

  if (!Number.isInteger(chunkSize) || chunkSize < 1 || chunkSize > MAX_CHUNK_SIZE) {
    throw new RangeError(`chunkSize 必须是 1..${MAX_CHUNK_SIZE} 的整数，收到 ${String(chunkSize)}`);
  }
  if (!Number.isFinite(cellSize) || cellSize <= 0) {
    throw new RangeError(`cellSize 必须是正的有限数，收到 ${String(cellSize)}`);
  }
  if (!Number.isInteger(layerCount) || layerCount < 1) {
    throw new RangeError(`layerCount 必须是 >= 1 的整数，收到 ${String(layerCount)}`);
  }
  // 冻结：布局一旦被网格持有就不允许中途变化，否则已生成的区块会与新布局错位
  return Object.freeze({ chunkSize, cellSize, layerCount });
}

/**
 * 世界坐标 → 单元索引（floor 语义，单元 [n, n+1) 归 n）。
 * 非有限数直接抛错：把 NaN/Infinity 放进网格索引会静默污染 TypedArray 写入。
 */
export function worldToCell(worldCoord: number, cellSize: number = DEFAULT_CELL_SIZE): number {
  if (!Number.isFinite(worldCoord)) {
    throw new RangeError(`世界坐标必须是有限数，收到 ${String(worldCoord)}`);
  }
  if (!Number.isFinite(cellSize) || cellSize <= 0) {
    throw new RangeError(`cellSize 必须是正的有限数，收到 ${String(cellSize)}`);
  }
  return Math.floor(worldCoord / cellSize);
}

/** 单元索引 → 该单元的世界坐标原点（含左边界）。 */
export function cellToWorldOrigin(cell: number, cellSize: number = DEFAULT_CELL_SIZE): number {
  return cell * cellSize;
}

/** 单元索引 → 该单元中心的世界坐标。爆炸衰减、事件坐标都用中心点，避免边界归属争议。 */
export function cellToWorldCenter(cell: number, cellSize: number = DEFAULT_CELL_SIZE): number {
  return (cell + 0.5) * cellSize;
}

/** 单元索引 → 区块索引（floor 语义，与负坐标一致）。 */
export function cellToChunk(cell: number, chunkSize: number = DEFAULT_CHUNK_SIZE): number {
  if (!Number.isInteger(cell)) {
    throw new RangeError(`单元索引必须是整数，收到 ${String(cell)}`);
  }
  return Math.floor(cell / chunkSize);
}

/** 单元索引 → 区块内局部索引（0..chunkSize-1，负坐标也返回非负结果）。 */
export function cellToLocal(cell: number, chunkSize: number = DEFAULT_CHUNK_SIZE): number {
  if (!Number.isInteger(cell)) {
    throw new RangeError(`单元索引必须是整数，收到 ${String(cell)}`);
  }
  // JS 的 % 对负数返回负值，先补一圈再取模才是欧几里得语义
  return ((cell % chunkSize) + chunkSize) % chunkSize;
}

/** 区块索引 → 该区块第一个单元的索引。 */
export function chunkOriginCell(chunk: number, chunkSize: number = DEFAULT_CHUNK_SIZE): number {
  return chunk * chunkSize;
}

/**
 * 世界单位长度 → 单元数（向上取整）。
 * 用于把世界半径换算成「需要覆盖多少个单元」，避免适配层自己算 ceil(r / cellSize)。
 */
export function worldUnitsToCells(units: number, cellSize: number = DEFAULT_CELL_SIZE): number {
  if (!Number.isFinite(units) || units < 0) {
    throw new RangeError(`长度必须是有限的非负数，收到 ${String(units)}`);
  }
  if (!Number.isFinite(cellSize) || cellSize <= 0) {
    throw new RangeError(`cellSize 必须是正的有限数，收到 ${String(cellSize)}`);
  }
  return Math.ceil(units / cellSize);
}

/** 单元数 → 世界单位长度。 */
export function cellsToWorldUnits(cells: number, cellSize: number = DEFAULT_CELL_SIZE): number {
  if (!Number.isFinite(cells) || !Number.isFinite(cellSize) || cellSize <= 0) {
    throw new RangeError("单元数与 cellSize 必须是有限数，且 cellSize > 0");
  }
  return cells * cellSize;
}

/** 圆形覆盖的单元包围盒（闭区间）。 */
export interface CellRange {
  readonly minCellX: number;
  readonly maxCellX: number;
  readonly minCellZ: number;
  readonly maxCellZ: number;
}

/**
 * 圆形 → 单元包围盒。爆炸与圆形碰撞查询共用同一份取整规则，
 * 保证「同一个 radius 在两条路径上覆盖完全相同的单元」。
 */
export function cellRangeForCircle(
  x: number,
  z: number,
  radius: number,
  cellSize: number = DEFAULT_CELL_SIZE,
): CellRange {
  if (!Number.isFinite(radius) || radius < 0) {
    throw new RangeError(`半径必须是有限的非负数，收到 ${String(radius)}`);
  }
  return {
    minCellX: worldToCell(x - radius, cellSize),
    maxCellX: worldToCell(x + radius, cellSize),
    minCellZ: worldToCell(z - radius, cellSize),
    maxCellZ: worldToCell(z + radius, cellSize),
  };
}

/** 世界坐标 → 单元坐标（成对便捷函数）。 */
export function worldToCellCoord(x: number, z: number, cellSize: number = DEFAULT_CELL_SIZE): CellCoord {
  return { x: worldToCell(x, cellSize), z: worldToCell(z, cellSize) };
}

/** 单元坐标 → 区块坐标（成对便捷函数）。 */
export function cellToChunkCoord(cellX: number, cellZ: number, chunkSize: number = DEFAULT_CHUNK_SIZE): ChunkCoord {
  return { x: cellToChunk(cellX, chunkSize), z: cellToChunk(cellZ, chunkSize) };
}

/**
 * 高度 → 层号：为未来的分层空间预留的接口。
 * v1 恒返回 0（Y 不参与空间划分）；接入分层后由这里统一决定映射规则，
 * 调用方不需要改代码。
 */
export function layerForHeight(_height: number): number {
  return 0;
}
