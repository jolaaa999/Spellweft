import type { StoredSaveRecord } from "../codec";
import type {
  CommitSaveInput,
  CommitSaveResult,
  SavePointer,
  SaveStorageAdapter,
} from "./types";

/** 模拟写入中断的阶段，用于测试崩溃恢复 */
export type MemoryStorageFault = "before-write" | "after-record" | "after-pointer";

export interface MemorySaveStorageOptions {
  /**
   * 故障注入：返回非 null 时该次 commitSave 会在对应阶段「断电」。
   * after-record 模拟「新记录已写入但指针未推进」，
   * after-pointer 模拟「写入其实成功，但确认回执丢失」。
   */
  injectFault?: (input: CommitSaveInput) => MemoryStorageFault | null;
}

/**
 * 内存存储适配器。
 *
 * 用途有两个：
 * 1. 测试与崩溃模拟（IndexedDB 的原子性由浏览器保证，反而不好注入中断）；
 * 2. 浏览器隐私模式下 IndexedDB 不可用时的降级方案——此时至少支持「本标签页内保存」。
 */
export class MemorySaveStorage implements SaveStorageAdapter {
  readonly kind = "memory";
  readonly #records = new Map<string, StoredSaveRecord>();
  readonly #pointers = new Map<string, SavePointer>();
  #activeRunId: string | null = null;
  readonly #injectFault: ((input: CommitSaveInput) => MemoryStorageFault | null) | undefined;

  constructor(options: MemorySaveStorageOptions = {}) {
    this.#injectFault = options.injectFault;
  }

  async readPointer(runId: string): Promise<SavePointer | null> {
    const pointer = this.#pointers.get(runId);
    return pointer ? { ...pointer } : null;
  }

  async listPointers(): Promise<SavePointer[]> {
    return Array.from(this.#pointers.values()).map((pointer) => ({ ...pointer }));
  }

  async readRecord(key: string): Promise<StoredSaveRecord | null> {
    const record = this.#records.get(key);
    return record ? { ...record } : null;
  }

  async readActiveRunId(): Promise<string | null> {
    return this.#activeRunId;
  }

  async writeActiveRunId(runId: string | null): Promise<void> {
    this.#activeRunId = runId;
  }

  /** 直接放入一条记录，供测试构造「孤儿记录」「损坏记录」等场景 */
  putRecordDirectly(record: StoredSaveRecord): void {
    this.#records.set(record.key, { ...record });
  }

  /** 直接放入一个指针，供测试构造「存档来自更新版本客户端」等场景 */
  async putPointerDirectly(pointer: SavePointer): Promise<void> {
    this.#pointers.set(pointer.runId, { ...pointer });
  }

  async commitSave(input: CommitSaveInput): Promise<CommitSaveResult> {
    const fault = this.#injectFault?.(input) ?? null;
    if (fault === "before-write") {
      return { ok: false, reason: "write-failed", message: "模拟中断：写入前断电" };
    }

    const existing = this.#pointers.get(input.pointer.runId);
    const actualRevision = existing ? existing.currentRevision : null;
    if (actualRevision !== input.expectedRevision) {
      // 乐观并发失败：整笔放弃，谁也不写
      return {
        ok: false,
        reason: "revision-conflict",
        message: "期望 revision " + String(input.expectedRevision) + "，实际 " + String(actualRevision),
        actualRevision,
      };
    }

    // 先写记录，再推进指针：顺序与 IndexedDB 适配器保持一致
    this.#records.set(input.record.key, { ...input.record });
    if (fault === "after-record") {
      return { ok: false, reason: "write-failed", message: "模拟中断：记录已写入，指针未推进" };
    }

    for (const key of input.evictKeys ?? []) {
      this.#records.delete(key);
    }
    this.#pointers.set(input.pointer.runId, { ...input.pointer });
    if (input.activeRunId !== undefined) {
      this.#activeRunId = input.activeRunId;
    }
    if (fault === "after-pointer") {
      return { ok: false, reason: "write-failed", message: "模拟中断：写入已完成但回执丢失" };
    }
    return { ok: true };
  }

  async deleteRun(runId: string): Promise<void> {
    this.#pointers.delete(runId);
    for (const key of Array.from(this.#records.keys())) {
      if (key.startsWith(runId + "#")) this.#records.delete(key);
    }
    if (this.#activeRunId === runId) this.#activeRunId = null;
  }

  async pruneRecords(keepKeys: readonly string[] = []): Promise<number> {
    const keep = new Set<string>(keepKeys);
    for (const pointer of this.#pointers.values()) {
      keep.add(pointer.currentKey);
      if (pointer.previousKey) keep.add(pointer.previousKey);
    }
    let removed = 0;
    for (const key of Array.from(this.#records.keys())) {
      if (!keep.has(key)) {
        this.#records.delete(key);
        removed += 1;
      }
    }
    return removed;
  }

  /** 测试辅助：当前记录总数 */
  get recordCount(): number {
    return this.#records.size;
  }
}
