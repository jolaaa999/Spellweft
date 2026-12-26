/**
 * World Micro 0.2：大格内部的微单元层（数据 + 坐标 + 存储）。
 *
 * 一句话模型：一个 World Core 大格（cell）被切成 MICRO_PER_CELL × MICRO_PER_CELL 个微单元，
 * 若干净的静态地形仍只有粗粒度；只有真的被法术/挖掘碰到的区域才「细化」成一整块
 * （block）微单元平面。细化后的块是**权威**：碰撞、射线、渲染都读微单元，
 * 粗粒度大格只保留一份派生摘要（给 AO、存档、旧查询兜底）。
 *
 * 为什么是 4×4 而不是像素级：
 * - 玩家地形足迹是 0.48 世界单位（combat-core 的 TERRAIN_FOOTPRINT_LIMIT），
 *   1 个大格 = 1 世界单位；微单元 0.25 时足迹直径约占 4 个微单元，
 *   一个真实炸开的缺口（宽度 ≥ 1 格）在碰撞上能被清晰表达，也不会因为过细而把
 *   「一次爆炸 O(r²) 个微单元」放大到帧预算之外。
 * - 8×8 会让每块的平面数 ×4、渲染四边形 ×4，收益只是更细的锯齿；
 *   原型（bf8d31b）选的是 8 微单元/宏观块，而它的宏观块是 8 世界单位（1 微单元 = 1 单位），
 *   换算到本项目的 1 单位大格后，4×4 才是与原型同一量级的「微单元相对角色尺寸」。
 * - 4 是 2 的幂：world * 4 是精确的指数位移，不会引入额外的浮点舍入，
 *   因此 world 坐标 → 微单元 → 大格 的三条换算在边界上不会互相错位。
 *
 * 内存：每块 = 16×16 大格 × 16 微单元 = 4096 个微单元，
 * 材质 Uint16 + 伤害 Uint16 = 4 字节/微单元 = 16 KiB/块；没有「每微单元一个对象」。
 * 只有被碰过的块才会分配，静态地形仍然是每格 4 字节（粗粒度）。
 *
 * 不变量（改动本文件前先读）：
 * 1. 一个块一旦细化就**不回退**为粗粒度；粗粒度字段只是派生摘要。
 * 2. 微单元材质 0 恒为空气；伤害 0 恒代表「没有累积伤害」。
 * 3. 所有写入都必须经过 MicroBlockStore，并在写完后刷新所属大格的派生摘要
 *    （由 WorldGrid 负责，见 grid.ts 的 damageMicroCircle）；否则会出现
 *    「微单元已空、粗粒度仍然实心」的不一致。
 */
import { effectiveDamage, type CellDamageReason } from "./damage";
import type { WorldEventCause } from "./events";
import { EMPTY_MATERIAL, type ChunkAddress, type MaterialId } from "./types";

/** 每个大格每条边上的微单元数（4×4 = 16 个微单元/大格）。 */
export const MICRO_PER_CELL = 4;

/** 每个微块每条边上的大格数（16×16 大格 = 64×64 微单元/块）。 */
export const MICRO_BLOCK_CELLS = 16;

/**
 * 默认「微单元耐久 / 大格耐久」比例。
 *
 * 取值理由（不是拍脑袋）：爆炸的伤害公式是「每个微单元独立吃 power × 衰减」，
 * 不是把 power 均摊到面积上；若微单元沿用整格耐久（比例 1.0），
 * 火球中心（480 原始伤害 × 0.65 抗性削减 = 312）对岩石（耐久 300）只够削掉
 * 正中心 1 个 0.25 单位的微单元，视觉上像「法术没反应」。
 * 若按面积比例 1/16，则半径 2.4 的爆炸会几乎整圆消失（又变回「整圆删除」）。
 * 0.35 落在两者之间：中心炸穿、边缘残留受损层、连续命中会沿着衰减分布继续啃大，
 * 单发火球能在岩壁上开出一个约 3 个世界单位宽的可通行缺口。
 * 该值只影响微单元的「抗打程度」，不改变任何材质的相对关系（岩石仍远比泥土硬）。
 */
export const DEFAULT_MICRO_DURABILITY_SCALE = 0.35;

