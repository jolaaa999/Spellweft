/**
 * 运行期配置。
 *
 * 设计要点：
 * - 全部来自显式传入的 env 对象（默认 process.env），测试可以塞入确定性配置，不必污染进程环境。
 * - 与安全相关的默认值是「安全优先」：生产环境强制 Secure Cookie，SameSite=None 必须搭配 Secure。
 */
import { resolve } from 'node:path';

type Env = Record<string, string | undefined>;

export interface CookieOptions {
  /** 会话 Cookie 名，HttpOnly，前端 JS 读不到。 */
  name: string;
  /** CSRF 双提交 Cookie 名，必须允许前端 JS 读取。 */
  csrfName: string;
  secure: boolean;
  sameSite: 'Lax' | 'Strict' | 'None';
  domain?: string;
}

export interface RateLimitConfig {
  /** 统计窗口长度（毫秒）。 */
  windowMs: number;
  recoveryPerIp: number;
  recoveryPerNickname: number;
  registerPerIp: number;
}

export interface AppConfig {
  nodeEnv: string;
  host: string;
  port: number;
  databasePath: string;
  /** 会话有效期（毫秒）。 */
  sessionTtlMs: number;
  cookie: CookieOptions;
  /** 浏览器 Origin 白名单，精确匹配 scheme + host + port。空数组表示不校验（仅限本机调试）。 */
  allowedOrigins: string[];
  /** 单个存档 payload 的字节上限。 */
  maxRunBytes: number;
  /** 整个 HTTP 请求体的字节上限，需略大于 payload 上限以容纳 JSON 包装。 */
  maxRequestBytes: number;
  /** Profile（永久成长）数据字节上限；Profile 是结构化小数据，单独设限。 */
  maxProfileBytes: number;
  /** 反向代理后部署时从 X-Forwarded-For 取客户端 IP。 */
  trustProxy: boolean;
  rateLimit: RateLimitConfig;
}

const DEFAULT_SESSION_TTL_DAYS = 30;
const DEFAULT_MAX_RUN_BYTES = 1024 * 1024;
const DEFAULT_MAX_PROFILE_BYTES = 256 * 1024;
/** 请求体除 payload 之外的包装开销预留（字段名、JSON 引号、转义等）。 */
const REQUEST_OVERHEAD_BYTES = 64 * 1024;

function intFromEnv(env: Env, key: string, fallback: number): number {
  const raw = env[key]?.trim();
  if (!raw) return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0) {
    throw new Error(`环境变量 ${key} 必须是非负数字，实际值为 "${raw}"`);
  }
  return Math.floor(value);
}

function boolFromEnv(env: Env, key: string, fallback: boolean): boolean {
  const raw = env[key]?.trim().toLowerCase();
  if (!raw) return fallback;
  if (['1', 'true', 'yes', 'on'].includes(raw)) return true;
  if (['0', 'false', 'no', 'off'].includes(raw)) return false;
  throw new Error(`环境变量 ${key} 必须是布尔值（true/false），实际值为 "${raw}"`);
}

function listFromEnv(env: Env, key: string, fallback: string[]): string[] {
  const raw = env[key];
  if (raw === undefined) return fallback;
  return raw
    .split(',')
    .map((item) => item.trim().replace(/\/+$/, ''))
    .filter((item) => item.length > 0);
}

function sameSiteFromEnv(env: Env): 'Lax' | 'Strict' | 'None' {
  const raw = (env.COOKIE_SAME_SITE?.trim() || 'Lax').toLowerCase();
  if (raw === 'lax') return 'Lax';
  if (raw === 'strict') return 'Strict';
  if (raw === 'none') return 'None';
  throw new Error(`环境变量 COOKIE_SAME_SITE 只能是 Lax / Strict / None，实际值为 "${raw}"`);
}

export function loadConfig(env: Env = process.env): AppConfig {
  const nodeEnv = env.NODE_ENV?.trim() || 'development';
  const sameSite = sameSiteFromEnv(env);
  const secure = boolFromEnv(env, 'COOKIE_SECURE', nodeEnv === 'production');

  // SameSite=None 的 Cookie 若不带 Secure，浏览器会直接丢弃：宁可启动失败，也不要线上静默丢会话。
  if (sameSite === 'None' && !secure) {
    throw new Error('COOKIE_SAME_SITE=None 必须同时启用 COOKIE_SECURE=true，否则浏览器会丢弃该 Cookie');
  }

  const maxRunBytes = intFromEnv(env, 'MAX_RUN_BYTES', DEFAULT_MAX_RUN_BYTES);
  const sessionTtlDays = intFromEnv(env, 'SESSION_TTL_DAYS', DEFAULT_SESSION_TTL_DAYS);
  if (sessionTtlDays <= 0) throw new Error('SESSION_TTL_DAYS 必须大于 0');

  const cookieDomain = env.COOKIE_DOMAIN?.trim();

  return {
    nodeEnv,
    host: env.HOST?.trim() || '127.0.0.1',
    port: intFromEnv(env, 'PORT', 8787),
    // 相对路径按进程工作目录解析，避免依赖启动脚本所在目录
    databasePath: resolve(env.DATABASE_PATH?.trim() || './var/account.db'),
    sessionTtlMs: sessionTtlDays * 24 * 60 * 60 * 1000,
    cookie: {
      name: env.SESSION_COOKIE_NAME?.trim() || 'sw_sid',
      csrfName: env.CSRF_COOKIE_NAME?.trim() || 'sw_csrf',
      secure,
      sameSite,
      ...(cookieDomain ? { domain: cookieDomain } : {}),
    },
    allowedOrigins: listFromEnv(env, 'CORS_ORIGINS', ['http://localhost:5173', 'http://127.0.0.1:5173']),
    maxRunBytes,
    maxRequestBytes: intFromEnv(env, 'MAX_REQUEST_BYTES', maxRunBytes + REQUEST_OVERHEAD_BYTES),
    maxProfileBytes: intFromEnv(env, 'MAX_PROFILE_BYTES', DEFAULT_MAX_PROFILE_BYTES),
    trustProxy: boolFromEnv(env, 'TRUST_PROXY', false),
    rateLimit: {
      windowMs: intFromEnv(env, 'RATE_LIMIT_WINDOW_MS', 15 * 60 * 1000),
      recoveryPerIp: intFromEnv(env, 'RECOVERY_ATTEMPTS_PER_IP', 10),
      recoveryPerNickname: intFromEnv(env, 'RECOVERY_ATTEMPTS_PER_NICKNAME', 5),
      registerPerIp: intFromEnv(env, 'REGISTER_ATTEMPTS_PER_IP', 20),
    },
  };
}
