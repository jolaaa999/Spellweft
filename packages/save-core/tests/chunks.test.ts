import { describe, expect, it } from "vitest";
import { plainCodec } from "../src/chunks/compression";
import { chunkSetIdOf, worldChunkId } from "../src/chunks/ids";
import { ChunkedSaveService } from "../src/chunks/service";
import { MemoryChunkStorage } from "../src/chunks/storageMemory";
import type { ChunkContext, ChunkInfo, ChunkedSnapshotProvider } from "../src/chunks/provider";
import { SimulatedWorld, createSimulatedChunkProvider } from "../src/testing/simulatedWorld";

/**
 * 分片快照的核心语义测试（内存存储）。
 *
 * 这里不测压缩率（见 chunks.bench.test.ts），只测「正确性」：
 * 分成什么、存了什么、失败时有没有污染旧快照、恢复后状态是否一致。
 */

const RUN_ID = "run-chunks";
const GENERATOR = "worldgen-sim-1";

function makeClock(): () => Date {
  let tick = 0;
  return () => new Date(Date.UTC(2026, 9, 28, 12, 0, 0) + (tick += 1) * 1000);
}

interface Setup {
  world: SimulatedWorld;
  storage: MemoryChunkStorage;
  service: ChunkedSaveService;
  provider: ChunkedSnapshotProvider;
}

function makeSetup(
  options: {
    radius?: number;
    chunkSize?: number;
    seed?: number;
    storageOptions?: ConstructorParameters<typeof MemoryChunkStorage>[0];
    /** 复用同一个存储：恢复测试必须读同一份落盘数据，但换一个干净的运行时 */
    storage?: MemoryChunkStorage;
  } = {},
): Setup {
  const world = new SimulatedWorld({
    radius: options.radius ?? 2,
    chunkSize: options.chunkSize ?? 8,
    seed: options.seed ?? 7,
  });
  const storage = options.storage ?? new MemoryChunkStorage(options.storageOptions ?? {});
  const service = new ChunkedSaveService({ storage, codec: plainCodec, now: makeClock() });
  const provider = createSimulatedChunkProvider(world);
  return { world, storage, service, provider };
}

/** 改前 n 个区块，并把世界时间往前推 */
function editFirstChunks(world: SimulatedWorld, count: number): string[] {
  const ids = world.listChunkIds().slice(0, count);
  for (const chunkId of ids) world.edit(chunkId, { tiles: 6 });
  world.advance(120);
  return ids;
}

async function save(setup: Setup, runId = RUN_ID) {
  return setup.service.save({
    runId,
    simulationTick: setup.world.tick,
    provider: setup.provider,
    worldGeneratorVersion: GENERATOR,
  });
}

describe("分片写入：区分可重生成与必须保存的区块", () => {
  it("只把已修改区块落盘，未修改区块只登记元信息", async () => {
    const setup = makeSetup();
    const edited = editFirstChunks(setup.world, 3);
    const outcome = await save(setup);
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;

    expect(outcome.manifest.chunkCount).toBe(25);
    expect(outcome.manifest.modifiedCount).toBe(3);
    expect(outcome.manifest.pristineCount).toBe(22);
    expect(outcome.stats.fragmentCount).toBe(3);
    // 未修改区块一个字节都不落盘
    expect(setup.storage.fragmentCount).toBe(3);

    const modifiedIds = outcome.manifest.chunks.filter((chunk) => chunk.kind === "modified").map((chunk) => chunk.chunkId);
    expect(modifiedIds.sort()).toEqual(edited.sort());
    const pristine = outcome.manifest.chunks.filter((chunk) => chunk.kind === "pristine");
    expect(pristine.every((chunk) => chunk.storedByteLength === 0 && chunk.checksum === "")).toBe(true);
  });

  it("区块 id 与枚举顺序无关：打乱枚举顺序不改变 manifest checksum", async () => {
    const setup = makeSetup();
    editFirstChunks(setup.world, 2);
    const forward = await save(setup);
    expect(forward.ok).toBe(true);
    if (!forward.ok) return;

    // 同一份世界、同一份数据，但枚举顺序反过来
    const reversedSetup = makeSetup();
    editFirstChunks(reversedSetup.world, 2);
    const reversedProvider: ChunkedSnapshotProvider = {
      ...reversedSetup.provider,
      enumerateChunks(context: ChunkContext) {
        return Promise.resolve(reversedSetup.provider.enumerateChunks(context)).then((chunks) => [...chunks].reverse());
      },
    };
    const reversed = await reversedSetup.service.save({
      runId: RUN_ID,
      simulationTick: reversedSetup.world.tick,
      provider: reversedProvider,
      worldGeneratorVersion: GENERATOR,
    });
    expect(reversed.ok).toBe(true);
    if (!reversed.ok) return;

    expect(reversed.manifest.checksum).toBe(forward.manifest.checksum);
    expect(reversed.manifest.chunks.map((chunk) => chunk.chunkId)).toEqual(
      forward.manifest.chunks.map((chunk) => chunk.chunkId),
    );
  });
});

