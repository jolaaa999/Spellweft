import { asObject, readJsonBody } from '../http/body.js';
import { requireCsrf, requireSession } from '../http/guards.js';
import { sendJson } from '../http/respond.js';
import type { RequestContext } from '../http/types.js';
import { getProfile } from '../profile/service.js';
import {
  SETTLEMENT_AUTHORITY,
  SETTLEMENT_TRUST,
  listSettlements,
  recordSettlement,
} from '../runs/settlement.js';
import type { AppDeps } from '../app.js';

/**
 * 冒险结算声明路由。
 *
 * 返回值里 always 带 applied=false 与 authority=server-reward-verification-pending，
 * 是为了让客户端和运维都能一眼看出「这不等于发奖」：本服务目前没有权威结算能力。
 */
export function registerSettlementRoutes(deps: AppDeps): void {
  deps.router.add('POST', '/api/runs/settlements', (ctx) => handleSubmit(deps, ctx));
  deps.router.add('GET', '/api/runs/settlements', (ctx) => handleList(ctx));
}

async function handleSubmit(deps: AppDeps, ctx: RequestContext): Promise<void> {
  const session = requireSession(ctx);
  requireCsrf(ctx);

  const body = asObject(await readJsonBody(ctx.req, deps.config.maxRequestBytes));
  const result = recordSettlement(ctx.db, session.accountId, { runId: body.runId, claim: body.claim });
  const profile = getProfile(ctx.db, session.accountId);

  sendJson(ctx.res, 202, {
    runId: result.settlement.runId,
    status: result.settlement.status,
    trust: result.settlement.trust,
    authority: SETTLEMENT_AUTHORITY,
    // 明确：本次提交没有改动 Profile
    applied: false,
    profileRevision: profile.revision,
    recordedAt: new Date(result.settlement.recordedAt).toISOString(),
    replayed: result.replayed,
  });
}

function handleList(ctx: RequestContext): void {
  const session = requireSession(ctx);
  const limitRaw = Number(ctx.url.searchParams.get('limit') ?? '');
  const settlements = listSettlements(ctx.db, session.accountId, Number.isFinite(limitRaw) ? Math.floor(limitRaw) : 20);

  sendJson(ctx.res, 200, {
    authority: SETTLEMENT_AUTHORITY,
    trust: SETTLEMENT_TRUST,
    settlements: settlements.map((settlement) => ({
      runId: settlement.runId,
      status: settlement.status,
      trust: settlement.trust,
      result: settlement.claim.result,
      claimedRewards: settlement.claim.claimedRewards,
      recordedAt: new Date(settlement.recordedAt).toISOString(),
      applied: false,
    })),
  });
}
