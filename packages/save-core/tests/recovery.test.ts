import { describe, expect, it } from "vitest";
import { createRecord, decodeRecord } from "../src/codec";
import { makeEnvelope } from "./support/envelopes";
import { createHarness, type HarnessOptions } from "./support/harness";
import { MigrationRegistry } from "../src/migration";
import { MemorySaveStorage } from "../src/storage/memory";
import { createTestProvider } from "../src/testing/testProviders";

function harnessWith(options: HarnessOptions): ReturnType<typeof createHarness> {
  return createHarness(options);
}

describe("写入中断后的恢复", () => {
  it("记录已写但指针未推进（断电）→ 旧版本仍可恢复，孤儿记录可清理", async () => {
    const harness = harnessWith({
      storageOptions: { injectFault: (input) => (input.record.revision === 2 ? "after-record" : null) },
    });
    const { manager, gate, providers, storage } = harness;

    expect((await manager.saveNow({ runId: "run-a" })).ok).toBe(true);
    gate.forceAdvance(5);
    providers.combat.mutate((draft) => {
      draft.hp = 5;
    });

    const second = await manager.saveNow({ runId: "run-a" });
    expect(second.ok).toBe(false);
    if (second.ok) return;
    expect(second.code).toBe("write-failed");

    // 指针仍然指向旧记录
    const pointer = await storage.readPointer("run-a");
    expect(pointer?.currentRevision).toBe(1);
    expect(pointer?.currentKey).toBe("run-a#r1");

    const loaded = await manager.load("run-a");
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) return;
    expect(loaded.envelope.revision).toBe(1);
    expect(providers.combat.state.hp).toBe(100);

    // 孤儿记录（写了但没被指针引用）可被回收
    const memory = storage as MemorySaveStorage;
    expect(memory.recordCount).toBe(2);
    expect(await manager.pruneOrphanRecords()).toBe(1);
    expect(memory.recordCount).toBe(1);
  });

  it("写入前断电 → 什么都没变", async () => {
    const harness = harnessWith({
      storageOptions: { injectFault: (input) => (input.record.revision === 2 ? "before-write" : null) },
    });
    const { manager, gate, storage } = harness;

    await manager.saveNow({ runId: "run-a" });
    gate.forceAdvance(1);
    const second = await manager.saveNow({ runId: "run-a" });
    expect(second.ok).toBe(false);

    const pointer = await storage.readPointer("run-a");
    expect(pointer?.currentRevision).toBe(1);
    expect(pointer?.previousKey).toBeNull();
    expect(await storage.readRecord("run-a#r2")).toBeNull();
    expect((await manager.load("run-a")).ok).toBe(true);
  });

  it("回执丢失（指针已推进）→ 新版本可恢复，上一版本仍可用作回退", async () => {
    const harness = harnessWith({
      storageOptions: { injectFault: (input) => (input.record.revision === 2 ? "after-pointer" : null) },
    });
    const { manager, gate, storage } = harness;

    await manager.saveNow({ runId: "run-a" });
    gate.forceAdvance(2);
    const second = await manager.saveNow({ runId: "run-a" });
    // 客户端认为失败（回执丢了），但服务端其实写成功了
    expect(second.ok).toBe(false);

    const pointer = await storage.readPointer("run-a");
    expect(pointer?.currentRevision).toBe(2);
    expect(pointer?.previousKey).toBe("run-a#r1");

    const loaded = await manager.load("run-a");
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) return;
    expect(loaded.envelope.revision).toBe(2);
  });
});

describe("旧版本回退", () => {
  it("当前记录损坏 → 自动回退到上一有效版本，并在报告里说明", async () => {
    const { manager, gate, storage } = createHarness();
    await manager.saveNow({ runId: "run-a" });
    gate.forceAdvance(4);
    await manager.saveNow({ runId: "run-a" });

    const memory = storage as MemorySaveStorage;
    const pointer = await storage.readPointer("run-a");
    if (!pointer) throw new Error("缺少指针");
    const current = await storage.readRecord(pointer.currentKey);
    if (!current) throw new Error("缺少当前记录");
    await memory.putRecordDirectly({ ...current, payload: current.payload.slice(0, 20) });

    const loaded = await manager.load("run-a");
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) return;
    expect(loaded.fellBackToPrevious).toBe(true);
    expect(loaded.envelope.revision).toBe(1);
    expect(loaded.warnings.some((warning) => warning.includes("回退到上一有效版本"))).toBe(true);
  });

  it("两代记录都损坏 → 报告 no-valid-record 并列出每条的失败原因", async () => {
    const { manager, gate, storage } = createHarness();
    await manager.saveNow({ runId: "run-a" });
    gate.forceAdvance(1);
    await manager.saveNow({ runId: "run-a" });

    const memory = storage as MemorySaveStorage;
    const pointer = await storage.readPointer("run-a");
    if (!pointer?.previousKey) throw new Error("缺少上一版本指针");

    for (const key of [pointer.currentKey, pointer.previousKey]) {
      const record = await storage.readRecord(key);
      if (!record) throw new Error("缺少记录 " + key);
      await memory.putRecordDirectly({ ...record, checksum: "0000000000000000" });
    }

    const loaded = await manager.load("run-a");
    expect(loaded.ok).toBe(false);
    if (loaded.ok) return;
    expect(loaded.report.code).toBe("no-valid-record");
    expect(loaded.report.attemptedKeys).toEqual([pointer.currentKey, pointer.previousKey]);
    expect(loaded.report.issues.every((issue) => issue.code === "checksum-mismatch")).toBe(true);
  });

  it("指针指向缺失记录时会尝试下一条候选", async () => {
    const { manager, storage } = createHarness();
    await manager.saveNow({ runId: "run-a" });
    const memory = storage as MemorySaveStorage;
    const pointer = await storage.readPointer("run-a");
    if (!pointer) throw new Error("缺少指针");
    // 指针指向一条根本不存在的记录（例如存储层被外部清理）
    await memory.putPointerDirectly({ ...pointer, currentKey: "run-a#r99", previousKey: pointer.currentKey });

    const loaded = await manager.load("run-a");
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) return;
    expect(loaded.fellBackToPrevious).toBe(true);
    expect(loaded.envelope.revision).toBe(1);
  });
});

