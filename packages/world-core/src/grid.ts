/**
 * WorldGrid：世界状态的唯一持有者。
 *
 * 职责边界（很重要，写新功能前先看）：
 * - 它只管「单元里是什么物质、积了多少伤害、哪个区块脏了、发生了哪些事件」。
 * - 它不认识 Babylon / Vue / DOM，也不知道玩家、敌人、法杖——那些属于 Combat Core。
 * - 所有查询永远读当前数据，不做任何缓存：破坏后碰撞与射线必须立刻反映新地形。
 *
 * 区块按需生成：查询未生成的区块一律当**未知**（`CellStatus = "unloaded"`），
 * 世界生成器通过 ensureChunk + setMaterial 主动填充。这样一张「无限大地图」
 * 的内存只与玩家真正探索过的区域相关。
 *
 * ── 三种「变化通知」的分工（不要混用）─────────────
 * | 通道 | 粒度 | 会丢吗 | 用途 |
 * | --- | --- | --- | --- |
 * | `takeChangedChunks()` | 区块 + 计数汇总 | **不会丢**（Map 累加，无上限） | 逻辑、存档脏区、音效强度 |
 * | `drainDirtyChunks()` | 区块地址（去重） | **不会丢**（Set 去重） | 表现层重建网格 |
 * | `drainEvents()` | 逐格明细 | **会丢**（有界队列，溢出丢最新） | 粒子/特效等纯表现 |
 * 判断「世界变成了什么样」永远以单元数据与区块 revision 为准，事件只是加速通知。
 *
 * ── World Micro 0.2（微单元层）─────────────────
 * 大格在被首次破坏时才「细化」成微单元块（`this.micro`）。细化后：
 * - 权威几何是微单元平面，碰撞/射线直接读它（collision.ts）；
 * - 粗粒度 material/damage 退化成**派生摘要**，同步在这里刷新，
 *   供 AO、存档、旧 API（getCellAtCell）与「整格是否还存在」使用；
 * - 微单元的逐格事件仍走同一条事件队列，世界坐标取微单元中心，
 *   因此世界运行时/VFX 不需要新的通道就能按真实坑洞分布生成碎屑。
 */
import { Chunk } from "./chunk";
import {
  castTerrainRay,
  isSolidAt,
  queryTerrainCircle,
  solidStateAt,
  type CircleQueryResult,
  type TerrainRayResult,
  type TerrainSampler,
} from "./collision";
import {
  cellRangeForCircle,
  cellToChunk,
  cellToLocal,
  cellToWorldCenter,
  createGridLayout,
  worldToCell,
  type GridLayout,
} from "./coords";
import {
  effectiveDamage,
  explosionFalloff,
  type CellDamageReason,
  type CellDamageResult,
  type ExplosionResult,
  type ExplosionSpec,
} from "./damage";
import { MIN_EFFECTIVE_DAMAGE } from "./units";
import { chunkChecksum, type ChunkChecksumSource } from "./checksum";
import {
  ChunkDataMismatchError,
  ChunkRecoveryError,
  chunkAddressKey,
  createChunkSink,
  type ChunkGenerator,
  type ChunkStore,
  type EvictedChunkInfo,
  type StoredChunkEntry,
} from "./residency";
import {
  MicroBlockStore,
  cellToBlock,
  createMicroLayout,
  DEFAULT_MICRO_DURABILITY_SCALE,
  microCenterWorld,
  microDurabilityOf,
  microIndexInBlock,
  microToCell,
  microToBlock,
  worldToMicro,
  type MicroBlock,
  type MicroBlockAddress,
  type MicroCellDamageResult,
  type MicroCellSource,
  type MicroDamageOptions,
  type MicroDamageResult,
  type MicroLayout,
  type MicroLayoutOptions,
} from "./micro";
import {
  DEFAULT_MAX_QUEUED_EVENTS,
  WorldEventQueue,
  type WorldEvent,
  type WorldEventCause,
} from "./events";
import { MaterialRegistry, createDefaultMaterialRegistry } from "./materials";
import {
  EMPTY_MATERIAL,
  type CellSample,
  type CellStatus,
  type ChunkAddress,
  type ChunkRecovery,
  type ChunkResidency,
  type ChunkState,
  type MaterialId,
  type Vec2,
} from "./types";

export interface WorldGridOptions {
  readonly chunkSize?: number;
  readonly cellSize?: number;
  readonly layerCount?: number;
  readonly materials?: MaterialRegistry;
  readonly maxQueuedEvents?: number;
  /**
   * 仅供快照恢复使用：把世界修改计数复位到序列化时的值。
   * 业务代码不要设置它——它存在的唯一理由是让「序列化 → 恢复 → 再序列化」
   * 得到完全一致的结果。
   */
  readonly worldRevision?: number;
  /**
   * 外部持久化端口（可选）。没有它就只能逐出「未修改 + 有生成器」的区块，
   * 已修改区块会拒绝逐出——拒绝比悄悄丢掉玩家的坑要安全得多。
   */
  readonly chunkStore?: ChunkStore;
  /** 确定性区域生成器（可选）：未修改的区块靠它零存储重建。 */
  readonly chunkGenerator?: ChunkGenerator;
  /**
   * 微单元层布局（World Micro 0.2）。省略使用默认 4×4 微单元 / 16×16 大格一块。
   * 测试可以调小 blockCells 以便在少量大格上验证跨块行为。
   */
  readonly micro?: MicroLayoutOptions;
}

/** 逐出参数。 */
export interface EvictChunkOptions {
  /** 即使区块没被修改过也强制写存储（默认 false：能用生成器重建就省掉一次写入） */
  readonly forcePersist?: boolean;
}

/**
 * 内存占用统计（估算值，用于报告与测试断言，不是 V8 的精确数字）。
 * 关键指标是 residentCellBytes：逐出前后它会实实在在归零。
 */
export interface WorldMemoryUsage {
  /** 常驻（内存里有逐格数据）的区块数 */
  readonly residentChunkCount: number;
  /** 已逐出（只剩元信息）的区块数 */
  readonly evictedChunkCount: number;
  /** 常驻区块的逐格数据字节数（精确：cellCount × 4） */
  readonly residentCellBytes: number;
  /** 常驻区块的对象开销估算（每区块约 320 字节：Chunk + 两个 TypedArray 头） */
  readonly residentOverheadBytes: number;
  /** 逐出索引的开销估算（每区块约 160 字节，远小于 16 KB 的逐格数据） */
  readonly evictedIndexBytes: number;
  /** 事件队列里还没被 drain 的条数 */
  readonly pendingEventCount: number;
}

/** 每区块逐格数据字节数：两块 Uint16Array。 */
const BYTES_PER_CELL = 4;
/** Chunk 对象 + 两个 TypedArray 头的粗略估算（用于内存报告）。 */
const CHUNK_OBJECT_OVERHEAD_BYTES = 320;
/** 一条逐出索引项的粗略估算（坐标 + revision + checksum + 标志位）。 */
const EVICTED_INDEX_OVERHEAD_BYTES = 160;

/**
 * 一个区块自上次 `takeChangedChunks()` 以来的修改汇总（**权威、不丢**）。
 * 需要「这一帧到底掉了多少格、掉了什么」的逻辑用它，不要依赖事件队列。
 */
export interface ChunkChangeInfo {
  readonly layer: number;
  readonly x: number;
  readonly z: number;
  /** 该区块当前的修改计数（单调递增，可用于判断缓存是否需要失效） */
  readonly revision: number;
  /** 放置/替换了多少格 */
  readonly cellsPlaced: number;
  /** 只掉血未摧毁的格数 */
  readonly cellsDamaged: number;
  /** 被摧毁的格数 */
  readonly cellsRemoved: number;
  /** 按物质统计的摧毁数量（键为物质 ID，升序输出） */
  readonly removedByMaterial: Readonly<Record<number, number>>;
  /** 被移除的微单元数（World Micro）；整格路径恒为 0 */
  readonly microCellsRemoved: number;
  /** 只受损未移除的微单元数（World Micro）；整格路径恒为 0 */
  readonly microCellsDamaged: number;
}

interface ChunkChangeAccumulator {
  /** 区块坐标：累加器按**地址**保存，区块被逐出/回收后它仍然有效 */
  readonly layer: number;
  readonly chunkX: number;
  readonly chunkZ: number;
  /** 最近一次记录时的 revision（不能现读 Chunk：它可能已经被逐出） */
  revision: number;
  cellsPlaced: number;
  cellsDamaged: number;
  cellsRemoved: number;
  /**
   * 下标 = 物质 ID 的稀疏数组（取用时才转成 Record）。
   * 为什么不用对象当字典：爆炸热路径上每一格都会写一次，
   * 数字键的字典写入比数组慢一个量级，实测多出约 10% 的爆炸耗时。
   */
  removedCounts: number[];
  /** 微单元移除数（整格摧毁已计入 cellsRemoved，这里只做微单元统计） */
  microCellsRemoved: number;
  /** 微单元受损数（未移除） */
  microCellsDamaged: number;
}

/** 一次微单元破坏按区块汇总的中间量（只在单次调用内存在）。 */
interface MicroChangeTally {
  removed: number;
  damaged: number;
  cleared: number;
  /** 下标 = 物质 ID 的稀疏数组：整格被清空时按物质累计（save/音效用） */
  clearedMaterials: number[];
}

/** 逐出索引的确定性排序：layer → chunkX → chunkZ。 */
function compareEvictedInfo(a: EvictedChunkInfo, b: EvictedChunkInfo): number {
  if (a.layer !== b.layer) return a.layer - b.layer;
  if (a.chunkX !== b.chunkX) return a.chunkX - b.chunkX;
  return a.chunkZ - b.chunkZ;
}

/** 区块 key 排序：layer → x → z，所有对外输出都按这个顺序，保证确定性。 */
function compareChunkAddress(a: ChunkAddress, b: ChunkAddress): number {
  if (a.layer !== b.layer) return a.layer - b.layer;
  if (a.x !== b.x) return a.x - b.x;
  return a.z - b.z;
}

export class WorldGrid implements TerrainSampler {
  readonly layout: GridLayout;
  readonly materials: MaterialRegistry;

  /** layer → chunkX → chunkZ → Chunk（用嵌套 Map 而不是字符串 key，热点查询里省掉字符串分配） */
  private readonly layers = new Map<number, Map<number, Map<number, Chunk>>>();
  /** 脏区块集合：直接存 Chunk 引用，dirty 标记同时写回 Chunk.dirty */
  private readonly dirtyChunks = new Set<Chunk>();
  /**
   * 权威修改汇总：与事件队列完全独立，溢出/漏 drain 都不会影响它。
   *
   * 键是**区块地址字符串**而不是 Chunk 引用：区块被逐出后 Chunk 对象会被回收，
   * 若用对象做键，未消费的修改汇总会跟着一起消失（这正是「逐出不得丢失未消费变化」
   * 这条要求要防的 bug）。改成地址后，区块读回来时同一个累加器会继续累加。
   */
  private readonly changeLog = new Map<string, ChunkChangeAccumulator>();
  private readonly eventQueue: WorldEventQueue;
  private revisionCounter: number;
  /** recordChange 的 1 项缓存（热点路径优化，见 recordChange 注释） */
  private changeCacheChunk: Chunk | undefined;
  private changeCacheAccumulator: ChunkChangeAccumulator | undefined;
  /** 已逐出区块索引：layer → chunkX → chunkZ → 元信息（**不含逐格数据**） */
  private readonly evicted = new Map<number, Map<number, Map<number, EvictedChunkInfo>>>();
  private evictedCount = 0;
  /** 尚未通知的逐出区块（去重集合 + 有序列表：不丢、可重复 drain 前累积） */
  private readonly evictNotificationKeys = new Set<string>();
  private readonly evictNotifications: ChunkAddress[] = [];
  private store: ChunkStore | undefined;
  private generator: ChunkGenerator | undefined;
  /** 微单元层：只有被破坏过的区域才会分配微块平面 */
  readonly micro: MicroBlockStore;
  /** 微单元耐久 / 大格耐久 的默认比例（可在单次破坏里覆盖） */
  readonly microDurabilityScale: number;

