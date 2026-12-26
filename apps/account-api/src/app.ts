import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AppConfig } from './config.js';
import type { Db } from './db/database.js';
import { pruneExpiredSessions } from './auth/session.js';
import { parseCookieHeader } from './http/cookies.js';
import { ApiError, forbidden, notFound } from './http/errors.js';
import { isSafeMethod } from './http/guards.js';
import { RateLimiter } from './http/rateLimit.js';
import { Router } from './http/router.js';
import { sendJson } from './http/respond.js';
import type { RequestContext } from './http/types.js';
import { registerAuthRoutes } from './routes/auth.js';
import { registerProfileRoutes } from './routes/profile.js';
import { registerRunRoutes } from './routes/runs.js';
import { registerSettlementRoutes } from './routes/settlements.js';

export interface AppDeps {
  config: AppConfig;
  db: Db;
  router: Router;
  /** 恢复接口限流：IP 维度与昵称维度各一个桶，防止暴力猜测恢复码。 */
  recoveryIpLimiter: RateLimiter;
  recoveryNicknameLimiter: RateLimiter;
  /** 注册限流：防止批量抢注昵称。 */
  registerIpLimiter: RateLimiter;
}

export interface CreatedApp {
  server: Server;
  deps: AppDeps;
}

const ALLOWED_METHODS = 'GET,POST,PUT,PATCH,DELETE,OPTIONS';
const ALLOWED_HEADERS = 'Content-Type,X-CSRF-Token';

/**
 * 组装 HTTP 服务（不监听端口，便于测试用随机端口启动）。
 */
export function createApp(config: AppConfig, db: Db): CreatedApp {
  const deps: AppDeps = {
    config,
    db,
    router: new Router(),
    recoveryIpLimiter: new RateLimiter(config.rateLimit.recoveryPerIp, config.rateLimit.windowMs),
    recoveryNicknameLimiter: new RateLimiter(config.rateLimit.recoveryPerNickname, config.rateLimit.windowMs),
    registerIpLimiter: new RateLimiter(config.rateLimit.registerPerIp, config.rateLimit.windowMs),
  };

  registerAuthRoutes(deps);
  registerRunRoutes(deps);
  registerProfileRoutes(deps);
  registerSettlementRoutes(deps);
  deps.router.add('GET', '/api/health', (ctx) => {
    sendJson(ctx.res, 200, { status: 'ok', service: 'account-api' });
  });

  const server = createServer((req, res) => {
    void dispatch(deps, req, res).catch((error: unknown) => {
      handleFailure(res, error);
    });
  });

  // 定期清理过期会话，避免 sessions 表无限增长；unref 让定时器不阻塞进程退出
  const pruner = setInterval(() => {
    try {
      pruneExpiredSessions(db);
    } catch (error) {
      console.error('[account-api] 清理过期会话失败:', error);
    }
  }, 60 * 60 * 1000);
  pruner.unref();
  server.on('close', () => clearInterval(pruner));

  return { server, deps };
}

async function dispatch(deps: AppDeps, req: IncomingMessage, res: ServerResponse): Promise<void> {
  const { config } = deps;

  // 安全响应头：接口只返回 JSON，禁用嗅探/缓存/被嵌套
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Frame-Options', 'DENY');

  const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
  const method = (req.method ?? 'GET').toUpperCase();
  const rawOrigin = req.headers.origin;
  const origin = typeof rawOrigin === 'string' ? rawOrigin : undefined;
  const originAllowed = origin !== undefined && config.allowedOrigins.includes(origin);

  // CORS：精确回显白名单 Origin，并允许携带 Cookie
  if (origin && originAllowed) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Vary', 'Origin');
  }

  if (method === 'OPTIONS') {
    if (origin && !originAllowed) throw forbidden('origin_not_allowed', '该 Origin 不在允许名单内');
    res.setHeader('Access-Control-Allow-Methods', ALLOWED_METHODS);
    res.setHeader('Access-Control-Allow-Headers', ALLOWED_HEADERS);
    res.setHeader('Access-Control-Max-Age', '600');
    res.statusCode = 204;
    res.end();
    return;
  }

  // 写请求来源校验：浏览器发起跨站请求一定会带 Origin，
  // 命中不了白名单说明是第三方页面在替用户发请求，直接拒绝。
  if (!isSafeMethod(method) && origin !== undefined && !originAllowed) {
    throw forbidden('origin_not_allowed', '该 Origin 不在允许名单内');
  }

  const { handler, allowedMethods } = deps.router.match(method, url.pathname);
  if (!handler) {
    if (allowedMethods.length > 0) {
      res.setHeader('Allow', [...allowedMethods, 'OPTIONS'].join(', '));
      throw new ApiError(405, 'method_not_allowed', `该接口不支持 ${method}`);
    }
    throw notFound('not_found', '接口不存在');
  }

  const ctx: RequestContext = {
    req,
    res,
    config,
    db: deps.db,
    url,
    ip: clientIp(req, config.trustProxy),
    cookies: parseCookieHeader(req.headers.cookie),
    ...(origin ? { origin } : {}),
  };

  await handler(ctx);
}

function clientIp(req: IncomingMessage, trustProxy: boolean): string {
  if (trustProxy) {
    const forwarded = req.headers['x-forwarded-for'];
    const value = Array.isArray(forwarded) ? forwarded[0] : forwarded;
    const first = value?.split(',')[0]?.trim();
    if (first) return first;
  }
  return req.socket.remoteAddress ?? 'unknown';
}

function handleFailure(res: ServerResponse, error: unknown): void {
  if (res.headersSent) {
    res.end();
    return;
  }

  if (error instanceof ApiError) {
    if (error.status === 429) {
      const retryAfter = error.details?.retryAfterSeconds;
      if (typeof retryAfter === 'number') res.setHeader('Retry-After', String(retryAfter));
    }
    res.statusCode = error.status;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(
      JSON.stringify({
        error: error.code,
        message: error.message,
        ...(error.details ? { details: error.details } : {}),
      }),
    );
    return;
  }

  console.error('[account-api] 未处理异常:', error);
  res.statusCode = 500;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify({ error: 'internal_error', message: '服务器内部错误' }));
}
