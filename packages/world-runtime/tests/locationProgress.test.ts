import { describe, expect, it } from "vitest";
import { WorldRuntime, restoreLocationProgress } from "../src/index.ts";

/**
 * 地点进度账本（避免重复生成 / 重复发奖）。
 *
 * 关键场景：chunk 卸载再加载时，同一地点**不得**再次被激活，
 * 奖励也不得重复发放。这里用「同一个 runtime 上反复加载同一区块」来模拟流式层的行为。
 */

const SEED = "spellweft-poi-progress";

function firstLocationChunk(runtime: WorldRuntime): { chunkX: number; chunkZ: number; count: number } {
  for (const location of runtime.locations.all()) {
    const count = runtime.locations.inChunk(location.chunk.chunkX, location.chunk.chunkZ).length;
    return { chunkX: location.chunk.chunkX, chunkZ: location.chunk.chunkZ, count };
  }
  throw new Error("世界里没有地点");
}

describe("地点进度账本", () => {
  it("同一区块卸载再加载：地点不会被重复激活", () => {
    const runtime = new WorldRuntime({ seedInput: SEED });
    const progress = runtime.createLocationProgress();
    const target = firstLocationChunk(runtime);

    const first = progress.onChunkLoaded(target.chunkX, target.chunkZ);
    expect(first.length).toBe(target.count);
    expect(first.length).toBeGreaterThan(0);

    // 卸载再加载 5 次：一次都不该再吐地点
    for (let round = 0; round < 5; round += 1) {
      progress.onChunkUnloaded(target.chunkX, target.chunkZ);
      expect(progress.onChunkLoaded(target.chunkX, target.chunkZ)).toEqual([]);
    }

    // 没加载过的区块照常吐
    const other = runtime.locations.all().find((location) => location.chunk.chunkX !== target.chunkX || location.chunk.chunkZ !== target.chunkZ);
    expect(other).toBeDefined();
    if (!other) return;
    const emitted = progress.onChunkLoaded(other.chunk.chunkX, other.chunk.chunkZ);
    expect(emitted.some((location) => location.locationId === other.locationId)).toBe(true);
  });

  it("奖励只能领一次（重复领取返回 false）", () => {
    const runtime = new WorldRuntime({ seedInput: SEED });
    const progress = runtime.createLocationProgress();
    const location = runtime.locations.spawn();
    expect(location).not.toBeNull();
    if (!location) return;

    expect(progress.claimReward(location.locationId, "chest-1")).toBe(true);
    expect(progress.claimReward(location.locationId, "chest-1")).toBe(false);
    expect(progress.hasClaimed(location.locationId, "chest-1")).toBe(true);
    // 同一地点的另一份奖励不受影响
    expect(progress.claimReward(location.locationId, "chest-2")).toBe(true);
    expect(progress.claimedCount(location.locationId)).toBe(2);
    // 不存在的地点 / 空奖励键一律拒绝
    expect(progress.claimReward("loc.spawn.region-99.9", "chest-1")).toBe(false);
    expect(progress.claimReward(location.locationId, "")).toBe(false);
  });

  it("发现与清理是幂等的（只播一次提示）", () => {
    const runtime = new WorldRuntime({ seedInput: SEED });
    const progress = runtime.createLocationProgress();
    const location = runtime.locations.bossLair();
    expect(location).not.toBeNull();
    if (!location) return;
    expect(progress.discover(location.locationId)).toBe(true);
    expect(progress.discover(location.locationId)).toBe(false);
    expect(progress.isDiscovered(location.locationId)).toBe(true);
    expect(progress.markCleared(location.locationId)).toBe(true);
    expect(progress.markCleared(location.locationId)).toBe(false);
    expect(progress.isCleared(location.locationId)).toBe(true);
  });

  it("快照可序列化且顺序稳定（同进度 → 同 JSON）", () => {
    const runtime = new WorldRuntime({ seedInput: SEED });
    const progress = runtime.createLocationProgress();
    const ids = runtime.locations.all().slice(0, 5).map((location) => location.locationId);
    for (const id of [...ids].reverse()) {
      progress.discover(id);
      progress.claimReward(id, "loot");
    }
    const snapshot = progress.snapshot();
    expect(snapshot.discovered).toEqual([...ids].sort());
    expect(snapshot.claimedRewards).toEqual(ids.map((id) => id + "|loot").sort());
    // JSON 往返后仍然一致（存档契约必须是无损的）
    const roundTrip = JSON.parse(JSON.stringify(snapshot));
    expect(restoreLocationProgress(runtime.locations, roundTrip).progress.snapshot()).toEqual(snapshot);
  });

  it("恢复时丢弃不属于当前世界的地点 id，并报告数量", () => {
    const runtime = new WorldRuntime({ seedInput: SEED });
    const progress = runtime.createLocationProgress();
    const real = runtime.locations.spawn();
    expect(real).not.toBeNull();
    if (!real) return;
    progress.discover(real.locationId);
    progress.claimReward(real.locationId, "loot");

    const snapshot = progress.snapshot();
    const polluted = {
      ...snapshot,
      discovered: [...snapshot.discovered, "loc.spawn.region-99.9"],
      claimedRewards: [...snapshot.claimedRewards, "loc.arcane_ruin.region-99.9|loot"],
    };
    const report = restoreLocationProgress(runtime.locations, polluted);
    expect(report.droppedUnknownIds).toEqual(["loc.arcane_ruin.region-99.9", "loc.spawn.region-99.9"]);
    expect(report.progress.snapshot()).toEqual(snapshot);
    // 版本不符必须报错，不允许静默按老格式读
    expect(() => restoreLocationProgress(runtime.locations, { ...snapshot, version: 9 as never })).toThrow(/版本/);
  });

  it("同种子重建世界后，进度快照可以直接接着用（地点 id 稳定）", () => {
    const a = new WorldRuntime({ seedInput: SEED });
    const progressA = a.createLocationProgress();
    const target = a.locations.all()[3]!;
    progressA.onChunkLoaded(target.chunk.chunkX, target.chunk.chunkZ);
    progressA.claimReward(target.locationId, "reward");

    const b = new WorldRuntime({ seedInput: SEED });
    const restored = restoreLocationProgress(b.locations, progressA.snapshot());
    expect(restored.droppedUnknownIds).toEqual([]);
    expect(restored.droppedDuplicates).toBe(0);
    // 重建后同一地点不会再被激活、奖励也领不到第二次
    const reemitted = restored.progress.onChunkLoaded(target.chunk.chunkX, target.chunk.chunkZ);
    expect(reemitted.some((location) => location.locationId === target.locationId)).toBe(false);
    expect(restored.progress.claimReward(target.locationId, "reward")).toBe(false);
  });
});