  constructor(options: WorldGridOptions = {}) {
    this.layout = createGridLayout({
      chunkSize: options.chunkSize,
      cellSize: options.cellSize,
      layerCount: options.layerCount,
    });
    this.materials = options.materials ?? createDefaultMaterialRegistry();
    this.eventQueue = new WorldEventQueue(options.maxQueuedEvents ?? DEFAULT_MAX_QUEUED_EVENTS);
    this.revisionCounter = options.worldRevision ?? 0;
    this.store = options.chunkStore;
    this.generator = options.chunkGenerator;
    this.microDurabilityScale = options.micro?.durabilityScale ?? DEFAULT_MICRO_DURABILITY_SCALE;
    this.micro = new MicroBlockStore(
      createMicroLayout(this.layout.cellSize, options.micro),
      (material) => this.materials.isSolid(material),
    );
  }

  get chunkStore(): ChunkStore | undefined {
    return this.store;
  }

  /**
   * 替换持久化端口。允许在运行时才接上（例如 Save Core 初始化较晚）。
   * 已经在索引里的逐出区块会继续用**当前**端口读取——换端口要保证数据在新端口里能读到。
   */
  setChunkStore(store: ChunkStore | undefined): void {
    this.store = store;
  }

  get chunkGenerator(): ChunkGenerator | undefined {
    return this.generator;
  }

  /** 设置/替换确定性生成器；已逐出区块的 generatorId 与它不一致时会拒绝重建（见 recoverChunk）。 */
  setChunkGenerator(generator: ChunkGenerator | undefined): void {
    this.generator = generator;
  }

  /** 微单元布局（与 grid 的 cellSize 绑定，外部渲染层从这里取微单元尺寸）。 */
  get microLayout(): MicroLayout {
    return this.micro.layout;
  }

  /**
   * 读档后把微单元摘要重新写回粗格。
   *
   * 存档同时带粗格平面与微块平面，若外部篡改了两者之一，加载后会得到
   * 「状态说实心、碰撞说空气」这种两套说法。微单元是权威，这里统一重算一遍；
   * 正常存档算出来和原值一致，不会产生额外变化。
   */
  reconcileMicroSummaries(): void {
    const { blockCells } = this.micro.layout;
    const tallies = new Map<Chunk, MicroChangeTally>();
    this.micro.forEachBlock((block) => {
      for (let localZ = 0; localZ < blockCells; localZ += 1) {
        for (let localX = 0; localX < blockCells; localX += 1) {
          this.refreshCoarseSummary(block, localX, localZ, tallies);
          const chunk = this.chunkOfCell(
            block.mx * blockCells + localX,
            block.mz * blockCells + localZ,
          );
          if (chunk) {
            chunk.dirty = true;
            this.dirtyChunks.add(chunk);
          }
        }
      }
    });
    for (const chunk of tallies.keys()) {
      chunk.dirty = true;
      this.dirtyChunks.add(chunk);
    }
  }

  /** 把一个微块覆盖到的所有区块标脏（默认布局下就是 1 个，块跨区块时是 2~4 个）。 */
  private markMicroBlockChunksDirty(mx: number, mz: number): void {
    this.forEachChunkCoveringBlock(mx, mz, (chunk) => this.touchChunk(chunk));
  }

  /** 首次细化后把覆盖的区块放进本次变化的 tallies，结束时统一 touch。 */
  private addMicroBlockChunksToTallies(mx: number, mz: number, tallies: Map<Chunk, MicroChangeTally>): void {
    this.forEachChunkCoveringBlock(mx, mz, (chunk) => this.tallyFor(chunk, tallies));
  }

  private forEachChunkCoveringBlock(mx: number, mz: number, visit: (chunk: Chunk) => void): void {
    const { blockCells } = this.micro.layout;
    const { chunkSize } = this.layout;
    const startCellX = mx * blockCells;
    const startCellZ = mz * blockCells;
    const endChunkX = Math.floor((startCellX + blockCells - 1) / chunkSize);
    const endChunkZ = Math.floor((startCellZ + blockCells - 1) / chunkSize);
    for (let chunkZ = Math.floor(startCellZ / chunkSize); chunkZ <= endChunkZ; chunkZ += 1) {
      for (let chunkX = Math.floor(startCellX / chunkSize); chunkX <= endChunkX; chunkX += 1) {
        const chunk = this.getChunk(chunkX, chunkZ, 0);
        if (chunk) visit(chunk);
      }
    }
  }

  /** 把整个块的粗格摘要重算一遍（仅首次细化时调用；4096 次微单元读取，量级≈复制平面）。 */
  private refreshBlockSummaries(block: MicroBlock, tallies?: Map<Chunk, MicroChangeTally>): void {
    const { blockCells } = this.micro.layout;
    const localTallies = tallies ?? new Map<Chunk, MicroChangeTally>();
    for (let localZ = 0; localZ < blockCells; localZ += 1) {
      for (let localX = 0; localX < blockCells; localX += 1) {
        this.refreshCoarseSummary(block, localX, localZ, localTallies);
      }
    }
  }

  /**
   * 按需细化某个大格所在的微块。成功返回 true；区块未加载时返回 false（不凭空造地形）。
   * 首次细化会把区块标脏：表现层必须把这一格从整格网格里摘掉，改由微块网格绘制。
   */
  refineMicroAtCell(cellX: number, cellZ: number): boolean {
    const layout = this.micro.layout;
    if (this.micro.hasBlockForCell(cellX, cellZ)) return true;
    const mx = cellToBlock(cellX, layout);
    const mz = cellToBlock(cellZ, layout);
    const block = this.micro.refine(mx, mz, this.readCoarseCell);
    if (!block) return false;
    // 块在默认 16/32 布局下恰好落在一个区块内；chunkSize 更小时会跨区块，
    // 只标原点区块会让另外几块继续画整格四边形盖住坑。这里按覆盖范围全部标脏。
    this.markMicroBlockChunksDirty(block.mx, block.mz);
    // 关键：把整块摘要同步成 scale 折算后的值。
    // 否则「粗格 2 → 微单元 1 → 摘要折回 3」的差异会一直留到存档里，
    // 读档时 reconcile 重写粗格平面 → checksum 误判合法档损坏。
    this.refreshBlockSummaries(block);
    return true;
  }

  microRemainingAt(x: number, z: number): number {
    const layout = this.micro.layout;
    const microX = worldToMicro(x, layout);
    const microZ = worldToMicro(z, layout);
    const material = this.micro.materialAtMicro(microX, microZ);
    if (material === null || material === EMPTY_MATERIAL) return 0;
    const definition = this.materials.get(material);
    if (!definition) return 0;
    const damage = this.micro.damageAtMicro(microX, microZ) ?? 0;
    return Math.max(0, microDurabilityOf(definition.durability, this.microDurabilityScale) - damage);
  }

  /** 世界修改计数：任何一次成功修改都会 +1，供渲染侧判断「是否需要重建」的粗粒度信号。 */
  get worldRevision(): number {
    return this.revisionCounter;
  }

  get chunkCount(): number {
    let total = 0;
    for (const byX of this.layers.values()) {
      for (const byZ of byX.values()) {
        total += byZ.size;
      }
    }
    return total;
  }

  // ───────────────────────────── 区块访问 ─────────────────────────────

  private assertLayer(layer: number): void {
    if (!Number.isInteger(layer) || layer < 0 || layer >= this.layout.layerCount) {
      throw new RangeError(`层号必须在 0..${this.layout.layerCount - 1} 之间，收到 ${String(layer)}`);
    }
  }

  /** 查询区块；未生成返回 undefined（查询路径不产生副作用）。 */
  getChunk(chunkX: number, chunkZ: number, layer = 0): Chunk | undefined {
    this.assertLayer(layer);
    const byX = this.layers.get(layer);
    if (!byX) return undefined;
    const byZ = byX.get(chunkX);
    if (!byZ) return undefined;
    return byZ.get(chunkZ);
  }

  /**
   * 区块状态查询（**不产生副作用**）：判断「这个区块到底加载了没有」。
   * 需要把「未加载」和「加载了但全是空气」分开的所有逻辑都应该先用它。
   */
  getChunkState(chunkX: number, chunkZ: number, layer = 0): ChunkState {
    const chunk = this.getChunk(chunkX, chunkZ, layer);
    if (chunk) {
      return {
        loaded: true,
        layer,
        chunkX,
        chunkZ,
        revision: chunk.revision,
        dirty: chunk.dirty,
        residency: "resident",
        modified: chunk.modified,
      };
    }
    const info = this.getEvictedChunkInfo(chunkX, chunkZ, layer);
    if (info) {
      return {
        loaded: false,
        layer,
        chunkX,
        chunkZ,
        revision: info.revision,
        dirty: false,
        residency: "evicted",
        modified: info.modified,
        recovery: info.recovery,
      };
    }
    return {
      loaded: false,
      layer,
      chunkX,
      chunkZ,
      revision: 0,
      dirty: false,
      residency: "ungenerated",
      modified: false,
    };
  }

  /** 区块是否已加载。 */
  isChunkLoaded(chunkX: number, chunkZ: number, layer = 0): boolean {
    return this.getChunk(chunkX, chunkZ, layer) !== undefined;
  }

  /**
   * 取区块，不存在则创建。fill 用于世界生成一次性铺满某种物质。
   * 创建会发出 chunk-created 事件并标记 dirty——表现层需要为它建网格。
   */
  ensureChunk(chunkX: number, chunkZ: number, layer = 0, fill: MaterialId = EMPTY_MATERIAL): Chunk {
    this.assertLayer(layer);
    const existing = this.getChunk(chunkX, chunkZ, layer);
    if (existing) return existing;

    // 已逐出的区块只把它读回来，**不会**按 fill 重新填充：
    // 那会把玩家挖出来的地形直接抹掉（数据丢失），比多付一次读盘代价严重得多。
    const evictedInfo = this.getEvictedChunkInfo(chunkX, chunkZ, layer);
    if (evictedInfo) return this.recoverChunk(evictedInfo);

    if (!this.materials.has(fill)) {
      throw new RangeError(`未注册的物质 ID：${String(fill)}`);
    }

    const chunk = new Chunk(layer, chunkX, chunkZ, this.layout.chunkSize);
    if (fill !== EMPTY_MATERIAL) {
      chunk.fill(fill);
    }
    this.installChunk(chunk);
    return chunk;
  }

