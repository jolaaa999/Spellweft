/**
 * 大厅侧：真实探测 IndexedDB 里有没有「可继续的冒险」（ISSUE-058 / 第 42 轮 A2）。
 *
 * 为什么不能只信 localStorage 标记（spellweft.lastSave.v1）：
 * 那个标记只有 saveActiveRun() 成功后才写，而存档还可能来自别的写盘路径
 * （调试钩子、自动保存、换机器导入的档案、隐私模式写不了 localStorage）。
 * 标记缺失时大厅会把一份完好的存档报成「暂无进行中的冒险」，玩家被卡在门口
 * —— 这就是 ISSUE-20261103-019。
 *
 * 第 42 轮 A2 改动：旧实现只有 { available, info }，把所有异常（IDB 打不开、
 * listSaves 抛错、记录损坏、版本不兼容）一律 catch 成 available=false，
 * 于是「无存档」和「坏档」在大厅里长得一样 —— 这正是 ISSUE-098（大厅把坏档
 * 显示成可继续 / 或反过来把坏档误当成无档）的根因之一。现在返回结构化的
 * SaveProbeResult（六类状态），且 available 只对 valid 为 true：
 *   坏档保留原始数据、不自动删除、不新建档覆盖，只明确告知。
 *
 * 这里复用 Save Core 的 IndexedDbSaveAdapter.listPointers() / readRecord() 与
 * SaveManager.listSaves()（与游戏内读档同一条索引），只读、不加载任何组件快照，
 * 也不另建存档机制。
 */
import {
  IndexedDbSaveAdapter,
  SaveManager,
  decodeRecord,
  type SaveStorageAdapter,
  type StoredSaveRecord,
} from "@spellweft/save-core";
import { belongsToProfile, isLegacyAdventureSlot, COMPONENT } from "../../game/save/types";
import { HUB_RUN_PREFIX, SETTLED_KEY } from "./saveMarker";
export { HUB_RUN_PREFIX } from "./saveMarker";
import { SAVE_VERSIONS } from "../../game/save/version";
import {
  makeProbeResult,
  type SaveProbeResult,
  type SaveHealth,
} from "../../game/save/saveHealth";

/**
 * 大厅档案 runId 的命名空间前缀（A3）：只认「hub.」开头的指针为大厅档案，
 * 绝不把它当成冒险存档槽。与 saveAdapter.profileRunIdFor() 使用同一常量，
 * 避免两处前缀漂移导致误判。
 */

/** A3：统一命名空间判定 —— 只有 hub.* 才是大厅档案槽，绝不与冒险存档槽混用 */
export function isHubRunId(runId: string): boolean {
  return typeof runId === "string" && runId.startsWith(HUB_RUN_PREFIX);
}

/**
 * 已经结算（胜利/阵亡）的 runId 名单。
 *
 * 为什么需要它：结算后存档记录仍留在 IndexedDB 里（不删玩家数据），
 * 但这一局已经拿了收益、不可能「继续」。若不加排除，刷新后大厅会再次
 * 把结算过的局当成可继续的存档，点进去只会立刻回到结算面板（A4）。
 */
const SETTLED_LIMIT = 20;

