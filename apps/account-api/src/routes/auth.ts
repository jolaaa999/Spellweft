import { normalizeNickname } from '../auth/nickname.js';
import { logoutAccount, recoverAccount, registerAccount } from '../auth/service.js';
import { resolveSession } from '../auth/session.js';
import { asObject, readJsonBody } from '../http/body.js';
import { ensureCsrfToken, enforceRateLimit, requireCsrf, requireSession, setSessionCookie, clearAuthCookies } from '../http/guards.js';
import { sendJson } from '../http/respond.js';
import type { RequestContext } from '../http/types.js';
import type { AppDeps } from '../app.js';

/**
 * 账号相关路由。
 *
 * 设计原则：注册/恢复是「发凭证」，其余接口是「凭证换数据」。
 * 任何接口都不接受客户端提交的 accountId 作为身份来源。
 */
export function registerAuthRoutes(deps: AppDeps): void {
  deps.router.add('POST', '/api/auth/register', (ctx) => handleRegister(deps, ctx));
  deps.router.add('POST', '/api/auth/recover', (ctx) => handleRecover(deps, ctx));
  deps.router.add('GET', '/api/auth/me', (ctx) => handleMe(ctx));
  deps.router.add('POST', '/api/auth/logout', (ctx) => handleLogout(ctx));
}

async function handleRegister(deps: AppDeps, ctx: RequestContext): Promise<void> {
  enforceRateLimit(deps.registerIpLimiter, `ip:${ctx.ip}`, '注册请求过于频繁，请稍后再试');

  const body = asObject(await readJsonBody(ctx.req, deps.config.maxRequestBytes));
  const result = registerAccount(ctx.db, deps.config, { nickname: body.nickname });

  setSessionCookie(ctx, result.session.token, result.session.expiresAt);
  const csrfToken = ensureCsrfToken(ctx);

  sendJson(ctx.res, 201, {
    accountId: result.accountId,
    nickname: result.nickname,
    // 恢复码只在此响应中出现一次，服务端仅保存 scrypt 校验值
    recoveryCode: result.recoveryCode,
    csrfToken,
  });
}

async function handleRecover(deps: AppDeps, ctx: RequestContext): Promise<void> {
  const body = asObject(await readJsonBody(ctx.req, deps.config.maxRequestBytes));

  // 昵称维度先解析出来，用于「同一昵称」的独立限流桶（换 IP 也要挡住暴力猜测）
  let nicknameRateKey: string | null = null;
  try {
    nicknameRateKey = `nick:${normalizeNickname(body.nickname).key}`;
  } catch {
    nicknameRateKey = null;
  }

  enforceRateLimit(deps.recoveryIpLimiter, `ip:${ctx.ip}`, '恢复尝试过于频繁，请稍后再试');
  if (nicknameRateKey) {
    enforceRateLimit(deps.recoveryNicknameLimiter, nicknameRateKey, '该昵称的恢复尝试过于频繁，请稍后再试');
  }

  const result = recoverAccount(ctx.db, deps.config, {
    nickname: body.nickname,
    recoveryCode: body.recoveryCode,
  });

  setSessionCookie(ctx, result.session.token, result.session.expiresAt);
  const csrfToken = ensureCsrfToken(ctx);

  sendJson(ctx.res, 200, {
    accountId: result.accountId,
    nickname: result.nickname,
    // 恢复成功即轮换：旧恢复码立即失效，新码同样只展示一次
    recoveryCode: result.recoveryCode,
    csrfToken,
  });
}

function handleMe(ctx: RequestContext): void {
  const session = requireSession(ctx);
  const csrfToken = ensureCsrfToken(ctx);
  sendJson(ctx.res, 200, {
    accountId: session.accountId,
    nickname: session.nickname,
    createdAt: new Date(session.accountCreatedAt).toISOString(),
    sessionExpiresAt: new Date(session.expiresAt).toISOString(),
    csrfToken,
  });
}

function handleLogout(ctx: RequestContext): void {
  const token = ctx.cookies.get(ctx.config.cookie.name);
  const session = resolveSession(ctx.db, token);

  // 有会话时才校验 CSRF：无会话的注销请求本身就是空操作，不必拦
  if (session) requireCsrf(ctx);

  logoutAccount(ctx.db, token);
  clearAuthCookies(ctx);
  sendJson(ctx.res, 200, { ok: true });
}