  /**
   * 把已构造好的区块放进来（内部使用：ensureChunk / 快照恢复 / 逐出恢复共用）。
   * recovery 有值时表示这是「逐出后读回来」的区块，会发 chunk-loaded 而不是 chunk-created，
   * 让表现层能区分「新区域」和「旧区域回来了」。
   */
  private installChunk(chunk: Chunk, recovery?: ChunkRecovery): void {
    let byX = this.layers.get(chunk.layer);
    if (!byX) {
      byX = new Map();
      this.layers.set(chunk.layer, byX);
    }
    let byZ = byX.get(chunk.chunkX);
    if (!byZ) {
      byZ = new Map();
      byX.set(chunk.chunkX, byZ);
    }
    byZ.set(chunk.chunkZ, chunk);
    chunk.revision = Math.max(chunk.revision, 1);
    this.touchChunk(chunk);
    if (recovery) {
      this.eventQueue.push({
        kind: "chunk-loaded",
        layer: chunk.layer,
        chunkX: chunk.chunkX,
        chunkZ: chunk.chunkZ,
        recovery,
      });
    } else {
      this.eventQueue.push({
        kind: "chunk-created",
        layer: chunk.layer,
        chunkX: chunk.chunkX,
        chunkZ: chunk.chunkZ,
      });
    }
  }

  /**
   * 彻底移除区块（地图重置 / 关卡切换用）。
   *
   * 与逐出的区别：逐出保留「这个世界有过什么」的记录，移除则**连持久化载荷一起删掉**，
   * 区块回到「从未生成」。所以它对存档是有破坏性的，不要拿它当 LRU 淘汰用——那是 evictChunk。
   */
  removeChunk(chunkX: number, chunkZ: number, layer = 0): boolean {
    this.assertLayer(layer);
    const byX = this.layers.get(layer);
    const byZ = byX?.get(chunkX);
    const chunk = byZ?.get(chunkZ);
    const evictedInfo = this.getEvictedChunkInfo(chunkX, chunkZ, layer);
    if (!chunk && !evictedInfo) return false;
    if (chunk) {
      if (!byZ) return false;
      byZ.delete(chunkZ);
      if (byZ.size === 0) byX?.delete(chunkX);
      this.dirtyChunks.delete(chunk);
      if (this.changeCacheChunk === chunk) {
        this.changeCacheChunk = undefined;
        this.changeCacheAccumulator = undefined;
      }
    }
    if (evictedInfo) {
      this.deleteEvicted(layer, chunkX, chunkZ);
      // 载荷一并删除：否则外部存储会永远留着「这个世界已经不存在」的区块
      this.store?.delete(layer, chunkX, chunkZ);
    }
    // 区块被移除后，它的修改汇总也失去意义，一并丢掉避免引用泄漏
    this.changeLog.delete(chunkAddressKey({ layer, chunkX, chunkZ }));
    return true;
  }

  /**
   * 按确定性顺序遍历所有区块（layer 升序、chunkX 升序、chunkZ 升序）。
   * 快照、校验、校验和都走它，保证「同样的世界永远得到同样的字节序列」。
   */
  forEachChunk(callback: (chunk: Chunk) => void): void {
    const chunks: Chunk[] = [];
    for (const byX of this.layers.values()) {
      for (const byZ of byX.values()) {
        for (const chunk of byZ.values()) chunks.push(chunk);
      }
    }
    chunks.sort((a, b) =>
      compareChunkAddress(
        { layer: a.layer, x: a.chunkX, z: a.chunkZ },
        { layer: b.layer, x: b.chunkX, z: b.chunkZ },
      ),
    );
    for (const chunk of chunks) callback(chunk);
  }

  // ───────────────────── 区块驻留：逐出 / 恢复 ─────────────────────

  /**
   * 区块驻留状态：未生成 / 已加载 / 已逐出。
   * 这是「大世界长期探索」的核心状态机，也是「未加载 ≠ 空气」在内存层面的延伸。
   */
  getChunkResidency(chunkX: number, chunkZ: number, layer = 0): ChunkResidency {
    this.assertLayer(layer);
    if (this.getChunk(chunkX, chunkZ, layer)) return "resident";
    if (this.getEvictedChunkInfo(chunkX, chunkZ, layer)) return "evicted";
    return "ungenerated";
  }

  /** 区块是否处于「已逐出」状态（内存已释放，但内容仍然存在）。 */
  isChunkEvicted(chunkX: number, chunkZ: number, layer = 0): boolean {
    return this.getEvictedChunkInfo(chunkX, chunkZ, layer) !== undefined;
  }

  /** 已逐出区块的元信息（**不含逐格数据**）；未逐出返回 undefined。不产生副作用。 */
  getEvictedChunkInfo(chunkX: number, chunkZ: number, layer = 0): EvictedChunkInfo | undefined {
    this.assertLayer(layer);
    return this.evicted.get(layer)?.get(chunkX)?.get(chunkZ);
  }

  /** 已逐出区块数。 */
  get evictedChunkCount(): number {
    return this.evictedCount;
  }

  /** 「世界里有记录」的区块数 = 常驻 + 已逐出（未生成的不算）。 */
  get knownChunkCount(): number {
    return this.chunkCount + this.evictedCount;
  }

  /** 全部已逐出区块的元信息，按 layer / x / z 排序（存档枚举、巡检用）。 */
  evictedChunks(): EvictedChunkInfo[] {
    const list: EvictedChunkInfo[] = [];
    for (const byX of this.evicted.values()) {
      for (const byZ of byX.values()) {
        for (const info of byZ.values()) list.push(info);
      }
    }
    list.sort(compareEvictedInfo);
    return list;
  }

  /** 该单元所在区块是否已被逐出（TerrainSampler 的可选方法，碰撞/射线用它区分「未生成」与「已逐出」）。 */
  isEvictedAtCell(cellX: number, cellZ: number): boolean {
    const { chunkSize } = this.layout;
    return (
      this.evicted.get(0)?.get(cellToChunk(cellX, chunkSize))?.get(cellToChunk(cellZ, chunkSize)) !==
      undefined
    );
  }

  /** 取走「这些区块的逐格数据已被释放」的通知（**永不丢失**，表现层据此释放网格）。 */
  drainEvictedChunks(): ChunkAddress[] {
    const addresses = this.evictNotifications.slice();
    this.evictNotifications.length = 0;
    this.evictNotificationKeys.clear();
    addresses.sort(compareChunkAddress);
    return addresses;
  }

  /** 待通知的逐出区块数（调试用）。 */
  get pendingEvictionNoticeCount(): number {
    return this.evictNotifications.length;
  }

  /**
   * 逐出一个区块：释放它的逐格数据，只留元信息。
   *
   * 规则（每条都有测试）：
   * - **未修改且配置了生成器** → 不写存储，靠确定性重建（recovery = "regenerate"）。
   * - **被玩法修改过**（或没有生成器 / 显式要求 forcePersist）→ 必须先写进 ChunkStore，
   *   没有存储就**报错拒绝**，绝不静默丢弃玩家的地形。
   * - 逐出不改变地形数据，因此 **不增加 worldRevision**；表现层通过 drainEvictedChunks 得知。
   * - 未消费的修改汇总（takeChangedChunks）与事件队列都**不受影响**。
   */
  evictChunk(chunkX: number, chunkZ: number, layer = 0, options: EvictChunkOptions = {}): EvictedChunkInfo {
    this.assertLayer(layer);
    const chunk = this.getChunk(chunkX, chunkZ, layer);
    if (!chunk) {
      // 幂等：已经在索引里就直接返回，不把「重复调用」变成异常
      const existing = this.getEvictedChunkInfo(chunkX, chunkZ, layer);
      if (existing) return existing;
      throw new RangeError(
        "区块未加载，无法逐出：layer=" + String(layer) + " x=" + String(chunkX) + " z=" + String(chunkZ),
      );
    }

    const checksum = chunkChecksum(chunk);
    const generator = this.generator;
    const useRegenerate = !chunk.modified && !options.forcePersist && generator !== undefined;

    if (!useRegenerate) {
      const store = this.store;
      if (!store) {
        throw new Error(
          "区块 layer=" + String(layer) + " x=" + String(chunkX) + " z=" + String(chunkZ) +
            (chunk.modified ? " 已被修改" : " 没有可用的确定性生成器") +
            "，逐出前必须写外部存储，但没有配置 ChunkStore（拒绝静默丢弃地形）",
        );
      }
      store.save(this.buildPayload(chunk, checksum));
    }

    const info: EvictedChunkInfo = {
      layer,
      chunkX,
      chunkZ,
      revision: chunk.revision,
      checksum,
      modified: chunk.modified,
      recovery: useRegenerate ? "regenerate" : "stored",
      generatorId: useRegenerate ? generator?.id : undefined,
      persisted: true,
      cellBytes: chunk.cellCount * BYTES_PER_CELL,
    };
    this.detachResident(chunk);
    this.setEvicted(info);
    this.notifyEvicted(info);
    return info;
  }

  /**
   * 把区块的载荷**交出去**并立刻释放内存（给异步存储用：IndexedDB / 网络 / Save Core）。
   *
   * 调用方拿到 payload 后异步写入，写完调用 {@link markChunkPersisted}；
   * 读回来时用 {@link restoreEvictedChunk} 直接喂数据（不走存储端口）。
   * 在 persisted 变成 true 之前，{@link loadChunk} 会拒绝恢复——「数据还在路上」不能被当成「数据在存储里」。
   */
  detachChunk(
    chunkX: number,
    chunkZ: number,
    layer = 0,
  ): { info: EvictedChunkInfo; payload: StoredChunkEntry } {
    this.assertLayer(layer);
    const chunk = this.getChunk(chunkX, chunkZ, layer);
    if (!chunk) {
      throw new RangeError(
        "区块未加载，无法逐出：layer=" + String(layer) + " x=" + String(chunkX) + " z=" + String(chunkZ),
      );
    }
    const payload = this.buildPayload(chunk);
    const info: EvictedChunkInfo = {
      layer,
      chunkX,
      chunkZ,
      revision: chunk.revision,
      checksum: payload.checksum,
      modified: chunk.modified,
      // 载荷已经离开了 world-core，只能按「存储恢复」处理（生成器路径不经过这里）
      recovery: "stored",
      persisted: false,
      cellBytes: chunk.cellCount * BYTES_PER_CELL,
    };
    this.detachResident(chunk);
    this.setEvicted(info);
    this.notifyEvicted(info);
    return { info, payload };
  }

  /** 标记「这个已逐出区块的载荷已经写进外部存储了」（异步写入完成）。 */
  markChunkPersisted(chunkX: number, chunkZ: number, layer = 0): void {
    const info = this.getEvictedChunkInfo(chunkX, chunkZ, layer);
    if (!info) {
      throw new RangeError(
        "区块没有逐出记录：layer=" + String(layer) + " x=" + String(chunkX) + " z=" + String(chunkZ),
      );
    }
    if (info.persisted) return;
    this.setEvicted({ ...info, persisted: true });
  }

