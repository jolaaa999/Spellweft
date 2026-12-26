import { createHash, randomBytes, randomUUID, scryptSync, timingSafeEqual } from 'node:crypto';

/** 会话 token 的随机字节数：32 字节 = 256 bit 熵，远高于暴力猜测可行范围。 */
const SESSION_TOKEN_BYTES = 32;
/** 恢复码的随机字节数：20 字节 = 160 bit 熵。 */
const RECOVERY_TOKEN_BYTES = 20;
/** 恢复码展示时的分组长度，方便人工抄写。 */
const RECOVERY_GROUP_SIZE = 8;

export function randomToken(byteLength = SESSION_TOKEN_BYTES): string {
  return randomBytes(byteLength).toString('base64url');
}

export function newAccountId(): string {
  // acc_ 前缀便于日志里一眼识别是账号 ID；UUID v4 本身不可变、不可预测（非顺序 ID 不可枚举）
  return `acc_${randomUUID()}`;
}

export function sha256Hex(input: string): string {
  return createHash('sha256').update(input, 'utf8').digest('hex');
}

/** 恒定时间字符串比较，避免通过响应时间差泄漏 token 前缀。 */
export function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a, 'utf8');
  const right = Buffer.from(b, 'utf8');
  // timingSafeEqual 要求等长，长度不同直接返回 false（长度本身不是秘密）
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}

/** Crockford Base32：去掉容易看错的 I、L、O、U，降低人工抄写恢复码时的出错率。 */
const CROCKFORD_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const RECOVERY_PATTERN = /^[0-9A-HJKMNP-TV-Z]+$/;

function encodeBase32(bytes: Buffer): string {
  let bits = 0;
  let value = 0;
  let output = '';
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += CROCKFORD_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) output += CROCKFORD_ALPHABET[(value << (5 - bits)) & 31];
  return output;
}

export interface RecoveryCode {
  /** 面向用户的展示形态，只在此刻出现一次。 */
  code: string;
  /** 入库形态：scrypt 校验值。 */
  hash: string;
}

/** 恢复码校验参数：scrypt 成本参数取 N=16384，单次校验约几十毫秒，对恢复接口足够。 */
const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const SCRYPT_KEYLEN = 32;

export function hashRecoveryCode(canonicalCode: string): string {
  const salt = randomBytes(16);
  const derived = scryptSync(canonicalCode, salt, SCRYPT_KEYLEN, {
    N: SCRYPT_N,
    r: SCRYPT_R,
    p: SCRYPT_P,
  });
  return `scrypt$${SCRYPT_N}$${SCRYPT_R}$${SCRYPT_P}$${salt.toString('base64')}$${derived.toString('base64')}`;
}

export function generateRecoveryCode(): RecoveryCode {
  const canonical = encodeBase32(randomBytes(RECOVERY_TOKEN_BYTES));
  return { code: formatRecoveryCode(canonical), hash: hashRecoveryCode(canonical) };
}

function formatRecoveryCode(canonical: string): string {
  const groups: string[] = [];
  for (let index = 0; index < canonical.length; index += RECOVERY_GROUP_SIZE) {
    groups.push(canonical.slice(index, index + RECOVERY_GROUP_SIZE));
  }
  return groups.join('-');
}

/**
 * 把用户输入的恢复码转成范式：大写、去掉分隔符、修正常见手误（I/L→1、O→0）。
 * 返回 null 表示格式非法，调用方仍应执行一次等价耗时的校验，避免用响应时间探测昵称是否存在。
 */
export function canonicalizeRecoveryCode(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const compact = raw
    .toUpperCase()
    .replace(/[^0-9A-Z]/g, '')
    .replace(/[IL]/g, '1')
    .replace(/O/g, '0');
  if (compact.length !== 32) return null;
  if (!RECOVERY_PATTERN.test(compact)) return null;
  return compact;
}

/** 校验恢复码。任何异常都视为校验失败，不把内部错误细节暴露给调用方。 */
export function verifyRecoveryCode(canonicalCode: string | null, storedHash: string): boolean {
  if (!canonicalCode) {
    // 格式非法也要跑一次 scrypt，保持与正常失败路径相近的耗时
    hashRecoveryCode('invalid-code-placeholder');
    return false;
  }
  const parts = storedHash.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;

  const [, nRaw, rRaw, pRaw, saltRaw, hashRaw] = parts;
  const salt = Buffer.from(saltRaw, 'base64');
  const expected = Buffer.from(hashRaw, 'base64');
  const derived = scryptSync(canonicalCode, salt, expected.length, {
    N: Number(nRaw),
    r: Number(rRaw),
    p: Number(pRaw),
  });
  return derived.length === expected.length && timingSafeEqual(derived, expected);
}

/** 昵称不存在时使用的假校验值，让失败路径耗时保持一致。 */
export const DUMMY_RECOVERY_HASH = hashRecoveryCode('DUMMYDUMMYDUMMYDUMMYDUMMYDUMMYDUMMY0');
