import type { StoredSaveRecord } from "../codec";

/**
 * 某个 run 的「当前有效存档」指针。
 *
 * 指针只存 key，不存快照本体：新快照先落盘成功，再在一次原子事务里推进指针。
 * 这样任何一次写中断的结果都只有两种：指针还指旧记录（旧档可恢复），或指针指新记录（新档完整）。
 */
export interface SavePointer {
  runId: string;
  /** 当前有效记录的 key */
  currentKey: string;
  /** 上一有效记录的 key；用于当前记录损坏时的回退 */
  previousKey: string | null;
  /** 当前有效记录的 revision，同时充当乐观并发的版本号 */
  currentRevision: number;
  updatedAt: string;
}

export interface CommitSaveInput {
  record: StoredSaveRecord;
  pointer: SavePointer;
  /**
   * 期望的旧 revision：
   * - null 表示「该 run 还没有任何存档」；
   * - 数字表示「我读到的是这个版本」。
   * 实际值与之不符说明有别的标签页/进程抢先写过，必须整笔失败而不是覆盖。
   */
  expectedRevision: number | null;
  /** 提交成功时同步更新「当前冒险」引用；undefined 表示不改动 */
  activeRunId?: string | null;
  /** 需要一并清理的旧记录 key（用于只保留上一有效版本） */
  evictKeys?: readonly string[];
}

/**
 * - revision-conflict：别的标签页/进程抢先写过
 * - quota-exceeded：存储空间不足（必须明确失败，不许静默丢数据）
 * - write-failed：其他写入失败（事务中止、适配器报错）
 */
export type CommitSaveFailureReason = "revision-conflict" | "quota-exceeded" | "write-failed";

export type CommitSaveResult =
  | { ok: true }
  | { ok: false; reason: CommitSaveFailureReason; message?: string; actualRevision?: number | null };

/**
 * 存储适配器契约。
 *
 * IndexedDB、内存、未来可能的云端镜像都实现同一组语义，SaveManager 因此不关心落地方式。
 * 实现方必须保证 commitSave 的原子性：记录与指针要么一起生效，要么都不生效。
 * 明确禁止：把这里的数据映射到 localStorage（同步、5MB 上限、无事务，大型世界数据会直接炸）。
 */
export interface SaveStorageAdapter {
  readonly kind: string;
  readPointer(runId: string): Promise<SavePointer | null>;
  listPointers(): Promise<SavePointer[]>;
  readRecord(key: string): Promise<StoredSaveRecord | null>;
  readActiveRunId(): Promise<string | null>;
  /** 单独更新「当前冒险」引用；存档提交时也可以顺带更新（见 CommitSaveInput.activeRunId） */
  writeActiveRunId(runId: string | null): Promise<void>;
  commitSave(input: CommitSaveInput): Promise<CommitSaveResult>;
  /** 删除该 run 的所有记录与指针（含历史记录） */
  deleteRun(runId: string): Promise<void>;
  /** 清理未被任何指针引用的孤儿记录（写中断后残留），返回删除条数 */
  pruneRecords(keepKeys?: readonly string[]): Promise<number>;
}