  /**
   * 读回一个已逐出的区块（同步端口版）。
   * - 常驻：直接返回（幂等）。
   * - 已逐出：按 recovery 走生成器或存储，校验和不符会抛 ChunkDataMismatchError。
   * - 未生成：返回 undefined（没有东西可加载，这不是错误）。
   */
  loadChunk(chunkX: number, chunkZ: number, layer = 0): Chunk | undefined {
    this.assertLayer(layer);
    const resident = this.getChunk(chunkX, chunkZ, layer);
    if (resident) return resident;
    const info = this.getEvictedChunkInfo(chunkX, chunkZ, layer);
    if (!info) return undefined;
    return this.recoverChunk(info);
  }

  /**
   * 用外部准备好的载荷恢复已逐出区块（异步端口版：await 读出来再同步喂回来）。
   * 载荷必须属于同一个区块，且校验和要与逐出时一致。
   */
  restoreEvictedChunk(
    chunkX: number,
    chunkZ: number,
    layer: number,
    payload: StoredChunkEntry,
  ): Chunk {
    const info = this.getEvictedChunkInfo(chunkX, chunkZ, layer);
    if (!info) {
      throw new ChunkRecoveryError(
        "区块没有逐出记录，不能按载荷恢复（它可能从未生成过）",
        { layer, chunkX, chunkZ },
      );
    }
    return this.installRecovered(info, payload, undefined);
  }

  /**
   * 读取一个区块的完整数据（不改驻留状态、不发事件）。
   * 常驻直接拷贝；已逐出按 recovery 现算/现读；未生成返回 undefined。
   * 快照导出用它补齐已逐出区块，避免「存档悄悄少了一半地形」。
   */
  readEvictedChunkData(chunkX: number, chunkZ: number, layer = 0): StoredChunkEntry | undefined {
    this.assertLayer(layer);
    const resident = this.getChunk(chunkX, chunkZ, layer);
    if (resident) return this.buildPayload(resident);

    const info = this.getEvictedChunkInfo(chunkX, chunkZ, layer);
    if (!info) return undefined;

    if (info.recovery === "regenerate") {
      const generator = this.requireGenerator(info);
      const chunk = new Chunk(info.layer, info.chunkX, info.chunkZ, this.layout.chunkSize);
      generator.generate(
        { layer: info.layer, chunkX: info.chunkX, chunkZ: info.chunkZ },
        createChunkSink(chunk, this.layout.chunkSize),
      );
      this.assertChecksum(info, chunk);
      return {
        layer: info.layer,
        chunkX: info.chunkX,
        chunkZ: info.chunkZ,
        size: chunk.size,
        revision: info.revision,
        modified: info.modified,
        checksum: info.checksum,
        material: chunk.material,
        damage: chunk.damage,
      };
    }

    const store = this.store;
    if (!store) {
      throw new ChunkRecoveryError("该区块必须从外部存储恢复，但没有配置 ChunkStore", info);
    }
    const payload = store.load(info.layer, info.chunkX, info.chunkZ);
    if (!payload) throw new ChunkRecoveryError("外部存储里找不到该区块的载荷", info);
    this.assertChecksum(info, payload);
    return payload;
  }

  /**
   * 逐出「区块中心距离 center 超过 radius」的所有常驻区块（远区块释放内存的入口）。
   *
   * 按距离**从远到近**逐出（先释放最不可能马上用到的），并列用坐标打破，结果确定。
   * 无法安全逐出的区块（已修改且没有 ChunkStore）会抛错——宁可让整合层立刻发现
   * 「存储没接上」，也不要让它以为内存在释放、实际一个也没释放。
   */
  evictChunksOutside(center: Vec2, radius: number, options: EvictChunkOptions = {}): EvictedChunkInfo[] {
    if (!Number.isFinite(center.x) || !Number.isFinite(center.z)) {
      throw new RangeError("逐出中心必须是有限数");
    }
    if (!Number.isFinite(radius)) {
      throw new RangeError("逐出半径必须是有限数");
    }
    const { chunkSize, cellSize } = this.layout;
    const chunkSpan = chunkSize * cellSize;

    // 先收集再排序：避免边遍历边改表，也让「一次逐出多少」与遍历顺序无关
    const candidates: { chunkX: number; chunkZ: number; layer: number; distance: number }[] = [];
    this.forEachChunk((chunk) => {
      const centerWorldX = (chunk.chunkX + 0.5) * chunkSpan;
      const centerWorldZ = (chunk.chunkZ + 0.5) * chunkSpan;
      const dx = centerWorldX - center.x;
      const dz = centerWorldZ - center.z;
      const distance = Math.sqrt(dx * dx + dz * dz);
      if (distance > radius) {
        candidates.push({ chunkX: chunk.chunkX, chunkZ: chunk.chunkZ, layer: chunk.layer, distance });
      }
    });
    candidates.sort((a, b) => {
      if (b.distance !== a.distance) return b.distance - a.distance;
      if (a.layer !== b.layer) return a.layer - b.layer;
      if (a.chunkX !== b.chunkX) return a.chunkX - b.chunkX;
      return a.chunkZ - b.chunkZ;
    });

    const evictedInfos: EvictedChunkInfo[] = [];
    for (const candidate of candidates) {
      evictedInfos.push(this.evictChunk(candidate.chunkX, candidate.chunkZ, candidate.layer, options));
    }
    return evictedInfos;
  }

  /** 内存占用统计（估算，见 WorldMemoryUsage 注释）。 */
  memoryUsage(): WorldMemoryUsage {
    const residentChunkCount = this.chunkCount;
    const cellsPerChunk = this.layout.chunkSize * this.layout.chunkSize;
    return {
      residentChunkCount,
      evictedChunkCount: this.evictedCount,
      residentCellBytes: residentChunkCount * cellsPerChunk * BYTES_PER_CELL,
      residentOverheadBytes: residentChunkCount * CHUNK_OBJECT_OVERHEAD_BYTES,
      evictedIndexBytes: this.evictedCount * EVICTED_INDEX_OVERHEAD_BYTES,
      pendingEventCount: this.eventQueue.size,
    };
  }

  // ── 逐出 / 恢复的内部实现 ──

  /** 把常驻区块从内存表、脏集合里摘出去（修改汇总按地址保留，不清）。 */
  private detachResident(chunk: Chunk): void {
    const byX = this.layers.get(chunk.layer);
    const byZ = byX?.get(chunk.chunkX);
    byZ?.delete(chunk.chunkZ);
    if (byZ && byZ.size === 0) byX?.delete(chunk.chunkX);
    if (byX && byX.size === 0) this.layers.delete(chunk.layer);
    chunk.dirty = false;
    this.dirtyChunks.delete(chunk);
    if (this.changeCacheChunk === chunk) {
      this.changeCacheChunk = undefined;
      this.changeCacheAccumulator = undefined;
    }
  }

  /** 构造存储载荷：数组必须拷贝，交出去的不能是「还在被写」的那份。 */
  private buildPayload(chunk: Chunk, checksum = chunkChecksum(chunk)): StoredChunkEntry {
    return {
      layer: chunk.layer,
      chunkX: chunk.chunkX,
      chunkZ: chunk.chunkZ,
      size: chunk.size,
      revision: chunk.revision,
      modified: chunk.modified,
      checksum,
      material: chunk.material.slice(),
      damage: chunk.damage.slice(),
    };
  }

  private setEvicted(info: EvictedChunkInfo): void {
    let byX = this.evicted.get(info.layer);
    if (!byX) {
      byX = new Map();
      this.evicted.set(info.layer, byX);
    }
    let byZ = byX.get(info.chunkX);
    if (!byZ) {
      byZ = new Map();
      byX.set(info.chunkX, byZ);
    }
    if (!byZ.has(info.chunkZ)) this.evictedCount += 1;
    byZ.set(info.chunkZ, info);
  }

  private deleteEvicted(layer: number, chunkX: number, chunkZ: number): EvictedChunkInfo | undefined {
    const byX = this.evicted.get(layer);
    const byZ = byX?.get(chunkX);
    const info = byZ?.get(chunkZ);
    if (!byZ || !info) return undefined;
    byZ.delete(chunkZ);
    if (byZ.size === 0) byX?.delete(chunkX);
    if (byX && byX.size === 0) this.evicted.delete(layer);
    this.evictedCount -= 1;
    return info;
  }

  private notifyEvicted(info: EvictedChunkInfo): void {
    const key = chunkAddressKey(info);
    if (this.evictNotificationKeys.has(key)) return;
    this.evictNotificationKeys.add(key);
    this.evictNotifications.push({ layer: info.layer, x: info.chunkX, z: info.chunkZ });
    // 顺带排一条可丢弃事件：纯表现（音效/淡出）可以直接用它，但逻辑必须用 drainEvictedChunks
    this.eventQueue.push({
      kind: "chunk-evicted",
      layer: info.layer,
      chunkX: info.chunkX,
      chunkZ: info.chunkZ,
    });
  }

  private requireGenerator(info: EvictedChunkInfo): ChunkGenerator {
    const generator = this.generator;
    if (!generator) {
      throw new ChunkRecoveryError("该区块需要确定性重建，但没有配置 ChunkGenerator", info);
    }
    if (info.generatorId !== undefined && info.generatorId !== generator.id) {
      throw new ChunkRecoveryError(
        "生成器标识不一致（逐出时 " + info.generatorId + "，当前 " + generator.id +
          "）：换了生成器就无法保证重建出同一块地形",
        info,
      );
    }
    return generator;
  }

  private assertChecksum(info: EvictedChunkInfo, source: ChunkChecksumSource): void {
    const actual = chunkChecksum(source);
    if (actual !== info.checksum) {
      throw new ChunkDataMismatchError(info, info.checksum, actual);
    }
  }

  /** 按索引项恢复一个区块（内部统一入口：生成器重建或存储读回）。 */
  private recoverChunk(info: EvictedChunkInfo): Chunk {
    if (!info.persisted) {
      throw new ChunkRecoveryError(
        "区块载荷还没确认写入存储（persisted = false）：先 markChunkPersisted()，" +
          "或用 restoreEvictedChunk() 直接把载荷喂回来",
        info,
      );
    }
    if (info.recovery === "regenerate") {
      return this.installRecovered(info, undefined, this.requireGenerator(info));
    }
    const store = this.store;
    if (!store) {
      throw new ChunkRecoveryError("该区块必须从外部存储恢复，但没有配置 ChunkStore", info);
    }
    const payload = store.load(info.layer, info.chunkX, info.chunkZ);
    if (!payload) {
      throw new ChunkRecoveryError("外部存储里找不到该区块的载荷", info);
    }
    return this.installRecovered(info, payload, undefined);
  }

