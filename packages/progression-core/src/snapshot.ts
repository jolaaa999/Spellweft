/**
 * 长期存档快照：给 Save Core 用的纯数据形状 + 恢复/迁移入口。
 *
 * v2 与 v1 的区别（本轮）：
 * - 顶层从 profile/run 改成 meta/run，meta 直接就是 MetaProgressionState（局外状态原样落盘）；
 * - run 里多了预算、事件账本、起始法术的完整抽样结果——断线续玩后"同一事件不重复触发"
 *   "预算不会被读档重置"这两条才成立；
 * - 增加 restoreProgressionSnapshot：负责校验、迁移与补齐，读档方不需要了解历史版本。
 *
 * 成长系统自己不读写文件，只保证「状态 → JSON → 状态」可逆且可迁移。
 */

import type { RunProgressionState, MetaProgressionState } from "./run";
import { createEventLedger } from "./events";
import { createEffectBudgetState } from "./budget";
import { createInventory } from "./inventory";
import { normalizeSettlementState } from "./settlement";

/** 快照版本：结构变更时递增，读取方据此拒绝或迁移旧档 */
export const PROGRESSION_SNAPSHOT_VERSION = 2;

export interface ProgressionSnapshot {
  version: number;
  /** 局外状态（必须持久化） */
  meta: MetaProgressionState;
  /** 局内状态（可选持久化：断线续玩用，正常结束即丢弃） */
  run?: RunProgressionState;
}

export function createProgressionSnapshot(
  meta: MetaProgressionState,
  run?: RunProgressionState,
): ProgressionSnapshot {
  return {
    version: PROGRESSION_SNAPSHOT_VERSION,
    // 深拷贝一层：快照是"某一刻的照片"，不能和运行中的对象共享引用
    meta: deepClone(meta),
    ...(run === undefined ? {} : { run: deepClone(run) }),
  };
}

/** 只依赖 JSON 语义的深拷贝：本包所有状态都保证是纯 JSON */
function deepClone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

export type SnapshotValidation = { ok: true } | { ok: false; reason: string };

/**
 * 粗校验：只保证"读出来能用"，不校验业务不变量。
 * 业务层（技能点是否超额等）应在载入后单独校验，
 * 否则一次存档污染就会让整个档无法读取，玩家损失更大。
 */
export function validateProgressionSnapshot(value: unknown): SnapshotValidation {
  if (typeof value !== "object" || value === null) return { ok: false, reason: "not-an-object" };
  const snapshot = value as Record<string, unknown>;
  // v1 把 version 放在 profile 里，v2 提到顶层；两种都要认，否则旧档永远读不进来
  const profileVersion = (snapshot.profile as { version?: unknown } | undefined)?.version;
  const version = snapshot.version ?? profileVersion;
  if (typeof version !== "number") return { ok: false, reason: "missing-version" };
  if (version < 1 || version > PROGRESSION_SNAPSHOT_VERSION) return { ok: false, reason: "unsupported-version" };

  const meta = (snapshot.meta ?? (snapshot.profile as unknown)) as Record<string, unknown> | undefined;
  if (meta === undefined || meta === null) return { ok: false, reason: "missing-meta" };
  for (const field of ["talents", "characters", "library", "stash", "resources"]) {
    if (meta[field] === undefined) return { ok: false, reason: "missing-" + field };
  }

  const run = snapshot.run as Record<string, unknown> | undefined;
  if (run !== undefined) {
    if (typeof run.runId !== "string") return { ok: false, reason: "missing-run-id" };
    for (const field of ["relics", "backpack", "startingSpells"]) {
      if (run[field] === undefined) return { ok: false, reason: "missing-run-" + field };
    }
  }
  return { ok: true };
}

