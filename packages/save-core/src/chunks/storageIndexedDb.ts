import {
  IdbConnection,
  isQuotaExceededError,
  requestToPromise,
  transactionDone,
} from "../storage/idbOpen";
import {
  DEFAULT_DATABASE_NAME,
  DEFAULT_DATABASE_VERSION,
  STORE_CHUNK_POINTERS,
  STORE_CHUNK_SETS,
  STORE_CHUNKS,
} from "../storage/idbSchema";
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

export interface IndexedDbChunkStorageOptions {
  factory?: IDBFactory | null;
  databaseName?: string;
  databaseVersion?: number;
  openTimeoutMs?: number;
}

function isStringKey(key: IDBValidKey): key is string {
  return typeof key === "string";
}

/**
 * IndexedDB 分片存储。
 *
 * 与信封存档适配器共用同一个数据库（idbSchema.ts），表结构：
 * - chunks：主键 "setId#chunkId" → StoredChunkFragment（压缩后的字节）
 * - chunksets：主键 setId → ChunkSetManifest
 * - chunkpointers：主键 runId → ChunkSetPointer
 *
 * 发布语义（这是「中断后不暴露半完成快照」的全部依据）：
 * 片段先写、manifest 与指针最后写，两者在**同一个 readwrite 事务**里提交。
 * 事务没提交时，IndexedDB 自己会回滚全部写入；即便进程在提交前后崩掉，
 * 没有 manifest 的片段也永远不会被任何读取路径引用（由 pruneChunks 回收）。
 */
export class IndexedDbChunkStorage implements ChunkStorageAdapter {
  readonly kind = "indexeddb";
  readonly #connection: IdbConnection;

