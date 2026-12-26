import { describe, expect, it } from "vitest";
import {
  ChunkDataMismatchError,
  DEFAULT_MATERIAL_IDS,
  MemoryChunkStore,
  RleChunkStore,
  WorldGrid,
  createWorldSnapshot,
  decodeRle,
  encodeRle,
  restoreWorldSnapshot,
  validateWorld,
} from "../src/index";
import { mulberry32, worldSignature } from "./helpers";

const ROCK = DEFAULT_MATERIAL_IDS.rock;
const DIRT = DEFAULT_MATERIAL_IDS.dirt;

/**
 * 持久化端口、内存账目与存档完整性。
 *
 * 这一组守的是「逐出真的省了内存」和「存档不会因为逐出而变残缺」两件事——
 * 前者如果只是嘴上说说，长期探索一样会被内存打爆；后者出问题就是玩家进度丢失。
 */

describe("ChunkStore 参考实现的数据独立性", () => {
  it("save / load 都做拷贝：数组不共享，任何一方写入都不会污染另一方", () => {
    const store = new MemoryChunkStore();
    const material = new Uint16Array(4).fill(ROCK);
    const damage = new Uint16Array(4);

    store.save({
      layer: 0,
      chunkX: 0,
      chunkZ: 0,
      size: 2,
      revision: 1,
      modified: true,
      checksum: 0,
      material,
      damage,
    });
    // 写入源数组不能影响已存的载荷
    material[0] = DIRT;
    expect(store.load(0, 0, 0)?.material[0]).toBe(ROCK);

    // 读出来的数组也不能是内部引用
    const loaded = store.load(0, 0, 0);
    loaded!.material[1] = DIRT;
    expect(store.load(0, 0, 0)?.material[1]).toBe(ROCK);

    expect(store.size).toBe(1);
    expect(store.keys()).toEqual([{ layer: 0, chunkX: 0, chunkZ: 0 }]);
    expect(store.delete(0, 0, 0)).toBe(true);
    expect(store.has(0, 0, 0)).toBe(false);
    expect(store.size).toBe(0);
  });

  it("RLE 编解码可以无损往返（含随机地形与长游程）", () => {
    const uniform = new Uint16Array(4096).fill(ROCK);
    expect(decodeRle(encodeRle(uniform), 4096)).toEqual(uniform);

    const random = new Uint16Array(4096);
    const random32 = mulberry32(7);
    for (let index = 0; index < random.length; index += 1) {
      random[index] = random32() < 0.85 ? ROCK : DIRT;
    }
    expect(decodeRle(encodeRle(random), 4096)).toEqual(random);

    // 单游程最长 0xffff：超过必须切成多个 run，解码后仍完全一致
    const long = new Uint16Array(200000).fill(ROCK);
    expect(decodeRle(encodeRle(long), long.length)).toEqual(long);
  });

  it("RLE 载荷损坏时抛错，而不是解出一块半截地形", () => {
    expect(() => decodeRle(new Uint8Array([1, 2, 3]), 4)).toThrow(/整数倍/);
    // 单 run 声明长度 5，但目标只有 4 格
    expect(() => decodeRle(new Uint8Array([1, 0, 5, 0]), 4)).toThrow(/越界/);
    // 游程总长不够（只覆盖 2 格）
    expect(() => decodeRle(new Uint8Array([1, 0, 2, 0]), 4)).toThrow(/不完整/);
  });
});

describe("大量区块逐出后的内存变化", () => {
  it("64 个区块逐出后常驻内存归零，RLE 载荷只剩几百字节", () => {
    const store = new RleChunkStore();
    const grid = new WorldGrid({ chunkStore: store });
    for (let chunkX = 0; chunkX < 8; chunkX += 1) {
      for (let chunkZ = 0; chunkZ < 8; chunkZ += 1) {
        grid.ensureChunk(chunkX, chunkZ, 0, ROCK);
      }
    }

    const before = grid.memoryUsage();
    expect(before.residentChunkCount).toBe(64);
    expect(before.evictedChunkCount).toBe(0);
    // 64 区块 × 64×64 单元 × 4 字节 = 1 MiB 的逐格数据
    expect(before.residentCellBytes).toBe(64 * 64 * 64 * 4);
    const signatureBefore = worldSignature(grid);

    for (let chunkX = 0; chunkX < 8; chunkX += 1) {
      for (let chunkZ = 0; chunkZ < 8; chunkZ += 1) {
        grid.evictChunk(chunkX, chunkZ);
      }
    }

    const after = grid.memoryUsage();
    // world-core 持有的逐格数据必须真的归零
    expect(after.residentChunkCount).toBe(0);
    expect(after.residentCellBytes).toBe(0);
    expect(after.evictedChunkCount).toBe(64);
    // 索引只是元信息：总量不到被释放数据的 2%
    expect(after.evictedIndexBytes).toBeLessThan(before.residentCellBytes / 50);
    // RLE 之后载荷本身也很小：全岩石 + 全无伤害，每区块两个 run 共 8 字节
    expect(store.byteSize).toBeLessThanOrEqual(64 * 16);

    // 全部读回来，世界必须与逐出前逐格一致
    for (let chunkX = 0; chunkX < 8; chunkX += 1) {
      for (let chunkZ = 0; chunkZ < 8; chunkZ += 1) {
        grid.loadChunk(chunkX, chunkZ);
      }
    }
    expect(grid.memoryUsage().residentCellBytes).toBe(before.residentCellBytes);
    expect(worldSignature(grid)).toBe(signatureBefore);
    expect(validateWorld(grid).valid).toBe(true);
  });
});

