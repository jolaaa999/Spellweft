/**
 * 区块驻留（residency）与外部持久化。
 *
 * ── 为什么要这一层 ──────────────────────────────
 * 一张大世界走一遍就有上千区块：64×64 单元 × 两块 Uint16 = 32 KB/区块，
 * 1000 个区块就是 32 MB，全部常驻内存会一路涨到浏览器被 GC 拖死或者直接 OOM。
 * 但地形又不能「扔掉就没了」——玩家炸出来的洞必须能原样回来。
 *
 * ── 三种驻留状态 ────────────────────────────────
 * | 状态 | 含义 | 数据在哪 |
 * | --- | --- | --- |
 * | "ungenerated" | 从未生成，什么都没有 | 无（查询必须当成**未知**） |
 * | "resident"    | 已加载，逐格数据在内存里 | Chunk 的两块 Uint16Array |
 * | "evicted"     | 内存已释放，但**知道它存在** | 外部 ChunkStore 或可重生成的种子 |
 *
 * 逐出**不会**变成 "ungenerated"：世界必须永远记得「这里有过东西」，
 * 否则「未加载 = 空气」的老陷阱会以新的形式复活（读档后墙没了、玩家掉进虚空）。
 *
 * ── 两条恢复路径 ────────────────────────────────
 * - "regenerate"：区块**从未被玩法修改**过，用确定性生成器重建（ChunkGenerator），
 *   零存储成本。重建后必须与逐出时的校验和一致，否则报 ChunkDataMismatchError
 *   ——不信任「生成器应该是确定性的」这种口头承诺。
 * - "stored"：区块被挖过/炸过，必须保存完整载荷（物质 + 累积伤害）。
 *
 * ── 内存语义 ────────────────────────────────────
 * world-core 只保证「自己持有的逐格数据被释放」；载荷到底落盘还是留在调用方的
 * ChunkStore 里，由调用方决定。RleChunkStore 是一个把载荷压成 RLE 字节的例子，
 * 用来演示「同质地形逐出后内存确实大幅下降」。
 */
import { cellToLocal } from "./coords";
import type { Chunk } from "./chunk";
import type { ChunkRecovery, ChunkResidency, MaterialId } from "./types";

/**
 * 区块驻留状态。
 * 注意 "evicted" 不是 "ungenerated"：前者我们知道它的内容存在（只是不在内存里），
 * 后者我们真的什么都不知道。
 */
export type { ChunkResidency, ChunkRecovery };

/**
 * 区块定位键。
 *
 * 这里刻意用 chunkX / chunkZ（而不是 ChunkAddress 的 x / z）：与 Chunk 的字段名一致，
 * 逐出索引、存储载荷、生成器地址都用同一套命名，少一次「x 是世界坐标还是区块索引」的误读。
 */
export interface ChunkKey {
  readonly layer: number;
  readonly chunkX: number;
  readonly chunkZ: number;
}

/** 区块地址的稳定字符串键（存储层索引用，不要拿它做逐格热路径查询）。 */
export function chunkAddressKey(address: ChunkKey): string {
  return address.layer + ":" + address.chunkX + ":" + address.chunkZ;
}

/** 区块逐出后仍然保留的元信息（**不含逐格数据**，这正是内存被释放的原因）。 */
export interface EvictedChunkInfo extends ChunkKey {
  /** 逐出时的修改计数，恢复后原样写回，保证「卸载 → 恢复」不产生状态漂移 */
  readonly revision: number;
  /** 逐出时的数据校验和（FNV-1a 32 位，含坐标），恢复后必须一致 */
  readonly checksum: number;
  /** 逐出前是否被玩法修改过（决定恢复方式，也决定要不要存储） */
  readonly modified: boolean;
  readonly recovery: ChunkRecovery;
  /** recovery === "regenerate" 时的生成器标识（换生成器 = 不能原地重建） */
  readonly generatorId?: string;
  /** 载荷是否已经确认落到外部存储（异步写入用：false 表示还在调用方手里） */
  readonly persisted: boolean;
  /** 逐出前占用的逐格字节数（= cellCount × 4，统计用） */
  readonly cellBytes: number;
}

/** 交给外部存储的区块载荷（ChunkStore 的输入输出类型）。 */
export interface StoredChunkEntry extends ChunkKey {
  /** 区块边长（单元数），必须与世界的 chunkSize 一致 */
  readonly size: number;
  readonly revision: number;
  readonly modified: boolean;
  /** 载荷校验和：恢复时会重新算一遍并比对，防止存储/迁移过程中损坏 */
  readonly checksum: number;
  readonly material: Uint16Array;
  readonly damage: Uint16Array;
}