/** 微单元分辨率上限：再高会让单块平面与渲染四边形按平方增长。 */
export const MAX_MICRO_PER_CELL = 16;
/** 微块覆盖的大格数上限。 */
export const MAX_MICRO_BLOCK_CELLS = 64;

/** 微单元层的布局（不可变；与 GridLayout 一起决定全部坐标换算）。 */
export interface MicroLayout {
  /** 每个大格每条边的微单元数 */
  readonly microPerCell: number;
  /** 每个微块每条边的大格数 */
  readonly blockCells: number;
  /** 大格边长（世界单位），与 GridLayout.cellSize 相同 */
  readonly cellSize: number;
  /** 微单元边长（世界单位）= cellSize / microPerCell */
  readonly microSize: number;
  /** 每个微块每条边的微单元数 = microPerCell * blockCells */
  readonly blockDim: number;
  /** 每个微块的世界边长 = blockCells * cellSize */
  readonly blockWorldSize: number;
}

/** 微单元层配置（WorldGridOptions.micro / 快照恢复共用）。 */
export interface MicroLayoutOptions {
  readonly microPerCell?: number;
  readonly blockCells?: number;
  /** 微单元耐久 / 大格耐久 比例；省略用 DEFAULT_MICRO_DURABILITY_SCALE */
  readonly durabilityScale?: number;
}

/** 构造并校验微单元布局；cellSize 必须与 WorldGrid 的布局一致。 */
export function createMicroLayout(cellSize: number, options: MicroLayoutOptions = {}): MicroLayout {
  const microPerCell = options.microPerCell ?? MICRO_PER_CELL;
  const blockCells = options.blockCells ?? MICRO_BLOCK_CELLS;
  if (!Number.isInteger(microPerCell) || microPerCell < 1 || microPerCell > MAX_MICRO_PER_CELL) {
    throw new RangeError(`microPerCell 必须是 1..${MAX_MICRO_PER_CELL} 的整数，收到 ${String(microPerCell)}`);
  }
  if (!Number.isInteger(blockCells) || blockCells < 1 || blockCells > MAX_MICRO_BLOCK_CELLS) {
    throw new RangeError(`blockCells 必须是 1..${MAX_MICRO_BLOCK_CELLS} 的整数，收到 ${String(blockCells)}`);
  }
  if (!Number.isFinite(cellSize) || cellSize <= 0) {
    throw new RangeError(`cellSize 必须是正的有限数，收到 ${String(cellSize)}`);
  }
  return Object.freeze({
    microPerCell,
    blockCells,
    cellSize,
    microSize: cellSize / microPerCell,
    blockDim: microPerCell * blockCells,
    blockWorldSize: blockCells * cellSize,
  });
}

/** 世界坐标 → 微单元索引（floor 语义；负坐标同样安全，禁止 trunc）。 */
export function worldToMicro(world: number, layout: MicroLayout): number {
  if (!Number.isFinite(world)) {
    throw new RangeError(`世界坐标必须是有限数，收到 ${String(world)}`);
  }
  return Math.floor(world / layout.microSize);
}

/** 微单元索引 → 大格索引（floor 语义）。 */
export function microToCell(micro: number, layout: MicroLayout): number {
  if (!Number.isInteger(micro)) {
    throw new RangeError(`微单元索引必须是整数，收到 ${String(micro)}`);
  }
  return Math.floor(micro / layout.microPerCell);
}

/** 大格索引 → 该格第一个微单元的索引。 */
export function cellToMicroOrigin(cell: number, layout: MicroLayout): number {
  if (!Number.isInteger(cell)) {
    throw new RangeError(`大格索引必须是整数，收到 ${String(cell)}`);
  }
  return cell * layout.microPerCell;
}

/** 微单元索引 → 该微单元中心的世界坐标。 */
export function microCenterWorld(micro: number, layout: MicroLayout): number {
  return (micro + 0.5) * layout.microSize;
}

/** 微单元索引 → 所属微块索引（floor 语义，跨块边界不会差一格）。 */
export function microToBlock(micro: number, layout: MicroLayout): number {
  if (!Number.isInteger(micro)) {
    throw new RangeError(`微单元索引必须是整数，收到 ${String(micro)}`);
  }
  return Math.floor(micro / layout.blockDim);
}

