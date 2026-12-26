import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

/**
 * 数据访问层直接使用 Node 内置的 node:sqlite（同步 API）。
 *
 * 选择理由：
 * - 小规模部署只需要单文件数据库，node:sqlite 无需 native 编译，Windows 上也不必装 MSVC 工具链。
 * - 同步 API 在单进程事件循环里天然串行，配合 BEGIN IMMEDIATE 很容易保证写入原子性。
 * 代价：CPU 密集查询会阻塞事件循环，存档分块/大世界场景再迁移到独立进程或 Postgres。
 */
export type Db = DatabaseSync;

export function openDatabase(databasePath: string): Db {
  if (databasePath !== ':memory:') {
    // 允许 DATABASE_PATH 指向尚不存在的目录，首次启动自动创建
    mkdirSync(dirname(databasePath), { recursive: true });
  }

  const db = new DatabaseSync(databasePath, { enableForeignKeyConstraints: true });
  // WAL：读写并发更好，崩溃恢复更快；synchronous=NORMAL 在 WAL 下的持久性足够
  db.exec('PRAGMA journal_mode = WAL');
  db.exec('PRAGMA synchronous = NORMAL');
  // 并发写入时等待锁而不是立刻抛 SQLITE_BUSY
  db.exec('PRAGMA busy_timeout = 5000');
  return db;
}

/**
 * 事务包装：BEGIN IMMEDIATE 立即取得写锁，避免“先读后写”的并发窗口。
 * node:sqlite 不会自动管理事务边界，业务层必须显式调用。
 */
export function withTransaction<T>(db: Db, fn: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // 回滚本身失败时以原始错误为准，避免掩盖真正的失败原因
    }
    throw error;
  }
}

/** SQLite 唯一约束冲突的错误码：2067 = UNIQUE, 1555 = PRIMARY KEY。 */
export function isUniqueConstraintError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const candidate = error as { errcode?: number; message?: string };
  if (candidate.errcode === 2067 || candidate.errcode === 1555) return true;
  return /UNIQUE constraint failed|PRIMARY KEY constraint failed/i.test(candidate.message ?? '');
}
