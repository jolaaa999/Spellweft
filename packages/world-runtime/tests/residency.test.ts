import { describe, expect, it } from "vitest";
import {
  chunkAddressKey,
  chunkChecksum,
  EMPTY_MATERIAL,
  RleChunkStore,
  type ChunkKey,
  type StoredChunkEntry,
} from "@spellweft/world-core";
import { resolveActorMove } from "@spellweft/combat-core";
import { WorldRuntime, WorldgenChunkGenerator, type ChunkPersistencePort, type PersistOutcome } from "../src/index.ts";

/**
 * 驻留 / 逐出 / 恢复的行为验证。
 *
 * 这一组测试只关心「玩家能不能看见自己的地形」这一件事：
 * 逐出之后走回来，格子必须逐格一致；写失败的时候，绝不出现「内存没了、存储也没有」。
 */

/** 测试用持久化端口：stage 进内存 Map，persist 时写入 RleChunkStore（等价于 IndexedDB 事务提交） */
class TestPersistence implements ChunkPersistencePort {
  readonly store = new RleChunkStore();
  readonly staged = new Map<string, StoredChunkEntry>();
  /** 注入写失败（模拟配额不足 / 事务中止） */
  failPersist = false;
  persistCalls = 0;

  stage(address: ChunkKey, payload: StoredChunkEntry): boolean {
    this.staged.set(chunkAddressKey(address), payload);
    return true;
  }

  persist(address: ChunkKey): Promise<PersistOutcome> {
    this.persistCalls += 1;
    if (this.failPersist) {
      return Promise.resolve({ ok: false, reason: "io", message: "注入写失败" });
    }
    const payload = this.staged.get(chunkAddressKey(address));
    if (!payload) return Promise.resolve({ ok: false, reason: "io", message: "暂存区没有载荷" });
    this.store.save(payload);
    return Promise.resolve({ ok: true });
  }

  discard(address: ChunkKey): void {
    this.staged.delete(chunkAddressKey(address));
  }

  readStaged(address: ChunkKey): StoredChunkEntry | undefined {
    return this.store.load(address.layer, address.chunkX, address.chunkZ) ?? this.staged.get(chunkAddressKey(address));
  }
}

/** 等异步逐出流程跑完（persist 是 Promise，调度器在微任务里收尾） */
async function flush(): Promise<void> {
  for (let i = 0; i < 4; i += 1) await new Promise<void>((resolve) => setTimeout(resolve, 0));
}

/** 找一个实心格并挖掉它（返回被挖的单元坐标，找不到返回 null） */
function digOneCell(world: WorldRuntime, chunkX: number, chunkZ: number): { cellX: number; cellZ: number } | null {
  const span = world.grid.layout.chunkSize;
  const originX = chunkX * span;
  const originZ = chunkZ * span;
  for (let dz = 0; dz < span; dz += 1) {
    for (let dx = 0; dx < span; dx += 1) {
      const cellX = originX + dx;
      const cellZ = originZ + dz;
      if (world.grid.getCellStatus(cellX, cellZ) === "solid") {
        world.grid.setMaterial(cellX, cellZ, EMPTY_MATERIAL);
        return { cellX, cellZ };
      }
    }
  }
  return null;
}

/** 造一个已经加载了 3×3 区块的世界（含持久化端口） */
function makeWorld(seed: string, persistence: TestPersistence): { world: WorldRuntime; center: { x: number; z: number } } {
  const world = new WorldRuntime({ seedInput: seed, persistence });
  const spawn = world.findSpawnPoint();
  world.ensureAround(spawn.x, spawn.z, 1);
  return { world, center: { x: spawn.x, z: spawn.z } };
}

