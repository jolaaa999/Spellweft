/**
 * 会话区块存储：把 world-core 的同步 `ChunkStore` 端口接到 Save Core 的持久化上。
 *
 * ── 为什么要分两层 ──
 * world-core 的碰撞、射线、逐出恢复全是**同步**的（战斗热路径不允许等 Promise）。
 * 而 IndexedDB 只能异步。所以这一层是：
 * - 内存层（RLE 压缩）：同步可读，是「这台机器上此刻唯一可靠的副本」；
 * - IndexedDB 暂存层：异步、跨标签页存活，用于把数据真正落到磁盘。
 *
 * 逐出流程因此变成「先 stage（内存 + 压缩）→ 再 persist（等 IDB 事务提交）→ 才允许释放逐格数据」。
 * 写入失败时内存层仍然完整，调度器只需 discard 并放弃逐出——这就是「绝不出现内存没有、存储也没有」。
 *
 * ── RLE 为什么自己写 ──
 * world-core 的 `RleChunkStore` 只暴露 decode 后的结果，拿不到压缩后字节数；
 * 而本轮报告必须给出「暂存层实际占用」，所以这里用同一套 4 字节/run 格式自己编解码，
 * 顺便把压缩率算准（烘焙后的地形大片同质，通常压到 1%~5%）。
 */
import type { ChunkKey, ChunkStore, StoredChunkEntry } from "@spellweft/world-core";
import { chunkAddressKey } from "@spellweft/world-core";
import { ChunkScratchStore, isScratchQuotaError } from "@spellweft/save-core";
import type { ChunkPersistencePort, PersistOutcome } from "@spellweft/world-runtime";

/** 本局创建的暂存库。区块逐出不经过保存队列，关闭时单独等最后一批异步写入。 */
export class AdventureScratchStore extends ChunkScratchStore {
  readonly #writes = new Set<Promise<void>>();
  #closing = false;

