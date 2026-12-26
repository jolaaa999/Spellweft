import { asObject, readJsonBody } from '../http/body.js';
import { ensureCsrfToken, requireCsrf, requireSession } from '../http/guards.js';
import { sendJson, sendNoContent } from '../http/respond.js';
import type { RequestContext } from '../http/types.js';
import { deleteRun, getRun, putRun, runNotFound } from '../runs/service.js';
import type { AppDeps } from '../app.js';

/**
 * 云端存档路由。
 *
 * 归属强制来自会话：本文件内不读取请求体里的 accountId，
 * 客户端即便伪造 accountId 也只会写到自己账号（或根本无效）。
 */
export function registerRunRoutes(deps: AppDeps): void {
  deps.router.add('GET', '/api/runs/current', (ctx) => handleGetRun(ctx));
  deps.router.add('PUT', '/api/runs/current', (ctx) => handlePutRun(deps, ctx));
  deps.router.add('DELETE', '/api/runs/current', (ctx) => handleDeleteRun(ctx));
}

function handleGetRun(ctx: RequestContext): void {
  const session = requireSession(ctx);
  // 顺带下发 CSRF Cookie，前端拿到后即可发起写请求
  ensureCsrfToken(ctx);

  const run = getRun(ctx.db, session.accountId);
  if (!run) throw runNotFound();

  sendJson(ctx.res, 200, {
    revision: run.revision,
    formatVersion: run.formatVersion,
    payload: run.payload,
    updatedAt: new Date(run.updatedAt).toISOString(),
  });
}

async function handlePutRun(deps: AppDeps, ctx: RequestContext): Promise<void> {
  const session = requireSession(ctx);
  requireCsrf(ctx);

  const body = asObject(await readJsonBody(ctx.req, deps.config.maxRequestBytes));
  const result = putRun(
    ctx.db,
    session.accountId,
    { revision: body.revision, formatVersion: body.formatVersion, payload: body.payload },
    deps.config.maxRunBytes,
  );

  sendJson(ctx.res, 200, {
    revision: result.run.revision,
    formatVersion: result.run.formatVersion,
    payload: result.run.payload,
    updatedAt: new Date(result.run.updatedAt).toISOString(),
    // replayed=true 表示这次是重复请求，库内状态未变
    replayed: result.replayed,
  });
}

function handleDeleteRun(ctx: RequestContext): void {
  const session = requireSession(ctx);
  requireCsrf(ctx);
  deleteRun(ctx.db, session.accountId);
  // 幂等：无论之前是否存在存档都返回 204
  sendNoContent(ctx.res);
}