/**
 * 外部持久化端口（world-runtime / Save Core 实现它）。
 *
 * 设计约束：
 * - **同步**。world-core 的所有查询都是同步的，接口里出现 Promise 会把整条调用链污染成异步。
 *   异步存储（IndexedDB / 网络）请走「预取 → 载荷喂回来」的两步协议：
 *   用 WorldGrid.detachChunk 拿到载荷异步写入，用 WorldGrid.restoreEvictedChunk 同步喂回。
 * - **不要共享数组**。save 拿到的数组在逐出之后可能被复用/回收，load 返回的数组
 *   会被 world-core 直接写进区块，两边都必须拷贝（MemoryChunkStore 是参考实现）。
 */
export interface ChunkStore {
  /** 保存（覆盖）一个区块载荷 */
  save(entry: StoredChunkEntry): void;
  /** 读取；不存在返回 undefined */
  load(layer: number, chunkX: number, chunkZ: number): StoredChunkEntry | undefined;
  has(layer: number, chunkX: number, chunkZ: number): boolean;
  /** 删除；返回是否真的删掉了 */
  delete(layer: number, chunkX: number, chunkZ: number): boolean;
  /** 已存区块地址列表（调试 / 巡检 / 存档枚举用，顺序无要求） */
  keys(): ChunkKey[];
}

/** 恢复失败（载荷缺失、生成器缺失/不匹配、数据长度异常等）。 */
export class ChunkRecoveryError extends Error {
  readonly address: ChunkKey;
  constructor(message: string, address: ChunkKey) {
    super(
      message +
        "（layer=" + String(address.layer) +
        " chunkX=" + String(address.chunkX) +
        " chunkZ=" + String(address.chunkZ) + "）",
    );
    this.name = "ChunkRecoveryError";
    this.address = address;
  }
}

/**
 * 恢复出来的数据和逐出时不一致。
 * 出现它通常意味着：生成器不是确定性的、生成器版本变了、或者存储载荷被破坏。
 * 这时候**必须报错**——静默接受会让玩家的地形在来回走动之间悄悄变化。
 */
export class ChunkDataMismatchError extends ChunkRecoveryError {
  readonly expectedChecksum: number;
  readonly actualChecksum: number;
  constructor(address: ChunkKey, expectedChecksum: number, actualChecksum: number) {
    super(
      "区块恢复后数据不一致：期望校验和 " + String(expectedChecksum) +
        "，实际 " + String(actualChecksum) +
        "（生成器不确定 / 生成器版本变了 / 存储载荷损坏）",
      address,
    );
    this.name = "ChunkDataMismatchError";
    this.expectedChecksum = expectedChecksum;
    this.actualChecksum = actualChecksum;
  }
}

/**
 * 区域生成器：用于「未修改区块」的零存储重建。
 * 实现者必须保证 **同一地址 + 同一 id ⇒ 逐格完全一致**（这也是校验和存在的意义）。
 */
export interface ChunkGenerator {
  /** 生成器标识：进入逐出索引，恢复时若不一致会直接报错而不是生成出另一块世界 */
  readonly id: string;
  /** 重新生成一个区块（只需要写「与首次生成相同」的结果，校验由 world-core 负责） */
  generate(address: ChunkKey, sink: ChunkSink): void;
}

/** 生成器写地形的出口（避免生成器直接摸 Chunk 的内部数组）。 */
export interface ChunkSink {
  readonly address: ChunkKey;
  /** 区块边长（单元数） */
  readonly size: number;
  /** 整块填充（同一种物质铺满） */
  fill(material: MaterialId): void;
  /** 写单格：坐标是**单元坐标**（全局，可为负），与 setMaterial 的坐标语义一致 */
  setCell(cellX: number, cellZ: number, material: MaterialId): void;
}

/**
 * 把 Chunk 包成给生成器用的 sink。
 *
 * 生成器只允许「写地形」，不允许碰 revision / dirty / modified / 事件——
 * 那些是 WorldGrid 的职责，绕过去就会出现「重建出来的区块带着上一世的修改痕迹」。
 */
