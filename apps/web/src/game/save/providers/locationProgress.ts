import { restoreLocationProgress, type LocationProgressSnapshot } from "@spellweft/world-runtime";
import type { ComponentSnapshot, RestoreContext, SnapshotContext, SnapshotProvider } from "@spellweft/save-core";
import { COMPONENT, type SaveTarget } from "../types.ts";

export interface LocationProgressPayload {
  progress: LocationProgressSnapshot;
}

export const locationProgressProviderVersion = 1;

/**
 * 特殊地点进度 provider（发现 / 清理 / 奖励去重）。
 *
 * 为什么它依赖 world.gen：账本必须绑定到**同一张地图的地点目录**上，
 * 否则「已领取奖励」会被记到另一个世界的地点 id 上（重开一局就能重复领奖）。
 */
export function createLocationProgressProvider(target: SaveTarget): SnapshotProvider<LocationProgressPayload> {
  return {
    id: COMPONENT.locations,
    version: locationProgressProviderVersion,
    required: true,
    requires: [COMPONENT.worldGen],
    capture(context: SnapshotContext): LocationProgressPayload {
      void context;
      return { progress: target.locationProgress.snapshot() };
    },

    restore(snapshot: ComponentSnapshot<LocationProgressPayload>, context: RestoreContext): void {
      const world = target.scratch.world;
      if (!world) throw new Error("恢复顺序错误：地点进度必须在 world.gen 之后恢复");
      const report = restoreLocationProgress(world.locations, snapshot.data.progress);
      if (report.droppedUnknownIds.length > 0) {
        // 地点 id 对不上说明重建出来的世界和存档不是同一张：这属于坏档，不能默默丢掉
        throw new Error(
          "存档里有 " + String(report.droppedUnknownIds.length) + " 个地点在当前世界里不存在：" +
            report.droppedUnknownIds.slice(0, 5).join(","),
        );
      }
      if (report.droppedDuplicates > 0) {
        context.warnings.push("地点进度里有 " + String(report.droppedDuplicates) + " 条重复记录，已去重");
      }
      target.scratch.locationProgress = report.progress;
    },

    validate(raw: unknown): { ok: true } | { ok: false; message: string } {
      const data = raw as LocationProgressPayload;
      if (!data || !data.progress || data.progress.version !== 1) {
        return { ok: false, message: "地点进度账本格式不正确" };
      }
      return { ok: true };
    },
  };
}