describe("版本兼容与迁移", () => {
  it("内容版本不一致 → 拒绝读取，并报告具体通道", async () => {
    const base = createHarness();
    await base.manager.saveNow({ runId: "run-a" });

    const upgraded = createHarness({ storage: base.storage, versions: { gameContentVersion: "content-2" } });
    const loaded = await upgraded.manager.load("run-a");
    expect(loaded.ok).toBe(false);
    if (loaded.ok) return;
    expect(loaded.report.code).toBe("incompatible");
    expect(loaded.report.issues[0]?.code).toBe("incompatible");
    expect(loaded.report.issues[0]?.message).toContain("gameContentVersion");
  });

  it("世界推演版本不一致同样拒绝（世界不一致等于坏档）", async () => {
    const base = createHarness();
    await base.manager.saveNow({ runId: "run-a" });
    const other = createHarness({ storage: base.storage, versions: { worldSimulationVersion: "worldsim-2" } });
    const loaded = await other.manager.load("run-a");
    expect(loaded.ok).toBe(false);
    if (loaded.ok) return;
    expect(loaded.report.code).toBe("incompatible");
  });

  it("存档 schemaVersion 比客户端新时不会被静默覆盖", async () => {
    const { manager, storage } = createHarness();
    const memory = storage as MemorySaveStorage;
    const future = createRecord(makeEnvelope({ revision: 7, schemaVersion: 99 }));
    await memory.putRecordDirectly(future);
    await memory.putPointerDirectly({
      runId: "run-a",
      currentKey: future.key,
      previousKey: null,
      currentRevision: 7,
      updatedAt: "2026-02-01T00:00:00.000Z",
    });

    const outcome = await manager.saveNow({ runId: "run-a" });
    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.code).toBe("incompatible-existing");
    expect((await storage.readPointer("run-a"))?.currentRevision).toBe(7);
  });

  it("配置了迁移链后旧 schema 存档可以恢复", async () => {
    const base = createHarness();
    await base.manager.saveNow({ runId: "run-a" });

    const migrations = new MigrationRegistry();
    migrations.register({
      id: "v1-to-v2",
      fromSchemaVersion: 1,
      toSchemaVersion: 2,
      migrate: (envelope) => ({ ...envelope, schemaVersion: 2 }),
    });

    const upgraded = createHarness({ storage: base.storage, versions: { schemaVersion: 2 }, migrations });
    const loaded = await upgraded.manager.load("run-a");
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) return;
    expect(loaded.migratedFrom).toBe(1);
    expect(loaded.envelope.schemaVersion).toBe(2);
  });

  it("没有迁移路径时报告 incompatible，而不是拿旧数据硬跑", async () => {
    const base = createHarness();
    await base.manager.saveNow({ runId: "run-a" });
    const upgraded = createHarness({ storage: base.storage, versions: { schemaVersion: 2 } });
    const loaded = await upgraded.manager.load("run-a");
    expect(loaded.ok).toBe(false);
    if (loaded.ok) return;
    expect(loaded.report.code).toBe("incompatible");
    expect(loaded.report.issues.some((issue) => issue.code === "no-migration-path")).toBe(true);
  });
});

describe("恢复失败报告", () => {
  it("provider 恢复抛错时返回 restore-incomplete 与组件级问题", async () => {
    const base = createHarness();
    await base.manager.saveNow({ runId: "run-a" });

    const broken = createHarness({ storage: base.storage });
    broken.manager.unregisterProvider("combat");
    broken.manager.registerProvider(
      createTestProvider("combat", { hp: 1 }, {
        onRestore: () => {
          throw new Error("战斗实体重建失败");
        },
      }),
    );

    const loaded = await broken.manager.load("run-a");
    expect(loaded.ok).toBe(false);
    if (loaded.ok) return;
    expect(loaded.report.code).toBe("restore-incomplete");
    expect(loaded.report.componentIssues.some((issue) => issue.code === "restore-failed")).toBe(true);
  });

  it("best-effort 策略下允许带缺口恢复并记录问题", async () => {
    const base = createHarness();
    await base.manager.saveNow({ runId: "run-a" });

    const tolerant = createHarness({ storage: base.storage, restorePolicy: "best-effort" });
    tolerant.manager.unregisterProvider("combat");

    const loaded = await tolerant.manager.load("run-a");
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) return;
    expect(loaded.componentIssues.some((issue) => issue.code === "unregistered")).toBe(true);
    expect(loaded.componentIssues.every((issue) => !issue.blocking)).toBe(true);
  });
});

describe("存档记录自洽", () => {
  it("重新编码后的记录仍能被解码（保存-读取幂等）", () => {
    const envelope = makeEnvelope();
    const record = createRecord(envelope);
    const decoded = decodeRecord(record);
    expect(decoded.ok).toBe(true);
    if (!decoded.ok) return;
    expect(createRecord(decoded.envelope).checksum).toBe(record.checksum);
  });
});
