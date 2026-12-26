import { describe, expect, it } from "vitest";
import { createRecord } from "../src/codec";
import { IndexedDbSaveAdapter, STORE_RECORDS } from "../src/storage/indexedDb";
import { createHarness } from "./support/harness";
import { createFakeIndexedDb } from "./support/fakeIndexedDb";
import { makeEnvelope } from "./support/envelopes";

function createAdapter(failOn?: (op: { store: string; type: string; key?: unknown }) => boolean): IndexedDbSaveAdapter {
  return new IndexedDbSaveAdapter({ factory: createFakeIndexedDb({ failOn }) });
}

describe("IndexedDB 读写", () => {
  it("存档写入后可以完整读出（记录 + 指针 + 当前冒险）", async () => {
    const adapter = createAdapter();
    const harness = createHarness({ storage: adapter });
    const { manager, gate, providers } = harness;

    gate.forceAdvance(64);
    providers.combat.mutate((draft) => {
      draft.hp = 42;
    });
    const save = await manager.saveNow({ runId: "run-a" });
    expect(save.ok).toBe(true);

    const pointer = await adapter.readPointer("run-a");
    expect(pointer?.currentKey).toBe("run-a#r1");
    expect(pointer?.previousKey).toBeNull();
    expect(await adapter.readActiveRunId()).toBe("run-a");

    const loaded = await manager.load("run-a");
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) return;
    expect(loaded.envelope.simulationTick).toBe(64);
    expect(providers.combat.state.hp).toBe(42);
  });

  it("重复保存保留上一有效版本", async () => {
    const adapter = createAdapter();
    const { manager, gate } = createHarness({ storage: adapter });

    await manager.saveNow({ runId: "run-a" });
    gate.forceAdvance(1);
    await manager.saveNow({ runId: "run-a" });

    const pointer = await adapter.readPointer("run-a");
    expect(pointer?.currentRevision).toBe(2);
    expect(pointer?.previousKey).toBe("run-a#r1");
    expect(await adapter.readRecord("run-a#r1")).not.toBeNull();
    expect(await adapter.readRecord("run-a#r2")).not.toBeNull();
  });

  it("删除 run 会清理记录、指针与当前冒险引用", async () => {
    const adapter = createAdapter();
    const { manager } = createHarness({ storage: adapter });
    await manager.saveNow({ runId: "run-a" });

    await manager.deleteSave("run-a");
    expect(await adapter.readPointer("run-a")).toBeNull();
    expect(await adapter.readRecord("run-a#r1")).toBeNull();
    expect(await adapter.readActiveRunId()).toBeNull();
    expect(await manager.listSaves()).toEqual([]);
  });

  it("pruneRecords 清理未被指针引用的孤儿记录", async () => {
    const adapter = createAdapter();
    const { manager, gate } = createHarness({ storage: adapter });
    await manager.saveNow({ runId: "run-a" });
    gate.forceAdvance(1);
    await manager.saveNow({ runId: "run-a" });

    const pointer = await adapter.readPointer("run-a");
    if (!pointer) throw new Error("缺少指针");
    // 直接写一条不被指针引用的记录，模拟上一次写中断留下的残骸
    const orphan = createRecord(makeEnvelope({ revision: 99, savedAt: "2026-01-02T00:00:00.000Z" }));
    await adapter.commitSave({ record: orphan, pointer, expectedRevision: pointer.currentRevision });
    expect(await adapter.readRecord(orphan.key)).not.toBeNull();

    expect(await adapter.pruneRecords()).toBe(1);
    expect(await adapter.readRecord(orphan.key)).toBeNull();
    expect(await adapter.readRecord(pointer.currentKey)).not.toBeNull();
  });
});

describe("IndexedDB 原子性与并发", () => {
  it("记录写入失败 → 整笔事务回滚，指针不变，旧版本仍可恢复", async () => {
    let failWrites = false;
    const adapter = createAdapter((op) => failWrites && op.store === STORE_RECORDS && op.type === "put");
    const harness = createHarness({ storage: adapter });
    const { manager, gate } = harness;

    expect((await manager.saveNow({ runId: "run-a" })).ok).toBe(true);
    failWrites = true;
    gate.forceAdvance(1);

    const second = await manager.saveNow({ runId: "run-a" });
    expect(second.ok).toBe(false);
    if (second.ok) return;
    expect(second.code).toBe("write-failed");

    const pointer = await adapter.readPointer("run-a");
    expect(pointer?.currentRevision).toBe(1);
    expect(await adapter.readRecord("run-a#r2")).toBeNull();
    expect((await manager.load("run-a")).ok).toBe(true);
  });

  it("指针写入失败 → 新记录同样不落盘（同一事务）", async () => {
    let failWrites = false;
    const adapter = createAdapter((op) => failWrites && op.store === "pointers" && op.type === "put");
    const { manager, gate } = createHarness({ storage: adapter });

    await manager.saveNow({ runId: "run-a" });
    failWrites = true;
    gate.forceAdvance(1);
    expect((await manager.saveNow({ runId: "run-a" })).ok).toBe(false);

    expect((await adapter.readPointer("run-a"))?.currentRevision).toBe(1);
    expect(await adapter.readRecord("run-a#r2")).toBeNull();
  });

  it("revision 冲突：两个写者基于同一旧版本提交，只有一个成功", async () => {
    const adapter = createAdapter();
    const { manager } = createHarness({ storage: adapter });
    await manager.saveNow({ runId: "run-a" });

    const base = await adapter.readPointer("run-a");
    if (!base) throw new Error("缺少指针");

    const writerA = createRecord(makeEnvelope({ revision: 2, savedAt: "2026-01-02T00:00:00.000Z" }));
    const first = await adapter.commitSave({
      record: writerA,
      pointer: { runId: "run-a", currentKey: writerA.key, previousKey: base.currentKey, currentRevision: 2, updatedAt: "2026-01-02T00:00:00.000Z" },
      expectedRevision: base.currentRevision,
    });
    expect(first.ok).toBe(true);

    // 另一个标签页仍然以为当前是 revision 1
    const writerB = createRecord(makeEnvelope({ revision: 2, savedAt: "2026-01-02T00:00:01.000Z" }));
    const second = await adapter.commitSave({
      record: writerB,
      pointer: { runId: "run-a", currentKey: writerB.key, previousKey: base.currentKey, currentRevision: 2, updatedAt: "2026-01-02T00:00:01.000Z" },
      expectedRevision: base.currentRevision,
    });
    expect(second.ok).toBe(false);
    if (second.ok) return;
    expect(second.reason).toBe("revision-conflict");
    expect(second.actualRevision).toBe(2);

    // 冲突必须让整笔事务回滚：B 的内容没有覆盖 A 的记录
    const stored = await adapter.readRecord(writerA.key);
    expect(stored?.payload).toBe(writerA.payload);
  });

  it("另开一个连接读到的是已提交数据（跨连接可见）", async () => {
    const factory = createFakeIndexedDb();
    const writeAdapter = new IndexedDbSaveAdapter({ factory });
    const readAdapter = new IndexedDbSaveAdapter({ factory });
    const { manager } = createHarness({ storage: writeAdapter });

    await manager.saveNow({ runId: "run-a" });
    expect(await readAdapter.readActiveRunId()).toBe("run-a");
    expect((await readAdapter.readPointer("run-a"))?.currentRevision).toBe(1);
  });
});
