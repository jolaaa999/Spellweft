import { describe, expect, it } from "vitest";
import { plainCodec } from "../src/chunks/compression";
import { ChunkedWorldBridge } from "../src/chunks/envelopeBridge";
import { worldChunkId } from "../src/chunks/ids";
import { ChunkedSaveService } from "../src/chunks/service";
import { MemoryChunkStorage } from "../src/chunks/storageMemory";
import { createSimulatedChunkProvider, SimulatedWorld } from "../src/testing/simulatedWorld";
import { createHarness } from "./support/harness";
import type { Harness } from "./support/harness";

/**
 * 分片快照 × 信封存档的接缝测试。
 *
 * 这里验证的是「requireComplete 约束在接入分片之后依然成立」：
 * envelope 里只有引用，真正的世界在分片存储里；
 * 分片缺失/损坏时，正式恢复必须整体失败，不允许静默降级成半份世界。
 */

const RUN_ID = "run-bridge";
const GENERATOR = "worldgen-sim-1";

interface BridgeSetup {
  world: SimulatedWorld;
  chunkStorage: MemoryChunkStorage;
  service: ChunkedSaveService;
  bridge: ChunkedWorldBridge;
  harness: Harness;
}

function makeWorld(): SimulatedWorld {
  return new SimulatedWorld({ radius: 1, chunkSize: 8, seed: 5 });
}

function makeBridgeSetup(chunkStorage = new MemoryChunkStorage(), world = makeWorld(), harness?: Harness): BridgeSetup {
  const service = new ChunkedSaveService({ storage: chunkStorage, codec: plainCodec });
  const chunkProvider = createSimulatedChunkProvider(world);
  const bridge = new ChunkedWorldBridge({ service, provider: chunkProvider, worldGeneratorVersion: GENERATOR });
  const instance = harness ?? createHarness();
  // 用分片版世界替换测试 provider：envelope 的 world 组件从此只存 chunk 引用
  instance.manager.unregisterProvider("world");
  instance.manager.registerProvider(bridge.provider);
  return { world, chunkStorage, service, bridge, harness: instance };
}

async function saveAll(setup: BridgeSetup) {
  const chunkSave = await setup.service.save({
    runId: RUN_ID,
    simulationTick: setup.world.tick,
    provider: createSimulatedChunkProvider(setup.world),
    worldGeneratorVersion: GENERATOR,
  });
  if (!chunkSave.ok) throw new Error("分片保存失败：" + chunkSave.message);
  setup.bridge.attach(RUN_ID, chunkSave.manifest);
  const envelopeSave = await setup.harness.manager.saveNow({ runId: RUN_ID });
  return { chunkSave, envelopeSave };
}

describe("分片快照接入信封存档", () => {
  it("envelope 里只存引用，区块数据不出现在信封中", async () => {
    const setup = makeBridgeSetup();
    setup.world.edit(worldChunkId(0, 0), { tiles: 5 });
    setup.world.advance(50);
    const { chunkSave, envelopeSave } = await saveAll(setup);

    expect(envelopeSave.ok).toBe(true);
    if (!envelopeSave.ok) return;

    const worldComponent = envelopeSave.envelope.components["world"];
    expect(worldComponent).toBeDefined();
    const data = worldComponent?.data as { chunkSetId?: string; modifiedCount?: number };
    expect(data.chunkSetId).toBe(chunkSave.manifest.chunkSetId);
    expect(data.modifiedCount).toBe(1);

    // 信封必须保持「小而全」：区块数据在分片存储里，不能被塞进 envelope
    const serializedEnvelope = JSON.stringify(envelopeSave.envelope);
    expect(serializedEnvelope.length).toBeLessThan(2000);
    expect(serializedEnvelope).not.toContain("heightmap");
    expect(serializedEnvelope).toContain(chunkSave.manifest.chunkSetId);
  });

  it("正式恢复（requireComplete）完整通过，且世界状态与原世界一致", async () => {
    const setup = makeBridgeSetup();
    setup.world.edit(worldChunkId(0, 0), { tiles: 6 });
    setup.world.advance(64);
    await saveAll(setup);

    // 新页面：新世界 + 新 harness，但共用同一份存储
    const fresh = makeBridgeSetup(setup.chunkStorage, makeWorld(), createHarness({ storage: setup.harness.storage }));
    const loaded = await fresh.harness.manager.load(RUN_ID, { requireComplete: true });
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) return;
    expect(loaded.complete).toBe(true);
    expect(fresh.world.digest()).toBe(setup.world.digest());
    expect(fresh.world.isModified(worldChunkId(0, 0))).toBe(true);
  });

  it("分片损坏时正式恢复整体失败，不降级成半份世界", async () => {
    const setup = makeBridgeSetup();
    setup.world.edit(worldChunkId(0, 0), { tiles: 6 });
    await saveAll(setup);

    const pointer = await setup.chunkStorage.readChunkPointer(RUN_ID);
    if (!pointer) throw new Error("缺少分片指针");
    expect(
      setup.chunkStorage.corruptFragment(pointer.currentSetId, worldChunkId(0, 0), (bytes) => {
        bytes[0] = (bytes[0] ?? 0) ^ 0xff;
      }),
    ).toBe(true);

    const fresh = makeBridgeSetup(setup.chunkStorage, makeWorld(), createHarness({ storage: setup.harness.storage }));
    const loaded = await fresh.harness.manager.load(RUN_ID, { requireComplete: true });
    expect(loaded.ok).toBe(false);
    if (loaded.ok) return;
    expect(loaded.report.code).toBe("restore-incomplete");
    const blocking = loaded.report.componentIssues.filter((issue) => issue.blocking);
    expect(blocking.some((issue) => issue.providerId === "world")).toBe(true);
    // 恢复失败的世界不得被当成可用状态（digest 与原世界不同）
    expect(fresh.world.digest()).not.toBe(setup.world.digest());
  });

  it("没有登记 chunk 引用时拒绝保存信封，避免写出悬空引用", async () => {
    const setup = makeBridgeSetup();
    const outcome = await setup.harness.manager.saveNow({ runId: "run-no-chunk-ref" });
    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.code).toBe("capture-failed");
    // 失败不留半份存档
    expect(await setup.harness.storage.readPointer("run-no-chunk-ref")).toBeNull();
  });
});
