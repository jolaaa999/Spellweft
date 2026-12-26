import type { AppConfig } from '../config.js';
import type { Db } from '../db/database.js';
import { isUniqueConstraintError, withTransaction } from '../db/database.js';
import { conflict, unauthorized } from '../http/errors.js';
import { normalizeNickname } from './nickname.js';
import type { CreatedSession } from './session.js';
import { createSession, deleteSession, deleteSessionsForAccount } from './session.js';
import {
  DUMMY_RECOVERY_HASH,
  canonicalizeRecoveryCode,
  generateRecoveryCode,
  newAccountId,
  verifyRecoveryCode,
} from './tokens.js';

export interface AuthResult {
  accountId: string;
  nickname: string;
  /** 恢复码明文，只在注册/恢复响应里出现这一次。 */
  recoveryCode: string;
  session: CreatedSession;
}

/**
 * 注册新账号。
 *
 * 关键约束：昵称唯一，但昵称本身不是凭证。
 * 登录只依赖注册时下发的会话 token（或昵称 + 恢复码恢复），
 * 因此「输入一个已存在的昵称就能进入该账号」在协议层面不可能发生。
 */
export function registerAccount(
  db: Db,
  config: AppConfig,
  input: { nickname: unknown },
  now: number = Date.now(),
): AuthResult {
  const { nickname, key } = normalizeNickname(input.nickname);
  const accountId = newAccountId();
  const recovery = generateRecoveryCode();

  try {
    // 账号与会话在同一个事务里创建：不会出现「注册成功但拿不到会话」的半成品状态
    const session = withTransaction(db, () => {
      db.prepare(
        'INSERT INTO accounts (id, nickname, nickname_key, recovery_hash, created_at) VALUES (?, ?, ?, ?, ?)',
      ).run(accountId, nickname, key, recovery.hash, now);
      return createSession(db, accountId, config.sessionTtlMs, now);
    });

    return { accountId, nickname, recoveryCode: recovery.code, session };
  } catch (error) {
    // 唯一索引是并发注册的最终防线：两个并发请求里只有一个能插入成功
    if (isUniqueConstraintError(error)) {
      throw conflict('nickname_taken', '昵称已被占用，请换一个昵称');
    }
    throw error;
  }
}

/**
 * 用「昵称 + 恢复码」恢复账号。
 *
 * 安全要点：
 * - 昵称与恢复码任一错误统一返回 401，且不做差异化提示，避免枚举已注册昵称。
 * - 恢复成功即轮换恢复码并撤销该账号的全部旧会话（恢复码可能已泄漏）。
 */
export function recoverAccount(
  db: Db,
  config: AppConfig,
  input: { nickname: unknown; recoveryCode: unknown },
  now: number = Date.now(),
): AuthResult {
  const { key } = normalizeNickname(input.nickname);
  const canonical = canonicalizeRecoveryCode(input.recoveryCode);
  const accountRow = db
    .prepare('SELECT id, nickname, recovery_hash FROM accounts WHERE nickname_key = ?')
    .get(key);

  const storedHash = accountRow ? String(accountRow.recovery_hash) : DUMMY_RECOVERY_HASH;
  // 无论昵称是否存在都执行一次 scrypt，失败路径耗时一致
  const verified = verifyRecoveryCode(canonical, storedHash);
  if (!accountRow || !verified) {
    throw unauthorized('invalid_recovery_code', '昵称或恢复码不正确');
  }

  const accountId = String(accountRow.id);
  const nickname = String(accountRow.nickname);
  const nextRecovery = generateRecoveryCode();

  const session = withTransaction(db, () => {
    db.prepare('UPDATE accounts SET recovery_hash = ? WHERE id = ?').run(nextRecovery.hash, accountId);
    deleteSessionsForAccount(db, accountId);
    return createSession(db, accountId, config.sessionTtlMs, now);
  });

  return { accountId, nickname, recoveryCode: nextRecovery.code, session };
}

/** 注销：删除会话行（幂等，重复调用不报错）。 */
export function logoutAccount(db: Db, token: string | undefined): boolean {
  return deleteSession(db, token);
}