export function createChunkSink(chunk: Chunk, chunkSize: number): ChunkSink {
  return {
    address: { layer: chunk.layer, chunkX: chunk.chunkX, chunkZ: chunk.chunkZ },
    size: chunk.size,
    fill(material: MaterialId): void {
      chunk.fill(material);
    },
    setCell(cellX: number, cellZ: number, material: MaterialId): void {
      const localX = cellToLocal(cellX, chunkSize);
      const localZ = cellToLocal(cellZ, chunkSize);
      // 越界属于生成器 bug：静默丢弃会让重建出的地形少一块，最后以「校验和不符」的形式炸在别处
      if (!chunk.inBounds(localX, localZ)) {
        throw new RangeError(
          "生成器写越界：cell(" + String(cellX) + ", " + String(cellZ) +
            ") 不属于区块 (" + String(chunk.chunkX) + ", " + String(chunk.chunkZ) + ")",
        );
      }
      chunk.setCell(localX, localZ, material, 0);
    },
  };
}

// ───────────────────────────── 参考实现 ─────────────────────────────

/**
 * 内存版存储：最直白的参考实现（测试、编辑器、以及「暂时没有落盘方案」的阶段用它）。
 *
 * 注意它 **不省内存**：载荷还是两块 Uint16Array。它存在的价值是证明接口形状，
 * 以及在没有 Save Core 的情况下先把逐出/恢复流程跑通。真要省内存请换
 * RleChunkStore 或写盘的实现。
 */
export class MemoryChunkStore implements ChunkStore {
  private readonly entries = new Map<string, StoredChunkEntry>();

  save(entry: StoredChunkEntry): void {
    // 拷贝：调用方的数组在逐出后会被回收/复用，存引用会读到别人的地形
    this.entries.set(chunkAddressKey(entry), {
      ...entry,
      material: entry.material.slice(),
      damage: entry.damage.slice(),
    });
  }

  load(layer: number, chunkX: number, chunkZ: number): StoredChunkEntry | undefined {
    const entry = this.entries.get(chunkAddressKey({ layer, chunkX, chunkZ }));
    if (!entry) return undefined;
    // 同样要拷贝：world-core 会直接对这些数组做逐格写入
    return { ...entry, material: entry.material.slice(), damage: entry.damage.slice() };
  }

  has(layer: number, chunkX: number, chunkZ: number): boolean {
    return this.entries.has(chunkAddressKey({ layer, chunkX, chunkZ }));
  }

  delete(layer: number, chunkX: number, chunkZ: number): boolean {
    return this.entries.delete(chunkAddressKey({ layer, chunkX, chunkZ }));
  }

  keys(): ChunkKey[] {
    const list: ChunkKey[] = [];
    for (const entry of this.entries.values()) {
      list.push({ layer: entry.layer, chunkX: entry.chunkX, chunkZ: entry.chunkZ });
    }
    return list;
  }

  /** 已存区块数（统计用） */
  get size(): number {
    return this.entries.size;
  }

  /** 载荷占用的逐格字节数（不含对象开销） */
  get cellBytes(): number {
    let total = 0;
    for (const entry of this.entries.values()) {
      total += entry.material.byteLength + entry.damage.byteLength;
    }
    return total;
  }

  clear(): void {
    this.entries.clear();
  }
}

/**
 * 用游程编码（RLE）存载荷的存储实现。
 *
 * 地形绝大多数是整片的同一种物质（岩石层、空气洞穴），RLE 后通常只有原来的 1% ~ 10%，
 * 因此逐出之后内存是真的会降下来。保留它是为了让「卸载后内存变化」这条需求可度量、
 * 可测试，也给 Save Core 一个「小存档」的参考实现。
 *
 * 存储格式（每个 run 4 字节，小端）：
 * [value 低 8 位, value 高 8 位, run 长度 低 8 位, run 长度 高 8 位]
 */
export class RleChunkStore implements ChunkStore {
  private readonly entries = new Map<string, RleChunkRecord>();

  save(entry: StoredChunkEntry): void {
    this.entries.set(chunkAddressKey(entry), {
      layer: entry.layer,
      chunkX: entry.chunkX,
      chunkZ: entry.chunkZ,
      size: entry.size,
      revision: entry.revision,
      modified: entry.modified,
      checksum: entry.checksum,
      material: encodeRle(entry.material),
      damage: encodeRle(entry.damage),
    });
  }

