import { chunkFragmentKeyOf } from "./ids";
import type {
  ChunkCommitResult,
  ChunkSetManifest,
  ChunkSetPointer,
  ChunkStorageAdapter,
  ChunkStorageEstimate,
  CommitChunkSetInput,
  StoredChunkFragment,
} from "./types";

/** 模拟写入中断的阶段，用于验证「中断后不暴露半完成快照」 */
export type MemoryChunkFault =
  | "before-write"
  /** 片段全部写完，但 manifest 与指针没写：典型断电 */
  | "after-fragments"
  /** 片段只写了一半就崩：最恶劣的残局 */
  | "partial-fragments";

export interface MemoryChunkStorageOptions {
  injectFault?: (input: CommitChunkSetInput) => MemoryChunkFault | null;
  /** 模拟配额上限（字节）；null 表示不限。用于测试「空间不足必须明确失败」 */
  quotaBytes?: number | null;
  /** 模拟已被其他数据占用的空间（字节） */
  baselineUsageBytes?: number;
}

/**
 * 内存分片存储：测试与崩溃模拟用。
 *
 * 刻意把「片段可见性」做成和 IndexedDB 一样的规则：
 * 只有 manifest 存在且指针指向它，这一代 set 才算发布成功；
 * 半途写入的片段只是垃圾（孤儿），读取路径永远不会看到它们。
 */
export class MemoryChunkStorage implements ChunkStorageAdapter {
  readonly kind = "memory";
  readonly #sets = new Map<string, ChunkSetManifest>();
  readonly #fragments = new Map<string, StoredChunkFragment>();
  readonly #pointers = new Map<string, ChunkSetPointer>();
  readonly #injectFault: ((input: CommitChunkSetInput) => MemoryChunkFault | null) | undefined;
  readonly #quotaBytes: number | null;
  readonly #baselineUsageBytes: number;

  constructor(options: MemoryChunkStorageOptions = {}) {
    this.#injectFault = options.injectFault;
    this.#quotaBytes = options.quotaBytes ?? null;
    this.#baselineUsageBytes = options.baselineUsageBytes ?? 0;
  }

  async readChunkPointer(runId: string): Promise<ChunkSetPointer | null> {
    const pointer = this.#pointers.get(runId);
    return pointer ? { ...pointer } : null;
  }