describe("恢复：状态一致性", () => {
  it("恢复到全新世界后，digest 与原世界完全一致", async () => {
    const setup = makeSetup();
    const edited = editFirstChunks(setup.world, 3);
    const outcome = await save(setup);
    expect(outcome.ok).toBe(true);

    // 新世界：同样的种子，但运行时是干净的（区块全部未修改）
    const fresh = makeSetup({ storage: setup.storage });
    expect(fresh.world.digest()).not.toBe(setup.world.digest());

    const restored = await fresh.service.restore({
      runId: RUN_ID,
      provider: fresh.provider,
      requireComplete: true,
      worldGeneratorVersion: GENERATOR,
    });
    expect(restored.ok).toBe(true);
    if (!restored.ok) return;
    expect(restored.complete).toBe(true);
    expect(restored.restoredChunks).toBe(3);
    expect(restored.regeneratedChunks).toBe(22);
    expect(fresh.world.digest()).toBe(setup.world.digest());
    for (const chunkId of edited) expect(fresh.world.isModified(chunkId)).toBe(true);
    // 未修改区块必须回到「种子生成」的原始内容
    expect(fresh.world.isModified(worldChunkId(1, 1))).toBe(false);
  });

  it("连续保存只保留当前与上一份，上一份仍可完整恢复", async () => {
    const setup = makeSetup();
    editFirstChunks(setup.world, 1);
    const first = await save(setup);
    editFirstChunks(setup.world, 2);
    const second = await save(setup);
    editFirstChunks(setup.world, 3);
    const third = await save(setup);
    expect(first.ok && second.ok && third.ok).toBe(true);
    if (!first.ok || !second.ok || !third.ok) return;

    // 当前 + 上一份，更早的被淘汰
    expect(setup.storage.setCount).toBe(2);
    const pointer = await setup.storage.readChunkPointer(RUN_ID);
    expect(pointer?.currentSetId).toBe(third.manifest.chunkSetId);
    expect(pointer?.previousSetId).toBe(second.manifest.chunkSetId);
    expect(await setup.storage.readManifest(first.manifest.chunkSetId)).toBeNull();

    // 明确按上一份恢复
    const fresh = makeSetup({ storage: setup.storage });
    const restored = await fresh.service.restore({
      runId: RUN_ID,
      provider: fresh.provider,
      chunkSetId: second.manifest.chunkSetId,
      requireComplete: true,
      worldGeneratorVersion: GENERATOR,
    });
    expect(restored.ok).toBe(true);
    if (!restored.ok) return;
    expect(restored.manifest.revision).toBe(2);
  });

  it("恢复后状态不一致会被发现（state-mismatch）", async () => {
    const setup = makeSetup();
    editFirstChunks(setup.world, 2);
    const outcome = await save(setup);
    expect(outcome.ok).toBe(true);

    // 一个「实现有 bug」的 provider：区块写回时篡改了数据
    const fresh = makeSetup({ storage: setup.storage });
    const buggy: ChunkedSnapshotProvider = {
      ...fresh.provider,
      restoreChunk(chunkId: string, data: unknown, context: ChunkContext) {
        const copy = data as { heightmap: number[] };
        copy.heightmap[0] = (copy.heightmap[0] ?? 0) + 1;
        return fresh.provider.restoreChunk(chunkId, copy, context);
      },
    };
    const restored = await fresh.service.restore({
      runId: RUN_ID,
      provider: buggy,
      requireComplete: true,
      worldGeneratorVersion: GENERATOR,
    });
    expect(restored.ok).toBe(false);
    if (restored.ok) return;
    expect(restored.report.code).toBe("state-mismatch");
    expect(restored.report.issues.some((issue) => issue.code === "state-mismatch" && issue.blocking)).toBe(true);
  });
});