describe("异步存储的两步协议", () => {
  it("detachChunk 立刻释放内存，载荷确认落盘后才能读回", () => {
    const store = new MemoryChunkStore();
    const grid = new WorldGrid({ chunkStore: store });
    grid.ensureChunk(0, 0, 0, ROCK);
    grid.damageCircle(10.5, 10.5, 3, 1500);
    const before = worldSignature(grid);

    // 第一步：内存立刻释放，载荷交给调用方异步写
    const { info, payload } = grid.detachChunk(0, 0);
    expect(info.persisted).toBe(false);
    expect(info.recovery).toBe("stored");
    expect(grid.chunkCount).toBe(0);
    expect(grid.getChunkResidency(0, 0)).toBe("evicted");

    // 还没确认落盘 → 拒绝恢复（“数据还在路上”不能当成“数据在存储里”）
    expect(() => grid.loadChunk(0, 0)).toThrow(/还没确认写入存储/);

    // 第二步：异步写入完成
    store.save(payload);
    grid.markChunkPersisted(0, 0);
    expect(grid.getEvictedChunkInfo(0, 0)?.persisted).toBe(true);

    expect(grid.loadChunk(0, 0)).toBeDefined();
    expect(worldSignature(grid)).toBe(before);
  });

  it("restoreEvictedChunk 允许直接把载荷喂回来（不经过存储端口）", () => {
    const grid = new WorldGrid({ chunkStore: new MemoryChunkStore() });
    grid.ensureChunk(0, 0, 0, ROCK);
    grid.setMaterial(5.5, 5.5, DIRT);
    const before = worldSignature(grid);

    const { payload } = grid.detachChunk(0, 0);
    const chunk = grid.restoreEvictedChunk(0, 0, 0, payload);
    expect(chunk.getMaterial(5, 5)).toBe(DIRT);
    expect(worldSignature(grid)).toBe(before);

    // 载荷被篡改（例如存储损坏）时拒绝恢复
    grid.detachChunk(0, 0);
    const tampered = { ...payload, material: payload.material.slice() };
    tampered.material[0] = DIRT;
    expect(() => grid.restoreEvictedChunk(0, 0, 0, tampered)).toThrow(ChunkDataMismatchError);
    expect(grid.getChunkResidency(0, 0)).toBe("evicted");
  });
});

describe("存档不会因为逐出而残缺", () => {
  it("常驻与已逐出混合时，快照依然覆盖全部区块且可完整恢复", () => {
    const store = new MemoryChunkStore();
    const grid = new WorldGrid({ chunkStore: store });
    grid.ensureChunk(0, 0, 0, ROCK);
    grid.ensureChunk(1, 0, 0, DIRT);
    grid.ensureChunk(0, 1, 0, ROCK);
    grid.damageCircle(30.5, 30.5, 5, 2000);
    grid.damageCell(70.5, 10.5, 40); // 只掉血不碎

    const signatureBefore = worldSignature(grid);
    const snapshotBefore = createWorldSnapshot(grid);
    expect(snapshotBefore.chunks).toHaveLength(3);

    // 逐出一半，另一半留在内存里
    grid.evictChunk(1, 0);
    grid.evictChunk(0, 1);
    expect(grid.chunkCount).toBe(1);
    expect(grid.evictedChunkCount).toBe(2);

    const snapshot = createWorldSnapshot(grid);
    expect(snapshot.chunks).toHaveLength(3); // 逐出的区块没有被漏掉
    expect(snapshot.checksum).toBe(snapshotBefore.checksum); // 逐出不影响存档内容
    expect(snapshot.chunks.map((c) => [c.chunkX, c.chunkZ])).toEqual([
      [0, 0],
      [0, 1],
      [1, 0],
    ]);

    // 导出快照不应该改变驻留状态
    expect(grid.evictedChunkCount).toBe(2);

    // 用快照重建世界：逐格一致，且全部常驻
    const restored = restoreWorldSnapshot(snapshot);
    expect(restored.chunkCount).toBe(3);
    expect(restored.evictedChunkCount).toBe(0);
    expect(worldSignature(restored)).toBe(signatureBefore);
    expect(validateWorld(restored).valid).toBe(true);
  });

  it("拿不到已逐出区块的数据时，快照宁可报错也不悄悄少写", () => {
    const store = new MemoryChunkStore();
    const grid = new WorldGrid({ chunkStore: store });
    grid.ensureChunk(0, 0, 0, ROCK);
    grid.damageCell(0.5, 0.5, 100);
    const { payload } = grid.detachChunk(0, 0);

    // 端口被摘掉：world-core 自己找不到载荷
    grid.setChunkStore(undefined);
    expect(() => createWorldSnapshot(grid)).toThrow(/取不到数据/);

    // 存档层完全可以用自己的数据源补上（这就是给 Save Core 的接口）
    const snapshot = createWorldSnapshot(grid, {
      resolveEvictedChunk: (info) =>
        info.chunkX === 0 && info.chunkZ === 0 ? payload : undefined,
    });
    expect(snapshot.chunks).toHaveLength(1);
    // 通过 Save Core 恢复后，这份载荷仍然能正常读回世界
    grid.setChunkStore(store);
    store.save(payload);
    grid.markChunkPersisted(0, 0);
    expect(grid.loadChunk(0, 0)).toBeDefined();
    expect(grid.getCell(0.5, 0.5).material).toBe(DEFAULT_MATERIAL_IDS.rock);
  });
});
