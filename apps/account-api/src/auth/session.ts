import type { Db } from '../db/database.js';
import { randomToken, sha256Hex } from './tokens.js';

export interface CreatedSession {
  /** 原始 token，只通过 HttpOnly Cookie 下发，服务端不落库明文。 */
  token: string;
  expiresAt: number;
}

export interface ResolvedSession {
  accountId: string;
  nickname: string;
  accountCreatedAt: number;
  expiresAt: number;
}

export function createSession(db: Db, accountId: string, ttlMs: number, now: number = Date.now()): CreatedSession {
  const token = randomToken(32);
  const expiresAt = now + ttlMs;
  db.prepare('INSERT INTO sessions (token_hash, account_id, created_at, expires_at) VALUES (?, ?, ?, ?)').run(
    sha256Hex(token),
    accountId,
    now,
    expiresAt,
  );
  return { token, expiresAt };
}

/** 依据 Cookie 中的 token 解析会话；过期会话视为不存在。 */
export function resolveSession(db: Db, token: string | undefined, now: number = Date.now()): ResolvedSession | null {
  if (!token) return null;
  const row = db
    .prepare(
      `SELECT s.account_id, s.expires_at, a.nickname, a.created_at
         FROM sessions s
         JOIN accounts a ON a.id = s.account_id
        WHERE s.token_hash = ? AND s.expires_at > ?`,
    )
    .get(sha256Hex(token), now);
  if (!row) return null;
  return {
    accountId: String(row.account_id),
    nickname: String(row.nickname),
    accountCreatedAt: Number(row.created_at),
    expiresAt: Number(row.expires_at),
  };
}

export function deleteSession(db: Db, token: string | undefined): boolean {
  if (!token) return false;
  const info = db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha256Hex(token));
  return Number(info.changes) > 0;
}

/** 恢复账号时清理所有旧会话：防止恢复码泄漏期间已被别人建立会话。 */
export function deleteSessionsForAccount(db: Db, accountId: string): number {
  const info = db.prepare('DELETE FROM sessions WHERE account_id = ?').run(accountId);
  return Number(info.changes);
}

export function pruneExpiredSessions(db: Db, now: number = Date.now()): number {
  const info = db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(now);
  return Number(info.changes);
}
