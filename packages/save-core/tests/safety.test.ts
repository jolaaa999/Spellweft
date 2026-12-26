import { describe, expect, it } from "vitest";
import { createRecord } from "../src/codec";
import { MemorySaveStorage } from "../src/storage/memory";
import { createHarness } from "./support/harness";
import { makeEnvelope } from "./support/envelopes";

/**
 * 本文件专门锁住「恢复/保存的安全性」：
 * 1. 正式恢复必须过全部必需组件，带缺口的世界不得被当成完整存档；
 * 2. 当前记录损坏时，保存不得踩掉最后一份有效数据；
 * 3. 保存失败一律如实上报，绝不提前报成功。
 */

describe("恢复完整性语义", () => {
  it("全部组件恢复成功时 complete=true", async () => {
    const { manager } = createHarness();
    await manager.saveNow({ runId: "run-a" });
    const loaded = await manager.load("run-a");
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) return;
    expect(loaded.applied).toBe(true);
    expect(loaded.complete).toBe(true);
    expect(loaded.unrestoredComponents).toEqual([]);
  });

  it("best-effort 带缺口恢复 ok=true 但 complete=false，并列出缺口组件", async () => {
    const base = createHarness();
    await base.manager.saveNow({ runId: "run-a" });

    const tolerant = createHarness({ storage: base.storage, restorePolicy: "best-effort" });
    // 当前构建没有战斗模块：存档里的 combat 组件无处安放
    tolerant.manager.unregisterProvider("combat");

    const loaded = await tolerant.manager.load("run-a");
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) return;
    // 允许继续跑，但必须明确「这不是完整存档」
    expect(loaded.complete).toBe(false);
    expect(loaded.unrestoredComponents).toContain("combat");
    expect(loaded.componentIssues.some((issue) => issue.code === "unregistered" && !issue.blocking)).toBe(true);
  });

  it("requireComplete 打开时（正式进游戏），带缺口恢复直接失败", async () => {
    const base = createHarness();
    await base.manager.saveNow({ runId: "run-a" });

    const tolerant = createHarness({ storage: base.storage, restorePolicy: "best-effort" });
    tolerant.manager.unregisterProvider("combat");

    const loaded = await tolerant.manager.load("run-a", { requireComplete: true });
    expect(loaded.ok).toBe(false);
    if (loaded.ok) return;
    expect(loaded.report.code).toBe("restore-incomplete");
    expect(loaded.report.message).toContain("combat");
  });

  it("存档缺少必需组件（世界/成长）时 strict 恢复直接失败", async () => {
    const harness = createHarness();
    const memory = harness.storage as MemorySaveStorage;
    // 只含 combat + spell 的存档：世界与成长快照缺失
    const record = createRecord(makeEnvelope());
    await memory.putRecordDirectly(record);
    await memory.putPointerDirectly({
      runId: "run-a",
      currentKey: record.key,
      previousKey: null,
      currentRevision: 1,
      updatedAt: "2026-01-01T00:00:00.000Z",
    });

    const loaded = await harness.manager.load("run-a");
    expect(loaded.ok).toBe(false);
    if (loaded.ok) return;
    expect(loaded.report.code).toBe("restore-incomplete");
    const blocking = loaded.report.componentIssues.filter((issue) => issue.blocking);
    expect(blocking.map((issue) => issue.providerId).sort()).toEqual(["progression", "world"]);
    // 世界与战斗都必须被覆盖到
    expect(harness.manager.requiredProviderIds).toEqual(["combat", "spell", "world", "progression"]);
  });

  it("apply=false 时不会声称已完整恢复", async () => {
    const { manager } = createHarness();
    await manager.saveNow({ runId: "run-a" });
    const loaded = await manager.load("run-a", { apply: false });
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) return;
    expect(loaded.applied).toBe(false);
    expect(loaded.complete).toBe(false);
    expect(loaded.unrestoredComponents).toEqual(["combat", "progression", "spell", "world"]);
  });
});

