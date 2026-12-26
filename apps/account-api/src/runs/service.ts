import type { Db } from '../db/database.js';
import { withTransaction } from '../db/database.js';
import { ApiError, badRequest, conflict, notFound, payloadTooLarge } from '../http/errors.js';
import { sha256Hex } from '../auth/tokens.js';
import { stableStringify } from '../util/stableJson.js';

export interface RunRecord {
  revision: number;
  formatVersion: number;
  /** 不透明存档数据：服务端只原样存取，不理解 World Core 语义。 */
  payload: unknown;
  updatedAt: number;
}

export interface PutRunInput {
  revision: unknown;
  formatVersion: unknown;
  payload: unknown;
}

export interface PutRunResult {
  run: RunRecord;
  /** true 表示这是同一请求的重放（客户端重试），没有产生新 revision。 */
  replayed: boolean;
}

interface RunRow {
  revision: number;
  format_version: number;
  payload: string;
  payload_sha256: string;
  updated_at: number;
}

function toRecord(row: RunRow): RunRecord {
  return {
    revision: Number(row.revision),
    formatVersion: Number(row.format_version),
    payload: JSON.parse(String(row.payload)) as unknown,
    updatedAt: Number(row.updated_at),
  };
}

function revisionConflict(currentRevision: number): ApiError {
  return conflict('revision_conflict', '存档 revision 冲突，请先拉取最新存档', { currentRevision });
}

function requirePositiveInt(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) {
    throw badRequest('invalid_' + field, `${field} 必须是 >= 1 的整数`, { field });
  }
  return value;
}

export function getRun(db: Db, accountId: string): RunRecord | null {
  const row = db
    .prepare('SELECT revision, format_version, payload, payload_sha256, updated_at FROM runs WHERE account_id = ?')
    .get(accountId) as RunRow | undefined;
  return row ? toRecord(row) : null;
}

/**
 * 写入当前存档（乐观并发 + 事务）。
 *
 * 并发语义：
 * - revision 由客户端递增提交，必须正好是「当前 revision + 1」，首次写入必须是 1。
 * - 重复请求（revision、formatVersion、payload 指纹三者都与库内一致）视为重放，返回当前状态而不报错，
 *   这样网络重试不会把客户端卡在 409 上。
 * - revision 与库内相同但内容不同，或 revision 落后/跳跃，一律 409 并回传 currentRevision。
 *
 * 归属：accountId 必须来自会话，路由层禁止接受客户端提交的 accountId。
 */
export function putRun(db: Db, accountId: string, input: PutRunInput, maxPayloadBytes: number, now: number = Date.now()): PutRunResult {
  const revision = requirePositiveInt(input.revision, 'revision');
  const formatVersion = requirePositiveInt(input.formatVersion, 'formatVersion');

  const payloadText = JSON.stringify(input.payload ?? null);
  const payloadBytes = Buffer.byteLength(payloadText, 'utf8');
  if (payloadBytes > maxPayloadBytes) {
    throw payloadTooLarge(`存档 payload 超过上限 ${maxPayloadBytes} 字节`, {
      maxBytes: maxPayloadBytes,
      actualBytes: payloadBytes,
    });
  }
  const payloadSha = sha256Hex(stableStringify(input.payload ?? null));

  return withTransaction(db, () => {
    const row = db
      .prepare('SELECT revision, format_version, payload, payload_sha256, updated_at FROM runs WHERE account_id = ?')
      .get(accountId) as RunRow | undefined;

    if (!row) {
      if (revision !== 1) throw revisionConflict(0);
      db.prepare(
        'INSERT INTO runs (account_id, revision, format_version, payload, payload_sha256, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
      ).run(accountId, revision, formatVersion, payloadText, payloadSha, now);
      return { run: { revision, formatVersion, payload: input.payload ?? null, updatedAt: now }, replayed: false };
    }

    const currentRevision = Number(row.revision);
    const currentFormatVersion = Number(row.format_version);

    // 幂等重放：完全相同的写入请求，返回库内状态而不是 409
    if (
      revision === currentRevision &&
      formatVersion === currentFormatVersion &&
      String(row.payload_sha256) === payloadSha
    ) {
      return { run: toRecord(row), replayed: true };
    }

    if (revision !== currentRevision + 1) throw revisionConflict(currentRevision);

    // 带 revision 条件的 UPDATE：即使有并发写入者，也只有一个能命中，另一个 changes=0
    const info = db
      .prepare(
        `UPDATE runs
            SET revision = ?, format_version = ?, payload = ?, payload_sha256 = ?, updated_at = ?
          WHERE account_id = ? AND revision = ?`,
      )
      .run(revision, formatVersion, payloadText, payloadSha, now, accountId, currentRevision);
    if (Number(info.changes) !== 1) throw revisionConflict(currentRevision);

    return { run: { revision, formatVersion, payload: input.payload ?? null, updatedAt: now }, replayed: false };
  });
}

/** 删除当前存档（幂等：不存在时也视为成功）。 */
export function deleteRun(db: Db, accountId: string): boolean {
  const info = db.prepare('DELETE FROM runs WHERE account_id = ?').run(accountId);
  return Number(info.changes) > 0;
}

/** GET /api/runs/current 在无存档时的错误（404，便于前端区分「新存档」与「出错」）。 */
export function runNotFound(): ApiError {
  return notFound('run_not_found', '当前账号还没有存档');
}
