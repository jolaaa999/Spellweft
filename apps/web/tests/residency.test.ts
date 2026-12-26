/**
 * 区块驻留的端到端一致性验证（不依赖浏览器）。
 *
 * 这里要回答的问题只有一个：**被玩家炸过的区块，在逐出、存档、恢复之后还是不是同一块地形。**
 * 顺带把「pristine 零字节重建」「写盘失败不丢数据」「跨区块爆炸一致」压在同一个文件里，
 * 因为这四件事共用同一条链路（逐出 → 落盘 → 存档 → 恢复），拆开测只会掩盖组合缺陷。
 */
import { describe, expect, it } from "vitest";
import { worldChunkId } from "@spellweft/save-core";
import type { ChunkKey, StoredChunkEntry } from "@spellweft/world-core";
import type { ChunkPersistencePort, PersistOutcome } from "@spellweft/world-runtime";
import { SessionChunkStore, collectSimulationDigest, terrainDigest } from "../src/game/save/index.ts";
import { adopt, createRig, type Rig } from "./support.ts";

interface ChunkCoord {
  chunkX: number;
  chunkZ: number;
}

/** 取一个离玩家最远的区块：逐出它不会影响后续任何与玩家位置有关的断言 */
function farChunk(rig: Rig): ChunkCoord {
  const player = rig.target.combat.player.position;
  const home = rig.target.world.chunkOf(player.x, player.z);
  const candidates = rig.target.world
    .bakedChunks()
    .filter((chunk) => chunk.chunkX !== home.chunkX || chunk.chunkZ !== home.chunkZ);
  if (candidates.length === 0) throw new Error("需要至少两个已烘焙区块才能做逐出测试");
  candidates.sort((a, b) => {
    const da = Math.hypot(a.chunkX - home.chunkX, a.chunkZ - home.chunkZ);
    const db = Math.hypot(b.chunkX - home.chunkX, b.chunkZ - home.chunkZ);
    return db - da;
  });
  const best = candidates[0]!;
  return { chunkX: best.chunkX, chunkZ: best.chunkZ };
}

/** 在区块中心炸一下：真实走 terrain.explode（与法术爆炸同一条路径） */
function explodeAtChunkCenter(rig: Rig, chunk: ChunkCoord, radius = 4, power = 800): void {
  const span = rig.target.world.grid.layout.chunkSize;
  const worldX = rig.target.world.cellToWorldX(chunk.chunkX * span + Math.floor(span / 2));
  const worldZ = rig.target.world.cellToWorldZ(chunk.chunkZ * span + Math.floor(span / 2));
  rig.target.world.terrain.explode(worldX, worldZ, radius, power);
}

/** 找一对在 X 方向相邻的区块，用来验证跨区块爆炸 */
function adjacentPair(rig: Rig): [ChunkCoord, ChunkCoord] {
  const chunks = rig.target.world.bakedChunks().slice().sort((a, b) => a.chunkZ - b.chunkZ || a.chunkX - b.chunkX);
  for (const left of chunks) {
    const right = chunks.find((candidate) => candidate.chunkZ === left.chunkZ && candidate.chunkX === left.chunkX + 1);
    if (right) return [{ chunkX: left.chunkX, chunkZ: left.chunkZ }, { chunkX: right.chunkX, chunkZ: right.chunkZ }];
  }
  throw new Error("找不到相邻区块对");
}

/**
 * 故意写盘失败的持久化端口。
 * 只包住 persist：stage/discard/readStaged 仍然走真实实现，
 * 因为要验证的正是「写失败时内存里的暂存副本还在」这件事。
 */
class FailingPersistence implements ChunkPersistencePort {
  readonly #inner: SessionChunkStore;
  #remainingFailures: number;

  constructor(inner: SessionChunkStore, failures: number) {
    this.#inner = inner;
    this.#remainingFailures = failures;
  }

  stage(address: ChunkKey, payload: StoredChunkEntry): boolean {
    return this.#inner.stage(address, payload);
  }

  persist(address: ChunkKey): Promise<PersistOutcome> {
    if (this.#remainingFailures > 0) {
      this.#remainingFailures -= 1;
      return Promise.resolve({ ok: false, reason: "quota", message: "注入：配额不足" });
    }
    return this.#inner.persist(address);
  }

  discard(address: ChunkKey): void {
    this.#inner.discard(address);
  }

  readStaged(address: ChunkKey): StoredChunkEntry | undefined {
    return this.#inner.readStaged(address);
  }
}