  private installRecovered(
    info: EvictedChunkInfo,
    payload: StoredChunkEntry | undefined,
    generator: ChunkGenerator | undefined,
  ): Chunk {
    const chunk = new Chunk(info.layer, info.chunkX, info.chunkZ, this.layout.chunkSize);
    if (payload) {
      if (payload.size !== chunk.size) {
        throw new ChunkRecoveryError(
          "载荷区块边长 " + String(payload.size) + " 与世界的 " + String(chunk.size) + " 不一致",
          info,
        );
      }
      if (payload.material.length !== chunk.cellCount || payload.damage.length !== chunk.cellCount) {
        throw new ChunkRecoveryError(
          "载荷长度异常：期望 " + String(chunk.cellCount) +
            "，material=" + String(payload.material.length) + " damage=" + String(payload.damage.length),
          info,
        );
      }
      chunk.material.set(payload.material);
      chunk.damage.set(payload.damage);
    } else if (generator) {
      generator.generate(
        { layer: info.layer, chunkX: info.chunkX, chunkZ: info.chunkZ },
        createChunkSink(chunk, this.layout.chunkSize),
      );
    } else {
      throw new ChunkRecoveryError("既没有载荷也没有生成器，无法恢复", info);
    }

    // 恢复出来的数据必须与逐出时逐格一致，否则玩家来回走动地形会悄悄变化
    this.assertChecksum(info, chunk);

    chunk.revision = info.revision;
    chunk.modified = info.modified;
    this.deleteEvicted(info.layer, info.chunkX, info.chunkZ);
    this.installChunk(chunk, info.recovery);
    // installChunk 会把 revision 抬到 >= 1 并 +1（那是「新数据来了」的信号），
    // 但逐出/恢复不改变数据，所以这里再压回逐出时的值：否则反复进出会让 revision 一路漂。
    chunk.revision = info.revision;
    return chunk;
  }


  // ───────────────────────────── 只读查询 ─────────────────────────────

  /** 世界坐标处的物质 ID；**未加载区块返回空气**（想要严格语义请用 {@link readMaterialAt}）。 */
  getMaterialAt(x: number, z: number): MaterialId {
    return this.readMaterialAt(x, z) ?? EMPTY_MATERIAL;
  }

  /** 世界坐标处的物质 ID；未加载区块返回 null。 */
  readMaterialAt(x: number, z: number): MaterialId | null {
    const cellX = worldToCell(x, this.layout.cellSize);
    const cellZ = worldToCell(z, this.layout.cellSize);
    return this.readMaterialCell(cellX, cellZ);
  }

  /** 单元索引处的物质 ID；未加载区块返回空气。 */
  getMaterialAtCell(cellX: number, cellZ: number): MaterialId {
    return this.readMaterialCell(cellX, cellZ) ?? EMPTY_MATERIAL;
  }

  /** 单元索引处的物质 ID；未加载区块返回 null（碰撞/射线的唯一数据源）。 */
  readMaterialCell(cellX: number, cellZ: number): MaterialId | null {
    const { chunkSize } = this.layout;
    const chunk = this.getChunk(cellToChunk(cellX, chunkSize), cellToChunk(cellZ, chunkSize), 0);
    if (!chunk) return null;
    return chunk.material[chunk.index(cellToLocal(cellX, chunkSize), cellToLocal(cellZ, chunkSize))];
  }

  /** 世界坐标所在区块是否已加载。 */
  isLoadedAt(x: number, z: number): boolean {
    const { chunkSize, cellSize } = this.layout;
    return this.getChunk(
      cellToChunk(worldToCell(x, cellSize), chunkSize),
      cellToChunk(worldToCell(z, cellSize), chunkSize),
      0,
    ) !== undefined;
  }

  /** 单元索引所在区块是否已加载。 */
  isLoadedAtCell(cellX: number, cellZ: number): boolean {
    const { chunkSize } = this.layout;
    return this.getChunk(cellToChunk(cellX, chunkSize), cellToChunk(cellZ, chunkSize), 0) !== undefined;
  }

  /** 三态查询：`"unloaded"` / `"empty"` / `"solid"`。 */
  getCellStatus(x: number, z: number): CellStatus {
    return solidStateAt(this, x, z);
  }

  /**
   * 「是否实心」的**可空**版本：未加载返回 null。
   * AI / 流式加载这类需要「不知道」这个答案的逻辑用它，而不是 `isSolid`。
   */
  isSolidKnown(x: number, z: number): boolean | null {
    const material = this.readMaterialAt(x, z);
    if (material === null) return null;
    return this.materials.isSolid(material);
  }

  /** 世界坐标处的完整单元采样（物质 + 伤害 + 耐久 + 三态状态）。 */
  getCell(x: number, z: number): CellSample {
    return this.getCellAtCell(
      worldToCell(x, this.layout.cellSize),
      worldToCell(z, this.layout.cellSize),
    );
  }

  /** 单元索引处的完整采样。 */
  getCellAtCell(cellX: number, cellZ: number, layer = 0): CellSample {
    this.assertLayer(layer);
    const { chunkSize } = this.layout;
    const chunkX = cellToChunk(cellX, chunkSize);
    const chunkZ = cellToChunk(cellZ, chunkSize);
    const chunk = this.getChunk(chunkX, chunkZ, layer);
    if (!chunk) {
      return {
        material: EMPTY_MATERIAL,
        status: "unloaded",
        damage: 0,
        durability: 0,
        remaining: 0,
        solid: false,
        exists: false,
        cellX,
        cellZ,
        chunkX,
        chunkZ,
        layer,
      };
    }
    const index = chunk.index(cellToLocal(cellX, chunkSize), cellToLocal(cellZ, chunkSize));
    const material = chunk.material[index];
    const damage = chunk.damage[index];
    const definition = this.materials.get(material);
    const durability = definition?.durability ?? 0;
    const solid = definition?.solid ?? false;
    return {
      material,
      status: solid ? "solid" : "empty",
      damage,
      durability,
      remaining: Math.max(0, durability - damage),
      solid,
      exists: true,
      cellX,
      cellZ,
      chunkX,
      chunkZ,
      layer,
    };
  }

  /** 该点是否阻挡移动。破坏后立刻反映新地形（无缓存）。未加载区块返回 false。 */
  isSolid(x: number, z: number): boolean {
    return isSolidAt(this, x, z);
  }

  /** 圆形与地形的接触查询，供单位移动/击退解析使用。 */
  queryTerrainCircle(x: number, z: number, radius: number): CircleQueryResult {
    return queryTerrainCircle(this, x, z, radius);
  }

  /** 地形射线：第一个固体单元。direction 无需归一化。 */
  castTerrainRay(origin: Vec2, direction: Vec2, maxDistance: number): TerrainRayResult {
    return castTerrainRay(this, origin, direction, maxDistance);
  }

  /**
   * 高度 → 层号：为后续分层空间（地表 / 地下 / 高空）预留的扩展点。
   * v1 恒返回 0，Y 不参与地形划分。
   */
  layerForHeight(_height: number): number {
    return 0;
  }

  // ───────────────────────────── 修改命令 ─────────────────────────────

  /**
   * 直接放置/清除单元的物质（世界生成、编辑器、未来的建造系统用）。
   * 会自动创建区块——这是「修改命令」，与只读查询的「未加载即未知」不同。
   */
  setMaterial(x: number, z: number, material: MaterialId): void {
    if (!this.materials.has(material)) {
      throw new RangeError(`未注册的物质 ID：${String(material)}`);
    }
    const { chunkSize, cellSize } = this.layout;
    const cellX = worldToCell(x, cellSize);
    const cellZ = worldToCell(z, cellSize);
    const chunkX = cellToChunk(cellX, chunkSize);
    const chunkZ = cellToChunk(cellZ, chunkSize);
    const localX = cellToLocal(cellX, chunkSize);
    const localZ = cellToLocal(cellZ, chunkSize);
    const chunk = this.ensureChunk(chunkX, chunkZ, 0);
    const index = chunk.index(localX, localZ);
    const previous = chunk.material[index];
    if (previous === material) return;

    chunk.material[index] = material;
    // 换材质意味着「这是一块新地形」，旧的裂纹不该继承
    chunk.damage[index] = 0;
    // 玩法改动：逐出时必须保存完整载荷（不能靠种子重建）
    chunk.modified = true;
    this.touchChunk(chunk);
    this.recordChange(chunk).cellsPlaced += 1;
    this.revisionCounter += 1;
    this.eventQueue.push({
      kind: "cell-placed",
      cause: "edit",
      layer: 0,
      chunkX,
      chunkZ,
      cellX,
      cellZ,
      worldX: cellToWorldCenter(cellX, cellSize),
      worldZ: cellToWorldCenter(cellZ, cellSize),
      material,
      previous,
    });
  }

  /**
   * 对单个单元造成伤害。
   * amount 是「原始破坏力」（耐久点，可以是浮点）：实际写入 = floor(amount × (1 - 抗性))，最低 1。
   * 负数视为 0（合法：0 伤害法术就是打不动地形）；NaN/Infinity 属于调用方 bug，直接抛错。
   */
  damageCell(x: number, z: number, amount: number): CellDamageResult {
    if (!Number.isFinite(amount)) {
      throw new RangeError(`破坏力必须是有限数，收到 ${String(amount)}`);
    }
    const { chunkSize, cellSize } = this.layout;
    const cellX = worldToCell(x, cellSize);
    const cellZ = worldToCell(z, cellSize);
    const chunkX = cellToChunk(cellX, chunkSize);
    const chunkZ = cellToChunk(cellZ, chunkSize);
    const chunk = this.getChunk(chunkX, chunkZ, 0);
    // 已逐出的区块**不会**在这里就地读回：战斗热路径里做存储 I/O 会直接把帧时间打穿。
    // 结果给出 reason = "evicted-chunk"，调用方先 loadChunk() 再打即可。
    const reason =
      chunk === undefined && this.isChunkEvicted(chunkX, chunkZ, 0)
        ? this.fillScratch("evicted-chunk", EMPTY_MATERIAL, 0, 0, 0, false)
        : this.applyDamageCore(chunk, cellX, cellZ, chunkX, chunkZ, amount, "damage");
    const changed = reason === "destroyed" || reason === "damaged";
    if (changed) {
      this.revisionCounter += 1;
    }
    const scratch = this.damageScratch;
    // 对外给新对象：scratch 是复用的内部缓冲，交出去会被下一次调用覆盖
    return {
      cellX,
      cellZ,
      chunkX,
      chunkZ,
      layer: 0,
      material: scratch.material,
      appliedDamage: scratch.appliedDamage,
      damage: scratch.damage,
      remaining: scratch.remaining,
      removed: scratch.removed,
      changed,
      reason,
    };
  }