/** 大格索引 → 所属微块索引。 */
export function cellToBlock(cell: number, layout: MicroLayout): number {
  if (!Number.isInteger(cell)) {
    throw new RangeError(`大格索引必须是整数，收到 ${String(cell)}`);
  }
  return Math.floor(cell / layout.blockCells);
}

/** 微块坐标 → 稳定数值 key（用于 Map；坐标必须落在 ±32767 内）。 */
export function microBlockKey(mx: number, mz: number): number {
  if (!Number.isInteger(mx) || !Number.isInteger(mz)) {
    throw new RangeError("微块坐标必须是整数");
  }
  if (mx < -32768 || mx > 32767 || mz < -32768 || mz > 32767) {
    throw new RangeError(`微块坐标超出可打包范围：(${mx}, ${mz})`);
  }
  return ((mx & 0xffff) * 0x10000 + (mz & 0xffff)) >>> 0;
}

/** 微单元在块内的平面下标（行主序：先 z 后 x）。 */
export function microIndexInBlock(localX: number, localZ: number, blockDim: number): number {
  return localZ * blockDim + localX;
}

/** 微单元耐久 = 大格耐久 × 比例，至少 1 点。 */
export function microDurabilityOf(durability: number, durabilityScale: number): number {
  if (!Number.isFinite(durabilityScale) || durabilityScale <= 0) {
    throw new RangeError(`微单元耐久比例必须是正的有限数，收到 ${String(durabilityScale)}`);
  }
  const scaled = durability * durabilityScale;
  if (!(scaled >= 1)) return 1;
  return Math.round(scaled);
}

/**
 * 微单元一次伤害结算：与粗粒度共用 effectiveDamage（抗性削减 + 最低 1 点），
 * 避免两条破坏路径出现「同一种法术直击和溅射强度不一致」。
 */
export function microDamageAmount(rawDamage: number, resistance: number): number {
  return effectiveDamage(rawDamage, resistance);
}

/**
 * 一个微块的只读视图（碰撞与渲染消费这个接口，不依赖 MicroBlockStore 的具体实现）。
 * 暴露原始平面而不是逐格 getter：热点查询里每格一次方法调用会明显变慢。
 */
export interface MicroBlockView {
  readonly mx: number;
  readonly mz: number;
  readonly blockDim: number;
  readonly revision: number;
  /** 微单元材质平面（Uint16，0 = 空气） */
  readonly material: Uint16Array;
  /** 微单元累积伤害平面（Uint16） */
  readonly damage: Uint16Array;
  /** 当前仍为实体的微单元数（维护值，用于快速判断「整块空了」） */
  readonly solidCount: number;
}

/** 碰撞/渲染需要的最小微单元视图。WorldGrid 通过 micro 属性提供。 */
export interface MicroTerrainReader {
  readonly layout: MicroLayout;
  /** 该大格所属微块；未细化返回 null（调用方回退粗粒度）。 */
  blockForCell(cellX: number, cellZ: number): MicroBlockView | null;
  /** 该微单元的物质；所在块未细化返回 null。 */
  materialAtMicro(microX: number, microZ: number): MaterialId | null;
  /** 该微单元已累积的伤害；所在块未细化返回 null。 */
  damageAtMicro(microX: number, microZ: number): number | null;
  /** 该微单元是否实体；未细化返回 null。 */
  isSolidMicro(microX: number, microZ: number): boolean | null;
  /** 该大格是否已细化。 */
  hasBlockForCell(cellX: number, cellZ: number): boolean;
}

/** 粗粒度大格的数据源：细化时把粗粒度状态展开到微单元平面。 */
export interface MicroCellSource {
  readonly material: MaterialId;
  readonly damage: number;
}

/**
 * 一个细化后的微块。
 *
 * 所有字段都是定长 TypedArray / 整数，没有逐微单元对象；
 * solidCount 是为了「这块是不是空的」这类判断不必每次扫全平面。
 */
export class MicroBlock implements MicroBlockView {
  readonly mx: number;
  readonly mz: number;
  readonly blockDim: number;
  readonly material: Uint16Array;
  readonly damage: Uint16Array;
  /** 修改计数：渲染层用它判断微块网格是否需要重建 */
  revision = 0;
  /** 等待渲染重建 */
  dirty = true;
  solidCount = 0;