describe("区块驻留：逐出与恢复", () => {
  it("被炸过的区块逐出后，存档仍保留它的真实地形（恢复后完全一致）", async () => {
    const rig = createRig({ radius: 1, persistentChunks: true });
    const world = rig.target.world;
    const target = farChunk(rig);
    explodeAtChunkCenter(rig, target);

    const checksum = world.currentChunkChecksum(target.chunkX, target.chunkZ);
    expect(checksum).not.toBeNull();
    expect(world.isChunkPristine(target.chunkX, target.chunkZ)).toBe(false);
    const digestBefore = terrainDigest(world);

    const evicted = await world.residency.forceEvict(64);
    expect(evicted.evicted).toBeGreaterThan(0);
    expect(world.isResident(target.chunkX, target.chunkZ)).toBe(false);
    // 逐出不改变地形数据：摘要必须与逐出前逐字相同
    expect(terrainDigest(world)).toBe(digestBefore);

    const save = await rig.service.saveNow("manual");
    expect(save.ok).toBe(true);
    const manifest = await rig.chunkStorage.readManifest(save.chunkSetId ?? "");
    const descriptor = manifest?.chunks.find((chunk) => chunk.chunkId === worldChunkId(target.chunkX, target.chunkZ));
    expect(descriptor?.kind).toBe("modified");
    expect(descriptor?.storedByteLength ?? 0).toBeGreaterThan(0);

    const load = await rig.service.loadLatest();
    expect(load.ok).toBe(true);
    if (!load.ok || !load.restored) throw new Error("恢复失败：" + String(load.message));
    adopt(rig, load.restored);
    expect(rig.target.world.currentChunkChecksum(target.chunkX, target.chunkZ)).toBe(checksum);
    expect(terrainDigest(rig.target.world)).toBe(digestBefore);
  });

  it("未修改区块逐出后只在 manifest 里登记元信息，恢复时按种子重建（零字节）", async () => {
    const rig = createRig({ radius: 1, persistentChunks: true });
    const world = rig.target.world;
    const target = farChunk(rig);
    const checksum = world.currentChunkChecksum(target.chunkX, target.chunkZ);
    const digestBefore = terrainDigest(world);

    await world.residency.forceEvict(64);
    expect(world.isResident(target.chunkX, target.chunkZ)).toBe(false);

    const save = await rig.service.saveNow("manual");
    expect(save.ok).toBe(true);
    const manifest = await rig.chunkStorage.readManifest(save.chunkSetId ?? "");
    const descriptor = manifest?.chunks.find((chunk) => chunk.chunkId === worldChunkId(target.chunkX, target.chunkZ));
    expect(descriptor?.kind).toBe("pristine");
    expect(descriptor?.storedByteLength).toBe(0);

    const load = await rig.service.loadLatest();
    expect(load.ok).toBe(true);
    if (!load.ok || !load.restored) throw new Error("恢复失败：" + String(load.message));
    adopt(rig, load.restored);
    // pristine 重建结果必须与原生成一致，否则说明种子/生成器版本被动过
    expect(rig.target.world.currentChunkChecksum(target.chunkX, target.chunkZ)).toBe(checksum);
    expect(terrainDigest(rig.target.world)).toBe(digestBefore);
  });

  it("逐出后走回来能同步恢复，且仍然知道自己被改过", async () => {
    const rig = createRig({ radius: 1, persistentChunks: true });
    const world = rig.target.world;
    const target = farChunk(rig);
    explodeAtChunkCenter(rig, target);
    const before = world.currentChunkChecksum(target.chunkX, target.chunkZ);

    await world.residency.forceEvict(64);
    expect(world.isResident(target.chunkX, target.chunkZ)).toBe(false);

    const outcome = world.loadChunkNow(target.chunkX, target.chunkZ);
    expect(outcome).toBe("restored");
    expect(world.currentChunkChecksum(target.chunkX, target.chunkZ)).toBe(before);
    // modified 必须保持 modified：否则下一次逐出会试图用生成器重建，直接丢掉玩家的地形
    expect(world.isChunkPristine(target.chunkX, target.chunkZ)).toBe(false);
  });

  it("写盘失败时不释放区块：唯一有效数据留在内存里，存档依然带着真实地形", async () => {
    const rig = createRig({
      radius: 1,
      persistenceFactory: (store) => new FailingPersistence(store, Number.POSITIVE_INFINITY),
    });
    const world = rig.target.world;
    const target = farChunk(rig);
    explodeAtChunkCenter(rig, target);
    const checksum = world.currentChunkChecksum(target.chunkX, target.chunkZ);

    await world.residency.forceEvict(64);
    expect(world.residencyStats().evictionFailures).toBeGreaterThan(0);
    expect(world.residencyStats().lastFailure).toContain("配额");
    // 关键断言：写盘没成功，逐格数据就绝不能消失
    expect(world.isResident(target.chunkX, target.chunkZ)).toBe(true);
    expect(world.currentChunkChecksum(target.chunkX, target.chunkZ)).toBe(checksum);

    const save = await rig.service.saveNow("manual");
    expect(save.ok).toBe(true);
    const load = await rig.service.loadLatest();
    expect(load.ok).toBe(true);
    if (!load.ok || !load.restored) throw new Error("恢复失败：" + String(load.message));
    adopt(rig, load.restored);
    expect(rig.target.world.currentChunkChecksum(target.chunkX, target.chunkZ)).toBe(checksum);
  });

  it("跨区块爆炸：相邻两个区块的修改都进存档，恢复后一致", async () => {
    const rig = createRig({ radius: 1, persistentChunks: true });
    const world = rig.target.world;
    const [left, right] = adjacentPair(rig);
    const span = world.grid.layout.chunkSize;
    const boundaryX = world.cellToWorldX((left.chunkX + 1) * span);
    const worldZ = world.cellToWorldZ(left.chunkZ * span + Math.floor(span / 2));
    world.terrain.explode(boundaryX, worldZ, 6, 900);

    expect(world.isChunkPristine(left.chunkX, left.chunkZ)).toBe(false);
    expect(world.isChunkPristine(right.chunkX, right.chunkZ)).toBe(false);
    const leftChecksum = world.currentChunkChecksum(left.chunkX, left.chunkZ);
    const rightChecksum = world.currentChunkChecksum(right.chunkX, right.chunkZ);
    const digestBefore = terrainDigest(world);

    await world.residency.forceEvict(64);
    expect(world.isResident(left.chunkX, left.chunkZ)).toBe(false);
    expect(world.isResident(right.chunkX, right.chunkZ)).toBe(false);

    const save = await rig.service.saveNow("manual");
    expect(save.ok).toBe(true);
    const manifest = await rig.chunkStorage.readManifest(save.chunkSetId ?? "");
    for (const chunk of [left, right]) {
      const descriptor = manifest?.chunks.find((item) => item.chunkId === worldChunkId(chunk.chunkX, chunk.chunkZ));
      expect(descriptor?.kind).toBe("modified");
    }

    const load = await rig.service.loadLatest();
    expect(load.ok).toBe(true);
    if (!load.ok || !load.restored) throw new Error("恢复失败：" + String(load.message));
    adopt(rig, load.restored);
    expect(rig.target.world.currentChunkChecksum(left.chunkX, left.chunkZ)).toBe(leftChecksum);
    expect(rig.target.world.currentChunkChecksum(right.chunkX, right.chunkZ)).toBe(rightChecksum);
    expect(terrainDigest(rig.target.world)).toBe(digestBefore);
  });

  it("长距离探索 + 逐出后保存再恢复：权威模拟摘要逐字节一致", async () => {
    const rig = createRig({ radius: 1, persistentChunks: true });
    const world = rig.target.world;
    const player = rig.target.combat.player.position;
    const home = world.chunkOf(player.x, player.z);
    const span = world.grid.layout.chunkSize;
    // 与浏览器验收同一条路径：加载 + 地点发现（漏掉发现会让账本状态与真实游戏不同）
    for (let dz = 0; dz <= 4; dz += 1) {
      for (let dx = 0; dx <= 4; dx += 1) {
        const outcome = world.loadChunkNow(home.chunkX + dx, home.chunkZ + dz);
        if (outcome !== "blocked" && outcome !== "outside") {
          rig.target.locationProgress.onChunkLoaded(home.chunkX + dx, home.chunkZ + dz);
        }
      }
    }
    const far = { chunkX: home.chunkX + 4, chunkZ: home.chunkZ + 4 };
    world.terrain.explode(
      world.cellToWorldX(far.chunkX * span + Math.floor(span / 2)),
      world.cellToWorldZ(far.chunkZ * span + Math.floor(span / 2)),
      6,
      900,
    );
    await world.residency.forceEvict(64);
    expect(world.grid.evictedChunkCount).toBeGreaterThan(0);

    const before = collectSimulationDigest(rig.target);
    const saved = await rig.service.saveNow("manual");
    expect(saved.ok).toBe(true);
    const load = await rig.service.loadLatest();
    expect(load.ok).toBe(true);
    if (!load.ok || !load.restored) throw new Error("恢复失败：" + String(load.message));
    adopt(rig, load.restored);
    const after = collectSimulationDigest(rig.target);
    const changed = before.sections
      .filter((section, index) => after.sections[index]?.hash !== section.hash)
      .map((section) => section.name);
    expect(changed).toEqual([]);
    expect(after.hash).toBe(before.hash);
  });

  it("调度暂停期间不逐出（保存窗口的前提）", () => {
    const rig = createRig({ radius: 1, persistentChunks: true });
    const world = rig.target.world;
    const before = world.grid.memoryUsage().residentChunkCount;
    world.residency.pause();
    // 把中心挪到很远的地方：正常情况下这会立刻把原来的区块全部划进逐出范围
    const farX = world.cellToWorldX(100000);
    const farZ = world.cellToWorldZ(100000);
    world.tickResidency(farX, farZ, 1000);
    expect(world.grid.evictedChunkCount).toBe(0);
    expect(world.grid.memoryUsage().residentChunkCount).toBe(before);
    world.residency.resume();
  });
});
