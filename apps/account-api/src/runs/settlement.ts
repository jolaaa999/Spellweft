import type { Db } from '../db/database.js';
import { isUniqueConstraintError } from '../db/database.js';
import { sha256Hex } from '../auth/tokens.js';
import { badRequest, conflict } from '../http/errors.js';
import { PROFILE_LIMITS, parseIdAmountMap, parseIdSet } from '../profile/schema.js';

/**
 * 冒险结算声明（Account-0.2）。
 *
 * ⚠️ 权威性问题（必须如实标注，不要当成防作弊能力）：
 * 本服务目前**没有**可信的服务端奖励验证能力——它无法重放冒险过程、也拿不到 World Core 的权威结果。
 * 因此本接口只做三件事：
 *   1. 用唯一 runId 记录「这次冒险的结算声明」，并对重复提交做幂等去重；
 *   2. 把声明原样落库，标记 trust='unverified-client-claim'、status='pending_verification'；
 *   3. **绝不根据声明增减 Profile 里的资源/天赋/解锁**。
 * 真实发放奖励要等 Progression Core 提供权威结算（服务端模拟或可验证日志），
 * 届时由服务端在该表上把 pending 记录转成 applied，并写入 Profile（见 docs/profile-protocol.md）。
 */
export const SETTLEMENT_TRUST = 'unverified-client-claim';
export const SETTLEMENT_STATUS = 'pending_verification';
export const SETTLEMENT_AUTHORITY = 'server-reward-verification-pending';

/** runId：客户端为每一次冒险生成的唯一 ID（建议 UUID）。 */
const RUN_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{7,79}$/;

export interface SettlementClaim {
  result: 'victory' | 'defeat';
  durationSeconds: number;
  /** 客户端**声明**的奖励，仅用于记录与未来对账，不会被直接应用。 */
  claimedRewards: {
    resources: Record<string, number>;
    spells: string[];
    characters: string[];
    talentXp: number;
    researchPoints: number;
  };
}

export interface SettlementRecord {
  runId: string;
  status: string;
  trust: string;
  claim: SettlementClaim;
  recordedAt: number;
}

interface SettlementRow {
  run_id: string;
  account_id: string;
  status: string;
  trust: string;
  claim_json: string;
  request_sha256: string;
  created_at: number;
}

function parseClaim(value: unknown): SettlementClaim {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw badRequest('invalid_settlement', 'claim 必须是对象', { path: 'claim' });
  }
  const record = value as Record<string, unknown>;
  for (const field of Object.keys(record)) {
    if (!['result', 'durationSeconds', 'claimedRewards'].includes(field)) {
      throw badRequest('invalid_settlement', `claim 含未知字段 ${field}`, { path: `claim.${field}` });
    }
  }

  const result = record.result;
  if (result !== 'victory' && result !== 'defeat') {
    throw badRequest('invalid_settlement', "claim.result 只能是 'victory' 或 'defeat'", { path: 'claim.result' });
  }

  const durationSeconds = record.durationSeconds ?? 0;
  if (typeof durationSeconds !== 'number' || !Number.isInteger(durationSeconds) || durationSeconds < 0 || durationSeconds > 7 * 24 * 3600) {
    throw badRequest('invalid_settlement', 'claim.durationSeconds 必须是 0-604800 之间的整数', {
      path: 'claim.durationSeconds',
    });
  }

  const rewardsRaw = record.claimedRewards ?? {};
  if (typeof rewardsRaw !== 'object' || rewardsRaw === null || Array.isArray(rewardsRaw)) {
    throw badRequest('invalid_settlement', 'claim.claimedRewards 必须是对象', { path: 'claim.claimedRewards' });
  }
  const rewards = rewardsRaw as Record<string, unknown>;
  for (const field of Object.keys(rewards)) {
    if (!['resources', 'spells', 'characters', 'talentXp', 'researchPoints'].includes(field)) {
      throw badRequest('invalid_settlement', `claim.claimedRewards 含未知字段 ${field}`, {
        path: `claim.claimedRewards.${field}`,
      });
    }
  }

  const talentXp = rewards.talentXp ?? 0;
  const researchPoints = rewards.researchPoints ?? 0;
  for (const [name, amount] of [
    ['talentXp', talentXp],
    ['researchPoints', researchPoints],
  ] as const) {
    if (typeof amount !== 'number' || !Number.isInteger(amount) || amount < 0 || amount > PROFILE_LIMITS.maxResourceAmount) {
      throw badRequest('invalid_settlement', `claim.claimedRewards.${name} 必须是非负整数`, {
        path: `claim.claimedRewards.${name}`,
      });
    }
  }

  return {
    result,
    durationSeconds,
    claimedRewards: {
      resources: parseIdAmountMap(rewards.resources ?? {}, 'claim.claimedRewards.resources', PROFILE_LIMITS.resourceTypes, PROFILE_LIMITS.maxResourceAmount),
      spells: parseIdSet(rewards.spells ?? [], 'claim.claimedRewards.spells', PROFILE_LIMITS.unlockedSpells),
      characters: parseIdSet(rewards.characters ?? [], 'claim.claimedRewards.characters', PROFILE_LIMITS.unlockedCharacters),
      talentXp: talentXp as number,
      researchPoints: researchPoints as number,
    },
  };
}

