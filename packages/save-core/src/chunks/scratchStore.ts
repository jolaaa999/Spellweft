/**
 * 会话内区块暂存（scratch）。
 *
 * ── 它在三个候选方案里为什么必须存在 ──
 * 大型世界的区块会被逐出内存，而被玩家炸过的区块**只能**从存储里恢复。
 * 于是「逐出」必须先把载荷写进一个**已确认提交**的地方，否则一次写失败就等于丢掉玩家的地形。
 * 三处存储各有分工，不许混用：
 * 1. 会话暂存（本文件）：逐出时逐块写入、逐块覆盖，属于「运行期热数据」；
 * 2. 正式存档（信封 + chunkset manifest + 指针）：只有玩家保存/退出时才发布，是**唯一**可用于「继续冒险」的权威；
 * 3. 孤儿回收：正式发布成功后，本次发布覆盖过的暂存记录、以及上次异常关闭留下的其它会话记录，都可以安全清掉。
 *
 * ── 为什么不压缩 ──
 * 逐出发生在帧内，压缩是 CPU 成本；而 IndexedDB 本身对 Uint16Array 走结构化克隆，
 * 读写都是零编解码。暂存区只保留「最近走过的区域」，规模受驻留调度控制（默认最多几十块）。
 * 真正的存档压缩在上层（分片用 deflate，实测 22 KB → 1.8 KB），两件事不要混在一起。
 */
import { IdbConnection, isQuotaExceededError, requestToPromise, transactionDone } from "../storage/idbOpen";
import { DEFAULT_DATABASE_NAME, DEFAULT_DATABASE_VERSION, STORE_CHUNK_SCRATCH } from "../storage/idbSchema";

/** 暂存记录：一个区块的完整载荷 + 身份信息 */
export interface ScratchChunkRecord {
  readonly runId: string;
  readonly layer: number;
  readonly chunkX: number;
  readonly chunkZ: number;
  readonly size: number;
  readonly revision: number;
  readonly modified: boolean;
  readonly checksum: number;
  readonly material: Uint16Array;
  readonly damage: Uint16Array;
  /** 写入它的会话 id：区分「本会话暂存」与「上次异常关闭留下的孤儿」 */
  readonly sessionId: string;
  readonly savedAt: number;
}

/** 暂存键：runId 前缀保证按局清理；坐标部分与 world-core 的区块身份一致 */
export function scratchKeyOf(runId: string, layer: number, chunkX: number, chunkZ: number): string {
  return runId + "|" + layer + ":" + chunkX + ":" + chunkZ;
}

export interface ChunkScratchStoreOptions {
  factory?: IDBFactory | null;
  databaseName?: string;
  databaseVersion?: number;
  /** 本次运行的会话 id；不传则自动生成一个（同一标签页内稳定） */
  sessionId?: string;
}

let sessionCounter = 0;

/** 生成会话 id：时间 + 自增，够用来区分「这次运行」与「上次异常关闭」 */
function newSessionId(): string {
  sessionCounter += 1;
  return "s" + String(Date.now()) + "-" + String(sessionCounter);
}

/**
 * 会话暂存区。
 *
 * 所有写入都等到**事务提交**才返回：调用方（调度器）拿到 resolve 就意味着
 * 「这份载荷此刻真的在 IndexedDB 里」，可以放心释放内存里的逐格数据。
 */
export class ChunkScratchStore {
  readonly #connection: IdbConnection;
  readonly #sessionId: string;

