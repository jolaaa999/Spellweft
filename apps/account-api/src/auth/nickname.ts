import { ApiError } from '../http/errors.js';

export const NICKNAME_MIN_LENGTH = 2;
export const NICKNAME_MAX_LENGTH = 16;

/**
 * 允许的字符：Unicode 字母、数字、下划线、连字符、间隔点与空格。
 * 覆盖中文/日文/西文昵称，同时挡掉控制字符、零宽字符等容易用来伪装同名账号的输入。
 */
const ALLOWED_PATTERN = /^[\p{L}\p{N}_\-.· ]+$/u;

export interface NormalizedNickname {
  /** 展示用昵称（已规范化）。 */
  nickname: string;
  /** 唯一性比较键：NFKC + 小写，保证「九黎」「 九黎 」不会成为两个账号。 */
  key: string;
}

function invalid(message: string): ApiError {
  return new ApiError(400, 'invalid_nickname', message, {
    minLength: NICKNAME_MIN_LENGTH,
    maxLength: NICKNAME_MAX_LENGTH,
  });
}

/**
 * 规范化昵称。
 *
 * 为什么不直接用原始字符串做唯一键：昵称是唯一的「身份公开标识」，
 * 若不做 NFKC 与大小写归一，全角/半角、大小写、多余空格都能绕过唯一约束，
 * 形成肉眼无法区分、但系统当成两个账号的冒用空间。
 */
export function normalizeNickname(raw: unknown): NormalizedNickname {
  if (typeof raw !== 'string') throw invalid('昵称必须是字符串');

  const normalized = raw.normalize('NFKC').replace(/\s+/gu, ' ').trim();
  if (normalized.length === 0) throw invalid('昵称不能为空');

  // 按 Unicode 码点计数，避免 emoji 等代理对被算成两个字符
  const length = [...normalized].length;
  if (length < NICKNAME_MIN_LENGTH || length > NICKNAME_MAX_LENGTH) {
    throw invalid(`昵称长度需在 ${NICKNAME_MIN_LENGTH}-${NICKNAME_MAX_LENGTH} 个字符之间`);
  }

  if (!ALLOWED_PATTERN.test(normalized)) {
    throw invalid('昵称只能包含字母、数字、汉字、空格、下划线、连字符和间隔点');
  }

  return { nickname: normalized, key: normalized.toLowerCase() };
}