describe("损坏当前记录后的再保存", () => {
  it("previous 指针保留最后一份有效记录，坏记录被淘汰", async () => {
    const { manager, gate, storage } = createHarness();
    await manager.saveNow({ runId: "run-a" });
    gate.forceAdvance(1);
    await manager.saveNow({ runId: "run-a" });

    const memory = storage as MemorySaveStorage;
    const pointer = await storage.readPointer("run-a");
    if (!pointer) throw new Error("缺少指针");
    const current = await storage.readRecord(pointer.currentKey);
    if (!current) throw new Error("缺少当前记录");
    // 模拟写入时数据被截断：当前记录不可读
    await memory.putRecordDirectly({ ...current, payload: current.payload.slice(0, 15) });

    const fallback = await manager.load("run-a");
    expect(fallback.ok).toBe(true);
    if (!fallback.ok) return;
    expect(fallback.fellBackToPrevious).toBe(true);
    expect(fallback.envelope.revision).toBe(1);

    // 再保存一次：不能把最后一份有效数据踩掉
    gate.forceAdvance(1);
    const saved = await manager.saveNow({ runId: "run-a" });
    expect(saved.ok).toBe(true);

    const after = await storage.readPointer("run-a");
    expect(after?.currentKey).toBe("run-a#r3");
    expect(after?.previousKey).toBe("run-a#r1");
    expect(await storage.readRecord("run-a#r1")).not.toBeNull();
    expect(await storage.readRecord("run-a#r2")).toBeNull();
  });

  it("指针指向不存在的记录时同样保住上一有效版本", async () => {
    const { manager, storage } = createHarness();
    await manager.saveNow({ runId: "run-a" });
    const memory = storage as MemorySaveStorage;
    const pointer = await storage.readPointer("run-a");
    if (!pointer) throw new Error("缺少指针");
    await memory.putPointerDirectly({ ...pointer, currentKey: "run-a#r404", previousKey: pointer.currentKey });

    const saved = await manager.saveNow({ runId: "run-a" });
    expect(saved.ok).toBe(true);
    const after = await storage.readPointer("run-a");
    expect(after?.previousKey).toBe("run-a#r1");
    expect(await storage.readRecord("run-a#r1")).not.toBeNull();

    const loaded = await manager.load("run-a");
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) return;
    expect(loaded.complete).toBe(true);
  });
});

describe("保存成功语义", () => {
  it("序列化失败如实上报，不写指针、不改当前冒险", async () => {
    const { manager, storage } = createHarness();
    await manager.saveNow({ runId: "run-a" });
    await manager.setActiveRun(null);

    manager.unregisterProvider("world");
    manager.registerProvider({ id: "world", version: 1, capture: () => ({ seed: Number.NaN }) });

    const outcome = await manager.saveNow({ runId: "run-a" });
    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.code).toBe("serialization-failed");
    expect((await storage.readPointer("run-a"))?.currentRevision).toBe(1);
    expect(await manager.getActiveRunId()).toBeNull();
  });

  it("提交失败（断电）如实上报，当前冒险引用不变", async () => {
    const harness = createHarness({
      storageOptions: { injectFault: (input) => (input.record.revision === 2 ? "after-record" : null) },
    });
    await harness.manager.saveNow({ runId: "run-a" });
    await harness.manager.setActiveRun(null);
    harness.gate.forceAdvance(1);

    const outcome = await harness.manager.saveNow({ runId: "run-a" });
    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.code).toBe("write-failed");
    expect(await harness.manager.getActiveRunId()).toBeNull();
  });

  it("flushPendingSaves 原样返回失败，不吞错误", async () => {
    const harness = createHarness({ storageOptions: { injectFault: () => "before-write" } });
    harness.manager.requestSave("run-a", "auto");

    const outcomes = await harness.manager.flushPendingSaves();
    expect(outcomes).toHaveLength(1);
    expect(outcomes[0]?.ok).toBe(false);
    expect(harness.manager.pendingSaveCount).toBe(0);
    expect(await harness.manager.listSaves()).toEqual([]);
  });

  it("revision 冲突如实上报（不重试、不覆盖）", async () => {
    const harness = createHarness();
    await harness.manager.saveNow({ runId: "run-a" });

    // 另一个写者抢先提交了下一版
    const storage = harness.storage as MemorySaveStorage;
    const pointer = await storage.readPointer("run-a");
    if (!pointer) throw new Error("缺少指针");
    const stolen = createRecord(makeEnvelope({ revision: 2, savedAt: "2026-01-02T00:00:00.000Z" }));
    await storage.putRecordDirectly(stolen);
    await storage.putPointerDirectly({
      runId: "run-a",
      currentKey: stolen.key,
      previousKey: pointer.currentKey,
      currentRevision: 2,
      updatedAt: "2026-01-02T00:00:00.000Z",
    });

    // 让 manager 读到旧指针后提交：用注入故障模拟不了，这里直接用适配器的 CAS 语义验证
    const conflict = await storage.commitSave({
      record: createRecord(makeEnvelope({ revision: 2 })),
      pointer: { runId: "run-a", currentKey: "run-a#r2", previousKey: "run-a#r1", currentRevision: 2, updatedAt: "2026-01-02T00:00:01.000Z" },
      expectedRevision: pointer.currentRevision,
    });
    expect(conflict.ok).toBe(false);
    if (conflict.ok) return;
    expect(conflict.reason).toBe("revision-conflict");
    expect(conflict.actualRevision).toBe(2);
  });
});