  constructor(mx: number, mz: number, blockDim: number) {
    this.mx = mx;
    this.mz = mz;
    this.blockDim = blockDim;
    const count = blockDim * blockDim;
    this.material = new Uint16Array(count);
    this.damage = new Uint16Array(count);
  }

  index(localX: number, localZ: number): number {
    return localZ * this.blockDim + localX;
  }

  inBounds(localX: number, localZ: number): boolean {
    return localX >= 0 && localX < this.blockDim && localZ >= 0 && localZ < this.blockDim;
  }

  /** 该块占用的字节数（仅平面；测试与文档用）。 */
  get byteLength(): number {
    return this.material.byteLength + this.damage.byteLength;
  }
}

/** 微块地址（渲染队列表用）。 */
export interface MicroBlockAddress {
  readonly mx: number;
  readonly mz: number;
}

/**
 * 微块存储：key → MicroBlock。
 *
 * 只负责「数据怎么放、怎么读」，不负责事件、脏区块、粗粒度摘要——
 * 那些是 WorldGrid 的职责（同一份状态不能有两个写者）。
 */
export class MicroBlockStore implements MicroTerrainReader {
  readonly layout: MicroLayout;
  private readonly blocks = new Map<number, MicroBlock>();
  private readonly dirtyBlocks = new Set<MicroBlock>();
  private readonly solidOf: (material: MaterialId) => boolean;
  private solidTotal = 0;

  constructor(layout: MicroLayout, solidOf: (material: MaterialId) => boolean) {
    this.layout = layout;
    this.solidOf = solidOf;
  }

  get blockCount(): number {
    return this.blocks.size;
  }

  /** 全部微块里仍为实体的微单元数。 */
  get solidMicroCount(): number {
    return this.solidTotal;
  }

  /** 微单元平面占用的总字节数（不含 Map 与对象头）。 */
  get memoryBytes(): number {
    let total = 0;
    for (const block of this.blocks.values()) total += block.byteLength;
    return total;
  }

  blockAt(mx: number, mz: number): MicroBlock | null {
    return this.blocks.get(microBlockKey(mx, mz)) ?? null;
  }

  blockForCell(cellX: number, cellZ: number): MicroBlock | null {
    const { blockCells } = this.layout;
    const mx = Math.floor(cellX / blockCells);
    const mz = Math.floor(cellZ / blockCells);
    return this.blockAt(mx, mz);
  }

  hasBlockForCell(cellX: number, cellZ: number): boolean {
    return this.blockForCell(cellX, cellZ) !== null;
  }

  blockForMicro(microX: number, microZ: number): MicroBlock | null {
    const { blockDim } = this.layout;
    return this.blockAt(Math.floor(microX / blockDim), Math.floor(microZ / blockDim));
  }

  materialAtMicro(microX: number, microZ: number): MaterialId | null {
    const block = this.blockForMicro(microX, microZ);
    if (!block) return null;
    const { blockDim } = this.layout;
    const originX = block.mx * blockDim;
    const originZ = block.mz * blockDim;
    const localX = microX - originX;
    const localZ = microZ - originZ;
    if (!block.inBounds(localX, localZ)) return null;
    return block.material[block.index(localX, localZ)];
  }

  isSolidMicro(microX: number, microZ: number): boolean | null {
    const material = this.materialAtMicro(microX, microZ);
    if (material === null) return null;
    return this.solidOf(material);
  }

  damageAtMicro(microX: number, microZ: number): number | null {
    const block = this.blockForMicro(microX, microZ);
    if (!block) return null;
    const { blockDim } = this.layout;
    const localX = microX - block.mx * blockDim;
    const localZ = microZ - block.mz * blockDim;
    if (!block.inBounds(localX, localZ)) return null;
    return block.damage[block.index(localX, localZ)];
  }

