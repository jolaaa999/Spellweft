import { asObject, readJsonBody } from '../http/body.js';
import { ensureCsrfToken, requireCsrf, requireSession } from '../http/guards.js';
import { sendJson } from '../http/respond.js';
import type { RequestContext } from '../http/types.js';
import { getProfile, patchProfile, putProfile, type ProfileRecord } from '../profile/service.js';
import type { AppDeps } from '../app.js';

/**
 * Profile（局外永久成长）路由。
 *
 * 与 /api/runs/current 的区别（协议层明确区分）：
 * - /api/runs/current  = 一次冒险的进行中存档，payload 不透明，可删除；
 * - /api/profile        = 跨冒险累积的永久成长，结构化、可校验，永不删除。
 * 两者共用「会话决定归属」与「revision 乐观并发」，但数据完全独立，互不影响。
 */
export function registerProfileRoutes(deps: AppDeps): void {
  deps.router.add('GET', '/api/profile', (ctx) => handleGet(ctx));
  deps.router.add('PUT', '/api/profile', (ctx) => handlePut(deps, ctx));
  deps.router.add('PATCH', '/api/profile', (ctx) => handlePatch(deps, ctx));
}

function profileBody(record: ProfileRecord, csrfToken: string): Record<string, unknown> {
  return {
    schemaVersion: record.schemaVersion,
    revision: record.revision,
    persisted: record.persisted,
    updatedAt: record.updatedAt === null ? null : new Date(record.updatedAt).toISOString(),
    profile: record.data,
    csrfToken,
  };
}

function handleGet(ctx: RequestContext): void {
  const session = requireSession(ctx);
  const csrfToken = ensureCsrfToken(ctx);
  const record = getProfile(ctx.db, session.accountId);
  sendJson(ctx.res, 200, profileBody(record, csrfToken));
}

async function handlePut(deps: AppDeps, ctx: RequestContext): Promise<void> {
  const session = requireSession(ctx);
  requireCsrf(ctx);

  const body = asObject(await readJsonBody(ctx.req, deps.config.maxRequestBytes));
  const result = putProfile(
    ctx.db,
    session.accountId,
    { schemaVersion: body.schemaVersion, revision: body.revision, profile: body.profile },
    deps.config.maxProfileBytes,
  );

  sendJson(ctx.res, 200, { ...profileBody(result.profile, ensureCsrfToken(ctx)), replayed: result.replayed });
}

async function handlePatch(deps: AppDeps, ctx: RequestContext): Promise<void> {
  const session = requireSession(ctx);
  requireCsrf(ctx);

  const body = asObject(await readJsonBody(ctx.req, deps.config.maxRequestBytes));
  const result = patchProfile(
    ctx.db,
    session.accountId,
    { schemaVersion: body.schemaVersion, revision: body.revision, patch: body.patch },
    deps.config.maxProfileBytes,
  );

  sendJson(ctx.res, 200, { ...profileBody(result.profile, ensureCsrfToken(ctx)), replayed: result.replayed });
}
