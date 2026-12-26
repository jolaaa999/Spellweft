/**
 * 地点进度状态：稳定标识 + 去重 + 发现/清理/奖励领取。
 *
 * 解决的问题（Integration-0.1 要求「避免重复生成」）：
 * chunk 卸载再加载时，同一批地点会被再次遍历。如果每次都重新创建实体、重新发奖励，
 * 玩家就能靠「在他俩之间来回走」无限刷。所以运行时要有一份**以地点 id 为主键**的账本：
 * - `activated`：该地点是否已经实例化过（重复加载不再发）；
 * - `claimedRewards`：`<locationId>|<rewardKey>` 是否已领（二次领取返回 false）；
 * - `discovered / cleared`：发现状态与是否已清理（后续 UI / 任务系统用）。
 *
 * 边界说明（不要误解）：
 * - 这里只是**内存状态 + 可序列化契约**，没有接入文件存档、也没有云端存档；
 *   持久化由 save-core 后续消费 `snapshot()` / `restore()` 完成。
 * - 快照里的数组一律排序，保证「同样的进度序列化出同样的 JSON」（便于存档比对与测试）。
 */
import type { RuntimeLocation } from "./locations.ts";
import type { LocationDirectory } from "./locations.ts";

export interface LocationProgressSnapshot {
  readonly version: 1;
  /** 已实例化过的地点 id（排序）：卸载重载不会重复发 */
  readonly activated: string[];
  readonly discovered: string[];
  readonly cleared: string[];
  /** "<locationId>|<rewardKey>"（排序） */
  readonly claimedRewards: string[];
}

export interface RestoreReport {
  readonly progress: LocationProgress;
  /** 快照里存在、但当前世界没有的地点 id（例如换了种子）：会被丢弃并在这里报告 */
  readonly droppedUnknownIds: string[];
  /** 快照里重复的奖励记录（去重后数量） */
  readonly droppedDuplicates: number;
}

const EMPTY: LocationProgressSnapshot = {
  version: 1,
  activated: [],
  discovered: [],
  cleared: [],
  claimedRewards: [],
};

export class LocationProgress {
  private readonly directory: LocationDirectory;
  private readonly activated = new Set<string>();
  private readonly discovered = new Set<string>();
  private readonly cleared = new Set<string>();
  private readonly claimed = new Set<string>();
  private readonly activeChunks = new Map<string, string[]>();

  constructor(directory: LocationDirectory, snapshot: LocationProgressSnapshot = EMPTY) {
    this.directory = directory;
    for (const id of snapshot.activated) if (directory.byId(id)) this.activated.add(id);
    for (const id of snapshot.discovered) if (directory.byId(id)) this.discovered.add(id);
    for (const id of snapshot.cleared) if (directory.byId(id)) this.cleared.add(id);
    for (const key of snapshot.claimedRewards) {
      const locationId = key.split("|")[0];
      if (locationId && directory.byId(locationId)) this.claimed.add(key);
    }
  }

  /**
   * 一个 chunk 加载时调用：返回**本次首次激活**的地点。
   *
   * 幂等：同一个 chunk 反复加载/卸载只会在第一次返回地点，
   * 调用方据此创建实体/标记/内容就不会重复。
   */
  onChunkLoaded(chunkX: number, chunkZ: number): RuntimeLocation[] {
    const key = chunkX + "," + chunkZ;
    const fresh: RuntimeLocation[] = [];
    for (const location of this.directory.inChunk(chunkX, chunkZ)) {
      if (this.activated.has(location.locationId)) continue;
      this.activated.add(location.locationId);
      fresh.push(location);
    }
    // 即使本次没有新地点也要记住「这个区块被加载过」，用于 onChunkUnloaded 的对称检查
    this.activeChunks.set(key, this.directory.inChunk(chunkX, chunkZ).map((l) => l.locationId));
    return fresh;
  }