describe("失败语义：空间不足、中断、并发", () => {
  it("存储空间不足必须明确失败，且旧快照完好可用", async () => {
    const setup = makeSetup({ storageOptions: { quotaBytes: 4096 } });
    editFirstChunks(setup.world, 1);
    const first = await save(setup);
    expect(first.ok).toBe(true);

    const usageBefore = setup.storage.usageBytes();
    const setCountBefore = setup.storage.setCount;

    // 用 baselineUsage 模拟「空间已经被别的数据占到只剩 10 字节」
    const full = new MemoryChunkStorage({ quotaBytes: usageBefore + 10, baselineUsageBytes: usageBefore });
    // 复制落盘状态：重新保存一份到新存储
    editFirstChunks(setup.world, 3);
    const crowdedService = new ChunkedSaveService({ storage: full, codec: plainCodec, now: makeClock() });
    const crowded = await crowdedService.save({
      runId: RUN_ID,
      simulationTick: setup.world.tick,
      provider: setup.provider,
      worldGeneratorVersion: GENERATOR,
    });
    expect(crowded.ok).toBe(false);
    if (crowded.ok) return;
    expect(crowded.code).toBe("quota-exceeded");
    // 空间不足时一个字节都不写，也不发布
    expect(full.fragmentCount).toBe(0);
    expect(full.setCount).toBe(0);
    expect(await full.readChunkPointer(RUN_ID)).toBeNull();

    // 原存储里的旧快照仍然可恢复
    expect(setup.storage.setCount).toBe(setCountBefore);
    const fresh = makeSetup({ storage: setup.storage });
    const restored = await fresh.service.restore({
      runId: RUN_ID,
      provider: fresh.provider,
      requireComplete: true,
      worldGeneratorVersion: GENERATOR,
    });
    expect(restored.ok).toBe(true);
  });

  it("片段只写了一半就中断：不暴露半完成快照，旧版本仍可恢复", async () => {
    let failCommits = 0;
    const setup = makeSetup({
      storageOptions: {
        injectFault: () => (failCommits > 0 ? "partial-fragments" : null),
      },
    });
    editFirstChunks(setup.world, 1);
    const first = await save(setup);
    expect(first.ok).toBe(true);
    if (!first.ok) return;

    editFirstChunks(setup.world, 3);
    failCommits += 1;
    const failed = await save(setup);
    expect(failed.ok).toBe(false);
    if (failed.ok) return;
    expect(failed.code).toBe("write-failed");

    // 指针没动，manifest 没发布：读不到新 set
    const pointer = await setup.storage.readChunkPointer(RUN_ID);
    expect(pointer?.currentSetId).toBe(first.manifest.chunkSetId);
    expect(pointer?.currentRevision).toBe(1);
    const attemptedSetId = chunkSetIdOf(RUN_ID, 2);
    expect(await setup.storage.readManifest(attemptedSetId)).toBeNull();
    expect(setup.storage.isPublished(attemptedSetId)).toBe(false);

    // 恢复拿到的仍然是上一份完整快照
    const fresh = makeSetup({ storage: setup.storage });
    const restored = await fresh.service.restore({
      runId: RUN_ID,
      provider: fresh.provider,
      requireComplete: true,
      worldGeneratorVersion: GENERATOR,
    });
    expect(restored.ok).toBe(true);
    if (!restored.ok) return;
    expect(restored.manifest.revision).toBe(1);
    expect(restored.complete).toBe(true);

    // 孤儿片段可回收（不可见，但占空间）
    const pruned = await setup.service.prune();
    expect(pruned.fragments).toBeGreaterThan(0);
    expect(await setup.storage.readManifest(first.manifest.chunkSetId)).not.toBeNull();
  });

  it("片段全写完但 manifest 未发布：同样不可见", async () => {
    let failCommits = 0;
    const setup = makeSetup({ storageOptions: { injectFault: () => (failCommits > 0 ? "after-fragments" : null) } });
    editFirstChunks(setup.world, 1);
    const first = await save(setup);
    expect(first.ok).toBe(true);
    if (!first.ok) return;

    editFirstChunks(setup.world, 2);
    failCommits += 1;
    const failed = await save(setup);
    expect(failed.ok).toBe(false);
    expect((await setup.storage.readChunkPointer(RUN_ID))?.currentRevision).toBe(1);

    const pruned = await setup.service.prune();
    expect(pruned.fragments).toBeGreaterThan(0);
    expect(setup.storage.isPublished(chunkSetIdOf(RUN_ID, 2))).toBe(false);
  });
});