describe("区块生成器适配", () => {
  it("生成器 id 同时包含契约版本与种子（换种子不能互相重建）", () => {
    const a = new WorldRuntime({ seedInput: "generator-id-a" });
    const b = new WorldRuntime({ seedInput: "generator-id-b" });
    expect(a.chunkGenerator.id).toBe("worldgen-core@" + String(a.world.contractVersion) + "#generator-id-a");
    expect(a.chunkGenerator.id).not.toBe(b.chunkGenerator.id);
    expect(a.chunkGenerator.id.startsWith("worldgen-core@2#")).toBe(true);
  });

  it("同一地址重建两次逐格一致（确定性）", () => {
    const world = new WorldRuntime({ seedInput: "generator-deterministic" });
    const span = world.grid.layout.chunkSize;
    const generator = new WorldgenChunkGenerator(world.world, world.materials);
    const build = () => {
      const material = new Uint16Array(span * span);
      const damage = new Uint16Array(span * span);
      const sink = {
        address: { layer: 0, chunkX: 0, chunkZ: 0 },
        size: span,
        fill: () => undefined,
        setCell: (cellX: number, cellZ: number, id: number) => {
          material[cellZ * span + cellX] = id;
          damage[cellZ * span + cellX] = 0;
        },
      };
      generator.generate({ layer: 0, chunkX: 0, chunkZ: 0 }, sink);
      return material;
    };
    expect(Array.from(build())).toEqual(Array.from(build()));
  });

  it("重建结果与烘焙进网格的结果完全一致（烘焙与重建共用同一段代码）", () => {
    const world = new WorldRuntime({ seedInput: "generator-vs-bake" });
    const spawn = world.findSpawnPoint();
    world.ensureAround(spawn.x, spawn.z, 0);
    const chunk = world.bakedChunks()[0]!;
    const baked = world.currentChunkChecksum(chunk.chunkX, chunk.chunkZ);
    // 用生成器直接造一份，和网格里的逐格比对
    const span = world.grid.layout.chunkSize;
    const originX = chunk.chunkX * span;
    const originZ = chunk.chunkZ * span;
    const material = new Uint16Array(span * span);
    world.chunkGenerator.generate({ layer: 0, chunkX: chunk.chunkX, chunkZ: chunk.chunkZ }, {
      address: { layer: 0, chunkX: chunk.chunkX, chunkZ: chunk.chunkZ },
      size: span,
      fill: () => undefined,
      setCell: (cellX: number, cellZ: number, id: number) => {
        material[(cellZ - originZ) * span + (cellX - originX)] = id;
      },
    });
    for (let dz = 0; dz < span; dz += 1) {
      for (let dx = 0; dx < span; dx += 1) {
        expect(material[dz * span + dx]).toBe(world.grid.readMaterialCell(originX + dx, originZ + dz));
      }
    }
    expect(world.grid.readMaterialCell(originX, originZ)).not.toBeNull();
    expect(baked).not.toBeNull();
  });
});

