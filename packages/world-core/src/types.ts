/**
 * world-core 的公共类型定义。
 *
 * 坐标约定（与 Noita 的横版世界不同，必须先看这段再读代码）：
 * - 游戏使用 XZ 水平面 + Y 高度（俯视角）。Noita 的 XY 平面重力方向在这里不成立。
 * - v1 的模拟空间是「二维水平网格」：地形单元只由 (x, z) 决定，Y 只参与渲染，
 *   不参与地形划分。分层空间（洞穴高层/低层）通过 layer 维度预留，v1 恒为 0。
 * - 网格索引一律是整数并允许为负；世界坐标 → 网格坐标使用 floor，
 *   保证 x = -0.5 与 x = 0.5 落在相邻单元且负数区间与正数区间对称。
 */

/**
 * 物质 ID。底层以 Uint16 存储，0 恒为空气。
 *
 * 契约（与 Key 的分工，存档/世界生成必须遵守）：
 * - `MaterialId` 是**存档内的局部编号**，只在「同一份物质表 + 同一版本」内有意义；
 * - 跨版本、跨存档、跨系统传递物质时一律使用 `key`（字符串），再由注册表解析成 ID。
 * - 详见 `materials.ts` 的 `MaterialTable` 与 `docs/WORLD_FORMAT.md`。
 */
export type MaterialId = number;

/** 物质的稳定字符串标识（跨版本不变）。 */
export type MaterialKey = string;

/** 空气 / 空单元的物质 ID，恒为 0，任何注册表都必须把它留给空气。 */
export const EMPTY_MATERIAL: MaterialId = 0;

/** 水平面世界坐标（世界单位，float）。 */
export interface Vec2 {
  readonly x: number;
  readonly z: number;
}

/** 单元网格坐标（整数，可为负）。 */
export interface CellCoord {
  readonly x: number;
  readonly z: number;
}

/** 区块网格坐标（整数，可为负）。 */
export interface ChunkCoord {
  readonly x: number;
  readonly z: number;
}

/**
 * 带层号的单元地址。
 * layer 是为「高度分层空间」预留的维度：未来可以做多层地形（地表/地下/高空），
 * v1 的所有高层 API 都固定在 layer 0。
 */
export interface CellAddress extends CellCoord {
  readonly layer: number;
}

/** 带层号的区块地址。 */
export interface ChunkAddress extends ChunkCoord {
  readonly layer: number;
}

/**
 * 单元状态。
 *
 * `"unloaded"` 与 `"empty"` 是**两件不同的事**：
 * - `"empty"`：区块已生成，这一格确实是空气（可通行、不可破坏）。
 * - `"unloaded"`：区块还没生成，这一格的状态**未知**。
 * 把未知当成空气会让「未加载区域」变成可以随便穿的墙，是流式地形最典型的陷阱，
 * 所以所有状态查询都必须能把两者分开。
 */
export type CellStatus = "unloaded" | "empty" | "solid";

/**
 * 区块驻留状态（内存生命周期）。
 *
 * 三种状态必须能分开，否则「逐出」会被误当成「从未生成」，玩家读档后掉进虚空：
 * - ungenerated：从未生成，内容未知。
 * - resident：已加载，逐格数据在内存里。
 * - evicted：内存已释放，但**知道它存在**（有外部载荷或可确定性重建）。
 */
export type ChunkResidency = "ungenerated" | "resident" | "evicted";

/** 已逐出区块的恢复方式。 */
export type ChunkRecovery =
  /** 未修改过 → 用确定性生成器重建（零存储成本） */
  | "regenerate"
  /** 修改过 → 必须从持久化载荷恢复 */
  | "stored";

/** 区块加载状态（查询用，不创建、不恢复）。 */
export interface ChunkState {
  /** 逐格数据是否在内存里（residency === "resident" 的等价值，保留是为了读代码更直白） */
  readonly loaded: boolean;
  readonly layer: number;
  readonly chunkX: number;
  readonly chunkZ: number;
  /** 区块修改计数；未知时为 0 */
  readonly revision: number;
  /** 是否等待表现层重建；未加载时为 false */
  readonly dirty: boolean;
  /** 驻留状态：未生成 / 已加载 / 已逐出 */
  readonly residency: ChunkResidency;
  /** 是否被玩法修改过（决定逐出后能否靠生成器重建） */
  readonly modified: boolean;
  /** 已逐出区块的恢复方式；未逐出时为 undefined */
  readonly recovery?: ChunkRecovery;
}

/** 单元只读采样结果。 */
export interface CellSample {
  readonly material: MaterialId;
  /** 三态状态：未加载 / 空气 / 实心 */
  readonly status: CellStatus;
  /** 已累积伤害值（整数，达到 durability 即被摧毁） */
  readonly damage: number;
  /** 该物质的耐久上限 */
  readonly durability: number;
  /** 剩余耐久 = durability - damage */
  readonly remaining: number;
  readonly solid: boolean;
  /** 所在区块是否已生成（等价于 `status !== "unloaded"`，保留是为了读代码更直白） */
  readonly exists: boolean;
  readonly cellX: number;
  readonly cellZ: number;
  readonly chunkX: number;
  readonly chunkZ: number;
  readonly layer: number;
}
