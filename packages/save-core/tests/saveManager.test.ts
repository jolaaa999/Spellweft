import { describe, expect, it } from "vitest";
import { MemorySaveStorage } from "../src/storage/memory";
import { createHarness } from "./support/harness";

describe("保存与读取一致", () => {
  it("保存后读取得到同一份快照，并写回运行时", async () => {
    const harness = createHarness();
    const { manager, gate, providers } = harness;

    gate.forceAdvance(120);
    providers.combat.mutate((draft) => {
      draft.hp = 73;
      draft.enemies.push({ id: "e2", hp: 15 });
    });
    providers.spell.mutate((draft) => {
      draft.mana = 12;
    });

    const save = await manager.saveNow({ runId: "run-a" });
    expect(save.ok).toBe(true);
    if (!save.ok) return;
    expect(save.envelope.simulationTick).toBe(120);
    expect(save.envelope.revision).toBe(1);

    // 保存之后世界继续推进并被改动
    gate.forceAdvance(10);
    providers.combat.mutate((draft) => {
      draft.hp = 1;
      draft.enemies = [];
    });
    providers.spell.mutate((draft) => {
      draft.mana = 0;
    });

    const load = await manager.load("run-a");
    expect(load.ok).toBe(true);
    if (!load.ok) return;
    expect(load.fellBackToPrevious).toBe(false);
    expect(load.envelope.simulationTick).toBe(120);
    expect(providers.combat.state.hp).toBe(73);
    expect(providers.combat.state.enemies).toHaveLength(1);
    expect(providers.spell.state.mana).toBe(12);
    expect(providers.progression.restoreCount).toBe(1);
  });

  it("重复保存：revision 递增、createdAt 不变、只保留两代记录", async () => {
    const { manager, gate, storage } = createHarness();

    const first = await manager.saveNow({ runId: "run-a" });
    gate.forceAdvance(1);
    const second = await manager.saveNow({ runId: "run-a" });
    gate.forceAdvance(1);
    const third = await manager.saveNow({ runId: "run-a" });

    expect(first.ok).toBe(true);
    expect(second.ok).toBe(true);
    expect(third.ok).toBe(true);
    if (!first.ok || !second.ok || !third.ok) return;

    expect(second.envelope.revision).toBe(2);
    expect(third.envelope.revision).toBe(3);
    // 同一 run 反复保存不能刷新 createdAt
    expect(third.envelope.createdAt).toBe(first.envelope.createdAt);
    expect(third.envelope.savedAt).not.toBe(first.envelope.savedAt);

    const pointer = await storage.readPointer("run-a");
    expect(pointer?.currentRevision).toBe(3);
    expect(pointer?.currentKey).toBe("run-a#r3");
    expect(pointer?.previousKey).toBe("run-a#r2");
    // 上一代保留、更早的被清理，目录不会无限膨胀
    expect(await storage.readRecord("run-a#r2")).not.toBeNull();
    expect(await storage.readRecord("run-a#r1")).toBeNull();

    const loaded = await manager.load("run-a");
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) return;
    expect(loaded.envelope.revision).toBe(3);
  });

  it("采集失败时不产生任何记录", async () => {
    const { manager, storage } = createHarness();
    manager.unregisterProvider("world");
    manager.registerProvider({
      id: "world",
      version: 1,
      capture: () => {
        throw new Error("世界推演正在写区块");
      },
    });

    const outcome = await manager.saveNow({ runId: "run-a" });
    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.code).toBe("capture-failed");
    expect(await storage.readPointer("run-a")).toBeNull();
  });
});

