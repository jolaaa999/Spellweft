import { describe, expect, it } from "vitest";
import { plainCodec } from "../src/chunks/compression";
import { ChunkedSaveService } from "../src/chunks/service";
import { IndexedDbChunkStorage } from "../src/chunks/storageIndexedDb";
import { createSimulatedChunkProvider, SimulatedWorld } from "../src/testing/simulatedWorld";
import { createFakeIndexedDb } from "./support/fakeIndexedDb";

/**
 * 分片存储在 IndexedDB 上的行为测试（用内存 fake 模拟引擎语义）。
 *
 * 真机行为（原生写入/事务回滚/持久化）由 tests/browser 的真机套件覆盖，
 * 这里只测适配器自己的逻辑：原子发布、指针推进、孤儿回收、并发冲突。
 */

const RUN_ID = "run-idb-chunks";
const GENERATOR = "worldgen-sim-1";

function makeStorage(failOn?: (op: { store: string; type: string; key?: unknown }) => boolean): IndexedDbChunkStorage {
  return new IndexedDbChunkStorage({ factory: createFakeIndexedDb({ failOn }) });
}

function makeWorld() {
  const world = new SimulatedWorld({ radius: 1, chunkSize: 8, seed: 11 });
  for (const chunkId of world.listChunkIds().slice(0, 2)) world.edit(chunkId, { tiles: 4 });
  world.advance(30);
  return world;
}

async function saveOnce(storage: IndexedDbChunkStorage, world: SimulatedWorld) {
  const service = new ChunkedSaveService({ storage, codec: plainCodec });
  return service.save({
    runId: RUN_ID,
    simulationTick: world.tick,
    provider: createSimulatedChunkProvider(world),
    worldGeneratorVersion: GENERATOR,
  });
}