describe("损坏检测与回退", () => {
  it("当前快照片段被篡改时：requireComplete 直接失败，允许回退则用上一份", async () => {
    const setup = makeSetup();
    editFirstChunks(setup.world, 1);
    const first = await save(setup);
    editFirstChunks(setup.world, 2);
    const second = await save(setup);
    expect(first.ok && second.ok).toBe(true);
    if (!first.ok || !second.ok) return;

    const victim = second.manifest.chunks.find((chunk) => chunk.kind === "modified");
    if (!victim) throw new Error("缺少已修改区块");
    // 位翻转：落盘字节与 manifest 里记录的校验和不再匹配
    expect(setup.storage.corruptFragment(second.manifest.chunkSetId, victim.chunkId, (bytes) => {
      bytes[0] = (bytes[0] ?? 0) ^ 0xff;
    })).toBe(true);

    const fresh = makeSetup({ storage: setup.storage });
    const strict = await fresh.service.restore({
      runId: RUN_ID,
      provider: fresh.provider,
      requireComplete: true,
      allowFallback: false,
      worldGeneratorVersion: GENERATOR,
    });
    expect(strict.ok).toBe(false);
    if (strict.ok) return;
    expect(strict.report.issues.some((issue) => issue.code === "checksum-mismatch")).toBe(true);

    // 允许回退：拿到上一份完整快照
    const fresh2 = makeSetup({ storage: setup.storage });
    const fallback = await fresh2.service.restore({
      runId: RUN_ID,
      provider: fresh2.provider,
      requireComplete: true,
      worldGeneratorVersion: GENERATOR,
    });
    expect(fallback.ok).toBe(true);
    if (!fallback.ok) return;
    expect(fallback.fellBackToPrevious).toBe(true);
    expect(fallback.complete).toBe(true);
    expect(fallback.manifest.revision).toBe(1);
  });

  it("片段缺失时报告 missing-fragment", async () => {
    const setup = makeSetup();
    editFirstChunks(setup.world, 2);
    const outcome = await save(setup);
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    const victim = outcome.manifest.chunks.find((chunk) => chunk.kind === "modified");
    if (!victim) throw new Error("缺少已修改区块");
    setup.storage.dropFragment(outcome.manifest.chunkSetId, victim.chunkId);

    const fresh = makeSetup({ storage: setup.storage });
    const restored = await fresh.service.restore({
      runId: RUN_ID,
      provider: fresh.provider,
      requireComplete: true,
      allowFallback: false,
      worldGeneratorVersion: GENERATOR,
    });
    expect(restored.ok).toBe(false);
    if (restored.ok) return;
    expect(restored.report.code).toBe("incomplete");
    expect(restored.report.issues.some((issue) => issue.code === "missing-fragment")).toBe(true);
  });

  it("manifest 被篡改时判定不可信并回退上一份", async () => {
    const setup = makeSetup();
    editFirstChunks(setup.world, 1);
    const first = await save(setup);
    editFirstChunks(setup.world, 1);
    const second = await save(setup);
    expect(first.ok && second.ok).toBe(true);
    if (!first.ok || !second.ok) return;

    // 把 pristine 改成 modified 却不给数据：checksum 立刻对不上
    setup.storage.corruptManifest(second.manifest.chunkSetId, (manifest) => {
      const pristine = manifest.chunks.find((chunk) => chunk.kind === "pristine");
      if (pristine) pristine.kind = "modified";
    });

    const fresh = makeSetup({ storage: setup.storage });
    const restored = await fresh.service.restore({
      runId: RUN_ID,
      provider: fresh.provider,
      requireComplete: true,
      worldGeneratorVersion: GENERATOR,
    });
    expect(restored.ok).toBe(true);
    if (!restored.ok) return;
    expect(restored.fellBackToPrevious).toBe(true);
    expect(restored.manifest.revision).toBe(1);
  });

  it("世界生成器版本不一致时拒绝恢复（pristine 区块会重建错）", async () => {
    const setup = makeSetup();
    editFirstChunks(setup.world, 1);
    const outcome = await save(setup);
    expect(outcome.ok).toBe(true);

    const fresh = makeSetup({ storage: setup.storage });
    const restored = await fresh.service.restore({
      runId: RUN_ID,
      provider: fresh.provider,
      requireComplete: true,
      worldGeneratorVersion: "worldgen-sim-2",
    });
    expect(restored.ok).toBe(false);
    if (restored.ok) return;
    expect(restored.report.issues.some((issue) => issue.code === "generator-version-mismatch")).toBe(true);
  });

  it("best-effort 下允许不完整恢复，但必须报告 complete=false", async () => {
    const setup = makeSetup();
    editFirstChunks(setup.world, 2);
    const outcome = await save(setup);
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    const victim = outcome.manifest.chunks.find((chunk) => chunk.kind === "modified");
    if (!victim) throw new Error("缺少已修改区块");
    setup.storage.dropFragment(outcome.manifest.chunkSetId, victim.chunkId);

    const fresh = makeSetup({ storage: setup.storage });
    const restored = await fresh.service.restore({
      runId: RUN_ID,
      provider: fresh.provider,
      requireComplete: false,
      allowFallback: false,
      worldGeneratorVersion: GENERATOR,
    });
    expect(restored.ok).toBe(true);
    if (!restored.ok) return;
    expect(restored.complete).toBe(false);
    expect(restored.issues.length).toBeGreaterThan(0);
  });
});