  constructor(options: ChunkScratchStoreOptions = {}) {
    this.#connection = new IdbConnection({
      factory: options.factory ?? null,
      databaseName: options.databaseName ?? DEFAULT_DATABASE_NAME,
      databaseVersion: options.databaseVersion ?? DEFAULT_DATABASE_VERSION,
    });
    this.#sessionId = options.sessionId ?? newSessionId();
  }

  get sessionId(): string {
    return this.#sessionId;
  }

  async close(): Promise<void> {
    await this.#connection.close();
  }

  /**
   * 写入（覆盖）一条暂存记录。
   * 数组在这里主动拷贝一份：调用方交出来的 TypedArray 之后可能被复用，
   * 而这份记录要活到「玩家回来」为止。
   */
  async put(record: Omit<ScratchChunkRecord, "sessionId" | "savedAt">): Promise<void> {
    const db = await this.#connection.get();
    const stored: ScratchChunkRecord = {
      ...record,
      material: record.material.slice(),
      damage: record.damage.slice(),
      sessionId: this.#sessionId,
      savedAt: Date.now(),
    };
    const tx = db.transaction(STORE_CHUNK_SCRATCH, "readwrite");
    const done = transactionDone(tx);
    tx.objectStore(STORE_CHUNK_SCRATCH).put(stored, scratchKeyOf(record.runId, record.layer, record.chunkX, record.chunkZ));
    await done;
  }

  /** 读一条暂存记录；不存在返回 null（不是错误：可能已经被正式存档接管） */
  async get(runId: string, layer: number, chunkX: number, chunkZ: number): Promise<ScratchChunkRecord | null> {
    const db = await this.#connection.get();
    const tx = db.transaction(STORE_CHUNK_SCRATCH, "readonly");
    const done = transactionDone(tx);
    const record = await requestToPromise<ScratchChunkRecord | undefined>(
      tx.objectStore(STORE_CHUNK_SCRATCH).get(scratchKeyOf(runId, layer, chunkX, chunkZ)),
    );
    await done;
    return record ?? null;
  }

  /** 列出某一局的全部暂存记录（巡检 / 统计用） */
  async list(runId: string): Promise<ScratchChunkRecord[]> {
    const db = await this.#connection.get();
    const tx = db.transaction(STORE_CHUNK_SCRATCH, "readonly");
    const done = transactionDone(tx);
    // 一个事务里只发两个请求（getAllKeys + getAll，且在 await 之前全部发出）：
    // 真实 IndexedDB 在「await 之间没有未完成请求」时会自动提交事务，
    // 逐个 get 会让第二次请求落在已经结束的事务上（TransactionInactiveError）。
    const store = tx.objectStore(STORE_CHUNK_SCRATCH);
    const [keys, values] = await Promise.all([
      requestToPromise<IDBValidKey[]>(store.getAllKeys()),
      requestToPromise<ScratchChunkRecord[]>(store.getAll()),
    ]);
    await done;
    const prefix = runId + "|";
    return values.filter((_record, index) => typeof keys[index] === "string" && (keys[index] as string).startsWith(prefix));
  }

  /** 清掉某一局的暂存（正式存档发布成功后调用：权威已经接管，热数据可以放掉） */
  async pruneRun(runId: string): Promise<number> {
    const records = await this.list(runId);
    if (records.length === 0) return 0;
    const db = await this.#connection.get();
    const tx = db.transaction(STORE_CHUNK_SCRATCH, "readwrite");
    const done = transactionDone(tx);
    const store = tx.objectStore(STORE_CHUNK_SCRATCH);
    for (const record of records) {
      store.delete(scratchKeyOf(record.runId, record.layer, record.chunkX, record.chunkZ));
    }
    await done;
    return records.length;
  }

  /**
   * 清掉「别的会话」留下的暂存记录。
   *
   * 这是异常关闭之后的清理口：上次进程没走正常退出流程，暂存里会留下它写过的区块。
   * 那些数据**不能**当作存档恢复（正式存档只认信封），留着只会占空间。
   */
  async pruneOtherSessions(): Promise<number> {
    const db = await this.#connection.get();
    const tx = db.transaction(STORE_CHUNK_SCRATCH, "readonly");
    const done = transactionDone(tx);
    const store = tx.objectStore(STORE_CHUNK_SCRATCH);
    const [keys, values] = await Promise.all([
      requestToPromise<IDBValidKey[]>(store.getAllKeys()),
      requestToPromise<ScratchChunkRecord[]>(store.getAll()),
    ]);
    await done;
    const stale: string[] = [];
    values.forEach((record, index) => {
      const key = keys[index];
      if (typeof key !== "string") return;
      if (record.sessionId !== this.#sessionId) stale.push(key);
    });
    if (stale.length === 0) return 0;
    const write = db.transaction(STORE_CHUNK_SCRATCH, "readwrite");
    const writeDone = transactionDone(write);
    const writeStore = write.objectStore(STORE_CHUNK_SCRATCH);
    for (const key of stale) writeStore.delete(key);
    await writeDone;
    return stale.length;
  }

  /** 暂存区占用估算（报告用；IndexedDB 没有精确字节数，这里按记录数 × 平面长度算） */
  async estimate(runId?: string): Promise<{ chunkCount: number; rawBytes: number }> {
    const db = await this.#connection.get();
    const tx = db.transaction(STORE_CHUNK_SCRATCH, "readonly");
    const done = transactionDone(tx);
    const store = tx.objectStore(STORE_CHUNK_SCRATCH);
    const [keys, values] = await Promise.all([
      requestToPromise<IDBValidKey[]>(store.getAllKeys()),
      requestToPromise<ScratchChunkRecord[]>(store.getAll()),
    ]);
    await done;
    const prefix = runId === undefined ? null : runId + "|";
    let chunkCount = 0;
    let rawBytes = 0;
    values.forEach((record, index) => {
      const key = keys[index];
      if (typeof key !== "string") return;
      if (prefix !== null && !key.startsWith(prefix)) return;
      chunkCount += 1;
      rawBytes += record.material.byteLength + record.damage.byteLength;
    });
    return { chunkCount, rawBytes };
  }
}

/** 判断错误是不是「存储空间不足」（逐出失败必须能区分配额与其它 IO 错误） */
export function isScratchQuotaError(error: unknown): boolean {
  return isQuotaExceededError(error);
}
