import type { StoredSaveRecord } from "../codec";
import {
  ACTIVE_RUN_KEY,
  DEFAULT_DATABASE_NAME,
  DEFAULT_DATABASE_VERSION,
  STORE_CHUNK_POINTERS,
  STORE_CHUNK_SETS,
  STORE_CHUNKS,
  STORE_META,
  STORE_POINTERS,
  STORE_RECORDS,
} from "./idbSchema";
import {
  IdbConnection,
  IndexedDbUnavailableError,
  isQuotaExceededError,
  requestToPromise,
  transactionDone,
} from "./idbOpen";
import type {
  CommitSaveInput,
  CommitSaveResult,
  SavePointer,
  SaveStorageAdapter,
} from "./types";

// 库名/库版本/表名统一维护在 idbSchema.ts（信封与 chunk 分片共用一个数据库），
// 这里重新导出，保持既有引用路径可用
export {
  ACTIVE_RUN_KEY,
  DEFAULT_DATABASE_NAME,
  DEFAULT_DATABASE_VERSION,
  STORE_CHUNK_POINTERS,
  STORE_CHUNK_SETS,
  STORE_CHUNKS,
  STORE_META,
  STORE_POINTERS,
  STORE_RECORDS,
};
export { IndexedDbUnavailableError };

export interface IndexedDbSaveAdapterOptions {
  /** 注入 IDBFactory；测试用内存实现替换，生产默认取 globalThis.indexedDB */
  factory?: IDBFactory | null;
  databaseName?: string;
  databaseVersion?: number;
  /** 打开数据库的超时时间（毫秒）；被其他标签页阻塞时用来兜底报错 */
  openTimeoutMs?: number;
}

function isStringKey(key: IDBValidKey): key is string {
  return typeof key === "string";
}

/**
 * IndexedDB 存档适配器。
 *
 * 存储布局（数据库默认 spellweft-saves，版本 1）：
 * - records：主键 "runId#rRevision" → StoredSaveRecord（快照本体，含 payload）
 * - pointers：主键 runId → SavePointer（当前/上一有效记录的 key）
 * - meta：主键 "activeRunId" → 当前冒险的 runId
 *
 * 为什么不用 localStorage：localStorage 是同步阻塞 API、容量只有几 MB、
 * 且没有任何事务语义。世界快照会远超容量上限，写一半失败还会留下无法回滚的半份数据。
 */
/**
 * IndexedDB 存档适配器（信封存档）。
 *
 * 存储布局（与 chunk 分片共用数据库，见 idbSchema.ts）：
 * - records：主键 "runId#rRevision" → StoredSaveRecord（快照本体，含 payload）
 * - pointers：主键 runId → SavePointer（当前/上一有效记录的 key）
 * - meta：主键 "activeRunId" → 当前冒险的 runId
 * - chunks / chunksets / chunkpointers：大型世界分片（由 IndexedDbChunkStorage 使用）
 *
 * 为什么不用 localStorage：localStorage 是同步阻塞 API、容量只有几 MB、
 * 且没有任何事务语义。世界快照会远超容量上限，写一半失败还会留下无法回滚的半份数据。
 */
export class IndexedDbSaveAdapter implements SaveStorageAdapter {
  readonly kind = "indexeddb";
  readonly #connection: IdbConnection;