describe("runId 隔离", () => {
  it("不同 run 的指针与记录互不干扰", async () => {
    const { manager, gate, providers, storage } = createHarness();

    providers.combat.mutate((draft) => {
      draft.hp = 50;
    });
    await manager.saveNow({ runId: "run-a" });
    gate.forceAdvance(5);
    providers.combat.mutate((draft) => {
      draft.hp = 90;
    });
    await manager.saveNow({ runId: "run-b" });

    const loadA = await manager.load("run-a");
    expect(loadA.ok).toBe(true);
    if (!loadA.ok) return;
    expect(loadA.envelope.runId).toBe("run-a");
    expect(loadA.envelope.simulationTick).toBe(0);
    expect(providers.combat.state.hp).toBe(50);

    const loadB = await manager.load("run-b");
    expect(loadB.ok).toBe(true);
    if (!loadB.ok) return;
    expect(loadB.envelope.simulationTick).toBe(5);
    expect(providers.combat.state.hp).toBe(90);

    // 当前冒险指向最后一次保存的 run
    expect(await manager.getActiveRunId()).toBe("run-b");
    expect((await storage.readPointer("run-a"))?.currentRevision).toBe(1);
    expect((await storage.readPointer("run-b"))?.currentRevision).toBe(1);
  });

  it("删除一个 run 不影响另一个", async () => {
    const { manager, storage } = createHarness();
    await manager.saveNow({ runId: "run-a" });
    await manager.saveNow({ runId: "run-b" });

    await manager.deleteSave("run-a");
    expect(await storage.readPointer("run-a")).toBeNull();
    expect((await manager.load("run-a")).ok).toBe(false);

    const list = await manager.listSaves();
    expect(list.map((item) => item.runId)).toEqual(["run-b"]);
    expect((await manager.load("run-b")).ok).toBe(true);
  });
});

describe("存档列表", () => {
  it("列出有效存档并标记当前冒险", async () => {
    const { manager, gate } = createHarness();
    await manager.saveNow({ runId: "run-a" });
    gate.forceAdvance(3);
    await manager.saveNow({ runId: "run-b" });

    const list = await manager.listSaves();
    expect(list).toHaveLength(2);
    const byRun = new Map(list.map((item) => [item.runId, item]));
    expect(byRun.get("run-b")?.active).toBe(true);
    expect(byRun.get("run-a")?.active).toBe(false);
    expect(byRun.get("run-b")?.valid).toBe(true);
    expect(byRun.get("run-b")?.componentIds).toEqual(["combat", "progression", "spell", "world"]);
    expect(byRun.get("run-b")?.sizeBytes).toBeGreaterThan(0);
    expect(byRun.get("run-b")?.simulationTick).toBe(3);
  });

  it("当前记录损坏时列表标记 degraded，并显示上一版本的数据", async () => {
    const { manager, gate, storage } = createHarness();
    await manager.saveNow({ runId: "run-a" });
    gate.forceAdvance(1);
    await manager.saveNow({ runId: "run-a" });

    const memory = storage as MemorySaveStorage;
    const pointer = await storage.readPointer("run-a");
    if (!pointer) throw new Error("缺少指针");
    const current = await storage.readRecord(pointer.currentKey);
    if (!current) throw new Error("缺少当前记录");
    // 模拟写入时数据被截断：payload 与 checksum 不再匹配
    await memory.putRecordDirectly({ ...current, payload: current.payload.slice(0, current.payload.length - 5) });

    const list = await manager.listSaves();
    expect(list).toHaveLength(1);
    expect(list[0]?.valid).toBe(false);
    expect(list[0]?.degraded).toBe(true);
    expect(list[0]?.revision).toBe(1); // 来自上一有效版本
  });

  it("当前冒险引用可以单独设置与清除", async () => {
    const { manager } = createHarness();
    await manager.saveNow({ runId: "run-a" });
    await manager.setActiveRun(null);
    expect(await manager.getActiveRunId()).toBeNull();
    const loaded = await manager.loadActive();
    expect(loaded.ok).toBe(false);
    if (loaded.ok) return;
    expect(loaded.report.code).toBe("not-found");
  });

  it("非法 runId 被拒绝（不会写出无法寻址的记录）", async () => {
    const { manager } = createHarness();
    const outcome = await manager.saveNow({ runId: "bad#run" });
    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.code).toBe("invalid-request");
    expect(() => manager.requestSave("bad/run")).toThrow();
  });
});