/** 更细的诊断：读档失败时给玩家/开发者看的具体原因清单 */
export function inspectProgressionSnapshot(value: unknown): string[] {
  const issues: string[] = [];
  const validation = validateProgressionSnapshot(value);
  if (!validation.ok) issues.push(validation.reason);
  if (typeof value !== "object" || value === null) return issues;

  const snapshot = value as Record<string, unknown>;
  const run = snapshot.run as Record<string, unknown> | undefined;
  if (run !== undefined) {
    const spells = run.startingSpells as { spellIds?: unknown; count?: unknown } | undefined;
    if (spells !== undefined && Array.isArray(spells.spellIds) && typeof spells.count === "number") {
      if (spells.spellIds.length !== spells.count) issues.push("run-starting-spells-count-mismatch");
    }
    const budget = run.budget as { config?: unknown } | undefined;
    if (budget === undefined) issues.push("run-budget-missing");
    else if (budget.config === undefined) issues.push("run-budget-missing-config");
    const events = run.events as { seen?: unknown } | undefined;
    if (events === undefined) issues.push("run-events-missing-ledger");
    else if (!Array.isArray(events.seen)) issues.push("run-events-missing-ledger");
  }
  return issues;
}

export type RestoreResult =
  | { ok: true; snapshot: ProgressionSnapshot; migrated: boolean }
  | { ok: false; reason: string; issues: string[] };

/**
 * 恢复存档：校验 → 迁移 → 补齐。
 * migrated=true 表示这份数据不是当前版本，被就地升级过；
 * 上层可以据此决定是否立刻回写一次磁盘。
 */
export function restoreProgressionSnapshot(value: unknown): RestoreResult {
  const validation = validateProgressionSnapshot(value);
  if (!validation.ok) {
    return { ok: false, reason: validation.reason, issues: inspectProgressionSnapshot(value) };
  }

  const snapshot = value as Record<string, unknown>;
  const version = snapshot.version as number;
  if (version === PROGRESSION_SNAPSHOT_VERSION) {
    return { ok: true, snapshot: value as ProgressionSnapshot, migrated: false };
  }
  return { ok: true, snapshot: migrateToCurrent(value), migrated: true };
}

/**
 * 把任意受支持的旧版本升级到当前版本。
 * v1 → v2：profile → meta；run 里的起始法术从 string[] 升级成完整的抽样结果，
 * 并补上预算与事件账本（老档没有这两块，等于"从这一刻开始记账"）。
 */
function migrateToCurrent(value: unknown): ProgressionSnapshot {
  const snapshot = value as Record<string, unknown>;
  const legacyMeta = (snapshot.meta ?? snapshot.profile) as Record<string, unknown>;
  const meta: MetaProgressionState = {
    talents: legacyMeta.talents as MetaProgressionState["talents"],
    characters: (legacyMeta.characters ?? {}) as MetaProgressionState["characters"],
    library: legacyMeta.library as MetaProgressionState["library"],
    stash: (legacyMeta.stash ?? createInventory(12)) as MetaProgressionState["stash"],
    resources: normalizeSettlementState(legacyMeta.resources as never),
  };

  const legacyRun = snapshot.run as Record<string, unknown> | undefined;
  if (legacyRun === undefined) return { version: PROGRESSION_SNAPSHOT_VERSION, meta };

  const legacySpells = legacyRun.startingSpells;
  const spellIds = Array.isArray(legacySpells)
    ? (legacySpells as string[])
    : ((legacySpells as { spellIds?: string[] } | undefined)?.spellIds ?? []);
  const seed = (legacyRun.seed ?? legacyRun.startingSpellSeed ?? 0) as number | string;

  const run: RunProgressionState = {
    runId: String(legacyRun.runId ?? ""),
    seed,
    startedAt: Number(legacyRun.startedAt ?? 0),
    relics: (legacyRun.relics ?? { runId: String(legacyRun.runId ?? ""), entries: [] }) as RunProgressionState["relics"],
    backpack: (legacyRun.backpack ?? createInventory(8)) as RunProgressionState["backpack"],
    startingSpells: {
      seed,
      count: spellIds.length,
      spellIds,
      // 老档没有记录哪些是可施放的：留空，由载入方用 validateStartingSpells 重新判定
      castableIds: [],
      guaranteedCastableId: spellIds[0] ?? "",
    },
    budget: createEffectBudgetState(),
    events: createEventLedger(),
    finished: Boolean(legacyRun.finished ?? false),
  };
  return { version: PROGRESSION_SNAPSHOT_VERSION, meta, run };
}