describe("IndexedDB 分片存储", () => {
  it("写入后能读回 manifest、片段与指针", async () => {
    const storage = makeStorage();
    const world = makeWorld();
    const saved = await saveOnce(storage, world);
    expect(saved.ok).toBe(true);
    if (!saved.ok) return;

    const pointer = await storage.readChunkPointer(RUN_ID);
    expect(pointer?.currentSetId).toBe(saved.manifest.chunkSetId);
    expect(pointer?.currentRevision).toBe(1);
    expect(pointer?.previousSetId).toBeNull();

    const manifest = await storage.readManifest(saved.manifest.chunkSetId);
    expect(manifest?.chunkCount).toBe(9);
    expect(manifest?.modifiedCount).toBe(2);

    const modified = saved.manifest.chunks.find((chunk) => chunk.kind === "modified");
    if (!modified) throw new Error("缺少已修改区块");
    const fragment = await storage.readFragment(saved.manifest.chunkSetId, modified.chunkId);
    expect(fragment?.checksum).toBe(modified.checksum);
    // 字节必须原样回来（结构化克隆，不能变成普通对象）
    expect(fragment?.bytes).toBeInstanceOf(Uint8Array);
    expect(fragment?.bytes.byteLength).toBe(modified.storedByteLength);
  });

  it("完整往返：从 IndexedDB 恢复出新世界的状态与原世界一致", async () => {
    const storage = makeStorage();
    const world = makeWorld();
    const saved = await saveOnce(storage, world);
    expect(saved.ok).toBe(true);

    const restoredWorld = new SimulatedWorld({ radius: 1, chunkSize: 8, seed: 11 });
    const service = new ChunkedSaveService({ storage, codec: plainCodec });
    const restored = await service.restore({
      runId: RUN_ID,
      provider: createSimulatedChunkProvider(restoredWorld),
      requireComplete: true,
      worldGeneratorVersion: GENERATOR,
    });
    expect(restored.ok).toBe(true);
    if (!restored.ok) return;
    expect(restored.complete).toBe(true);
    expect(restoredWorld.digest()).toBe(world.digest());
  });

  it("写入被引擎故障打断时整笔回滚，不发布任何东西", async () => {
    // 让写入 chunks 表的操作失败 → 事务 abort → manifest 与指针都不该存在
    const storage = makeStorage((op) => op.store === "chunks" && op.type === "put");
    const world = makeWorld();
    const saved = await saveOnce(storage, world);
    expect(saved.ok).toBe(false);
    if (saved.ok) return;
    expect(saved.code).toBe("write-failed");

    expect(await storage.readChunkPointer(RUN_ID)).toBeNull();
    const sets = await storage.listChunkPointers();
    expect(sets).toEqual([]);
  });

  it("旧 revision 提交被拒绝，已发布的数据不被覆盖", async () => {
    const storage = makeStorage();
    const world = makeWorld();
    const first = await saveOnce(storage, world);
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    const second = await saveOnce(storage, world);
    expect(second.ok).toBe(true);
    if (!second.ok) return;

    const conflict = await storage.commitChunkSet({
      manifest: first.manifest,
      fragments: [],
      pointer: {
        runId: RUN_ID,
        currentSetId: first.manifest.chunkSetId,
        previousSetId: null,
        currentRevision: 1,
        updatedAt: new Date().toISOString(),
      },
      expectedRevision: 1,
    });
    expect(conflict.ok).toBe(false);
    if (conflict.ok) return;
    expect(conflict.reason).toBe("revision-conflict");
    // 指针仍是第二次写入的结果
    expect((await storage.readChunkPointer(RUN_ID))?.currentSetId).toBe(second.manifest.chunkSetId);
  });

  it("不被任何指针引用的 set 会被回收，有效 set 不受影响", async () => {
    const storage = makeStorage();
    const world = makeWorld();
    const saved = await saveOnce(storage, world);
    expect(saved.ok).toBe(true);
    if (!saved.ok) return;

    // 直接塞一个「没有 manifest 的片段」，模拟写入中断的残骸
    const orphanKey = "run-idb-chunks#c99#chunk:9:9";
    await storage.commitChunkSet({
      manifest: { ...saved.manifest, chunkSetId: "run-idb-chunks#c99", checksum: "x" },
      fragments: [
        {
          key: orphanKey,
          chunkSetId: "run-idb-chunks#c99",
          chunkId: "chunk:9:9",
          encoding: "json",
          checksum: "deadbeef",
          bytes: new Uint8Array([1, 2, 3]),
        },
      ],
      pointer: {
        runId: RUN_ID,
        currentSetId: saved.manifest.chunkSetId,
        previousSetId: null,
        currentRevision: 1,
        updatedAt: new Date().toISOString(),
      },
      // 指针不变、revision 也不变：这一笔只写入一个「没人引用」的 set
      expectedRevision: 1,
    });

    expect(await storage.readChunkPointer(RUN_ID)).toMatchObject({ currentSetId: saved.manifest.chunkSetId });
    const pruned = await storage.pruneChunks();
    expect(pruned.sets).toBeGreaterThanOrEqual(1);
    expect(pruned.fragments).toBeGreaterThanOrEqual(1);
    expect(await storage.readFragment("run-idb-chunks#c99", "chunk:9:9")).toBeNull();
    // 有效 set 的片段还在
    const modified = saved.manifest.chunks.find((chunk) => chunk.kind === "modified");
    if (!modified) throw new Error("缺少已修改区块");
    expect(await storage.readFragment(saved.manifest.chunkSetId, modified.chunkId)).not.toBeNull();
  });

  it("deleteRunChunks 清掉该 run 的全部 set 与指针", async () => {
    const storage = makeStorage();
    const world = makeWorld();
    await saveOnce(storage, world);
    await saveOnce(storage, world);
    expect(await storage.listChunkPointers()).toHaveLength(1);

    await storage.deleteRunChunks(RUN_ID);
    expect(await storage.readChunkPointer(RUN_ID)).toBeNull();
    expect(await storage.listChunkPointers()).toEqual([]);
  });
});