  /**
   * 圆形爆炸（位置参数版）。参数语义见 {@link ExplosionSpec}：
   * 坐标与半径是世界单位，power 是耐久点。
   *
   * 规则（全部写进测试）：
   * - 距离按「爆炸中心 → 单元中心」计算，使用世界单位。
   * - 衰减线性：中心 factor = 1，边缘 factor = 0；正好在半径上的单元不受影响。
   * - 原始伤害 = power × factor，低于 1 的单元直接跳过（避免无意义的抗性取整）。
   * - 未加载区块不受影响（不知道里面是什么，也不会被凭空创建），但会计入 `cellsUnloaded`
   *   并把 `incomplete` 置为 true，提示调用方「加载后需要重新结算」。
   * - 遍历顺序固定（z 外层、x 内层），因此 removedByMaterial 与事件顺序都确定。
   */
  damageCircle(x: number, z: number, radius: number, power: number): ExplosionResult {
    const { chunkSize, cellSize } = this.layout;
    if (!Number.isFinite(x) || !Number.isFinite(z)) {
      throw new RangeError("爆炸中心必须是有限数");
    }
    if (!Number.isFinite(radius) || !Number.isFinite(power)) {
      throw new RangeError("爆炸半径与破坏力必须是有限数");
    }

    let cellsScanned = 0;
    let cellsUnloaded = 0;
    let cellsEvicted = 0;
    let cellsDamaged = 0;
    let cellsRemoved = 0;
    const removedByMaterial: Record<number, number> = {};
    const touched = new Map<string, ChunkAddress>();

    if (radius > 0 && power > 0) {
      const range = cellRangeForCircle(x, z, radius, cellSize);

      // 先用平方距离过滤（Math.hypot 在热点里非常贵），只在确定进圈后再开方
      const radiusSquared = radius * radius;
      for (let cellZ = range.minCellZ; cellZ <= range.maxCellZ; cellZ += 1) {
        const centerZ = cellToWorldCenter(cellZ, cellSize);
        const dz = centerZ - z;
        const dzSquared = dz * dz;
        for (let cellX = range.minCellX; cellX <= range.maxCellX; cellX += 1) {
          const centerX = cellToWorldCenter(cellX, cellSize);
          const dx = centerX - x;
          const distanceSquared = dx * dx + dzSquared;
          if (distanceSquared > radiusSquared) continue;
          cellsScanned += 1;

          const distance = Math.sqrt(distanceSquared);
          const rawDamage = power * explosionFalloff(distance, radius);
          if (rawDamage < MIN_EFFECTIVE_DAMAGE) continue;

          const chunkX = cellToChunk(cellX, chunkSize);
          const chunkZ = cellToChunk(cellZ, chunkSize);
          const chunk = this.getChunk(chunkX, chunkZ, 0);
          if (!chunk) {
            // 不可判定：未生成或已逐出。两者都不动数据，但逐出是可恢复的，所以要分开计数
            cellsUnloaded += 1;
            if (this.isChunkEvicted(chunkX, chunkZ, 0)) cellsEvicted += 1;
            continue;
          }
          // 区块被逐出/未生成时跳过；这里的 chunk 一定是常驻的

          const reason = this.applyDamageCore(chunk, cellX, cellZ, chunkX, chunkZ, rawDamage, "explosion");
          if (reason !== "destroyed" && reason !== "damaged") continue;

          cellsDamaged += 1;
          if (reason === "destroyed") {
            cellsRemoved += 1;
            const destroyedMaterial = this.damageScratch.material;
            removedByMaterial[destroyedMaterial] = (removedByMaterial[destroyedMaterial] ?? 0) + 1;
          }
          touched.set(`${chunkX}:${chunkZ}`, { layer: 0, x: chunkX, z: chunkZ });
        }
      }
    }

    if (cellsDamaged > 0) {
      this.revisionCounter += 1;
    }

    const damagedChunks = [...touched.values()].sort(compareChunkAddress);
    return {
      centerX: x,
      centerZ: z,
      radius,
      power,
      cellsScanned,
      cellsUnloaded,
      cellsEvicted,
      cellsDamaged,
      cellsRemoved,
      incomplete: cellsUnloaded > 0,
      removedByMaterial,
      damagedChunks,
    };
  }

  /**
   * 圆形爆炸（对象参数版，推荐给法术/适配层使用）。
   * 位置参数容易把 radius 和 power 写反，爆炸"伤害巨大但半径为零"是很难查的 bug。
   */
  explode(spec: ExplosionSpec): ExplosionResult {
    return this.damageCircle(spec.x, spec.z, spec.radius, spec.power);
  }

  /**
   * 复用的破坏结果缓冲。
   *
   * 为什么复用：一次半径 6 的爆炸要处理 ~170 个单元，若每格都 new 一个结果对象，
   * 每秒上千次爆炸会把 GC 变成主要开销（实测慢一倍以上）。
   * 对外返回时一律拷贝成新对象，缓冲只在「本次调用内部」有效。
   */
  private readonly damageScratch: {
    reason: CellDamageReason;
    material: MaterialId;
    appliedDamage: number;
    damage: number;
    remaining: number;
    removed: boolean;
  } = {
    reason: "empty-cell",
    material: EMPTY_MATERIAL,
    appliedDamage: 0,
    damage: 0,
    remaining: 0,
    removed: false,
  };

  private fillScratch(
    reason: CellDamageReason,
    material: MaterialId,
    appliedDamage: number,
    damage: number,
    remaining: number,
    removed: boolean,
  ): CellDamageReason {
    const scratch = this.damageScratch;
    scratch.reason = reason;
    scratch.material = material;
    scratch.appliedDamage = appliedDamage;
    scratch.damage = damage;
    scratch.remaining = remaining;
    scratch.removed = removed;
    return reason;
  }

  /**
   * 内部破坏核心：负责抗性削减、累积、摧毁、脏标记、权威汇总与事件。
   * damageCell / damageCircle / explode 共用它，保证三条路径的规则不会分叉。
   * 只返回原因码（字符串常量，不分配对象），细节写在 damageScratch 里。
   */
  private applyDamageCore(
    chunk: Chunk | undefined,
    cellX: number,
    cellZ: number,
    chunkX: number,
    chunkZ: number,
    rawDamage: number,
    cause: WorldEventCause,
  ): CellDamageReason {
    const { chunkSize, cellSize } = this.layout;
    if (!chunk) {
      return this.fillScratch("unloaded-chunk", EMPTY_MATERIAL, 0, 0, 0, false);
    }
    const index = chunk.index(cellToLocal(cellX, chunkSize), cellToLocal(cellZ, chunkSize));
    const material = chunk.material[index];
    if (material === EMPTY_MATERIAL) {
      return this.fillScratch("empty-cell", EMPTY_MATERIAL, 0, 0, 0, false);
    }

    const definition = this.materials.require(material);
    if (!definition.solid) {
      return this.fillScratch("not-solid", material, 0, 0, 0, false);
    }

    const appliedDamage = effectiveDamage(rawDamage, definition.resistance);
    if (appliedDamage <= 0) {
      const existing = chunk.damage[index];
      return this.fillScratch(
        "no-effective-damage",
        material,
        0,
        existing,
        Math.max(0, definition.durability - existing),
        false,
      );
    }

    const totalDamage = chunk.damage[index] + appliedDamage;
    const removed = totalDamage >= definition.durability;
    const damageAfter = removed ? 0 : totalDamage;
    if (removed) {
      chunk.material[index] = EMPTY_MATERIAL;
      chunk.damage[index] = 0;
    } else {
      chunk.damage[index] = totalDamage;
    }
    // 玩法改动：即使只掉血没碎，也算「被修改过」，逐出时必须保存载荷
    chunk.modified = true;
    this.touchChunk(chunk);

    const accumulator = this.recordChange(chunk);
    if (removed) {
      accumulator.cellsRemoved += 1;
      const counts = accumulator.removedCounts;
      counts[material] = (counts[material] ?? 0) + 1;
    } else {
      accumulator.cellsDamaged += 1;
    }

    const worldX = cellToWorldCenter(cellX, cellSize);
    const worldZ = cellToWorldCenter(cellZ, cellSize);
    const base = {
      layer: chunk.layer,
      chunkX,
      chunkZ,
      cellX,
      cellZ,
      worldX,
      worldZ,
      cause,
    };
    if (removed) {
      this.eventQueue.push({ ...base, kind: "cell-removed", material, appliedDamage });
    } else {
      this.eventQueue.push({
        ...base,
        kind: "cell-damaged",
        material,
        appliedDamage,
        damage: damageAfter,
        remaining: Math.max(0, definition.durability - damageAfter),
      });
    }

    return this.fillScratch(
      removed ? "destroyed" : "damaged",
      material,
      appliedDamage,
      damageAfter,
      removed ? 0 : Math.max(0, definition.durability - damageAfter),
      removed,
    );
  }


  // ───────────────────────────── World Micro 0.2 ─────────────────────────────

  /** 读取粗粒度单元（细化与摘要刷新共用；未加载返回 null）。 */
  private readonly readCoarseCell = (cellX: number, cellZ: number): MicroCellSource | null => {
    const { chunkSize } = this.layout;
    const chunk = this.getChunk(cellToChunk(cellX, chunkSize), cellToChunk(cellZ, chunkSize), 0);
    if (!chunk) return null;
    const index = chunk.index(cellToLocal(cellX, chunkSize), cellToLocal(cellZ, chunkSize));
    const material = chunk.material[index];
    const damage = chunk.damage[index];
    if (damage <= 0) return { material, damage: 0 };
    // 粗格伤害是「整格耐久」量纲，微单元耐久只有 scale 倍（默认 0.35）。
    // 若把 100/300 直接搬进 100/105 的微单元，旧档里一格受损地形会变成「一碰就碎」；
    // 这里按同一比例折算，保证读档前后「还剩多少条命」的观感一致。
    const definition = this.materials.get(material);
    const microDurability = definition
      ? microDurabilityOf(definition.durability, this.microDurabilityScale)
      : 1;
    const scaled = Math.round(damage * this.microDurabilityScale);
    return { material, damage: Math.min(Math.max(0, scaled), Math.max(0, microDurability - 1)) };
  };

  private chunkOfCell(cellX: number, cellZ: number): Chunk | undefined {
    const { chunkSize } = this.layout;
    return this.getChunk(cellToChunk(cellX, chunkSize), cellToChunk(cellZ, chunkSize), 0);
  }

  /** 世界坐标处是否已细化到微单元（渲染层用它决定是否跳过整格四边形）。 */
  isMicroRefinedAt(x: number, z: number): boolean {
    return this.micro.hasBlockForCell(
      worldToCell(x, this.layout.cellSize),
      worldToCell(z, this.layout.cellSize),
    );
  }

  /** 大格是否已细化。 */
  isMicroRefinedAtCell(cellX: number, cellZ: number): boolean {
    return this.micro.hasBlockForCell(cellX, cellZ);
  }

  /** 世界坐标处的微单元材质；未细化返回 null（调用方自行回退粗粒度）。 */
  readMicroMaterialAt(x: number, z: number): MaterialId | null {
    const layout = this.micro.layout;
    return this.micro.materialAtMicro(worldToMicro(x, layout), worldToMicro(z, layout));
  }

  /** 世界坐标处的微单元是否实体；未细化返回 null。 */
  isMicroSolidAt(x: number, z: number): boolean | null {
    const layout = this.micro.layout;
    return this.micro.isSolidMicro(worldToMicro(x, layout), worldToMicro(z, layout));
  }

  /** 取走待重建的微块（渲染层每帧调用一次）。 */
  drainDirtyMicroBlocks(): MicroBlockAddress[] {
    return this.micro.drainDirtyBlocks();
  }

  /** 微单元平面占用的字节数（调试/HUD 用；静态地形为 0）。 */
  get microMemoryBytes(): number {
    return this.micro.memoryBytes;
  }

