import { describe, expect, it } from "vitest";
import { SaveManager } from "../src/saveManager";
import { MemorySaveStorage } from "../src/storage/memory";
import { createTestProvider } from "../src/testing/testProviders";
import { createHarness, testVersions, TestGate } from "./support/harness";

interface CustomHarness {
  gate: TestGate;
  storage: MemorySaveStorage;
  manager: SaveManager;
  observed: { pausedAtCapture: number[]; advanceResults: boolean[] };
}

/**
 * 自定义探针 provider：在采集回调里观察「模拟是否被冻结」。
 * 这是本轮验证 Tick 边界一致性最直接的手段。
 */
function createProbeHarness(): CustomHarness {
  const gate = new TestGate();
  const storage = new MemorySaveStorage();
  const observed = { pausedAtCapture: [] as number[], advanceResults: [] as boolean[] };
  const manager = new SaveManager({
    storage,
    versions: testVersions(),
    gate,
    now: () => new Date("2026-01-01T00:00:00.000Z"),
  });
  manager.registerProvider(
    createTestProvider("combat", { hp: 100 }, {
      onCapture: () => {
        observed.pausedAtCapture.push(gate.paused);
        // 主循环在保存窗口内试图步进：必须被暂停拦住
        observed.advanceResults.push(gate.advance());
      },
    }),
  );
  return { gate, storage, manager, observed };
}

describe("Tick 边界一致性", () => {
  it("采集期间模拟被暂停，主循环步进被拦下", async () => {
    const { gate, manager, observed } = createProbeHarness();

    const outcome = await manager.saveNow({ runId: "run-a" });
    expect(outcome.ok).toBe(true);
    expect(observed.pausedAtCapture).toEqual([1]);
    expect(observed.advanceResults).toEqual([false]);
    // 采集结束必须释放暂停，否则游戏会一直卡住
    expect(gate.paused).toBe(0);
    expect(gate.pauseCount).toBe(1);
  });

  it("采集期间 Tick 被强行推进 → 放弃保存并报告 tick-advanced", async () => {
    const { gate, storage, manager } = createProbeHarness();
    manager.registerProvider(
      createTestProvider("spell", { mana: 1 }, {
        onCapture: () => {
          // 绕过暂停强行推进，模拟「有别的系统在保存窗口里改了世界」
          gate.forceAdvance(1);
        },
      }),
    );

    const outcome = await manager.saveNow({ runId: "run-a" });
    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.code).toBe("tick-advanced");
    // 拒绝写盘：一条记录都不该留下
    expect(await storage.readPointer("run-a")).toBeNull();
    expect(gate.paused).toBe(0);
  });

  it("requestSave 在同一个 Tick 内合并为一次写入", async () => {
    const { manager, gate, storage } = createHarness();

    manager.requestSave("run-a", "auto");
    manager.requestSave("run-a", "manual");
    expect(manager.pendingSaveCount).toBe(1);
    expect(manager.hasPendingSave("run-a")).toBe(true);

    const outcomes = await manager.flushPendingSaves();
    expect(outcomes).toHaveLength(1);
    expect(outcomes[0]?.ok).toBe(true);
    if (!outcomes[0]?.ok) return;
    // 合并时保留优先级更高的理由
    expect(outcomes[0].reason).toBe("manual");
    expect(manager.pendingSaveCount).toBe(0);

    const pointer = await storage.readPointer("run-a");
    expect(pointer?.currentRevision).toBe(1);

    // Tick 前进后再请求才会产生新版本
    gate.forceAdvance(1);
    manager.requestSave("run-a", "tick-boundary");
    await manager.flushPendingSaves();
    expect((await storage.readPointer("run-a"))?.currentRevision).toBe(2);
  });

  it("没有待保存请求时 flush 不产生副作用", async () => {
    const { manager, storage } = createHarness();
    expect(await manager.flushPendingSaves()).toEqual([]);
    expect(await storage.listPointers()).toEqual([]);
  });

  it("快照的 Tick 与保存时读到的 Tick 完全一致", async () => {
    const { manager, gate, providers } = createHarness();
    gate.forceAdvance(777);
    const outcome = await manager.saveNow({ runId: "run-a" });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    for (const snapshot of Object.values(outcome.envelope.components)) {
      expect(snapshot.simulationTick).toBe(777);
    }
    expect(providers.world.state.elapsedTicks).toBe(0);
  });
});