describe("逐出与恢复", () => {
  it("pristine 区块逐出后按种子重建，校验和与逐出前一致", () => {
    const persistence = new TestPersistence();
    const { world } = makeWorld("evict-pristine", persistence);
    const chunk = world.bakedChunks()[0]!;
    const before = chunkChecksum(world.grid.getChunk(chunk.chunkX, chunk.chunkZ)!);

    const evicted = world.evictRegenerableChunk(chunk.chunkX, chunk.chunkZ);
    expect(evicted).toBe(true);
    expect(world.grid.getChunkResidency(chunk.chunkX, chunk.chunkZ)).toBe("evicted");
    // 逐出后逐格数据确实不在内存里，查询必须报「未知」而不是空气
    const span = world.grid.layout.chunkSize;
    expect(world.grid.getCellStatus(chunk.chunkX * span + 1, chunk.chunkZ * span + 1)).toBe("unloaded");

    expect(world.loadChunkNow(chunk.chunkX, chunk.chunkZ)).toBe("restored");
    const after = chunkChecksum(world.grid.getChunk(chunk.chunkX, chunk.chunkZ)!);
    expect(after).toBe(before);
    // 重建不需要写存储：pristine 是零成本路径
    expect(persistence.persistCalls).toBe(0);
  });

  it("被挖过的区块逐出后能从持久化载荷恢复，空格与伤害都在", async () => {
    const persistence = new TestPersistence();
    const { world } = makeWorld("evict-modified", persistence);
    const chunk = world.bakedChunks()[2]!;
    const dug = digOneCell(world, chunk.chunkX, chunk.chunkZ);
    expect(dug).not.toBeNull();
    const before = chunkChecksum(world.grid.getChunk(chunk.chunkX, chunk.chunkZ)!);
    expect(world.isChunkPristine(chunk.chunkX, chunk.chunkZ)).toBe(false);

    const info = world.detachPersistedChunk(chunk.chunkX, chunk.chunkZ);
    expect(info).toBe(false); // 还没 stage，detach 之前必须先 stage：这里刻意验证「先落盘再释放」的顺序
    expect(world.grid.getChunkResidency(chunk.chunkX, chunk.chunkZ)).toBe("resident");

    const payload = world.readChunkPayload(chunk.chunkX, chunk.chunkZ);
    expect(payload).not.toBeNull();
    persistence.stage({ layer: 0, chunkX: chunk.chunkX, chunkZ: chunk.chunkZ }, payload!);
    const outcome = await persistence.persist({ layer: 0, chunkX: chunk.chunkX, chunkZ: chunk.chunkZ });
    expect(outcome.ok).toBe(true);
    expect(world.detachPersistedChunk(chunk.chunkX, chunk.chunkZ)).toBe(true);
    expect(world.grid.getChunkResidency(chunk.chunkX, chunk.chunkZ)).toBe("evicted");

    expect(world.loadChunkNow(chunk.chunkX, chunk.chunkZ)).toBe("restored");
    expect(chunkChecksum(world.grid.getChunk(chunk.chunkX, chunk.chunkZ)!)).toBe(before);
    expect(world.grid.readMaterialCell(dug!.cellX, dug!.cellZ)).toBe(EMPTY_MATERIAL);
  });

  it("跨区块爆炸：相邻两块都被改过，逐出后分别恢复，伤害逐格一致", async () => {
    const persistence = new TestPersistence();
    const { world, center } = makeWorld("evict-cross-chunk", persistence);
    const span = world.grid.layout.chunkSize;
    // 在区块边界上炸一下，保证波及两块
    // 炸在区块边界上：走战斗层同一条路径（terrain.explode 收世界坐标，
    // 内部再转成网格坐标），避免测试自己算错偏移。
    const origin = world.chunkOf(center.x, center.z);
    const boundaryWorldX = world.cellToWorldX((origin.chunkX + 1) * span);
    world.terrain.explode(boundaryWorldX, center.z, 6, 500);
    const touched = world.knownChunks().filter((chunk) => !world.isChunkPristine(chunk.chunkX, chunk.chunkZ));
    expect(touched.length).toBeGreaterThanOrEqual(2);
    const before = touched.map((chunk) => ({
      key: chunkAddressKey({ layer: 0, chunkX: chunk.chunkX, chunkZ: chunk.chunkZ }),
      checksum: chunkChecksum(world.grid.getChunk(chunk.chunkX, chunk.chunkZ)!),
    }));

    for (const chunk of touched) {
      const payload = world.readChunkPayload(chunk.chunkX, chunk.chunkZ)!;
      persistence.stage({ layer: 0, chunkX: chunk.chunkX, chunkZ: chunk.chunkZ }, payload);
      await persistence.persist({ layer: 0, chunkX: chunk.chunkX, chunkZ: chunk.chunkZ });
      expect(world.detachPersistedChunk(chunk.chunkX, chunk.chunkZ)).toBe(true);
    }
    for (const chunk of touched) {
      expect(world.grid.getChunkResidency(chunk.chunkX, chunk.chunkZ)).toBe("evicted");
    }
    for (const chunk of touched) {
      expect(world.loadChunkNow(chunk.chunkX, chunk.chunkZ)).toBe("restored");
      expect(chunkChecksum(world.grid.getChunk(chunk.chunkX, chunk.chunkZ)!)).toBe(
        before.find((entry) => entry.key === chunkAddressKey({ layer: 0, chunkX: chunk.chunkX, chunkZ: chunk.chunkZ }))!.checksum,
      );
    }
    expect(span).toBeGreaterThan(0);
  });

  it("重复逐出同一区块是幂等的，不会把数据弄丢或让 revision 漂移", () => {
    const persistence = new TestPersistence();
    const { world } = makeWorld("evict-idempotent", persistence);
    const chunk = world.bakedChunks()[1]!;
    expect(world.evictRegenerableChunk(chunk.chunkX, chunk.chunkZ)).toBe(true);
    const info = world.grid.getEvictedChunkInfo(chunk.chunkX, chunk.chunkZ)!;
    // 再次逐出：world-core 幂等返回同一份索引项（不会抛错、也不会改写 checksum）
    const again = world.grid.evictChunk(chunk.chunkX, chunk.chunkZ);
    expect(again.checksum).toBe(info.checksum);
    expect(again.revision).toBe(info.revision);
    expect(world.loadChunkNow(chunk.chunkX, chunk.chunkZ)).toBe("restored");
    expect(world.grid.getChunk(chunk.chunkX, chunk.chunkZ)!.revision).toBe(info.revision);
  });
});

describe("未加载区块的碰撞语义", () => {
  it("已逐出区块被当成未知：玩家移动不会穿过去", () => {
    const persistence = new TestPersistence();
    const { world, center } = makeWorld("unloaded-collision", persistence);
    const span = world.grid.layout.chunkSize;
    const origin = world.chunkOf(center.x, center.z);
    // 逐出玩家所在区块四周的一块，再从邻块往它里面走
    const target = { chunkX: origin.chunkX + 1, chunkZ: origin.chunkZ };
    expect(world.isResident(target.chunkX, target.chunkZ)).toBe(true);
    expect(world.evictRegenerableChunk(target.chunkX, target.chunkZ)).toBe(true);

    const startX = world.cellToWorldX(target.chunkX * span);
    const startZ = world.cellToWorldZ(target.chunkZ * span + Math.floor(span / 2));
    const moved = resolveActorMove(world.terrain, { x: startX - 2, z: startZ }, { x: startX + 2, z: startZ }, 0.4);
    // 目标点在已逐出区块里 → 不可通行：位置不能进入未知区域
    expect(moved.x).toBeLessThan(startX);
  });
});

