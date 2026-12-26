import type { ComponentSnapshot, RestoreContext, SnapshotContext, SnapshotProvider } from "@spellweft/save-core";
import type { ExplorationSnapshot } from "../../explorationRuntime.ts";
import { COMPONENT, type SaveTarget } from "../types.ts";

export interface ExplorationPayload {
  exploration: ExplorationSnapshot;
}

export const explorationProviderVersion = 1;

/**
 * 探索账本 provider（World Exploration 0.1）。
 *
 * 保存本局采集、足迹、事件、追踪、祭坛选择和未完成的守卫战。
 * 「已发现的地点 / 已领取的奖励」**不在这里** —— 那份账本属于
 * LocationProgress（locations provider），两份各管一段，避免同一事实存两遍。
 *
 * 依赖 world.gen：区域 id 必须绑在同一张地图上，否则换图后
 * "这个区域已经触发过事件"会错记到另一张地图的同名区域。
 */
export function createExplorationProvider(target: SaveTarget): SnapshotProvider<ExplorationPayload> {
  return {
    id: COMPONENT.exploration,
    version: explorationProviderVersion,
    required: false,
    requires: [COMPONENT.worldGen],
    capture(context: SnapshotContext): ExplorationPayload {
      void context;
      const snapshot: ExplorationSnapshot = target.explore?.snapshot(target.combat.enemies) ?? {
        version: 2,
        harvest: { ore: 0, "mana-crystal": 0, "special-crystal": 0 },
        visitedRegions: [],
        events: {},
        tracked: null,
        choices: {},
        encounters: [],
      };
      return { exploration: snapshot };
    },
    validate(raw: unknown) {
      const data = raw as ExplorationPayload;
      // v1 是旧档（没有追踪/祭坛选择），v2 是本轮格式；两者都必须能读，
      // 否则升级后读旧档会把整份探索进度判成损坏。
      const version = data?.exploration?.version;
      if (!data || !data.exploration || (version !== 1 && version !== 2)) {
        return { ok: false, message: "探索账本格式不正确" };
      }
      return { ok: true };
    },
    /**
     * 先落到 scratch，等 GameApp 用新世界重建好账本后一次性接管。
     *
     * 直接写 target.explore 是错的：恢复链路会换掉世界与地点目录，
     * 账本随后被重建，写进旧实例的数据会被整体丢弃（本阶段实测到过）。
     */
    restore(snapshot: ComponentSnapshot<ExplorationPayload>, context: RestoreContext): void {
      void context;
      const data = snapshot.data?.exploration;
      if (!data || (data.version !== 1 && data.version !== 2)) return;
      // 当所有组件都恢复到 scratch 后，再由 service 对照同一批战斗实体与地点进度。
      target.scratch.exploration = structuredClone(data);
    },
  };
}
