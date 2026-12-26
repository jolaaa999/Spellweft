import { describe, expect, it, vi } from "vitest";
import { createRig, tick } from "./support";

function latch() {
  let open!: () => void;
  const wait = new Promise<void>(resolve => { open = resolve; });
  return { open, wait };
}

describe("同一存档适配器内不交叉采集和恢复", () => {
  it("读档停在区块恢复前时，后台保存只能写当前局，不能读取临时世界", async () => {
    const rig = createRig();
    const { service, target, chunkStorage, gate } = rig;
    const first = await service.saveNow("manual");
    if (!first.ok) throw new Error(first.message);
    tick(rig, 3);
    const currentTick = target.combat.run.tick;
    const reading = latch(), release = latch();
    const original = chunkStorage.readManifest.bind(chunkStorage);
    vi.spyOn(chunkStorage, "readManifest").mockImplementationOnce(async id => {
      reading.open();
      await release.wait;
      return original(id);
    });
    const loading = service.loadLatest();
    await reading.wait;
    expect(target.scratch.world).toBeDefined();
    const writing = service.saveNow("auto");
    const before = vi.spyOn(target.world, "knownChunks");
    // 让读写各自跑完本回合的微任务，检查恢复窗口内没有启动采集。
    await new Promise(resolve => setTimeout(resolve, 0));
    const overlapping = before.mock.calls.length;
    release.open();
    const [prior, saved] = await Promise.all([loading, writing]);
    expect(prior.ok).toBe(true);
    expect(saved.ok, saved.message).toBe(true);
    expect(overlapping).toBe(0);
    expect(gate.paused).toBe(false);
    const check = await service.loadRun(target.runId);
    expect(check.ok).toBe(true);
    expect(check.tick).toBe(currentTick);
    expect(check.revision).toBe(first.revision! + 1);
    expect(check.terrainVerified).toBe(true);
    expect(target.scratch.world).toBeUndefined();
  });

  it("写入和两个连续读档都获取新进度，各自返回独立对象", async () => {
    const rig = createRig();
    const { service, target } = rig;
    expect((await service.saveNow("manual")).ok).toBe(true);
    tick(rig, 4);
    const [next, one, two] = await Promise.all([
      service.saveNow("manual"), service.loadLatest(), service.loadRun(target.runId),
    ]);
    expect(next.ok).toBe(true);
    for (const report of [one, two]) {
      expect(report.ok).toBe(true);
      expect(report.revision).toBe(next.revision);
      expect(report.tick).toBe(4);
      expect(report.terrainVerified).toBe(true);
    }
    expect(one.restored?.combat).not.toBe(two.restored?.combat);
    expect(one.restored?.world).not.toBe(two.restored?.world);
  });

  it("前一笔写入失败不阻挡后续存取，旧进度保持可读", async () => {
    const rig = createRig();
    const { service, gate } = rig;
    const base = await service.saveNow("manual");
    expect(base.ok).toBe(true);
    tick(rig, 2);
    service.injectFailure("write-failed", { stage: "chunks" });
    const [failed, old, retried] = await Promise.all([
      service.saveNow("auto"), service.loadLatest(), service.saveNow("manual"),
    ]);
    expect(failed.ok).toBe(false);
    expect(old.ok).toBe(true);
    expect(old.revision).toBe(base.revision);
    expect(retried.ok).toBe(true);
    expect(gate.paused).toBe(false);
    expect((await service.loadLatest()).tick).toBe(2);
  });
});