function settledRunIds(): string[] {
  try {
    const raw = globalThis.localStorage?.getItem(SETTLED_KEY);
    if (!raw) return [];
    const list = JSON.parse(raw) as unknown;
    return Array.isArray(list) ? list.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

/** 结算收口：把该局记进「不可继续」名单（只写本地标记，不动存档记录） */
/**
 * 结算时该记哪个 runId 进 settled 名单（ISSUE-062）。
 *
 * 存档槽用 `run.<seed>`，会话 runId 是时间戳，两者对不上时名单命中不了，
 * 结算过的档刷新后仍会显示「可继续」。因此优先用存档槽真实 runId，
 * 只有拿不到（从未保存/读取失败）才退回会话 runId 兜底。
 */
export function resolveSettledRunId(
  archiveRunId: string | null | undefined,
  sessionRunId: string,
): string {
  const candidate = typeof archiveRunId === "string" ? archiveRunId.trim() : "";
  return candidate.length > 0 ? candidate : sessionRunId;
}

export function markRunSettled(runId: string): void {
  if (!runId) return;
  try {
    const list = settledRunIds().filter((id) => id !== runId);
    list.push(runId);
    globalThis.localStorage?.setItem(SETTLED_KEY, JSON.stringify(list.slice(-SETTLED_LIMIT)));
  } catch {
    // 写不了 localStorage：下一轮探测会把这一局当成可继续，恢复时再失败收口
  }
}

/** 该 runId 是否已结算（供 A4 一致性核对 / 外部只读查询） */
export function isRunSettled(runId: string): boolean {
  return !!runId && settledRunIds().includes(runId);
}

/** 版本是否兼容：schemaVersion 必须严格相等，gameContentVersion 必须一致。 */
function versionCompatible(summary: { schemaVersion: number; gameContentVersion: string }): boolean {
  return (
    summary.schemaVersion === SAVE_VERSIONS.schemaVersion &&
    summary.gameContentVersion === SAVE_VERSIONS.gameContentVersion
  );
}

/**
 * 把「指针存在但 listSaves 里没有对应条目」判定为损坏：
 * listSaves() 对 current 和 previous 都 decode 失败的记录会直接 continue 跳过，
 * 这类存档在大厅里就「凭空消失」了。这里用 listPointers 补齐这层可观测性，
 * 只做只读判定，绝不删记录。
 */
export function classifyAdventurePointers(
  pointers: { runId: string }[],
  summaries: { runId: string; valid: boolean; degraded: boolean; schemaVersion: number; gameContentVersion: string; savedAt: string; revision: number; simulationTick: number; componentIds: string[] }[],
  settled: string[],
  /** 结构解码失败、但索引元数据表明是「旧版本存档」的 runId（见 probeAdventureSave 的判定） */
  legacyVersionRuns?: ReadonlySet<string>,
): SaveProbeResult {
  const byRun = new Map(summaries.map((s) => [s.runId, s]));

  // 候选槽：非 hub. 前缀、未结算、且指针可见
  const candidates = pointers.filter(
    (p) => !isHubRunId(p.runId) && !settled.includes(p.runId),
  );
  if (candidates.length === 0) return makeProbeResult("none");

  // 最近一份（按 savedAt；损坏没有 savedAt 时排在后面）
  let latestValid: (typeof summaries)[number] | null = null;
  let sawCorrupt = false;
  let sawIncompatible = false;
  let incompatibleRunId: string | null = null;
  let corruptRunId: string | null = null;
  let corruptRevision: number | null = null;

  for (const p of candidates) {
    const s = byRun.get(p.runId);
    if (!s) {
      // 指针在、但 listSaves 完全没产出 = current 与 previous 都解不出来。
      // 这里必须先问「是不是旧版本结构」：老版本的信封字段与现在不同，
      // 结构校验必然失败，但数据本身完好，报「损坏」会让玩家以为档没了（Tester E 的复现）。
      if (legacyVersionRuns?.has(p.runId)) {
        sawIncompatible = true;
        if (!incompatibleRunId) incompatibleRunId = p.runId;
        continue;
      }
      sawCorrupt = true;
      if (!corruptRunId) corruptRunId = p.runId;
      continue;
    }
    if (s.degraded || !s.valid) {
      // current 损坏、靠 previous 兜底，仍属于「存档损坏」，不能显示成正常可继续
      sawCorrupt = true;
      if (!corruptRunId) { corruptRunId = s.runId; corruptRevision = s.revision; }
      continue;
    }
    if (!versionCompatible(s)) {
      sawIncompatible = true;
      if (!incompatibleRunId) incompatibleRunId = s.runId;
      continue;
    }
    // 必须含 worldChunks 组件才算一份可恢复的冒险存档（沿用旧口径）
    if (!s.componentIds.includes(COMPONENT.worldChunks)) continue;
    if (!latestValid || s.savedAt > latestValid.savedAt) latestValid = s;
  }

  if (latestValid) {
    return makeProbeResult("valid", {
      tick: latestValid.simulationTick,
      info: "存档 · Tick " + String(latestValid.simulationTick ?? 0),
      detail: "已找到一份可继续的冒险存档。",
      runId: latestValid.runId,
      revision: latestValid.revision,
    });
  }
  // 有候选但没有任何有效存档：坏档/版本不兼容优先于「无存档」告知
  if (sawIncompatible) {
    return makeProbeResult("version-incompatible", { runId: incompatibleRunId, revision: null });
  }
  if (sawCorrupt) {
    return makeProbeResult("corrupt", { runId: corruptRunId, revision: corruptRevision });
  }
  return makeProbeResult("none");
}

/**
 * 探测存档健康度（A2）。返回结构化状态，异常不再吞掉：
 * - IndexedDbSaveAdapter 构造 / listPointers / listSaves 抛错 → read-error
 * - 其余交给 classifyAdventurePointers 分六类
 */
/**
 * 找出「解不出来、但索引元数据说它是旧版本」的 runId（Tester E 的六态缺陷）。
 *
 * 判定顺序（不能颠倒）：
 * 1. 校验和/算法不对 → 真损坏，**不**算版本不兼容（数据被改过时版本字段也不可信）；
 * 2. 能正常解码 → 交给 summary 的常规判定；
 * 3. 结构解不出来、且记录索引里的 schemaVersion 与当前不同 → 旧版本存档，报 version-incompatible。
 */
export async function collectLegacyVersionRuns(
  storage: { readRecord(key: string): Promise<StoredSaveRecord | null> },
  pointers: { runId: string; currentKey: string; previousKey: string | null }[],
  summarized: ReadonlySet<string>,
): Promise<Set<string>> {
  const legacy = new Set<string>();
  for (const p of pointers) {
    if (summarized.has(p.runId) || isHubRunId(p.runId)) continue;
    try {
      const raw = (await storage.readRecord(p.currentKey)) ??
        (p.previousKey ? await storage.readRecord(p.previousKey) : null);
      if (!raw) continue;
      const decoded = decodeRecord(raw);
      if (decoded.ok) continue;
      const broken = decoded.issues.some(
        (issue) => issue.code === "checksum-mismatch" || issue.code === "unsupported-algorithm",
      );
      if (broken) continue;
      if (raw.schemaVersion !== SAVE_VERSIONS.schemaVersion) legacy.add(p.runId);
    } catch {
      // 读不了就保持原有「损坏」判定，不在这里吞成版本不兼容
    }
  }
  return legacy;
}

export async function probeAdventureSave(
  /** 存储注入（测试用 MemorySaveStorage 走同一条真实链路；生产不传 = IndexedDB） */
  options: { storage?: SaveStorageAdapter; profileKey?: string; closedSlots?: readonly string[]; adoptedSlots?: readonly string[] } = {},
): Promise<SaveProbeResult & { occupiedRunIds?: string[] }> {
  let owned: IndexedDbSaveAdapter | undefined;
  try {
    if (!options.storage) owned = new IndexedDbSaveAdapter();
    return await readAdventureProbe(options.storage ?? owned!, options);
  } catch {
    return makeProbeResult("read-error");
  } finally {
    // 大厅每次查档只用一次连接，传进来的适配器由调用方管理。
    await owned?.close().catch(() => {});
  }
}

async function readAdventureProbe(
  storage: SaveStorageAdapter,
  options: { profileKey?: string; closedSlots?: readonly string[]; adoptedSlots?: readonly string[] },
): Promise<SaveProbeResult & { occupiedRunIds?: string[] }> {
  const manager = new SaveManager({
    storage,
    versions: SAVE_VERSIONS,
    gate: {
      // 大厅不是模拟世界：只读索引，Tick 恒为 0，不做一致性采集
      getTick: () => 0,
      pause: () => () => {},
    },
  });

  let pointers;
  let summaries;
  try {
    pointers = await storage.listPointers();
  } catch {
    return makeProbeResult("read-error");
  }
  try {
    summaries = await manager.listSaves();
  } catch {
    // listSaves 抛错不能当成「无存档」：存储可能整体读不出来
    return makeProbeResult("read-error");
  }

  // 旧版没有所有者后缀。库内只有一个且就是当前大厅档案时才接入，歧义记录留在原处。
  const owners = pointers.filter(p => isHubRunId(p.runId));
  const single = owners.length === 1 && owners[0].runId === options.profileKey;
  const visible = pointers.filter(p =>
    belongsToProfile(p.runId, options.profileKey) || (isLegacyAdventureSlot(p.runId) && (single || options.adoptedSlots?.includes(p.runId))));
  const closed = [...new Set([...settledRunIds(), ...(options.closedSlots ?? [])])];
  // 旧版本存档：信封结构随版本变化，老记录 decode 必然失败，listSaves 会直接跳过它，
  // 只留一个指针。这类档不能报「损坏」（数据完好、只是版本旧），但也不能凭 payload 猜版本；
  // 可靠的依据是记录索引里的 schemaVersion —— 它是独立字段，解码前就能读。
  // 顺序很重要：校验和/算法都不对的记录属于真损坏，永远优先判 corrupt，不能被版本掩盖。
  const legacyVersionRuns = await collectLegacyVersionRuns(
    storage,
    visible,
    new Set(summaries.map((s) => s.runId)),
  );

  // 旧版、损坏及未选中的冒险也占用槽，开新局时不能覆盖。
  return {
    ...classifyAdventurePointers(visible, summaries, closed, legacyVersionRuns),
    occupiedRunIds: visible.map(p => p.runId).filter(id => !isHubRunId(id)),
  };
}

/** 健康度到「是否可点继续」的兼容查询，供 hubStore 老调用点使用 */
export function probeAvailable(health: SaveHealth): boolean {
  return health === "valid";
}
