import type { Db } from '../db/database.js';
import { withTransaction } from '../db/database.js';
import { sha256Hex } from '../auth/tokens.js';
import { badRequest, conflict, payloadTooLarge } from '../http/errors.js';
import {
  PROFILE_SCHEMA_VERSION,
  type ProfileData,
  type ProfilePatch,
  defaultProfile,
  mergeProfilePatch,
  parseProfileData,
  parseProfilePatch,
  parseSchemaVersion,
  serializeProfile,
} from './schema.js';

export interface ProfileRecord {
  schemaVersion: number;
  revision: number;
  data: ProfileData;
  /** null 表示库里还没有记录（返回的是默认档）。 */
  updatedAt: number | null;
  /** false = 该账号尚未写过 Profile，响应体是默认档。 */
  persisted: boolean;
}

export interface ProfileWriteResult {
  profile: ProfileRecord;
  /** true 表示这是同一请求的重放，库内状态未变。 */
  replayed: boolean;
}

interface ProfileRow {
  schema_version: number;
  revision: number;
  data: string;
  data_sha256: string;
  updated_at: number;
}

function toRecord(row: ProfileRow): ProfileRecord {
  return {
    schemaVersion: Number(row.schema_version),
    revision: Number(row.revision),
    data: parseProfileData(JSON.parse(String(row.data))),
    updatedAt: Number(row.updated_at),
    persisted: true,
  };
}

function readRow(db: Db, accountId: string): ProfileRow | null {
  const row = db
    .prepare('SELECT schema_version, revision, data, data_sha256, updated_at FROM profiles WHERE account_id = ?')
    .get(accountId) as ProfileRow | undefined;
  return row ?? null;
}

function revisionConflict(currentRevision: number) {
  return conflict('revision_conflict', 'Profile revision 冲突，请先拉取最新 Profile 再重试', { currentRevision });
}

/**
 * 读取账号 Profile。
 *
 * 没有记录时返回默认档（revision 0, persisted=false）而不是 404：
 * 客户端不必为新账号写特殊分支，同时能看到权威的初始结构。
 */
export function getProfile(db: Db, accountId: string): ProfileRecord {
  const row = readRow(db, accountId);
  if (row) return toRecord(row);
  return {
    schemaVersion: PROFILE_SCHEMA_VERSION,
    revision: 0,
    data: defaultProfile(),
    updatedAt: null,
    persisted: false,
  };
}

/**
 * 事务性提交 Profile。
 *
 * 并发语义与 runs 一致：
 * - revision 必须正好是「当前 + 1」，首次写入必须是 1；
 * - 内容指纹相同且 revision 等于当前值时判定为重放，返回 200 而不报错；
 * - 其它不匹配情况一律 409 并回传 currentRevision，**不会静默覆盖**。
 */
function commitProfile(
  db: Db,
  accountId: string,
  revision: number,
  schemaVersion: number,
  data: ProfileData,
  maxBytes: number,
  now: number,
): ProfileWriteResult {
  const text = serializeProfile(data);
  const bytes = Buffer.byteLength(text, 'utf8');
  if (bytes > maxBytes) {
    throw payloadTooLarge(`Profile 数据超过上限 ${maxBytes} 字节`, { maxBytes, actualBytes: bytes });
  }
  const sha = sha256Hex(text);

  return withTransaction(db, () => {
    const row = readRow(db, accountId);

    if (!row) {
      if (revision !== 1) throw revisionConflict(0);
      db.prepare(
        'INSERT INTO profiles (account_id, schema_version, revision, data, data_sha256, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
      ).run(accountId, schemaVersion, revision, text, sha, now);
      return {
        profile: { schemaVersion, revision, data, updatedAt: now, persisted: true },
        replayed: false,
      };
    }

    const currentRevision = Number(row.revision);

    // 幂等重放：完全相同的写入结果，直接返回库内状态
    if (revision === currentRevision && schemaVersion === Number(row.schema_version) && String(row.data_sha256) === sha) {
      return { profile: toRecord(row), replayed: true };
    }

    if (revision !== currentRevision + 1) throw revisionConflict(currentRevision);

    // 带 revision 条件的 UPDATE：并发写入只有一个能命中
    const info = db
      .prepare(
        `UPDATE profiles
            SET schema_version = ?, revision = ?, data = ?, data_sha256 = ?, updated_at = ?
          WHERE account_id = ? AND revision = ?`,
      )
      .run(schemaVersion, revision, text, sha, now, accountId, currentRevision);
    if (Number(info.changes) !== 1) throw revisionConflict(currentRevision);

    return { profile: { schemaVersion, revision, data, updatedAt: now, persisted: true }, replayed: false };
  });
}

/** 全量写入：客户端提交完整 Profile 文档。 */
export function putProfile(
  db: Db,
  accountId: string,
  input: { schemaVersion: unknown; revision: unknown; profile: unknown },
  maxBytes: number,
  now: number = Date.now(),
): ProfileWriteResult {
  const schemaVersion = parseSchemaVersion(input.schemaVersion);
  const revision = requireRevision(input.revision);
  const data = parseProfileData(input.profile);
  return commitProfile(db, accountId, revision, schemaVersion, data, maxBytes, now);
}

/**
 * 局部写入：只提交变化域，服务端在该账号当前 Profile 上合并。
 * 归属仍由会话决定；合并语义见 schema.ts 的 mergeProfilePatch 注释。
 */
export function patchProfile(
  db: Db,
  accountId: string,
  input: { schemaVersion: unknown; revision: unknown; patch: unknown },
  maxBytes: number,
  now: number = Date.now(),
): ProfileWriteResult {
  const schemaVersion = parseSchemaVersion(input.schemaVersion);
  const revision = requireRevision(input.revision);
  const patch: ProfilePatch = parseProfilePatch(input.patch);
  const current = getProfile(db, accountId);
  const merged = mergeProfilePatch(current.data, patch);
  return commitProfile(db, accountId, revision, schemaVersion, merged, maxBytes, now);
}

function requireRevision(value: unknown): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) {
    throw badRequest('invalid_revision', 'revision 必须是 >= 1 的整数', { field: 'revision' });
  }
  return value;
}