  load(layer: number, chunkX: number, chunkZ: number): StoredChunkEntry | undefined {
    const record = this.entries.get(chunkAddressKey({ layer, chunkX, chunkZ }));
    if (!record) return undefined;
    const cellCount = record.size * record.size;
    return {
      layer: record.layer,
      chunkX: record.chunkX,
      chunkZ: record.chunkZ,
      size: record.size,
      revision: record.revision,
      modified: record.modified,
      checksum: record.checksum,
      material: decodeRle(record.material, cellCount),
      damage: decodeRle(record.damage, cellCount),
    };
  }

  has(layer: number, chunkX: number, chunkZ: number): boolean {
    return this.entries.has(chunkAddressKey({ layer, chunkX, chunkZ }));
  }

  delete(layer: number, chunkX: number, chunkZ: number): boolean {
    return this.entries.delete(chunkAddressKey({ layer, chunkX, chunkZ }));
  }

  keys(): ChunkKey[] {
    const list: ChunkKey[] = [];
    for (const record of this.entries.values()) {
      list.push({ layer: record.layer, chunkX: record.chunkX, chunkZ: record.chunkZ });
    }
    return list;
  }

  get size(): number {
    return this.entries.size;
  }

  /** 编码后的实际字节数（这才是「逐出后真正占的内存」） */
  get byteSize(): number {
    let total = 0;
    for (const record of this.entries.values()) {
      total += record.material.byteLength + record.damage.byteLength;
    }
    return total;
  }

  clear(): void {
    this.entries.clear();
  }
}

interface RleChunkRecord extends ChunkKey {
  size: number;
  revision: number;
  modified: boolean;
  checksum: number;
  material: Uint8Array;
  damage: Uint8Array;
}

/** 单个 run 的字节数（value 2 字节 + 长度 2 字节）。 */
const RLE_RUN_BYTES = 4;

/** 游程编码：Uint16Array → 紧凑字节。 */
export function encodeRle(values: Uint16Array): Uint8Array {
  let runs = 0;
  let index = 0;
  while (index < values.length) {
    const value = values[index];
    let end = index + 1;
    // 单 run 最长 0xffff，超过就切成多个 run（解码后拼回来是一样的）
    while (end < values.length && values[end] === value && end - index < 0xffff) end += 1;
    runs += 1;
    index = end;
  }

  const bytes = new Uint8Array(runs * RLE_RUN_BYTES);
  let offset = 0;
  index = 0;
  while (index < values.length) {
    const value = values[index];
    let end = index + 1;
    while (end < values.length && values[end] === value && end - index < 0xffff) end += 1;
    const runLength = end - index;
    bytes[offset] = value & 0xff;
    bytes[offset + 1] = (value >>> 8) & 0xff;
    bytes[offset + 2] = runLength & 0xff;
    bytes[offset + 3] = (runLength >>> 8) & 0xff;
    offset += RLE_RUN_BYTES;
    index = end;
  }
  return bytes;
}

/** 游程解码；长度不符会报错（损坏的载荷不能悄悄变成一块半截地形）。 */
export function decodeRle(bytes: Uint8Array, cellCount: number): Uint16Array {
  if (bytes.length % RLE_RUN_BYTES !== 0) {
    throw new RangeError("RLE 载荷长度必须是 " + String(RLE_RUN_BYTES) + " 的整数倍，收到 " + String(bytes.length));
  }
  const values = new Uint16Array(cellCount);
  let cursor = 0;
  for (let offset = 0; offset < bytes.length; offset += RLE_RUN_BYTES) {
    const value = bytes[offset] | (bytes[offset + 1] << 8);
    const runLength = bytes[offset + 2] | (bytes[offset + 3] << 8);
    if (runLength < 1 || cursor + runLength > cellCount) {
      throw new RangeError("RLE 载荷越界：run 长度 " + String(runLength) + "，写入位置 " + String(cursor) + "/" + String(cellCount));
    }
    values.fill(value, cursor, cursor + runLength);
    cursor += runLength;
  }
  if (cursor !== cellCount) {
    throw new RangeError("RLE 载荷不完整：解码出 " + String(cursor) + " 个单元，期望 " + String(cellCount));
  }
  return values;
}

/** 驻留状态与恢复方式的便捷类型（导出给整合层做 if 判断用）。 */
export type ResidencyTransition = "evict" | "load" | "regenerate";

/** 判断一个驻留状态是否「知道内容存在」（已加载或已逐出）。 */
export function hasKnownContent(residency: ChunkResidency): boolean {
  return residency !== "ungenerated";
}
