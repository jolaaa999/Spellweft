import { resolveSession, type ResolvedSession } from '../auth/session.js';
import { appendSetCookie } from './respond.js';
import { buildClearCookie, buildSetCookie } from './cookies.js';
import { forbidden, tooManyRequests, unauthorized } from './errors.js';
import type { RateLimiter } from './rateLimit.js';
import type { RequestContext } from './types.js';
import { randomToken, safeEqual } from '../auth/tokens.js';

/** 需要有效会话的接口统一走这里：没有 / 过期 / 伪造 token 一律 401。 */
export function requireSession(ctx: RequestContext): ResolvedSession {
  const token = ctx.cookies.get(ctx.config.cookie.name);
  const session = resolveSession(ctx.db, token);
  if (!session) {
    throw unauthorized('unauthenticated', '需要登录：请先注册或恢复账号');
  }
  return session;
}

function sessionMaxAgeSeconds(expiresAt: number): number {
  return Math.max(1, Math.floor((expiresAt - Date.now()) / 1000));
}

export function setSessionCookie(ctx: RequestContext, token: string, expiresAt: number): void {
  appendSetCookie(
    ctx.res,
    buildSetCookie(ctx.config.cookie.name, token, {
      maxAgeSeconds: sessionMaxAgeSeconds(expiresAt),
      // HttpOnly：token 不暴露给前端 JS，避免 XSS 直接窃取会话
      httpOnly: true,
      secure: ctx.config.cookie.secure,
      sameSite: ctx.config.cookie.sameSite,
      ...(ctx.config.cookie.domain ? { domain: ctx.config.cookie.domain } : {}),
    }),
  );
}

/**
 * CSRF 双提交令牌。
 *
 * 会话 Cookie 是浏览器自动携带的凭证，因此写操作必须再带一个
 * 「攻击者读不到、也猜不到」的值：Cookie 与请求头必须一致。
 * 这里刻意让 CSRF Cookie 允许 JS 读取（不带 HttpOnly），前端才能把它回填到 X-CSRF-Token 头。
 */
export function ensureCsrfToken(ctx: RequestContext): string {
  const existing = ctx.cookies.get(ctx.config.cookie.csrfName);
  if (existing) return existing;

  const token = randomToken(24);
  appendSetCookie(
    ctx.res,
    buildSetCookie(ctx.config.cookie.csrfName, token, {
      maxAgeSeconds: Math.floor(ctx.config.sessionTtlMs / 1000),
      httpOnly: false,
      secure: ctx.config.cookie.secure,
      sameSite: ctx.config.cookie.sameSite,
      ...(ctx.config.cookie.domain ? { domain: ctx.config.cookie.domain } : {}),
    }),
  );
  return token;
}

export function requireCsrf(ctx: RequestContext): void {
  const cookieToken = ctx.cookies.get(ctx.config.cookie.csrfName);
  const headerValue = ctx.req.headers['x-csrf-token'];
  const headerToken = Array.isArray(headerValue) ? headerValue[0] : headerValue;
  if (!cookieToken || !headerToken || !safeEqual(cookieToken, headerToken)) {
    throw forbidden('csrf_token_invalid', 'CSRF 校验失败：请求头 X-CSRF-Token 必须与 Cookie 中的校验值一致');
  }
}

export function clearAuthCookies(ctx: RequestContext): void {
  const base = {
    httpOnly: true,
    secure: ctx.config.cookie.secure,
    sameSite: ctx.config.cookie.sameSite,
    ...(ctx.config.cookie.domain ? { domain: ctx.config.cookie.domain } : {}),
  };
  appendSetCookie(ctx.res, buildClearCookie(ctx.config.cookie.name, base));
  appendSetCookie(ctx.res, buildClearCookie(ctx.config.cookie.csrfName, { ...base, httpOnly: false }));
}

export function enforceRateLimit(limiter: RateLimiter, key: string, message: string): void {
  const result = limiter.hit(key);
  if (!result.allowed) throw tooManyRequests(message, result.retryAfterSeconds);
}

export function isSafeMethod(method: string): boolean {
  return method === 'GET' || method === 'HEAD' || method === 'OPTIONS';
}