  override async put(record: Parameters<ChunkScratchStore["put"]>[0]): Promise<void> {
    if (this.#closing) throw new Error("冒险已退出");
    const write = super.put(record);
    this.#writes.add(write);
    try {
      await write;
    } finally {
      this.#writes.delete(write);
    }
  }

  override async close(): Promise<void> {
    this.#closing = true;
    await Promise.allSettled(this.#writes);
    await super.close();
  }
}

/** 编码后的一个区块（RLE 字节 + 元信息） */
interface EncodedChunk {
  readonly layer: number;
  readonly chunkX: number;
  readonly chunkZ: number;
  readonly size: number;
  readonly revision: number;
  readonly modified: boolean;
  readonly checksum: number;
  readonly material: Uint8Array;
  readonly damage: Uint8Array;
}

/** 每个 run 的 4 字节：value 低 8 位、value 高 8 位、run 长度低 8 位、run 长度高 8 位 */
function encodeRle(plane: Uint16Array): Uint8Array {
  const words: number[] = [];
  let index = 0;
  while (index < plane.length) {
    const value = plane[index]!;
    let run = 1;
    // run 长度用 16 位存，单条最长 65535（一个区块最多 4096 格，永远够）
    while (index + run < plane.length && plane[index + run] === value && run < 0xffff) run += 1;
    words.push(value, run);
    index += run;
  }
  const out = new Uint8Array(words.length * 2);
  for (let i = 0; i < words.length; i += 2) {
    const value = words[i]!;
    const run = words[i + 1]!;
    const at = i * 2;
    out[at] = value & 0xff;
    out[at + 1] = (value >>> 8) & 0xff;
    out[at + 2] = run & 0xff;
    out[at + 3] = (run >>> 8) & 0xff;
  }
  return out;
}

function decodeRle(bytes: Uint8Array, cellCount: number): Uint16Array {
  const out = new Uint16Array(cellCount);
  let cursor = 0;
  for (let i = 0; i + 3 < bytes.length; i += 4) {
    const value = bytes[i]! | (bytes[i + 1]! << 8);
    const run = bytes[i + 2]! | (bytes[i + 3]! << 8);
    for (let k = 0; k < run && cursor < cellCount; k += 1) out[cursor++] = value;
  }
  if (cursor !== cellCount) {
    throw new Error("区块载荷解码失败：期望 " + String(cellCount) + " 格，实际 " + String(cursor) + " 格");
  }
  return out;
}

export interface SessionChunkStoreOptions {
  /** 当前冒险的 runId：暂存记录按局隔离，清孤儿时不会误删别的局 */
  readonly runId: string;
  /** 跨会话暂存（浏览器 IndexedDB）。传 null 表示纯内存模式（单测用） */
  readonly scratch?: ChunkScratchStore | null;
}

/** 存储层统计（报告与 HUD 用） */
export interface ChunkStoreMetrics {
  /** 内存层里有几块（= 已逐出且可同步恢复的区块数） */
  readonly stagedChunks: number;
  /** 内存层压缩后占用字节（这才是逐出真正换来的内存下降） */
  readonly stagedCompressedBytes: number;
  /** 对应的原始逐格字节（= 常驻时的占用） */
  readonly stagedRawBytes: number;
  readonly persistedWrites: number;
  readonly failedWrites: number;
  readonly lastError: string | null;
}

/**
 * 同时实现两个端口：
 * - `ChunkStore`：world-core 的同步存储端口（loadChunk / readEvictedChunkData 用它）；
 * - `ChunkPersistencePort`：调度器的异步落盘通道（stage / persist / discard）。
 */
export class SessionChunkStore implements ChunkStore, ChunkPersistencePort {
  readonly #runId: string;
  readonly #scratch: ChunkScratchStore | null;
  readonly #records = new Map<string, EncodedChunk>();
  #persistedWrites = 0;
  #failedWrites = 0;
  #lastError: string | null = null;

  constructor(options: SessionChunkStoreOptions) {
    this.#runId = options.runId;
    this.#scratch = options.scratch ?? null;
  }

  // ── ChunkStore（同步端口）──

  save(entry: StoredChunkEntry): void {
    this.#records.set(chunkAddressKey(entry), {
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
    const record = this.#records.get(chunkAddressKey({ layer, chunkX, chunkZ }));
    if (!record) return undefined;
    const cellCount = record.size * record.size;
    // 每次都解出新的数组：world-core 会把这些数组直接写进区块，共享会导致两份地形互相污染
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
    return this.#records.has(chunkAddressKey({ layer, chunkX, chunkZ }));
  }

  delete(layer: number, chunkX: number, chunkZ: number): boolean {
    return this.#records.delete(chunkAddressKey({ layer, chunkX, chunkZ }));
  }

  keys(): ChunkKey[] {
    const out: ChunkKey[] = [];
    for (const record of this.#records.values()) {
      out.push({ layer: record.layer, chunkX: record.chunkX, chunkZ: record.chunkZ });
    }
    return out;
  }

  // ── ChunkPersistencePort（异步落盘）──

  /** 本实例归属的 runId（跨局写入是最容易静默污染数据的一类错误，调用方要能核对） */
  get runId(): string {
    return this.#runId;
  }

  /** 同步暂存：压缩进内存；成功后这份载荷就「有主了」，调度器可以开始异步写盘 */
  stage(address: ChunkKey, payload: StoredChunkEntry): boolean {
    this.save(payload);
    return this.has(address.layer, address.chunkX, address.chunkZ);
  }

  /**
   * 真正写盘。resolve 即代表「事务已提交」——调度器据此才敢释放 grid 里的逐格数据。
   * 没有 IndexedDB（纯内存模式）时立刻成功：内存层就是权威，重启即丢，这是测试与降级路径。
   */
  async persist(address: ChunkKey): Promise<PersistOutcome> {
    let payload: StoredChunkEntry | null = null;
    try {
      payload = this.load(address.layer, address.chunkX, address.chunkZ) ?? null;
    } catch (error) {
      // 解码失败也必须变成结构化失败：抛出去会让调度器的 pending 名额永久占用（整局不再逐出）
      this.#failedWrites += 1;
      this.#lastError = error instanceof Error ? error.message : String(error);
      return { ok: false, reason: "io", message: this.#lastError };
    }
    if (!payload) {
      this.#failedWrites += 1;
      this.#lastError = "暂存区里没有区块载荷（stage 未成功）";
      return { ok: false, reason: "io", message: this.#lastError };
    }
    if (!this.#scratch) {
      this.#persistedWrites += 1;
      return { ok: true };
    }
    try {
      await this.#scratch.put({
        runId: this.#runId,
        layer: payload.layer,
        chunkX: payload.chunkX,
        chunkZ: payload.chunkZ,
        size: payload.size,
        revision: payload.revision,
        modified: payload.modified,
        checksum: payload.checksum,
        material: payload.material,
        damage: payload.damage,
      });
      this.#persistedWrites += 1;
      return { ok: true };
    } catch (error) {
      this.#failedWrites += 1;
      const message = error instanceof Error ? error.message : String(error);
      this.#lastError = message;
      return { ok: false, reason: isScratchQuotaError(error) ? "quota" : "io", message };
    }
  }

  /** 放弃暂存（写失败时调用：grid 里的逐格数据从来没被释放过） */
  discard(address: ChunkKey): void {
    this.#records.delete(chunkAddressKey(address));
  }

  /** 同步读回暂存载荷（玩家走回来时不必等异步队列） */
  readStaged(address: ChunkKey): StoredChunkEntry | undefined {
    return this.load(address.layer, address.chunkX, address.chunkZ);
  }

  // ── 统计与维护 ──

  metrics(): ChunkStoreMetrics {
    let compressed = 0;
    let raw = 0;
    for (const record of this.#records.values()) {
      compressed += record.material.byteLength + record.damage.byteLength;
      raw += record.size * record.size * 4;
    }
    return {
      stagedChunks: this.#records.size,
      stagedCompressedBytes: compressed,
      stagedRawBytes: raw,
      persistedWrites: this.#persistedWrites,
      failedWrites: this.#failedWrites,
      lastError: this.#lastError,
    };
  }

  /** 清空内存层（退出冒险时调用；IDB 暂存由 pruneRun 负责） */
  clear(): void {
    this.#records.clear();
  }
}