  /** 某个大格在微单元层的摘要（渲染/调试用）：实体数、最高伤害、代表材质。 */
  cellSummary(block: MicroBlock, localCellX: number, localCellZ: number): {
    readonly solidCount: number;
    readonly maxDamage: number;
    readonly material: MaterialId;
  } {
    const { microPerCell } = this.layout;
    const baseX = localCellX * microPerCell;
    const baseZ = localCellZ * microPerCell;
    let solidCount = 0;
    let maxDamage = 0;
    let material: MaterialId = EMPTY_MATERIAL;
    for (let dz = 0; dz < microPerCell; dz += 1) {
      const row = (baseZ + dz) * block.blockDim + baseX;
      for (let dx = 0; dx < microPerCell; dx += 1) {
        const index = row + dx;
        const id = block.material[index];
        if (id === EMPTY_MATERIAL) continue;
        solidCount += 1;
        if (material === EMPTY_MATERIAL) material = id;
        const damage = block.damage[index];
        if (damage > maxDamage) maxDamage = damage;
      }
    }
    return { solidCount, maxDamage, material };
  }

  /**
   * 按需细化一个微块：把粗粒度大格无损展开成均匀的微单元平面。
   *
   * 任何一格读不到（未加载区块）就整体不细化：半个块展开会得到
   * 「未知被当成空气」的错误地形，宁可让这次破坏计入 incomplete。
   * 幂等：已细化直接返回现有块。
   */
  refine(
    mx: number,
    mz: number,
    readCell: (cellX: number, cellZ: number) => MicroCellSource | null,
  ): MicroBlock | null {
    const existing = this.blockAt(mx, mz);
    if (existing) return existing;

    const { blockCells, microPerCell, blockDim } = this.layout;
    const baseCellX = mx * blockCells;
    const baseCellZ = mz * blockCells;
    // 先读齐再分配：避免「读到一半发现越界」留下半初始化状态
    const cells: MicroCellSource[] = new Array(blockCells * blockCells);
    for (let localZ = 0; localZ < blockCells; localZ += 1) {
      for (let localX = 0; localX < blockCells; localX += 1) {
        const source = readCell(baseCellX + localX, baseCellZ + localZ);
        if (!source) return null;
        cells[localZ * blockCells + localX] = source;
      }
    }

    const block = new MicroBlock(mx, mz, blockDim);
    let solidCount = 0;
    for (let localZ = 0; localZ < blockCells; localZ += 1) {
      for (let localX = 0; localX < blockCells; localX += 1) {
        const source = cells[localZ * blockCells + localX]!;
        const solid = this.solidOf(source.material);
        for (let dz = 0; dz < microPerCell; dz += 1) {
          const row = (localZ * microPerCell + dz) * blockDim + localX * microPerCell;
          for (let dx = 0; dx < microPerCell; dx += 1) {
            const index = row + dx;
            block.material[index] = source.material;
            block.damage[index] = source.damage;
            if (solid) solidCount += 1;
          }
        }
      }
    }
    block.solidCount = solidCount;
    block.dirty = true;
    this.blocks.set(microBlockKey(mx, mz), block);
    this.dirtyBlocks.add(block);
    this.solidTotal += solidCount;
    return block;
  }

  /** 写入一个微单元（只改平面与计数，不刷新粗粒度摘要；调用方必须自己刷新）。 */
  writeMicro(block: MicroBlock, localX: number, localZ: number, material: MaterialId, damage: number): void {
    const index = block.index(localX, localZ);
    const previous = block.material[index];
    if (previous === material && block.damage[index] === damage) return;
    const wasSolid = this.solidOf(previous);
    const isSolid = this.solidOf(material);
    if (wasSolid !== isSolid) this.solidTotal += isSolid ? 1 : -1;
    block.material[index] = material;
    block.damage[index] = damage;
  }

  /** 标记微块已变化（revision +1）并排进渲染重建队列。 */
  markChanged(block: MicroBlock): void {
    block.revision += 1;
    block.dirty = true;
    this.dirtyBlocks.add(block);
  }

  /** 取走全部待重建微块（按 mx / mz 升序，保证重建顺序确定），并清除 dirty。 */
  drainDirtyBlocks(): MicroBlockAddress[] {
    const addresses: MicroBlockAddress[] = [];
    const blocks = [...this.dirtyBlocks];
    blocks.sort((a, b) => (a.mx !== b.mx ? a.mx - b.mx : a.mz - b.mz));
    for (const block of blocks) {
      block.dirty = false;
      addresses.push({ mx: block.mx, mz: block.mz });
    }
    this.dirtyBlocks.clear();
    return addresses;
  }