function toRecord(row: SettlementRow): SettlementRecord {
  return {
    runId: String(row.run_id),
    status: String(row.status),
    trust: String(row.trust),
    claim: parseClaim(JSON.parse(String(row.claim_json))),
    recordedAt: Number(row.created_at),
  };
}

export interface RecordSettlementResult {
  settlement: SettlementRecord;
  /** true 表示同一 runId 的重复提交，未产生新记录。 */
  replayed: boolean;
}

/**
 * 记录一次冒险结算声明。
 *
 * 幂等约束：
 * - runId 全局唯一（主键），重复提交同一 runId 只会有一条记录；
 * - runId 相同且请求指纹相同 → replayed=true，返回原记录；
 * - runId 相同但内容不同 → 409 run_id_conflict（防止用一个 ID 反复改写结算）。
 */
export function recordSettlement(
  db: Db,
  accountId: string,
  input: { runId: unknown; claim: unknown },
  now: number = Date.now(),
): RecordSettlementResult {
  if (typeof input.runId !== 'string' || !RUN_ID_PATTERN.test(input.runId)) {
    throw badRequest('invalid_run_id', 'runId 必须是 8-80 位字母数字（允许 - 和 _）', { path: 'runId' });
  }
  const runId = input.runId;
  const claim = parseClaim(input.claim);
  const requestSha = sha256Hex(JSON.stringify({ runId, claim }));

  try {
    db.prepare(
      `INSERT INTO run_settlements (run_id, account_id, status, trust, claim_json, request_sha256, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run(runId, accountId, SETTLEMENT_STATUS, SETTLEMENT_TRUST, JSON.stringify(claim), requestSha, now);

    return {
      settlement: {
        runId,
        status: SETTLEMENT_STATUS,
        trust: SETTLEMENT_TRUST,
        claim,
        recordedAt: now,
      },
      replayed: false,
    };
  } catch (error) {
    if (!isUniqueConstraintError(error)) throw error;

    const existing = db.prepare('SELECT * FROM run_settlements WHERE run_id = ?').get(runId) as SettlementRow | undefined;
    // 同一账号 + 同一指纹：幂等重放
    if (existing && String(existing.account_id) === accountId && String(existing.request_sha256) === requestSha) {
      return { settlement: toRecord(existing), replayed: true };
    }
    // 其它情况（同 ID 不同内容 / 别人的 ID）一律拒绝，且不透露归属
    throw conflict('run_id_conflict', '该 runId 已提交过不同的结算内容', { runId });
  }
}

/** 列出本账号最近的结算记录（只读，仅自己的）。 */
export function listSettlements(db: Db, accountId: string, limit: number): SettlementRecord[] {
  const safeLimit = Number.isInteger(limit) && limit > 0 ? Math.min(limit, 100) : 20;
  const rows = db
    .prepare('SELECT * FROM run_settlements WHERE account_id = ? ORDER BY created_at DESC, run_id LIMIT ?')
    .all(accountId, safeLimit) as unknown as SettlementRow[];
  return rows.map(toRecord);
}