  /** 一个 chunk 卸载时调用：只做记录，**故意不清除 activated**（否则重载会重复生成） */
  onChunkUnloaded(chunkX: number, chunkZ: number): void {
    this.activeChunks.delete(chunkX + "," + chunkZ);
  }

  isActivated(locationId: string): boolean {
    return this.activated.has(locationId);
  }

  /** 发现一个地点；返回 true 表示状态真的从「未发现」变成「已发现」（用于只播一次提示） */
  discover(locationId: string): boolean {
    if (!this.directory.byId(locationId)) return false;
    if (this.discovered.has(locationId)) return false;
    this.discovered.add(locationId);
    return true;
  }

  isDiscovered(locationId: string): boolean {
    return this.discovered.has(locationId);
  }

  /** 标记地点已清理（宝箱开完 / Boss 已击杀）；同样只生效一次 */
  markCleared(locationId: string): boolean {
    if (!this.directory.byId(locationId)) return false;
    if (this.cleared.has(locationId)) return false;
    this.cleared.add(locationId);
    return true;
  }

  isCleared(locationId: string): boolean {
    return this.cleared.has(locationId);
  }

  /**
   * 领取一个地点的某项奖励。
   * 返回 false 表示「这个奖励已经领过 / 地点不存在」——调用方不得发放。
   */
  claimReward(locationId: string, rewardKey: string): boolean {
    if (!this.directory.byId(locationId)) return false;
    if (!rewardKey) return false;
    const key = locationId + "|" + rewardKey;
    if (this.claimed.has(key)) return false;
    this.claimed.add(key);
    return true;
  }

  hasClaimed(locationId: string, rewardKey: string): boolean {
    return this.claimed.has(locationId + "|" + rewardKey);
  }

  /** 某个地点已领取的奖励数（调试/测试用） */
  claimedCount(locationId: string): number {
    let count = 0;
    for (const key of this.claimed) if (key.startsWith(locationId + "|")) count += 1;
    return count;
  }

  snapshot(): LocationProgressSnapshot {
    return {
      version: 1,
      activated: [...this.activated].sort(),
      discovered: [...this.discovered].sort(),
      cleared: [...this.cleared].sort(),
      claimedRewards: [...this.claimed].sort(),
    };
  }
}

/**
 * 从快照恢复。
 *
 * 未知地点 id 一律丢弃并报告，而不是抛错：换种子/换版本后旧存档仍然要能加载，
 * 但**不能**把不认识的地点当成有效进度（那样会让「地点已清理」的判定失真）。
 */
export function restoreLocationProgress(
  directory: LocationDirectory,
  snapshot: LocationProgressSnapshot,
): RestoreReport {
  if (snapshot.version !== 1) {
    throw new Error("不支持的地点进度版本：" + String(snapshot.version));
  }
  const known = {
    activated: [...new Set(snapshot.activated)].filter((id) => directory.byId(id)),
    discovered: [...new Set(snapshot.discovered)].filter((id) => directory.byId(id)),
    cleared: [...new Set(snapshot.cleared)].filter((id) => directory.byId(id)),
    claimedRewards: [...new Set(snapshot.claimedRewards)].filter((key) => {
      const locationId = key.split("|")[0];
      return locationId ? directory.byId(locationId) !== null : false;
    }),
  };
  const droppedUnknownIds = [
    ...snapshot.activated,
    ...snapshot.discovered,
    ...snapshot.cleared,
    ...snapshot.claimedRewards.map((key) => key.split("|")[0] ?? ""),
  ].filter((id) => id !== "" && directory.byId(id) === null);
  const duplicates =
    snapshot.activated.length +
    snapshot.discovered.length +
    snapshot.cleared.length +
    snapshot.claimedRewards.length -
    (known.activated.length + known.discovered.length + known.cleared.length + known.claimedRewards.length);
  return {
    progress: new LocationProgress(directory, { version: 1, ...known }),
    droppedUnknownIds: [...new Set(droppedUnknownIds)].sort(),
    droppedDuplicates: Math.max(0, duplicates),
  };
}
