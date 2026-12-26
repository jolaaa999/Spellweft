import { describe, expect, it, vi } from "vitest";
import {
  ChunkedWorldBridge, chunkSetRefOfManifest, worldChunkId, type ChunkContext, type RestoreContext,
} from "@spellweft/save-core";
import { EMPTY_MATERIAL } from "@spellweft/world-core";
import { COMPONENT, emptyScratch, terrainDigest } from "../src/game/save";
import { WorldChunksProvider } from "../src/game/save/providers/worldChunks";
import { createWorldGenProvider } from "../src/game/save/providers/worldGen";
import { adventureTerrainProvider } from "../src/game/save/terrainConsistency";
import { SAVE_VERSIONS } from "../src/game/save/version";
import { createRig, tick } from "./support";

async function sample() {
  const rig = createRig({ persistentChunks: true });
  const { service, target, chunkStorage } = rig;
  const { runId, world } = target;
  tick(rig, 4);
  // 同一真实世界中同时保留改造块和可重建块。
  const at = world.worldToCell(target.combat.player.position.x, target.combat.player.position.z);
  let dug = false;
  for (let z = -12; z <= 12 && !dug; z++) {
    for (let x = -12; x <= 12; x++) {
      if (world.grid.getCellStatus(at.cellX + x, at.cellZ + z) !== "solid") continue;
      world.grid.setMaterial(at.cellX + x, at.cellZ + z, EMPTY_MATERIAL);
      dug = true;
      break;
    }
  }
  expect(dug).toBe(true);
  const report = await service.saveNow("manual");
  if (!report.ok || report.modifiedChunks !== 1) throw Error("开凿样本未落实");
  const manifest = await chunkStorage.readManifest(report.chunkSetId!);
  if (!manifest) throw Error("分片清单丢失");
  const ctx: RestoreContext = { runId, simulationTick: report.tick!, revision: report.revision!, warnings: [] };
  const origin = createWorldGenProvider(target);
  const gen = await origin.capture({ ...ctx, startedAt: 0, captureId: "terrain" });
  const provider = new WorldChunksProvider(target);
  const serviceContext: ChunkContext = { ...ctx, worldGeneratorVersion: SAVE_VERSIONS.worldGeneratorVersion };
  const bridge = new ChunkedWorldBridge({
    service: service.chunkService, provider, worldGeneratorVersion: SAVE_VERSIONS.worldGeneratorVersion, id: COMPONENT.worldChunks,
  });
  const loader = adventureTerrainProvider(target, bridge, service.chunkService, provider, (a, b) => a === b);
  const ref = chunkSetRefOfManifest(manifest);
  const begin = async () => {
    target.scratch = emptyScratch();
    await origin.restore!({ providerId: origin.id, providerVersion: origin.version, simulationTick: ctx.simulationTick, data: gen }, ctx);
  };
  const load = async (data = ref) => loader.restore!({
    providerId: loader.id, providerVersion: loader.version, simulationTick: ctx.simulationTick, data,
  }, ctx);
  return { ...rig, begin, load, provider, serviceContext, gen, ref };
}