describe("输入校验与并发", () => {
  it("空世界拒绝写入", async () => {
    const setup = makeSetup();
    const emptyProvider: ChunkedSnapshotProvider = { ...setup.provider, enumerateChunks: () => [] };
    const outcome = await setup.service.save({
      runId: RUN_ID,
      simulationTick: 0,
      provider: emptyProvider,
      worldGeneratorVersion: GENERATOR,
    });
    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.code).toBe("no-chunks");
  });

  it("重复的区块 id 直接拒绝", async () => {
    const setup = makeSetup();
    const duplicate: ChunkedSnapshotProvider = {
      ...setup.provider,
      enumerateChunks: (context: ChunkContext): ChunkInfo[] => {
        const list = setup.provider.enumerateChunks(context) as ChunkInfo[];
        return [list[0] as ChunkInfo, list[0] as ChunkInfo];
      },
    };
    const outcome = await setup.service.save({
      runId: RUN_ID,
      simulationTick: 0,
      provider: duplicate,
      worldGeneratorVersion: GENERATOR,
    });
    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.code).toBe("invalid-request");
    expect(outcome.message).toContain("重复");
  });

  it("无法序列化的区块数据如实失败，不落盘", async () => {
    const setup = makeSetup();
    editFirstChunks(setup.world, 1);
    const broken: ChunkedSnapshotProvider = { ...setup.provider, captureChunk: () => ({ bad: Number.NaN }) };
    const outcome = await setup.service.save({
      runId: RUN_ID,
      simulationTick: 1,
      provider: broken,
      worldGeneratorVersion: GENERATOR,
    });
    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.code).toBe("serialization-failed");
    expect(setup.storage.setCount).toBe(0);
    expect(setup.storage.fragmentCount).toBe(0);
  });

  it("用旧 revision 提交会被拒绝（乐观并发）", async () => {
    const setup = makeSetup();
    editFirstChunks(setup.world, 1);
    const first = await save(setup);
    expect(first.ok).toBe(true);
    if (!first.ok) return;

    // 模拟另一个页面抢先提交了 revision 2
    const stolen = await setup.service.save({
      runId: RUN_ID,
      simulationTick: setup.world.tick,
      provider: setup.provider,
      worldGeneratorVersion: GENERATOR,
    });
    expect(stolen.ok).toBe(true);
    if (!stolen.ok) return;

    const staleCommit = await setup.storage.commitChunkSet({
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
    expect(staleCommit.ok).toBe(false);
    if (staleCommit.ok) return;
    expect(staleCommit.reason).toBe("revision-conflict");
    expect(staleCommit.actualRevision).toBe(2);
  });
});