  constructor(options: IndexedDbChunkStorageOptions = {}) {
    this.#connection = new IdbConnection({
      factory: options.factory ?? null,
      databaseName: options.databaseName ?? DEFAULT_DATABASE_NAME,
      databaseVersion: options.databaseVersion ?? DEFAULT_DATABASE_VERSION,
      openTimeoutMs: options.openTimeoutMs,
    });
  }

  async close(): Promise<void> {
    await this.#connection.close();
  }

  async readChunkPointer(runId: string): Promise<ChunkSetPointer | null> {
    const db = await this.#connection.get();
    const tx = db.transaction(STORE_CHUNK_POINTERS, "readonly");
    const done = transactionDone(tx);
    const pointer = await requestToPromise<ChunkSetPointer | undefined>(tx.objectStore(STORE_CHUNK_POINTERS).get(runId));
    await done;
    return pointer ?? null;
  }

  async listChunkPointers(): Promise<ChunkSetPointer[]> {
    const db = await this.#connection.get();
    const tx = db.transaction(STORE_CHUNK_POINTERS, "readonly");
    const done = transactionDone(tx);
    const pointers = await requestToPromise<ChunkSetPointer[]>(tx.objectStore(STORE_CHUNK_POINTERS).getAll());
    await done;
    return pointers;
  }

  async readManifest(chunkSetId: string): Promise<ChunkSetManifest | null> {
    const db = await this.#connection.get();
    const tx = db.transaction(STORE_CHUNK_SETS, "readonly");
    const done = transactionDone(tx);
    const manifest = await requestToPromise<ChunkSetManifest | undefined>(
      tx.objectStore(STORE_CHUNK_SETS).get(chunkSetId),
    );
    await done;
    return manifest ?? null;
  }

  async readFragment(chunkSetId: string, chunkId: string): Promise<StoredChunkFragment | null> {
    const db = await this.#connection.get();
    const tx = db.transaction(STORE_CHUNKS, "readonly");
    const done = transactionDone(tx);
    const fragment = await requestToPromise<StoredChunkFragment | undefined>(
      tx.objectStore(STORE_CHUNKS).get(chunkFragmentKeyOf(chunkSetId, chunkId)),
    );
    await done;
    return fragment ?? null;
  }

  /**
   * 原子发布：片段 → manifest → 指针，同一个事务。
   *
   * 用回调串联而不是 await：IndexedDB 事务在「没有未完成请求且控制权交回事件循环」时
   * 会自动提交，await 串起来容易触发 TransactionInactiveError。
   * 指针读取结果决定是否继续，因此所有写入都放在 onsuccess 里同步发出。
   */
  async commitChunkSet(input: CommitChunkSetInput): Promise<ChunkCommitResult> {
    const db = await this.#connection.get();

    return new Promise<ChunkCommitResult>((resolve) => {
      let outcome: ChunkCommitResult | null = null;
      let firstRequestError: unknown = null;

      const tx = db.transaction([STORE_CHUNK_POINTERS, STORE_CHUNK_SETS, STORE_CHUNKS], "readwrite");
      const pointers = tx.objectStore(STORE_CHUNK_POINTERS);
      const sets = tx.objectStore(STORE_CHUNK_SETS);
      const chunks = tx.objectStore(STORE_CHUNKS);

      const trackError = (request: IDBRequest) => {
        request.onerror = () => {
          if (!firstRequestError) firstRequestError = request.error;
        };
      };

      const read = pointers.get(input.pointer.runId);
      read.onsuccess = () => {
        const existing = read.result as ChunkSetPointer | undefined;
        const actualRevision = existing ? existing.currentRevision : null;
        if (actualRevision !== input.expectedRevision) {
          // 乐观并发失败：abort 保证一个字节都不落盘
          outcome = {
            ok: false,
            reason: "revision-conflict",
            message: "期望 revision " + String(input.expectedRevision) + "，实际 " + String(actualRevision),
            actualRevision,
          };
          tx.abort();
          return;
        }

        try {
          for (const fragment of input.fragments) {
            trackError(chunks.put(fragment, fragment.key));
          }
          trackError(sets.put(input.manifest, input.manifest.chunkSetId));
          trackError(pointers.put(input.pointer, input.pointer.runId));
        } catch (error) {
          outcome = {
            ok: false,
            reason: "write-failed",
            message: error instanceof Error ? error.message : String(error),
          };
          tx.abort();
        }
      };

      read.onerror = () => {
        outcome = { ok: false, reason: "write-failed", message: "读取分片指针失败" };
      };

      tx.oncomplete = () => resolve({ ok: true });
      tx.onabort = () => {
        if (outcome) {
          resolve(outcome);
          return;
        }
        // 配额是「空间不足」这种可解释、可操作的失败，必须与普通写失败区分开
        if (isQuotaExceededError(tx.error) || isQuotaExceededError(firstRequestError)) {
          resolve({
            ok: false,
            reason: "quota-exceeded",
            message: "存储空间不足，分片快照未写入（上一份快照未受影响）",
          });
          return;
        }
        resolve({ ok: false, reason: "write-failed", message: "事务被中止，片段与 manifest 均未发布" });
      };
      tx.onerror = () => {
        // onerror 之后必定跟着 onabort，统一在那里 resolve
      };
    });
  }

  async deleteChunkSet(chunkSetId: string): Promise<void> {
    const db = await this.#connection.get();
    const keys = await this.#fragmentKeysOfSet(db, chunkSetId);
    const tx = db.transaction([STORE_CHUNKS, STORE_CHUNK_SETS], "readwrite");
    const done = transactionDone(tx);
    const chunks = tx.objectStore(STORE_CHUNKS);
    for (const key of keys) chunks.delete(key);
    tx.objectStore(STORE_CHUNK_SETS).delete(chunkSetId);
    await done;
  }

  async deleteRunChunks(runId: string): Promise<void> {
    const db = await this.#connection.get();
    const prefix = runId + "#c";
    const setKeys = (await this.#allKeys(db, STORE_CHUNK_SETS)).filter((key) => key.startsWith(prefix));
    const chunkKeys = (await this.#allKeys(db, STORE_CHUNKS)).filter((key) => key.startsWith(prefix));

    const tx = db.transaction([STORE_CHUNKS, STORE_CHUNK_SETS, STORE_CHUNK_POINTERS], "readwrite");
    const done = transactionDone(tx);
    const chunks = tx.objectStore(STORE_CHUNKS);
    for (const key of chunkKeys) chunks.delete(key);
    const sets = tx.objectStore(STORE_CHUNK_SETS);
    for (const key of setKeys) sets.delete(key);
    tx.objectStore(STORE_CHUNK_POINTERS).delete(runId);
    await done;
  }

  /**
   * 回收孤儿数据：
   * - 有 manifest 但不被任何指针（也不在 keepSetIds 里）引用的 set；
   * - 完全没有 manifest 的片段（写入中断的残骸，永远不可见）。
   */
  async pruneChunks(keepSetIds: readonly string[] = []): Promise<{ sets: number; fragments: number }> {
    const db = await this.#connection.get();
    const keep = new Set<string>(keepSetIds);
    const pointers = await this.listChunkPointers();
    for (const pointer of pointers) {
      keep.add(pointer.currentSetId);
      if (pointer.previousSetId) keep.add(pointer.previousSetId);
    }

    const setKeys = await this.#allKeys(db, STORE_CHUNK_SETS);
    const doomedSets = setKeys.filter((key) => !keep.has(key));
    const doomedSetLookup = new Set(doomedSets);

    const chunkKeys = await this.#allKeys(db, STORE_CHUNKS);
    const doomedChunks = chunkKeys.filter((key) => {
      const setId = key.slice(0, key.lastIndexOf("#"));
      if (doomedSetLookup.has(setId)) return true;
      if (keep.has(setId)) return false;
      // 没有 manifest 的 set 前缀：孤儿片段
      return !setKeys.includes(setId);
    });

    if (doomedSets.length === 0 && doomedChunks.length === 0) return { sets: 0, fragments: 0 };

    const tx = db.transaction([STORE_CHUNKS, STORE_CHUNK_SETS], "readwrite");
    const done = transactionDone(tx);
    const chunks = tx.objectStore(STORE_CHUNKS);
    for (const key of doomedChunks) chunks.delete(key);
    const sets = tx.objectStore(STORE_CHUNK_SETS);
    for (const key of doomedSets) sets.delete(key);
    await done;
    return { sets: doomedSets.length, fragments: doomedChunks.length };
  }

  async estimateUsage(): Promise<ChunkStorageEstimate | null> {
    const storage = (globalThis as { navigator?: { storage?: { estimate?: () => Promise<{ usage?: number; quota?: number }> } } })
      .navigator?.storage;
    if (!storage?.estimate) return null;
    try {
      const estimate = await storage.estimate();
      return { usageBytes: estimate.usage, quotaBytes: estimate.quota };
    } catch {
      return null;
    }
  }

  async #fragmentKeysOfSet(db: IDBDatabase, chunkSetId: string): Promise<string[]> {
    const prefix = chunkSetId + "#";
    const keys = await this.#allKeys(db, STORE_CHUNKS);
    return keys.filter((key) => key.startsWith(prefix));
  }

  async #allKeys(db: IDBDatabase, store: string): Promise<string[]> {
    const tx = db.transaction(store, "readonly");
    const done = transactionDone(tx);
    const keys = await requestToPromise<IDBValidKey[]>(tx.objectStore(store).getAllKeys());
    await done;
    return keys.filter(isStringKey);
  }
}