describe("冒险存档的地形与分片在同一次冻结内采集", () => {
  it("三种写入交叠并遇到一笔写失败，驻留只在本次持有时释放", async () => {
    const { target, gate, service, chunkStorage } = createRig({ persistentChunks: true });
    const w = target.world;
    const held: boolean[] = [];
    const original = chunkStorage.readChunkPointer.bind(chunkStorage);
    const read = vi.spyOn(chunkStorage, "readChunkPointer").mockImplementation(async id => {
      held.push(w.residency.paused);
      w.tickResidency(-375, -375, performance.now());
      await Promise.resolve();
      held.push(w.residency.paused);
      return original(id);
    });
    const initial = terrainDigest(w);
    service.injectFailure("write-failed", { stage: "chunks" });
    const reports = await Promise.all([service.saveNow("auto"), service.saveNow("quit"), service.saveNow("manual")]);
    read.mockRestore();
    expect(reports.map(r => r.ok)).toEqual([false, true, true]);
    expect(held).toEqual([true, true, true, true, true, true]);
    expect(terrainDigest(w)).toBe(initial);
    expect(gate.paused || w.residency.paused).toBe(false);
    w.residency.pause();
    expect((await service.saveNow("manual")).ok).toBe(true);
    expect(w.residency.paused).toBe(true);
    w.residency.resume();
    const cold = await service.loadLatest();
    expect(cold.ok && cold.terrainVerified).toBe(true);
    expect(terrainDigest(cold.restored!.world)).toBe(initial);
  });

  it("同 Tick 绕过调度器直接增加区块也不能发布不完整的清单或覆盖主记录", async () => {
    const { target, service, chunkStorage, saveStorage } = createRig({ persistentChunks: true });
    const first = await service.saveNow("manual");
    expect(first.ok).toBe(true);
    const pointer = await saveStorage.readPointer(target.runId);
    const original = chunkStorage.readChunkPointer.bind(chunkStorage);
    vi.spyOn(chunkStorage, "readChunkPointer").mockImplementationOnce(async id => {
      target.world.ensureChunk(0, 0);
      return original(id);
    });
    const rejected = await service.saveNow("manual");
    expect(rejected.ok).toBe(false);
    expect(rejected.message).toContain("采集期间地形发生变化");
    expect((await chunkStorage.readChunkPointer(target.runId))?.currentSetId).toBe(first.chunkSetId);
    const commit = chunkStorage.commitChunkSet.bind(chunkStorage);
    vi.spyOn(chunkStorage, "commitChunkSet").mockImplementationOnce(async input => {
      const result = await commit(input);
      target.world.ensureChunk(0, 1);
      return result;
    });
    const later = await service.saveNow("quit");
    expect(later.ok).toBe(false);
    expect(await saveStorage.readPointer(target.runId)).toEqual(pointer);
    expect((await service.loadLatest()).ok).toBe(true);
    expect(target.world.residency.paused).toBe(false);
  });

  it("仅当差集是同 Tick 的原始区块且补齐后符合旧摘要，才能恢复已开凿的旧世界", async () => {
    const { target, service, begin, load, provider, gen, serviceContext } = await sample();
    const world = target.world;
    world.ensureChunk(0, 3);
    world.ensureChunk(3, 0);
    // 重现旧版在预取前结束枚举、预取后才写摘要的时间差，不修改持久化记录。
    const added = new Set([worldChunkId(0, 3), worldChunkId(3, 0)]);
    const enumerate = provider.enumerateChunks.bind(provider);
    vi.spyOn(provider, "enumerateChunks").mockImplementationOnce(ctx =>
      enumerate(ctx).filter(part => !added.has(part.chunkId)));
    const archived = await service.chunkService.save({ ...serviceContext, provider });
    if (!archived.ok) throw Error(archived.message);
    const full = await createWorldGenProvider(target).capture({
      runId: target.runId, simulationTick: serviceContext.simulationTick, startedAt: 0, captureId: "full",
    });
    Object.assign(gen, full);
    expect(full.chunks).toHaveLength(archived.manifest.chunkCount + 2);
    await begin();
    await load(chunkSetRefOfManifest(archived.manifest));
    expect(terrainDigest(target.scratch.world!)).toBe(terrainDigest(world));
    expect(target.scratch.world!.knownChunks()).toEqual(world.knownChunks());
    expect(target.scratch.world!.knownChunks().filter(({ chunkX, chunkZ }) =>
      !target.scratch.world!.isChunkPristine(chunkX, chunkZ))).toHaveLength(1);
  });

  it("恢复要求引用和位置逐项一致，不补改造块，也不为差异篡改最终摘要", async () => {
    const { begin, load, target, ref, gen } = await sample();
    const live = terrainDigest(target.world);
    await begin();
    await expect(load({ ...ref, modifiedCount: ref.modifiedCount + 1 })).rejects.toThrow();
    await expect(load({ ...ref, stateDigest: "wrong" })).rejects.toThrow();
    await expect(load({ ...ref, chunkSetId: target.runId + "#absent" })).rejects.toThrow();
    gen.chunks.push({ chunkX: 0, chunkZ: 0, pristine: false, baseline: 0 });
    await begin();
    await expect(load()).rejects.toThrow(/改造/);
    gen.chunks.at(-1)!.pristine = true;
    await begin();
    await expect(load()).rejects.toThrow(/原始地形/);
    const original = target.scratch.world!.currentChunkChecksum(0, 0);
    expect(original).not.toBeNull();
    gen.chunks.at(-1)!.baseline = original;
    await begin();
    // 多出的块即使能独立按种子重建，也必须符合旧的完整地形摘要。
    await expect(load()).rejects.toThrow(/state-mismatch/);
    expect(terrainDigest(target.world)).toBe(live);
  });

  it("改造分片的坐标、载荷身份和生成记录不一致时不能写入临时世界", async () => {
    const { begin, load, provider, target, gen, serviceContext } = await sample();
    const changed = gen.chunks.find(c => !c.pristine)!;
    const id = worldChunkId(changed.chunkX, changed.chunkZ);
    const payload = provider.captureChunk(id, serviceContext);
    await begin();
    const before = terrainDigest(target.scratch.world!);
    expect(() => provider.restoreChunk(id, { ...payload, baseline: null }, serviceContext)).toThrow(/校验和/);
    expect(() => provider.restoreChunk(id, { ...payload, baseline: payload.baseline! + 1 }, serviceContext)).toThrow(/校验和/);
    expect(() => provider.restoreChunk(id, { ...payload, chunkId: "chunk:0:0" }, serviceContext)).toThrow(/坐标/);
    expect(terrainDigest(target.scratch.world!)).toBe(before);
    await load();
    expect(terrainDigest(target.scratch.world!)).toBe(terrainDigest(target.world));
  });
});
