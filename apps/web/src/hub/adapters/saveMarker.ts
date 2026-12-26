/**
 * 大厅本地标记的键与 revision 守卫（A3）。
 *
 * 为什么要单独一层：存档索引（IndexedDB）是权威数据，localStorage 只是
 * 「最近一次保存」的旁证。多标签页同时保存时，后写的旧快照会把更新的标记顶掉，
 * 大厅就会退回到旧局的信息。这里把「键命名空间」与「revision 只许前进」的
 * 判定抽成纯函数，便于单测覆盖，也避免 hubStore 里散落各处手写字符串。
 */

/** 本地标记统一的命名空间前缀：所有大厅键都必须带它，避免与游戏内其它键互相覆盖 */
export const HUB_LOCAL_PREFIX = "spellweft.";

/** 大厅档案槽的 runId 前缀：hub.* 只属于大厅档案，绝不与冒险存档 run.* 混用 */
export const HUB_RUN_PREFIX = "hub.";

/** 最近一次成功保存的标记键 */
export const LAST_SAVE_KEY = HUB_LOCAL_PREFIX + "lastSave.v1";

/** 已经结算（不可继续）的 runId 名单键 */
export const SETTLED_KEY = HUB_LOCAL_PREFIX + "settled.v1";

/** 标记里持久化的字段；全部可选，兼容旧版本只写 tick/at 的数据 */
export interface SaveMarkerData {
  tick?: number;
  level?: number;
  characterId?: string;
  runId?: string;
  revision?: number;
  at?: number;
}

/** 把任意 localStorage 原始字符串解析成标记；坏数据一律当作「没有标记」，不抛异常 */
export function parseSaveMarker(raw: string | null): SaveMarkerData | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    return parsed as SaveMarkerData;
  } catch {
    return null;
  }
}

/**
 * revision 守卫：旧 revision 不得覆盖新 revision。
 *
 * - 任一侧没有 revision（旧格式数据）：允许写，保持向后兼容；
 * - 相等：允许写（同一 revision 的刷新，例如补充 tick/时间）；
 * - 只有 next < previous 时才拒绝。
 */
export function shouldAcceptMarkerWrite(
  previous: SaveMarkerData | null,
  next: SaveMarkerData,
): boolean {
  const prevRev = previous?.revision;
  const nextRev = next.revision;
  if (typeof prevRev !== "number" || typeof nextRev !== "number") return true;
  return nextRev >= prevRev;
}

/** 构造要写入的标记；runId 用「存档记录」的档案级 runId，而不是会话时间戳 runId */
export function buildSaveMarker(input: {
  tick: number;
  runId?: string | null;
  revision?: number | null;
  characterId?: string | null;
  now?: number;
}): SaveMarkerData {
  return {
    tick: input.tick,
    at: input.now ?? Date.now(),
    characterId: input.characterId ?? "",
    runId: input.runId ?? undefined,
    revision: typeof input.revision === "number" ? input.revision : undefined,
  };
}