  constructor(options: IndexedDbSaveAdapterOptions = {}) {
    this.#connection = new IdbConnection({
      factory: options.factory ?? null,
      databaseName: options.databaseName ?? DEFAULT_DATABASE_NAME,
      databaseVersion: options.databaseVersion ?? DEFAULT_DATABASE_VERSION,
      openTimeoutMs: options.openTimeoutMs,
    });
  }

  #getDatabase(): Promise<IDBDatabase> {
    return this.#connection.get();
  }

  /** 关掉底层连接（不影响已落盘数据）；页面卸载或切换用户时调用 */
  async close(): Promise<void> {
    await this.#connection.close();
  }

  async readPointer(runId: string): Promise<SavePointer | null> {
    const db = await this.#getDatabase();
    const tx = db.transaction(STORE_POINTERS, "readonly");
    const done = transactionDone(tx);
    const pointer = await requestToPromise<SavePointer | undefined>(tx.objectStore(STORE_POINTERS).get(runId));
    await done;
    return pointer ?? null;
  }

  async listPointers(): Promise<SavePointer[]> {
    const db = await this.#getDatabase();
    const tx = db.transaction(STORE_POINTERS, "readonly");
    const done = transactionDone(tx);
    const pointers = await requestToPromise<SavePointer[]>(tx.objectStore(STORE_POINTERS).getAll());
    await done;
    return pointers;
  }

  async readRecord(key: string): Promise<StoredSaveRecord | null> {
    const db = await this.#getDatabase();
    const tx = db.transaction(STORE_RECORDS, "readonly");
    const done = transactionDone(tx);
    const record = await requestToPromise<StoredSaveRecord | undefined>(tx.objectStore(STORE_RECORDS).get(key));
    await done;
    return record ?? null;
  }

  async readActiveRunId(): Promise<string | null> {
    const db = await this.#getDatabase();
    const tx = db.transaction(STORE_META, "readonly");
    const done = transactionDone(tx);
    const value = await requestToPromise<string | undefined>(tx.objectStore(STORE_META).get(ACTIVE_RUN_KEY));
    await done;
    return typeof value === "string" ? value : null;
  }

  async writeActiveRunId(runId: string | null): Promise<void> {
    const db = await this.#getDatabase();
    const tx = db.transaction(STORE_META, "readwrite");
    const done = transactionDone(tx);
    const meta = tx.objectStore(STORE_META);
    if (runId === null) meta.delete(ACTIVE_RUN_KEY);
    else meta.put(runId, ACTIVE_RUN_KEY);
    await done;
  }

  /**
   * 原子提交：记录写入与指针推进在同一个 readwrite 事务内完成。
   *
   * 这里刻意用回调串联而不是 await：
   * IndexedDB 事务在「没有未完成请求且控制权交回事件循环」时会自动提交，
   * 用 await 串多个相关请求有触发 TransactionInactiveError 的风险。
   * 指针读取的结果决定后续写入，因此所有写入都放在 onsuccess 里同步发出。
   */
  async commitSave(input: CommitSaveInput): Promise<CommitSaveResult> {
    const db = await this.#getDatabase();

    return new Promise<CommitSaveResult>((resolve) => {
      const state: { outcome: CommitSaveResult | null } = { outcome: null };
      const tx = db.transaction([STORE_RECORDS, STORE_POINTERS, STORE_META], "readwrite");
      const records = tx.objectStore(STORE_RECORDS);
      const pointers = tx.objectStore(STORE_POINTERS);
      const meta = tx.objectStore(STORE_META);

      const read = pointers.get(input.pointer.runId);
      read.onsuccess = () => {
        const existing = read.result as SavePointer | undefined;
        const actualRevision = existing ? existing.currentRevision : null;
        if (actualRevision !== input.expectedRevision) {
          // 乐观并发失败：必须 abort 而不是 return，保证新记录也不落盘
          state.outcome = {
            ok: false,
            reason: "revision-conflict",
            message: "期望 revision " + String(input.expectedRevision) + "，实际 " + String(actualRevision),
            actualRevision,
          };
          tx.abort();
          return;
        }

        try {
          records.put(input.record, input.record.key);
          for (const key of input.evictKeys ?? []) {
            records.delete(key);
          }
          pointers.put(input.pointer, input.pointer.runId);
          if (input.activeRunId !== undefined) {
            if (input.activeRunId === null) meta.delete(ACTIVE_RUN_KEY);
            else meta.put(input.activeRunId, ACTIVE_RUN_KEY);
          }
        } catch (error) {
          state.outcome = {
            ok: false,
            reason: "write-failed",
            message: error instanceof Error ? error.message : String(error),
          };
          tx.abort();
        }
      };

      read.onerror = () => {
        state.outcome = { ok: false, reason: "write-failed", message: "读取存档指针失败" };
      };

      tx.oncomplete = () => resolve({ ok: true });
      tx.onabort = () => {
        if (state.outcome) {
          resolve(state.outcome);
          return;
        }
        // 空间不足必须明确上报，不能被当成普通写失败吞掉
        if (isQuotaExceededError(tx.error) || isQuotaExceededError(read.error)) {
          resolve({ ok: false, reason: "quota-exceeded", message: "存储空间不足，存档未写入" });
          return;
        }
        resolve({ ok: false, reason: "write-failed", message: "事务被中止，记录与指针均未变更" });
      };
      tx.onerror = () => {
        // onerror 之后必定跟着 onabort，统一在那里 resolve，避免重复 resolve
      };
    });
  }

  async deleteRun(runId: string): Promise<void> {
    const db = await this.#getDatabase();
    const activeRunId = await this.readActiveRunId();
    const keys = await this.#collectRecordKeys(db);
    const prefix = runId + "#";
    const doomed = keys.filter((key) => key.startsWith(prefix));

    const tx = db.transaction([STORE_RECORDS, STORE_POINTERS, STORE_META], "readwrite");
    const done = transactionDone(tx);
    const records = tx.objectStore(STORE_RECORDS);
    for (const key of doomed) records.delete(key);
    tx.objectStore(STORE_POINTERS).delete(runId);
    if (activeRunId === runId) tx.objectStore(STORE_META).delete(ACTIVE_RUN_KEY);
    await done;
  }

  async pruneRecords(keepKeys: readonly string[] = []): Promise<number> {
    const db = await this.#getDatabase();
    const pointers = await this.listPointers();
    const keep = new Set<string>(keepKeys);
    for (const pointer of pointers) {
      keep.add(pointer.currentKey);
      if (pointer.previousKey) keep.add(pointer.previousKey);
    }

    const keys = await this.#collectRecordKeys(db);
    const doomed = keys.filter((key) => !keep.has(key));
    if (doomed.length === 0) return 0;

    const tx = db.transaction(STORE_RECORDS, "readwrite");
    const done = transactionDone(tx);
    const records = tx.objectStore(STORE_RECORDS);
    for (const key of doomed) records.delete(key);
    await done;
    return doomed.length;
  }

  async #collectRecordKeys(db: IDBDatabase): Promise<string[]> {
    const tx = db.transaction(STORE_RECORDS, "readonly");
    const done = transactionDone(tx);
    const keys = await requestToPromise<IDBValidKey[]>(tx.objectStore(STORE_RECORDS).getAllKeys());
    await done;
    return keys.filter(isStringKey);
  }
}