describe("驻留调度", () => {
  it("写失败时不逐出：数据仍完整留在内存里", async () => {
    const persistence = new TestPersistence();
    const { world, center } = makeWorld("scheduler-fail", persistence);
    persistence.failPersist = true;
    const chunk = world.bakedChunks()[0]!;
    digOneCell(world, chunk.chunkX, chunk.chunkZ);
    const before = chunkChecksum(world.grid.getChunk(chunk.chunkX, chunk.chunkZ)!);

    // 把玩家挪到远处，让这块变成逐出候选
    const far = 10000;
    const tick = world.tickResidency(center.x + far, center.z + far, 0);
    expect(tick.startedEvictions).toBeGreaterThan(0);
    await flush();

    expect(world.grid.getChunkResidency(chunk.chunkX, chunk.chunkZ)).toBe("resident");
    expect(chunkChecksum(world.grid.getChunk(chunk.chunkX, chunk.chunkZ)!)).toBe(before);
    const stats = world.residencyStats();
    expect(stats.evictionFailures).toBeGreaterThan(0);
    expect(stats.lastFailure).toContain("注入写失败");
  });

  it("写成功后逐出，逐格字节从常驻账目里消失", async () => {
    const persistence = new TestPersistence();
    const { world, center } = makeWorld("scheduler-ok", persistence);
    const residentBefore = world.memoryUsage().residentCellBytes;
    const tick = world.tickResidency(center.x + 10000, center.z + 10000, 0);
    expect(tick.startedEvictions).toBeGreaterThan(0);
    await flush();
    const usage = world.memoryUsage();
    expect(usage.residentChunkCount).toBeLessThan(world.knownChunks().length);
    expect(usage.residentCellBytes).toBeLessThan(residentBefore);
    expect(usage.evictedChunkCount).toBeGreaterThan(0);
  });

  it("受保护的区块不会被逐出（投射物 / 传送目标 / 战斗事件引用）", async () => {
    const persistence = new TestPersistence();
    const { world, center } = makeWorld("scheduler-protect", persistence);
    const chunk = world.bakedChunks()[0]!;
    world.residency.protect("projectile:1", [{ chunkX: chunk.chunkX, chunkZ: chunk.chunkZ }]);
    world.tickResidency(center.x + 10000, center.z + 10000, 0);
    await flush();
    expect(world.grid.getChunkResidency(chunk.chunkX, chunk.chunkZ)).toBe("resident");
    world.residency.release("projectile:1");
    world.tickResidency(center.x + 10000, center.z + 10000, 0);
    await flush();
    expect(world.grid.getChunkResidency(chunk.chunkX, chunk.chunkZ)).toBe("evicted");
  });

  it("滞回：玩家在活动半径内移动不会反复装卸区块", async () => {
    const persistence = new TestPersistence();
    const { world, center } = makeWorld("scheduler-hysteresis", persistence);
    // 活动半径内小幅移动 20 帧：不应产生任何逐出
    for (let i = 0; i < 20; i += 1) {
      world.tickResidency(center.x + (i % 4), center.z + (i % 3), i * 16);
      await flush();
    }
    const stats = world.residencyStats();
    expect(stats.evictedTotal).toBe(0);
    expect(stats.evictionFailures).toBe(0);
  });

  it("跑远之后走回来：区块被逐出再恢复，地形逐格一致", async () => {
    const persistence = new TestPersistence();
    const { world, center } = makeWorld("scheduler-roundtrip", persistence);
    const chunk = world.bakedChunks()[0]!;
    const dug = digOneCell(world, chunk.chunkX, chunk.chunkZ)!;
    const before = chunkChecksum(world.grid.getChunk(chunk.chunkX, chunk.chunkZ)!);

    const farX = center.x + 10000;
    world.tickResidency(farX, center.z + 10000, 0);
    await flush();
    expect(world.grid.getChunkResidency(chunk.chunkX, chunk.chunkZ)).toBe("evicted");

    // 走回来：加载有每帧预算（默认 2 块），所以要走几帧才补齐——这正是「不卡顿」的代价
    for (let frame = 0; frame < 40; frame += 1) {
      world.tickResidency(center.x, center.z, 8000 + frame * 16);
      await flush();
      if (world.grid.getChunkResidency(chunk.chunkX, chunk.chunkZ) === "resident") break;
    }
    expect(world.grid.getChunkResidency(chunk.chunkX, chunk.chunkZ)).toBe("resident");
    expect(chunkChecksum(world.grid.getChunk(chunk.chunkX, chunk.chunkZ)!)).toBe(before);
    expect(world.grid.readMaterialCell(dug.cellX, dug.cellZ)).toBe(EMPTY_MATERIAL);
  });
});

