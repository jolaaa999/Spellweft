import { describe, expect, it } from "vitest";
import { ChunkScratchStore, scratchKeyOf } from "../src/chunks/scratchStore";
import { DEFAULT_DATABASE_VERSION, STORE_CHUNK_SCRATCH } from "../src/storage/idbSchema";
import { createFakeIndexedDb } from "./support/fakeIndexedDb";

/**
 * 会话暂存区的行为验证。
 * 只关心三件事：写进去能读出来、按局清理、以及「别的会话留下的孤儿」能被识别并回收。
 */
describe("会话区块暂存", () => {
  const makeRecord = (chunkX: number, chunkZ = 0) => ({
    runId: "run-a",
    layer: 0,
    chunkX,
    chunkZ,
    size: 4,
    revision: 3,
    modified: true,
    checksum: 0x1234 + chunkX,
    material: Uint16Array.from([1, 2, 3, 4]),
    damage: Uint16Array.from([0, 0, 5, 0]),
  });

  it("写入后能原样读回（含两个逐格平面）", async () => {
    const store = new ChunkScratchStore({ factory: createFakeIndexedDb({}), sessionId: "s-a" });
    await store.put(makeRecord(1));
    const record = await store.get("run-a", 0, 1, 0);
    expect(record).not.toBeNull();
    expect(record!.checksum).toBe(0x1235);
    expect(Array.from(record!.material)).toEqual([1, 2, 3, 4]);
    expect(Array.from(record!.damage)).toEqual([0, 0, 5, 0]);
    expect(record!.sessionId).toBe("s-a");
  });

  it("写入时拷贝数组：调用方之后改动不会污染暂存内容", async () => {
    const store = new ChunkScratchStore({ factory: createFakeIndexedDb({}) });
    const payload = makeRecord(2);
    await store.put(payload);
    payload.material[0] = 99;
    const record = await store.get("run-a", 0, 2, 0);
    expect(record!.material[0]).toBe(1);
  });

  it("同一坐标重复写入是覆盖，不会产生第二条记录", async () => {
    const store = new ChunkScratchStore({ factory: createFakeIndexedDb({}) });
    await store.put(makeRecord(3));
    await store.put({ ...makeRecord(3), revision: 9, checksum: 0x9999 });
    const list = await store.list("run-a");
    expect(list.length).toBe(1);
    expect(list[0]!.revision).toBe(9);
  });

  it("按局清理只影响该局，其它局与其它会话记录不受影响", async () => {
    const factory = createFakeIndexedDb({});
    const store = new ChunkScratchStore({ factory, sessionId: "s-now" });
    await store.put(makeRecord(4));
    await store.put({ ...makeRecord(4), runId: "run-b" });
    expect((await store.list("run-a")).length).toBe(1);
    expect(await store.pruneRun("run-a")).toBe(1);
    expect(await store.list("run-a")).toHaveLength(0);
    expect(await store.list("run-b")).toHaveLength(1);
  });

  it("孤儿回收：只清掉别的会话写下的记录", async () => {
    const factory = createFakeIndexedDb({});
    const previous = new ChunkScratchStore({ factory, sessionId: "s-old" });
    await previous.put(makeRecord(5));
    const current = new ChunkScratchStore({ factory, sessionId: "s-new" });
    await current.put(makeRecord(6));
    expect((await current.list("run-a")).length).toBe(2);
    expect(await current.pruneOtherSessions()).toBe(1);
    const left = await current.list("run-a");
    expect(left.length).toBe(1);
    expect(left[0]!.chunkX).toBe(6);
  });

  it("暂存占用估算按两个平面长度累加", async () => {
    const store = new ChunkScratchStore({ factory: createFakeIndexedDb({}) });
    await store.put(makeRecord(7));
    await store.put(makeRecord(8));
    const estimate = await store.estimate("run-a");
    expect(estimate.chunkCount).toBe(2);
    // 4 格 × 2 字节 × 2 平面 × 2 块
    expect(estimate.rawBytes).toBe(32);
  });

  it("表结构与版本号已登记（v3 起有 chunk-scratch）", () => {
    expect(DEFAULT_DATABASE_VERSION).toBeGreaterThanOrEqual(3);
    expect(STORE_CHUNK_SCRATCH).toBe("chunk-scratch");
    expect(scratchKeyOf("run-a", 0, 3, -2)).toBe("run-a|0:3:-2");
  });
});