  async listChunkPointers(): Promise<ChunkSetPointer[]> {
    return Array.from(this.#pointers.values()).map((pointer) => ({ ...pointer }));
  }

  async readManifest(chunkSetId: string): Promise<ChunkSetManifest | null> {
    const manifest = this.#sets.get(chunkSetId);
    return manifest ? structuredClone(manifest) : null;
  }

  async readFragment(chunkSetId: string, chunkId: string): Promise<StoredChunkFragment | null> {
    const fragment = this.#fragments.get(chunkFragmentKeyOf(chunkSetId, chunkId));
    return fragment ? { ...fragment, bytes: new Uint8Array(fragment.bytes) } : null;
  }

  async commitChunkSet(input: CommitChunkSetInput): Promise<ChunkCommitResult> {
    const fault = this.#injectFault?.(input) ?? null;
    if (fault === "before-write") {
      return { ok: false, reason: "write-failed", message: "模拟中断：写入前断电" };
    }

    const existing = this.#pointers.get(input.pointer.runId);
    const actualRevision = existing ? existing.currentRevision : null;
    if (actualRevision !== input.expectedRevision) {
      return {
        ok: false,
        reason: "revision-conflict",
        message: "期望 revision " + String(input.expectedRevision) + "，实际 " + String(actualRevision),
        actualRevision,
      };
    }

    // 配额检查在真正写入之前做：空间不足时一个字节都不写，旧快照保持可用
    const quota = this.#checkQuota(input);
    if (quota) return quota;

    const fragmentsToWrite = input.fragments;
    if (fault === "partial-fragments") {
      // 只写一半片段，然后「断电」：不得发布 manifest/指针
      const half = Math.floor(fragmentsToWrite.length / 2);
      for (const fragment of fragmentsToWrite.slice(0, half)) {
        this.#fragments.set(fragment.key, { ...fragment, bytes: new Uint8Array(fragment.bytes) });
      }
      return { ok: false, reason: "write-failed", message: "模拟中断：片段写入一半后断电" };
    }

    for (const fragment of fragmentsToWrite) {
      this.#fragments.set(fragment.key, { ...fragment, bytes: new Uint8Array(fragment.bytes) });
    }
    if (fault === "after-fragments") {
      return { ok: false, reason: "write-failed", message: "模拟中断：片段已写入，manifest 未发布" };
    }

    this.#sets.set(input.manifest.chunkSetId, structuredClone(input.manifest));
    this.#pointers.set(input.pointer.runId, { ...input.pointer });

    // 发布成功后再淘汰更旧的 set（失败不影响正确性，孤儿由 pruneChunks 兜底）
    for (const setId of input.evictSetIds ?? []) {
      if (setId !== input.pointer.currentSetId) this.#dropSet(setId);
    }
    return { ok: true };
  }

  #checkQuota(input: CommitChunkSetInput): ChunkCommitResult | null {
    if (this.#quotaBytes === null) return null;
    const incoming = input.fragments.reduce((sum, fragment) => sum + fragment.bytes.byteLength, 0);
    // 被淘汰的 set 会立刻释放空间，因此可以用「淘汰后占用」来判断
    const freed = (input.evictSetIds ?? []).reduce((sum, setId) => sum + this.#usageOfSet(setId), 0);
    const projected = this.usageBytes() - freed + incoming;
    if (projected > this.#quotaBytes) {
      return {
        ok: false,
        reason: "quota-exceeded",
        message:
          "存储空间不足：需要 " +
          String(incoming) +
          " 字节，当前占用 " +
          String(this.usageBytes()) +
          " / 上限 " +
          String(this.#quotaBytes) +
          " 字节",
      };
    }
    return null;
  }

  async deleteChunkSet(chunkSetId: string): Promise<void> {
    this.#dropSet(chunkSetId);
  }

  async deleteRunChunks(runId: string): Promise<void> {
    const prefix = runId + "#c";
    for (const setId of Array.from(this.#sets.keys())) {
      if (setId.startsWith(prefix)) this.#dropSet(setId);
    }
    for (const key of Array.from(this.#fragments.keys())) {
      if (key.startsWith(prefix)) this.#fragments.delete(key);
    }
    this.#pointers.delete(runId);
  }

  async pruneChunks(keepSetIds: readonly string[] = []): Promise<{ sets: number; fragments: number }> {
    const keep = new Set<string>(keepSetIds);
    for (const pointer of this.#pointers.values()) {
      keep.add(pointer.currentSetId);
      if (pointer.previousSetId) keep.add(pointer.previousSetId);
    }

    let sets = 0;
    let fragments = 0;
    for (const setId of Array.from(this.#sets.keys())) {
      if (keep.has(setId)) continue;
      fragments += this.#countFragmentsOfSet(setId);
      this.#dropSet(setId);
      sets += 1;
    }
    // 没有 manifest 的片段一定是写入中断的残骸：永远不可见，可以直接回收
    for (const fragment of Array.from(this.#fragments.values())) {
      if (keep.has(fragment.chunkSetId)) continue;
      if (!this.#sets.has(fragment.chunkSetId)) {
        this.#fragments.delete(fragment.key);
        fragments += 1;
      }
    }
    return { sets, fragments };
  }

  async estimateUsage(): Promise<ChunkStorageEstimate | null> {
    if (this.#quotaBytes === null) return null;
    return { usageBytes: this.usageBytes(), quotaBytes: this.#quotaBytes };
  }

  // ---------------------------------------------------------- 测试辅助

  /** 当前数据占用字节（不含 baseline） */
  usageBytes(): number {
    let total = this.#baselineUsageBytes;
    for (const fragment of this.#fragments.values()) total += fragment.bytes.byteLength;
    return total;
  }

  get setCount(): number {
    return this.#sets.size;
  }

  get fragmentCount(): number {
    return this.#fragments.size;
  }

  /**
   * 测试辅助：直接改写已落盘分片的字节，模拟「存储被截断/位翻转」。
   * 返回 false 表示该分片不存在。
   */
  corruptFragment(chunkSetId: string, chunkId: string, mutator: (bytes: Uint8Array) => void): boolean {
    const key = chunkFragmentKeyOf(chunkSetId, chunkId);
    const fragment = this.#fragments.get(key);
    if (!fragment) return false;
    const bytes = new Uint8Array(fragment.bytes);
    mutator(bytes);
    this.#fragments.set(key, { ...fragment, bytes });
    return true;
  }

  /** 测试辅助：删掉某个分片（模拟存储被外部清理） */
  dropFragment(chunkSetId: string, chunkId: string): boolean {
    return this.#fragments.delete(chunkFragmentKeyOf(chunkSetId, chunkId));
  }

  /** 测试辅助：改掉已发布的 manifest（模拟被篡改） */
  corruptManifest(chunkSetId: string, mutator: (manifest: ChunkSetManifest) => void): boolean {
    const manifest = this.#sets.get(chunkSetId);
    if (!manifest) return false;
    const copy = structuredClone(manifest);
    mutator(copy);
    this.#sets.set(chunkSetId, copy);
    return true;
  }

  /** 某个 set 的片段是否可见（即 manifest 是否已发布） */
  isPublished(chunkSetId: string): boolean {
    return this.#sets.has(chunkSetId);
  }

  #usageOfSet(chunkSetId: string): number {
    let total = 0;
    for (const fragment of this.#fragments.values()) {
      if (fragment.chunkSetId === chunkSetId) total += fragment.bytes.byteLength;
    }
    return total;
  }

  #countFragmentsOfSet(chunkSetId: string): number {
    let count = 0;
    for (const fragment of this.#fragments.values()) {
      if (fragment.chunkSetId === chunkSetId) count += 1;
    }
    return count;
  }

  #dropSet(chunkSetId: string): void {
    this.#sets.delete(chunkSetId);
    for (const fragment of Array.from(this.#fragments.values())) {
      if (fragment.chunkSetId === chunkSetId) this.#fragments.delete(fragment.key);
    }
  }
}