/** 让 persist 一直挂着的端口：用来制造「写盘窗口内区块又被改了」的真实竞态 */
class HeldPersistence extends TestPersistence {
  held = false;
  #release: (() => void) | null = null;

  override persist(address: ChunkKey): Promise<PersistOutcome> {
    if (!this.held) return super.persist(address);
    return new Promise((resolve) => {
      this.#release = () => resolve(super.persist(address));
    });
  }

  releaseNow(): void {
    const release = this.#release;
    this.#release = null;
    release?.();
  }
}

describe("逐出协议的不变量（写盘窗口与拒绝路径）", () => {
  it("写盘窗口内区块又被改过：拒绝 detach，绝不留下「存储里是旧副本」", () => {
    const persistence = new HeldPersistence();
    const { world } = makeWorld("evict-window-race", persistence);
    const chunk = world.bakedChunks()[0]!;
    const address: ChunkKey = { layer: 0, chunkX: chunk.chunkX, chunkZ: chunk.chunkZ };
    // 1) 先按调度器的顺序 stage 一份载荷
    const payload = world.readChunkPayload(chunk.chunkX, chunk.chunkZ);
    expect(payload).toBeTruthy();
    expect(persistence.stage(address, payload!)).toBe(true);
    // 2) persist 还没提交（IndexedDB 事务在飞），窗口内玩家又挖了一格
    expect(digOneCell(world, chunk.chunkX, chunk.chunkZ)).toBeTruthy();
    // 3) 此时放开 detach 就等于把「旧副本」当成已落盘的权威数据：必须拒绝
    expect(world.detachPersistedChunk(chunk.chunkX, chunk.chunkZ)).toBe(false);
    expect(world.grid.getChunkResidency(chunk.chunkX, chunk.chunkZ)).toBe("resident");
    // 4) 重新 stage（内容已是修改后的）才能安全逐出，并且恢复后逐格一致
    const fresh = world.readChunkPayload(chunk.chunkX, chunk.chunkZ);
    expect(fresh).toBeTruthy();
    persistence.stage(address, fresh!);
    expect(world.detachPersistedChunk(chunk.chunkX, chunk.chunkZ)).toBe(true);
    expect(world.grid.getChunkResidency(chunk.chunkX, chunk.chunkZ)).toBe("evicted");
    expect(world.loadChunkNow(chunk.chunkX, chunk.chunkZ)).toBe("restored");
    expect(world.currentChunkChecksum(chunk.chunkX, chunk.chunkZ)).toBe(fresh!.checksum);
  });

  it("persist 承诺被拒绝时：pending 名额必须清理，否则整局停止逐出", async () => {
    const persistence = new TestPersistence();
    const world = new WorldRuntime({
      seedInput: "evict-reject",
      persistence,
      residency: { activeRadius: 1, prefetchRadius: 2, evictRadius: 3, minResidentMs: 0, loadBudgetPerFrame: 0 },
    });
    const spawn = world.findSpawnPoint();
    world.ensureAround(spawn.x, spawn.z, 1);
    const chunk = world.bakedChunks()[0]!;
    expect(digOneCell(world, chunk.chunkX, chunk.chunkZ)).toBeTruthy();
    // 让 persist 抛异常（不是返回 ok:false）：这条路径以前会把 pending 永久占住
    persistence.persist = () => Promise.reject(new Error("注入写入异常"));
    const far = { x: spawn.x + 10000, z: spawn.z + 10000 };
    for (let frame = 0; frame < 8; frame += 1) {
      world.tickResidency(far.x, far.z, 1000 + frame * 16);
      await flush();
    }
    const stats = world.residencyStats();
    expect(stats.evictionFailures).toBeGreaterThan(0);
    expect(stats.lastFailure ?? "").toContain("写入异常");
    expect(stats.pendingEvictions).toBe(0);
    // 区块一次都没被释放：内存与存储都还在，数据没丢
    expect(world.grid.getChunkResidency(chunk.chunkX, chunk.chunkZ)).toBe("resident");
  });
});