  /**
   * 扫描一块粗粒度地形里有没有实体。
   * 用途：爆炸/挖掘落在纯空气上时不要为了「没有东西可打」分配 16 KiB 微块平面。
   */
  private scanCoarseBlock(mx: number, mz: number): "solid" | "empty" | "unloaded" {
    const { blockCells } = this.micro.layout;
    const baseCellX = mx * blockCells;
    const baseCellZ = mz * blockCells;
    let sawSolid = false;
    for (let localZ = 0; localZ < blockCells; localZ += 1) {
      for (let localX = 0; localX < blockCells; localX += 1) {
        const chunk = this.chunkOfCell(baseCellX + localX, baseCellZ + localZ);
        if (!chunk) return "unloaded";
        const index = chunk.index(
          cellToLocal(baseCellX + localX, this.layout.chunkSize),
          cellToLocal(baseCellZ + localZ, this.layout.chunkSize),
        );
        if (chunk.material[index] !== EMPTY_MATERIAL && this.materials.isSolid(chunk.material[index])) {
          sawSolid = true;
        }
      }
    }
    return sawSolid ? "solid" : "empty";
  }

  /**
   * 用微单元平面刷新某个大格的**派生摘要**（粗粒度 material/damage）。
   *
   * 这是「视觉已破坏但碰撞仍然存在」这类不一致的防线：
   * 微单元一改，摘要同一调用内立刻刷新；碰撞虽然直接读微单元，
   * 但 AO、存档、旧 API 都看摘要，晚一拍就会出现两套说法。
   * 返回 true 表示这一格从「有实体」变成「完全空」。
   */
  private refreshCoarseSummary(
    block: MicroBlock,
    localCellX: number,
    localCellZ: number,
    tallies: Map<Chunk, MicroChangeTally>,
  ): boolean {
    const layout = this.micro.layout;
    const { chunkSize } = this.layout;
    const cellX = block.mx * layout.blockCells + localCellX;
    const cellZ = block.mz * layout.blockCells + localCellZ;
    const chunk = this.chunkOfCell(cellX, cellZ);
    if (!chunk) return false;
    const index = chunk.index(cellToLocal(cellX, chunkSize), cellToLocal(cellZ, chunkSize));
    const previousMaterial = chunk.material[index];
    const summary = this.micro.cellSummary(block, localCellX, localCellZ);
    const wasSolid = previousMaterial !== EMPTY_MATERIAL && this.materials.isSolid(previousMaterial);
    const isSolid = summary.solidCount > 0;
    const definition = this.materials.get(summary.material);
    const durability = definition?.durability ?? 0;
    chunk.material[index] = isSolid ? summary.material : EMPTY_MATERIAL;
    // 摘要伤害按比例折回整格量纲（0..durability），保证存档校验的
    // 「damage < durability」不变量在微单元受损时仍然成立
    chunk.damage[index] = isSolid
      ? Math.min(
          Math.max(0, Math.round(summary.maxDamage / this.microDurabilityScale)),
          Math.max(0, durability - 1),
        )
      : 0;
    const tally = this.tallyFor(chunk, tallies);
    if (wasSolid && !isSolid) {
      tally.cleared += 1;
      tally.clearedMaterials[previousMaterial] = (tally.clearedMaterials[previousMaterial] ?? 0) + 1;
      return true;
    }
    return false;
  }

  private tallyFor(chunk: Chunk, tallies: Map<Chunk, MicroChangeTally>): MicroChangeTally {
    let tally = tallies.get(chunk);
    if (!tally) {
      tally = { removed: 0, damaged: 0, cleared: 0, clearedMaterials: [] };
      tallies.set(chunk, tally);
    }
    return tally;
  }

  /**
   * 微单元级圆形爆炸/局部挖掘（World Micro 0.2 的主入口）。
   *
   * 与 {@link damageCircle} 的区别：
   * - 只细化「确实覆盖到实体的微块」，不会为纯空气分配平面；
   * - 逐微单元按「距离 → 衰减 → 抗性 → 微单元耐久」判定，坑洞形状由微单元中心决定，
   *   不再出现「整圆内所有大格一起消失」；
   * - 大格只有在**全部**微单元被移除后才会变空（cellsCleared）。
   */
  damageMicroCircle(
    x: number,
    z: number,
    radius: number,
    power: number,
    options: MicroDamageOptions = {},
  ): MicroDamageResult {
    const { chunkSize } = this.layout;
    const layout = this.micro.layout;
    const { microPerCell, blockCells, blockDim } = layout;
    if (!Number.isFinite(x) || !Number.isFinite(z)) {
      throw new RangeError("微单元爆炸中心必须是有限数");
    }
    if (!Number.isFinite(radius) || !Number.isFinite(power)) {
      throw new RangeError("微单元爆炸半径与破坏力必须是有限数");
    }
    const durabilityScale = options.durabilityScale ?? this.microDurabilityScale;
    if (!Number.isFinite(durabilityScale) || durabilityScale <= 0) {
      throw new RangeError("微单元耐久比例必须是正的有限数");
    }
    const cause = options.cause ?? "explosion";

    let microCellsScanned = 0;
    let microCellsInRange = 0;
    let microCellsDamaged = 0;
    let microCellsRemoved = 0;
    let cellsCleared = 0;
    let blocksRefined = 0;
    let blocksUnloaded = 0;
    const removedByMaterial: Record<number, number> = {};
    const tallies = new Map<Chunk, MicroChangeTally>();

    if (radius > 0 && power > 0) {
      const radiusSquared = radius * radius;
      const microMinX = worldToMicro(x - radius, layout);
      const microMaxX = worldToMicro(x + radius, layout);
      const microMinZ = worldToMicro(z - radius, layout);
      const microMaxZ = worldToMicro(z + radius, layout);
      const blockMinX = Math.floor(microMinX / blockDim);
      const blockMaxX = Math.floor(microMaxX / blockDim);
      const blockMinZ = Math.floor(microMinZ / blockDim);
      const blockMaxZ = Math.floor(microMaxZ / blockDim);

      for (let bz = blockMinZ; bz <= blockMaxZ; bz += 1) {
        for (let bx = blockMinX; bx <= blockMaxX; bx += 1) {
          let block = this.micro.blockAt(bx, bz);
          if (!block) {
            // 纯空气块不值得细化：先看粗粒度里有没有实体
            const coarse = this.scanCoarseBlock(bx, bz);
            if (coarse === "unloaded") {
              blocksUnloaded += 1;
              continue;
            }
            if (coarse === "empty") continue;
            block = this.micro.refine(bx, bz, this.readCoarseCell);
            if (!block) {
              blocksUnloaded += 1;
              continue;
            }
            blocksRefined += 1;
            // 首次细化：把块覆盖的所有区块标脏，让渲染层把这块从整格网格切到微块网格
            this.addMicroBlockChunksToTallies(bx, bz, tallies);
            // 同时把整块摘要折成微单元量纲，保证存档里的粗格与读档 reconcile 结果一致
            this.refreshBlockSummaries(block, tallies);
          }

          const blockMicroX = bx * blockDim;
          const blockMicroZ = bz * blockDim;
          const lxStart = Math.max(0, microMinX - blockMicroX);
          const lxEnd = Math.min(blockDim - 1, microMaxX - blockMicroX);
          const lzStart = Math.max(0, microMinZ - blockMicroZ);
          const lzEnd = Math.min(blockDim - 1, microMaxZ - blockMicroZ);
          const touchedFlags = new Uint8Array(blockCells * blockCells);
          const touchedCells: number[] = [];
          let blockChanged = false;

          for (let lz = lzStart; lz <= lzEnd; lz += 1) {
            const microZ = blockMicroZ + lz;
            const centerZ = microCenterWorld(microZ, layout);
            const dz = centerZ - z;
            const dzSquared = dz * dz;
            for (let lx = lxStart; lx <= lxEnd; lx += 1) {
              microCellsScanned += 1;
              const microX = blockMicroX + lx;
              const centerX = microCenterWorld(microX, layout);
              const dx = centerX - x;
              const distanceSquared = dx * dx + dzSquared;
              if (distanceSquared > radiusSquared) continue;

              const index = microIndexInBlock(lx, lz, blockDim);
              const material = block.material[index];
              if (material === EMPTY_MATERIAL) continue;
              const definition = this.materials.get(material);
              if (!definition || !definition.solid) continue;
              microCellsInRange += 1;

              const rawDamage = power * explosionFalloff(Math.sqrt(distanceSquared), radius);
              if (rawDamage < MIN_EFFECTIVE_DAMAGE) continue;
              const appliedDamage = effectiveDamage(rawDamage, definition.resistance);
              if (appliedDamage <= 0) continue;

              const microDurability = microDurabilityOf(definition.durability, durabilityScale);
              const before = block.damage[index];
              const totalDamage = before + appliedDamage;
              const localCellX = Math.floor(lx / microPerCell);
              const localCellZ = Math.floor(lz / microPerCell);
              const cellX = bx * blockCells + localCellX;
              const cellZ = bz * blockCells + localCellZ;
              const chunk = this.chunkOfCell(cellX, cellZ);
              if (!chunk) continue;
              const tally = this.tallyFor(chunk, tallies);
              const base = {
                layer: 0,
                chunkX: cellToChunk(cellX, chunkSize),
                chunkZ: cellToChunk(cellZ, chunkSize),
                cellX,
                cellZ,
                worldX: centerX,
                worldZ: centerZ,
                microX,
                microZ,
                cause,
              };
              if (totalDamage >= microDurability) {
                this.micro.writeMicro(block, lx, lz, EMPTY_MATERIAL, 0);
                microCellsRemoved += 1;
                tally.removed += 1;
                removedByMaterial[material] = (removedByMaterial[material] ?? 0) + 1;
                this.eventQueue.push({ ...base, kind: "cell-removed", material, appliedDamage });
              } else {
                this.micro.writeMicro(block, lx, lz, material, totalDamage);
                microCellsDamaged += 1;
                tally.damaged += 1;
                this.eventQueue.push({
                  ...base,
                  kind: "cell-damaged",
                  material,
                  appliedDamage,
                  damage: totalDamage,
                  remaining: Math.max(0, microDurability - totalDamage),
                });
              }
              blockChanged = true;
              const cellFlag = localCellZ * blockCells + localCellX;
              if (touchedFlags[cellFlag] === 0) {
                touchedFlags[cellFlag] = 1;
                touchedCells.push(cellFlag);
              }
            }
          }

          if (blockChanged) {
            this.micro.markChanged(block);
            for (const flag of touchedCells) {
              const localCellX = flag % blockCells;
              const localCellZ = (flag - localCellX) / blockCells;
              if (this.refreshCoarseSummary(block, localCellX, localCellZ, tallies)) cellsCleared += 1;
            }
          }
        }
      }
    }

    if (microCellsDamaged > 0 || microCellsRemoved > 0 || blocksRefined > 0) {
      this.revisionCounter += 1;
      for (const [chunk, tally] of tallies) {
        this.touchChunk(chunk);
        const accumulator = this.recordChange(chunk);
        accumulator.microCellsRemoved += tally.removed;
        accumulator.microCellsDamaged += tally.damaged;
        accumulator.cellsRemoved += tally.cleared;
        for (let material = 0; material < tally.clearedMaterials.length; material += 1) {
          const count = tally.clearedMaterials[material];
          if (count === undefined || count <= 0) continue;
          accumulator.removedCounts[material] = (accumulator.removedCounts[material] ?? 0) + count;
        }
      }
    }

    const damagedChunks = [...tallies.keys()]
      .map((chunk) => ({ layer: chunk.layer, x: chunk.chunkX, z: chunk.chunkZ }))
      .sort(compareChunkAddress);
    return {
      centerX: x,
      centerZ: z,
      radius,
      power,
      microCellsScanned,
      microCellsInRange,
      microCellsDamaged,
      microCellsRemoved,
      cellsCleared,
      blocksRefined,
      blocksUnloaded,
      durabilityScale,
      removedByMaterial,
      damagedChunks,
      incomplete: blocksUnloaded > 0,
    };
  }