  /** 按 mx / mz 升序遍历（快照与确定性输出用）。 */
  forEachBlock(callback: (block: MicroBlock) => void): void {
    const blocks = [...this.blocks.values()];
    blocks.sort((a, b) => (a.mx !== b.mx ? a.mx - b.mx : a.mz - b.mz));
    for (const block of blocks) callback(block);
  }

  /** 恢复一个微块（存档路径；不经过 refine，数据必须已经是权威平面）。 */
  restoreBlock(
    mx: number,
    mz: number,
    material: Uint16Array,
    damage: Uint16Array,
    revision = 0,
  ): MicroBlock {
    const { blockDim } = this.layout;
    const count = blockDim * blockDim;
    if (material.length !== count || damage.length !== count) {
      throw new Error(
        `微块平面长度异常（${mx},${mz}）：期望 ${count}，收到 material=${material.length} damage=${damage.length}`,
      );
    }
    const existing = this.blockAt(mx, mz);
    if (existing) {
      // 恢复是整体覆盖：先把旧块的实体计数扣掉，避免 solidTotal 漂移
      this.solidTotal -= existing.solidCount;
      this.blocks.delete(microBlockKey(mx, mz));
      this.dirtyBlocks.delete(existing);
    }
    const block = new MicroBlock(mx, mz, blockDim);
    block.material.set(material);
    block.damage.set(damage);
    let solidCount = 0;
    for (let index = 0; index < count; index += 1) {
      if (this.solidOf(block.material[index])) solidCount += 1;
    }
    block.solidCount = solidCount;
    block.revision = revision;
    block.dirty = true;
    this.blocks.set(microBlockKey(mx, mz), block);
    this.dirtyBlocks.add(block);
    this.solidTotal += solidCount;
    return block;
  }

  /** 丢掉全部微块（重开一局/测试隔离用）。 */
  clear(): void {
    this.blocks.clear();
    this.dirtyBlocks.clear();
    this.solidTotal = 0;
  }
}
/** 微单元破坏的可选参数。 */
export interface MicroDamageOptions {
  /** 事件来源（挖掘 / 爆炸 / 编辑）；默认 "explosion" */
  readonly cause?: WorldEventCause;
  /** 单次破坏的耐久比例覆盖（测试与手感调参用；省略用 WorldGrid 的默认值） */
  readonly durabilityScale?: number;
}

/**
 * 微单元圆形爆炸/挖掘的结果。
 *
 * 计数口径（写测试前先看）：
 * - `microCellsScanned`：包围盒内实际检查过的微单元数（性能指标）；
 * - `microCellsInRange`：圆心在半径内、且原本是实体的微单元数；
 * - `microCellsDamaged` / `microCellsRemoved`：真正被写入了伤害 / 被移除的微单元数；
 * - `cellsCleared`：因为微单元被清空而整格变成空气的**大格**数
 *   （这才是 save/音效意义上的「掉了几格」）。
 */
export interface MicroDamageResult {
  readonly centerX: number;
  readonly centerZ: number;
  readonly radius: number;
  readonly power: number;
  readonly microCellsScanned: number;
  readonly microCellsInRange: number;
  readonly microCellsDamaged: number;
  readonly microCellsRemoved: number;
  readonly cellsCleared: number;
  readonly blocksRefined: number;
  readonly blocksUnloaded: number;
  readonly durabilityScale: number;
  readonly removedByMaterial: Readonly<Record<number, number>>;
  readonly damagedChunks: readonly ChunkAddress[];
  readonly incomplete: boolean;
}

/** 微单元单点破坏结果（与 CellDamageResult 对齐，坐标换成微单元）。 */
export interface MicroCellDamageResult {
  readonly cellX: number;
  readonly cellZ: number;
  readonly microX: number;
  readonly microZ: number;
  readonly chunkX: number;
  readonly chunkZ: number;
  readonly layer: number;
  readonly material: MaterialId;
  readonly appliedDamage: number;
  readonly damage: number;
  readonly remaining: number;
  readonly removed: boolean;
  readonly changed: boolean;
  readonly reason: CellDamageReason;
}