  /**
   * 微单元单点破坏（直击弹丸与敌人挖墙走这里）。
   *
   * 语义与 {@link damageCell} 一致：只削中命中的那一个微单元，不牵扯邻居；
   * 命中空气/未加载时**不分配**微块平面。
   */
  damageMicroCell(
    x: number,
    z: number,
    power: number,
    options: MicroDamageOptions = {},
  ): MicroCellDamageResult {
    const layout = this.micro.layout;
    const { chunkSize } = this.layout;
    if (!Number.isFinite(x) || !Number.isFinite(z)) {
      throw new RangeError("微单元破坏点必须是有限数");
    }
    if (!Number.isFinite(power)) {
      throw new RangeError(`破坏力必须是有限数，收到 ${String(power)}`);
    }
    const durabilityScale = options.durabilityScale ?? this.microDurabilityScale;
    if (!Number.isFinite(durabilityScale) || durabilityScale <= 0) {
      throw new RangeError("微单元耐久比例必须是正的有限数");
    }
    const cause = options.cause ?? "damage";
    const microX = worldToMicro(x, layout);
    const microZ = worldToMicro(z, layout);
    const cellX = microToCell(microX, layout);
    const cellZ = microToCell(microZ, layout);
    const chunkX = cellToChunk(cellX, chunkSize);
    const chunkZ = cellToChunk(cellZ, chunkSize);
    const base = { cellX, cellZ, microX, microZ, chunkX, chunkZ, layer: 0 };
    const unchanged = (
      reason: CellDamageReason,
      material: MaterialId = EMPTY_MATERIAL,
      damage = 0,
      remaining = 0,
    ): MicroCellDamageResult => ({
      ...base,
      material,
      appliedDamage: 0,
      damage,
      remaining,
      removed: false,
      changed: false,
      reason,
    });

    const chunk = this.getChunk(chunkX, chunkZ, 0);
    if (!chunk) return unchanged("unloaded-chunk");
    const coarseIndex = chunk.index(cellToLocal(cellX, chunkSize), cellToLocal(cellZ, chunkSize));
    const coarseMaterial = chunk.material[coarseIndex];
    if (coarseMaterial === EMPTY_MATERIAL) return unchanged("empty-cell");
    const coarseDefinition = this.materials.get(coarseMaterial);
    if (!coarseDefinition || !coarseDefinition.solid) return unchanged("not-solid", coarseMaterial);

    let block = this.micro.blockAt(microToBlock(microX, layout), microToBlock(microZ, layout));
    if (!block) {
      block = this.micro.refine(
        microToBlock(microX, layout),
        microToBlock(microZ, layout),
        this.readCoarseCell,
      );
      if (!block) return unchanged("unloaded-chunk");
      // 细化本身就要让表现层把整格面切走；即使这次伤害为 0，也不能留下
      // 「整格四边形 + 微块网格」重叠（z-fighting）。
      this.markMicroBlockChunksDirty(block.mx, block.mz);
      this.revisionCounter += 1;
      this.refreshBlockSummaries(block);
    }
    const localX = microX - block.mx * layout.blockDim;
    const localZ = microZ - block.mz * layout.blockDim;
    const index = microIndexInBlock(localX, localZ, layout.blockDim);
    const material = block.material[index];
    if (material === EMPTY_MATERIAL) {
      // 细化区域内这一格已被打空：不是错误，按空气处理
      return unchanged("empty-cell");
    }
    const definition = this.materials.require(material);
    if (!definition.solid) return unchanged("not-solid", material);
    const appliedDamage = effectiveDamage(power <= 0 ? 0 : power, definition.resistance);
    if (appliedDamage <= 0) {
      return unchanged("no-effective-damage", material, block.damage[index], 0);
    }

    const microDurability = microDurabilityOf(definition.durability, durabilityScale);
    const before = block.damage[index];
    const totalDamage = before + appliedDamage;
    const removed = totalDamage >= microDurability;
    if (removed) {
      this.micro.writeMicro(block, localX, localZ, EMPTY_MATERIAL, 0);
    } else {
      this.micro.writeMicro(block, localX, localZ, material, totalDamage);
    }
    this.micro.markChanged(block);
    const tallies = new Map<Chunk, MicroChangeTally>();
    this.refreshCoarseSummary(block, Math.floor(localX / layout.microPerCell), Math.floor(localZ / layout.microPerCell), tallies);
    const tally = this.tallyFor(chunk, tallies);
    if (removed) tally.removed += 1;
    else tally.damaged += 1;
    this.revisionCounter += 1;
    this.touchChunk(chunk);
    const accumulator = this.recordChange(chunk);
    accumulator.microCellsRemoved += tally.removed;
    accumulator.microCellsDamaged += tally.damaged;
    accumulator.cellsRemoved += tally.cleared;
    for (let id = 0; id < tally.clearedMaterials.length; id += 1) {
      const count = tally.clearedMaterials[id];
      if (count === undefined || count <= 0) continue;
      accumulator.removedCounts[id] = (accumulator.removedCounts[id] ?? 0) + count;
    }

    const damageAfter = removed ? 0 : totalDamage;
    const eventBase = {
      layer: 0,
      chunkX,
      chunkZ,
      cellX,
      cellZ,
      worldX: microCenterWorld(microX, layout),
      worldZ: microCenterWorld(microZ, layout),
      microX,
      microZ,
      cause,
    };
    if (removed) {
      this.eventQueue.push({ ...eventBase, kind: "cell-removed", material, appliedDamage });
    } else {
      this.eventQueue.push({
        ...eventBase,
        kind: "cell-damaged",
        material,
        appliedDamage,
        damage: damageAfter,
        remaining: Math.max(0, microDurability - damageAfter),
      });
    }
    return {
      ...base,
      material,
      appliedDamage,
      damage: damageAfter,
      remaining: removed ? 0 : Math.max(0, microDurability - damageAfter),
      removed,
      changed: true,
      reason: removed ? "destroyed" : "damaged",
    };
  }

  /** 首次细化但本次没有实际破坏时，也要让表现层把这一格切到微块网格。 */

  // ───────────────────────────── 变化通知 ─────────────────────────────

  private touchChunk(chunk: Chunk): void {
    chunk.revision += 1;
    chunk.dirty = true;
    this.dirtyChunks.add(chunk);
  }

  private recordChange(chunk: Chunk): ChunkChangeAccumulator {
    // 1 项缓存：一次爆炸/一片区域几乎总是落在同一个区块上，
    // 没有它的话每格都要做一次 Map.get（还要拼一次地址字符串），实测能吃掉一半的爆炸性能。
    // 注意缓存**按 Chunk 引用**判定，所以命中路径上不会产生任何分配。
    if (this.changeCacheChunk === chunk && this.changeCacheAccumulator) {
      this.changeCacheAccumulator.revision = chunk.revision;
      return this.changeCacheAccumulator;
    }
    const key = chunkAddressKey({ layer: chunk.layer, chunkX: chunk.chunkX, chunkZ: chunk.chunkZ });
    let accumulator = this.changeLog.get(key);
    if (!accumulator) {
      accumulator = {
        layer: chunk.layer,
        chunkX: chunk.chunkX,
        chunkZ: chunk.chunkZ,
        revision: chunk.revision,
        cellsPlaced: 0,
        cellsDamaged: 0,
        cellsRemoved: 0,
        removedCounts: [],
        microCellsRemoved: 0,
        microCellsDamaged: 0,
      };
      this.changeLog.set(key, accumulator);
    }
    accumulator.revision = chunk.revision;
    this.changeCacheChunk = chunk;
    this.changeCacheAccumulator = accumulator;
    return accumulator;
  }

  /**
   * 取走「自上次调用以来的权威修改汇总」（**永不丢失**，与事件队列无关）。
   * 想统计「这次爆炸到底掉了多少格 / 什么物质」时必须用这个，而不是数事件——
   * 事件队列有界，溢出时会被丢弃。
   */
  takeChangedChunks(): ChunkChangeInfo[] {
    const infos: ChunkChangeInfo[] = [];
    for (const accumulator of this.changeLog.values()) {
      const removedByMaterial: Record<number, number> = {};
      // 稀疏数组 → 普通对象，只输出真正出现过的物质（键按数字升序，结果确定）
      for (let material = 0; material < accumulator.removedCounts.length; material += 1) {
        const count = accumulator.removedCounts[material];
        if (count !== undefined && count > 0) removedByMaterial[material] = count;
      }
      infos.push({
        layer: accumulator.layer,
        x: accumulator.chunkX,
        z: accumulator.chunkZ,
        revision: accumulator.revision,
        cellsPlaced: accumulator.cellsPlaced,
        cellsDamaged: accumulator.cellsDamaged,
        cellsRemoved: accumulator.cellsRemoved,
        removedByMaterial,
        microCellsRemoved: accumulator.microCellsRemoved,
        microCellsDamaged: accumulator.microCellsDamaged,
      });
    }
    this.changeLog.clear();
    this.changeCacheChunk = undefined;
    this.changeCacheAccumulator = undefined;
    infos.sort(compareChunkAddress);
    return infos;
  }

  isDirty(chunkX: number, chunkZ: number, layer = 0): boolean {
    return this.getChunk(chunkX, chunkZ, layer)?.dirty ?? false;
  }

  get dirtyChunkCount(): number {
    return this.dirtyChunks.size;
  }

  /** 取走所有脏区块（按 layer / x / z 排序）并清除标记。表现层每帧调一次。 */
  drainDirtyChunks(): ChunkAddress[] {
    const addresses: ChunkAddress[] = [];
    for (const chunk of this.dirtyChunks) {
      addresses.push({ layer: chunk.layer, x: chunk.chunkX, z: chunk.chunkZ });
    }
    for (const chunk of this.dirtyChunks) {
      chunk.dirty = false;
    }
    this.dirtyChunks.clear();
    addresses.sort(compareChunkAddress);
    return addresses;
  }

  /**
   * 取走全部逐格世界修改事件（顺序 = 产生顺序）。
   * **这些事件是可丢弃的表现层通知**：队列有界，溢出会丢最新。
   * 任何影响游戏逻辑的判断都必须读单元数据或 {@link takeChangedChunks}。
   */
  drainEvents(): WorldEvent[] {
    return this.eventQueue.drain();
  }

  peekEvents(): readonly WorldEvent[] {
    return this.eventQueue.peek();
  }

  get pendingEventCount(): number {
    return this.eventQueue.size;
  }

  /** 事件队列溢出时被丢弃的条数（> 0 说明整合层忘记 drain 了；只影响特效，不影响世界数据）。 */
  get droppedEventCount(): number {
    return this.eventQueue.dropped;
  }
}
