import { describe, expect, it } from "vitest";
import {
  ChunkDataMismatchError,
  ChunkRecoveryError,
  DEFAULT_MATERIAL_IDS,
  MemoryChunkStore,
  WorldGrid,
  validateWorld,
  type ChunkGenerator,
} from "../src/index";
import { worldSignature } from "./helpers";

const ROCK = DEFAULT_MATERIAL_IDS.rock;
const DIRT = DEFAULT_MATERIAL_IDS.dirt;
const EMPTY = DEFAULT_MATERIAL_IDS.empty;

/**
 * 区块逐出 / 恢复的核心行为。
 *
 * 这一组测试守的是同一件事：**区块离开内存再回来，世界必须一模一样**。
 * 地形是玩家唯一的进度载体，丢一格都是数据丢失。
 */

/** 一片指定单元范围内的地形快照（逐格材质 + 累积伤害），用于逐格比对。 */
function captureCells(
  grid: WorldGrid,
  minCellX: number,
  minCellZ: number,
  maxCellX: number,
  maxCellZ: number,
): number[] {
  const cells: number[] = [];
  for (let cellZ = minCellZ; cellZ <= maxCellZ; cellZ += 1) {
    for (let cellX = minCellX; cellX <= maxCellX; cellX += 1) {
      const sample = grid.getCellAtCell(cellX, cellZ);
      cells.push(sample.material, sample.damage);
    }
  }
  return cells;
}

/** 简单的确定性生成器：整块铺同一种物质（模拟 worldgen 的「同种子同结果」）。 */
function fillGenerator(id: string, material: number): ChunkGenerator {
  return {
    id,
    generate(_address, sink) {
      sink.fill(material);
    },
  };
}

describe("修改过的区块：逐出 → 恢复后逐格一致", () => {
  it("挖洞 + 放置方块之后逐出再读回，材质与耐久完全不变", () => {
    const store = new MemoryChunkStore();
    const grid = new WorldGrid({ chunkStore: store });
    grid.ensureChunk(0, 0, 0, ROCK);
    grid.damageCircle(20.5, 20.5, 5, 2000); // 挖出一个洞
    grid.setMaterial(2.5, 2.5, DIRT); // 再放一块别的物质

    const before = captureCells(grid, 0, 0, 63, 63);
    const signatureBefore = worldSignature(grid);
    expect(grid.getChunkState(0, 0).modified).toBe(true);

    const info = grid.evictChunk(0, 0);
    expect(info.recovery).toBe("stored"); // 被改过 → 必须落存储
    expect(info.modified).toBe(true);
    expect(info.persisted).toBe(true);
    expect(store.has(0, 0, 0)).toBe(true);

    expect(grid.getChunkResidency(0, 0)).toBe("evicted");
    expect(grid.isChunkLoaded(0, 0)).toBe(false);
    expect(grid.chunkCount).toBe(0);
    expect(grid.evictedChunkCount).toBe(1);

    const chunk = grid.loadChunk(0, 0);
    expect(chunk).toBeDefined();
    expect(grid.getChunkResidency(0, 0)).toBe("resident");
    expect(grid.evictedChunkCount).toBe(0);
    expect(captureCells(grid, 0, 0, 63, 63)).toEqual(before);
    expect(worldSignature(grid)).toBe(signatureBefore);
    expect(validateWorld(grid).valid).toBe(true);
  });

  it("部分伤害（没打碎）也要原样保留：伤害是玩家进度的另一半", () => {
    const grid = new WorldGrid({ chunkStore: new MemoryChunkStore() });
    grid.setMaterial(0.5, 0.5, DIRT); // 泥土耐久 80
    grid.damageCell(0.5, 0.5, 40);

    const before = grid.getCell(0.5, 0.5);
    expect(before.damage).toBe(40);
    expect(before.remaining).toBe(40);

    grid.evictChunk(0, 0);
    grid.loadChunk(0, 0);

    const after = grid.getCell(0.5, 0.5);
    expect(after.material).toBe(DIRT);
    expect(after.damage).toBe(40);
    expect(after.remaining).toBe(40);
    // 再打 40 点就该碎：耐久进度没有丢
    expect(grid.damageCell(0.5, 0.5, 40).removed).toBe(true);
    expect(grid.getMaterialAt(0.5, 0.5)).toBe(EMPTY);
  });

  it("多次逐出 / 恢复不产生任何状态漂移", () => {
    const grid = new WorldGrid({ chunkStore: new MemoryChunkStore() });
    grid.ensureChunk(0, 0, 0, ROCK);
    grid.damageCircle(10.5, 40.5, 4, 1500);
    grid.damageCell(50.5, 50.5, 100); // 只掉血不碎

    const before = captureCells(grid, 0, 0, 63, 63);
    const signatureBefore = worldSignature(grid);
    const revisionBefore = grid.getChunkState(0, 0).revision;
    expect(revisionBefore).toBeGreaterThan(1);

    for (let round = 0; round < 5; round += 1) {
      grid.evictChunk(0, 0);
      expect(grid.chunkCount).toBe(0);
      grid.loadChunk(0, 0);
      expect(captureCells(grid, 0, 0, 63, 63)).toEqual(before);
      expect(worldSignature(grid)).toBe(signatureBefore);
      // revision 是「数据被改过几次」的计数，逐出/恢复不改变数据，因此它不能漂
      expect(grid.getChunkState(0, 0).revision).toBe(revisionBefore);
    }
    expect(validateWorld(grid).valid).toBe(true);
  });

  it("跨区块的地形破坏：两个区块分别逐出后依然能拼回完整的洞", () => {
    const grid = new WorldGrid({ chunkStore: new MemoryChunkStore() });
    grid.ensureChunk(0, 0, 0, ROCK);
    grid.ensureChunk(1, 0, 0, ROCK);
    // 爆心正好压在 x=64 的区块接缝左侧，爆炸必然跨过接缝
    const boom = grid.damageCircle(63.5, 30.5, 6, 2000);
    expect(boom.damagedChunks).toHaveLength(2);
    expect(boom.cellsRemoved).toBeGreaterThan(0);

    const before = captureCells(grid, 56, 24, 71, 37);
    const rayBefore = grid.castTerrainRay({ x: 56.5, z: 30.5 }, { x: 1, z: 0 }, 20);
    const circleBefore = grid.queryTerrainCircle(64.5, 30.5, 1.5);

    grid.evictChunk(0, 0);
    grid.evictChunk(1, 0);
    expect(grid.knownChunkCount).toBe(2);

    grid.loadChunk(0, 0);
    grid.loadChunk(1, 0);

    expect(captureCells(grid, 56, 24, 71, 37)).toEqual(before);
    // 恢复后碰撞 / 射线查询必须与逐出前完全一致（含法线与命中距离）
    expect(JSON.stringify(grid.castTerrainRay({ x: 56.5, z: 30.5 }, { x: 1, z: 0 }, 20))).toBe(
      JSON.stringify(rayBefore),
    );
    expect(JSON.stringify(grid.queryTerrainCircle(64.5, 30.5, 1.5))).toBe(JSON.stringify(circleBefore));
    expect(validateWorld(grid).valid).toBe(true);
  });
});

describe("逐出不丢未消费的通知", () => {
  it("逐出前产生的事件与权威汇总，在逐出之后依然完整", () => {
    const grid = new WorldGrid({ chunkStore: new MemoryChunkStore() });
    grid.ensureChunk(0, 0, 0, DIRT);
    // 清掉创建区块时产生的通知，只看爆炸产生的那一批
    grid.drainEvents();
    grid.takeChangedChunks();

    const boom = grid.damageCircle(30.5, 30.5, 4, 2000);
    expect(grid.pendingEventCount).toBeGreaterThan(0);

    grid.evictChunk(0, 0);

    // 1) 逐格事件没有被逐出吃掉
    const events = grid.drainEvents();
    const removedEvents = events.filter((event) => event.kind === "cell-removed");
    expect(removedEvents).toHaveLength(boom.cellsRemoved);
    // 2) 逐出本身也留下了一条可丢弃通知
    expect(events.some((event) => event.kind === "chunk-evicted")).toBe(true);

    // 3) 权威汇总（不丢、不依赖事件队列）仍然报得出这个区块的破坏量
    const changes = grid.takeChangedChunks();
    expect(changes).toHaveLength(1);
    expect(changes[0]?.x).toBe(0);
    expect(changes[0]?.z).toBe(0);
    expect(changes[0]?.cellsRemoved).toBe(boom.cellsRemoved);
    expect(changes[0]?.removedByMaterial[DIRT]).toBe(boom.cellsRemoved);
  });

  it("drainEvictedChunks 不丢、去重、可按坐标排序；重复逐出只通知一次", () => {
    const grid = new WorldGrid({ chunkStore: new MemoryChunkStore() });
    grid.ensureChunk(0, 0, 0, ROCK);
    grid.ensureChunk(-1, 0, 0, ROCK);
    grid.ensureChunk(0, -1, 0, ROCK);

    grid.evictChunk(0, 0);
    grid.evictChunk(-1, 0);
    grid.evictChunk(0, 0); // 幂等：已经在索引里，不会重复通知
    grid.evictChunk(0, -1);

    expect(grid.drainEvictedChunks().map((a) => [a.x, a.z])).toEqual([
      [-1, 0],
      [0, -1],
      [0, 0],
    ]);
    // 取走即清空
    expect(grid.drainEvictedChunks()).toEqual([]);
    expect(grid.pendingEvictionNoticeCount).toBe(0);
  });
});

describe("已逐出的区块绝不被当成空气", () => {
  it("状态查询、射线、圆形查询都如实报告「不可判定」", () => {
    const grid = new WorldGrid({ chunkStore: new MemoryChunkStore() });
    grid.ensureChunk(0, 0, 0, ROCK);
    const info = grid.evictChunk(0, 0);

    // 单元级：仍是「未加载」，不是「空气」
    expect(grid.getCellStatus(0.5, 0.5)).toBe("unloaded");
    expect(grid.isSolidKnown(0.5, 0.5)).toBeNull();
    expect(grid.readMaterialAt(0.5, 0.5)).toBeNull();
    expect(grid.getCell(0.5, 0.5).status).toBe("unloaded");
    expect(grid.getCell(0.5, 0.5).exists).toBe(false);

    // 区块级：能分清「已逐出」和「从未生成」
    expect(grid.getChunkResidency(0, 0)).toBe("evicted");
    expect(grid.getChunkState(0, 0)).toMatchObject({
      loaded: false,
      residency: "evicted",
      recovery: "stored",
      // 内容来自生成器填充，所以不算「被玩法修改过」；
      // 但没配置生成器时恢复方式保守地选了 stored，因为 world-core 不会替调用方假设「能重建」
      modified: false,
    });
    expect(grid.getCellStatus(5000.5, 5000.5)).toBe("unloaded");
    expect(grid.getChunkResidency(5000, 5000)).toBe("ungenerated");

    // 射线：没命中，但明确标记「穿过了不可判定区域」
    const ray = grid.castTerrainRay({ x: 0.5, z: 0.5 }, { x: 1, z: 0 }, 10);
    expect(ray.hit).toBeNull();
    expect(ray.crossedUnloaded).toBe(true);
    expect(ray.crossedEvicted).toBe(true);

    // 圆形查询：blocked=false 不等于安全
    const circle = grid.queryTerrainCircle(0.5, 0.5, 2);
    expect(circle.blocked).toBe(false);
    expect(circle.touchesUnloaded).toBe(true);
    expect(circle.touchesEvicted).toBe(true);

    // 爆炸：只统计、不动数据、不顺手读回
    const boom = grid.explode({ x: 0.5, z: 0.5, radius: 8, power: 5000 });
    expect(boom.cellsEvicted).toBeGreaterThan(0);
    expect(boom.incomplete).toBe(true);
    expect(boom.cellsRemoved).toBe(0);
    expect(grid.getChunkResidency(0, 0)).toBe("evicted");

    // 单格伤害：热路径里不做 I/O，明确返回 evicted-chunk
    const damage = grid.damageCell(0.5, 0.5, 5000);
    expect(damage.reason).toBe("evicted-chunk");
    expect(damage.changed).toBe(false);

    // 数据本身没有被上面这些查询/攻击改动
    grid.loadChunk(0, 0);
    expect(grid.getCell(0.5, 0.5).material).toBe(ROCK);
    expect(grid.getCell(0.5, 0.5).damage).toBe(0);
    expect(grid.getChunkState(0, 0).revision).toBe(info.revision);
  });
});

describe("未修改的区块靠确定性种子重建", () => {
  it("没有存储也能逐出并读回（recovery = regenerate）", () => {
    const grid = new WorldGrid({ chunkGenerator: fillGenerator("gen-v1", ROCK) });
    grid.ensureChunk(0, 0, 0, ROCK);
    expect(grid.getChunkState(0, 0).modified).toBe(false);

    const info = grid.evictChunk(0, 0);
    expect(info.recovery).toBe("regenerate");
    expect(info.generatorId).toBe("gen-v1");
    expect(info.persisted).toBe(true); // 不需要存储，也不存在「还在路上」的载荷

    expect(grid.chunkCount).toBe(0);
    expect(grid.getChunkResidency(0, 0)).toBe("evicted");

    const chunk = grid.loadChunk(0, 0);
    expect(chunk?.material[0]).toBe(ROCK);
    expect(chunk?.material[chunk.cellCount - 1]).toBe(ROCK);
    expect(grid.getChunkState(0, 0).revision).toBe(info.revision);
    expect(grid.getChunkState(0, 0).modified).toBe(false);
  });

  it("生成器输出变了：报错而不是悄悄换一块地形", () => {
    const grid = new WorldGrid({ chunkGenerator: fillGenerator("gen-v1", ROCK) });
    grid.ensureChunk(0, 0, 0, ROCK);
    grid.evictChunk(0, 0);

    // 同 id 但输出不同（模拟「生成器被改坏了 / 不再确定性」）
    grid.setChunkGenerator(fillGenerator("gen-v1", DIRT));
    expect(() => grid.loadChunk(0, 0)).toThrow(ChunkDataMismatchError);
    // 失败不能把索引弄丢：区块仍然是「已逐出」，可以换回正确的生成器再试
    expect(grid.getChunkResidency(0, 0)).toBe("evicted");
    grid.setChunkGenerator(fillGenerator("gen-v1", ROCK));
    expect(grid.loadChunk(0, 0)?.material[0]).toBe(ROCK);
  });

  it("生成器标识不一致：直接拒绝，不猜", () => {
    const grid = new WorldGrid({ chunkGenerator: fillGenerator("gen-v1", ROCK) });
    grid.ensureChunk(0, 0, 0, ROCK);
    grid.evictChunk(0, 0);
    grid.setChunkGenerator(fillGenerator("gen-v2", ROCK));
    expect(() => grid.loadChunk(0, 0)).toThrow(/生成器标识不一致/);
  });
});

describe("拒绝不安全的内存释放", () => {
  it("既没有 ChunkStore 也没有生成器：修改过的区块拒绝逐出", () => {
    const grid = new WorldGrid();
    grid.ensureChunk(0, 0, 0, ROCK);
    grid.damageCell(0.5, 0.5, 10); // 改成 modified

    expect(() => grid.evictChunk(0, 0)).toThrow(/没有配置 ChunkStore/);
    // 失败不改变状态：区块还在内存里，数据没丢
    expect(grid.getChunkResidency(0, 0)).toBe("resident");
    expect(grid.chunkCount).toBe(1);
    expect(grid.evictedChunkCount).toBe(0);
  });

  it("边界与幂等：未生成 / 重复调用 / 错误载荷都给出确定行为", () => {
    const store = new MemoryChunkStore();
    const grid = new WorldGrid({ chunkStore: store });

    // 从未生成的区块：没有东西可加载，逐出则属于调用方 bug
    expect(grid.loadChunk(5, 5)).toBeUndefined();
    expect(() => grid.evictChunk(5, 5)).toThrow(RangeError);
    expect(() => grid.restoreEvictedChunk(5, 5, 0, {
      layer: 0,
      chunkX: 5,
      chunkZ: 5,
      size: 64,
      revision: 1,
      modified: true,
      checksum: 0,
      material: new Uint16Array(4096),
      damage: new Uint16Array(4096),
    })).toThrow(ChunkRecoveryError);
    expect(() => grid.markChunkPersisted(5, 5)).toThrow(RangeError);

    // 重复逐出是幂等的
    grid.ensureChunk(0, 0, 0, ROCK);
    const first = grid.evictChunk(0, 0);
    const second = grid.evictChunk(0, 0);
    expect(second).toBe(first);

    // 长度不对的载荷：拒绝，而不是写进半截地形
    expect(() => grid.restoreEvictedChunk(0, 0, 0, {
      layer: 0,
      chunkX: 0,
      chunkZ: 0,
      size: 64,
      revision: first.revision,
      modified: true,
      checksum: first.checksum,
      material: new Uint16Array(10),
      damage: new Uint16Array(10),
    })).toThrow(/载荷长度异常/);
  });
});

describe("按距离释放远区块", () => {
  it("evictChunksOutside 只逐出远处的区块，按距离从远到近处理", () => {
    const store = new MemoryChunkStore();
    const grid = new WorldGrid({ chunkStore: store });
    for (let chunkX = -2; chunkX <= 2; chunkX += 1) {
      for (let chunkZ = -2; chunkZ <= 2; chunkZ += 1) {
        grid.ensureChunk(chunkX, chunkZ, 0, ROCK);
      }
    }
    expect(grid.chunkCount).toBe(25);

    // 以 (0,0) 区块的中心为参考点，半径正好覆盖 3×3 个区块（每格 64 世界单位，对角 90.5）
    const evicted = grid.evictChunksOutside({ x: 32, z: 32 }, 120);
    expect(evicted).toHaveLength(16);
    expect(grid.chunkCount).toBe(9);
    expect(grid.evictedChunkCount).toBe(16);
    for (let chunkX = -1; chunkX <= 1; chunkX += 1) {
      for (let chunkZ = -1; chunkZ <= 1; chunkZ += 1) {
        expect(grid.getChunkResidency(chunkX, chunkZ)).toBe("resident");
      }
    }

    // 最远的四角（距离 181，并列按坐标打破）先被释放，最近的一环（距离 128）留到最后
    expect([evicted[0]?.chunkX, evicted[0]?.chunkZ]).toEqual([-2, -2]);
    const last = evicted[evicted.length - 1];
    expect([last?.chunkX, last?.chunkZ]).toEqual([2, 0]);

    // 读回来以后，25 个区块都能拿到完整数据
    for (const info of evicted) grid.loadChunk(info.chunkX, info.chunkZ);
    expect(grid.chunkCount).toBe(25);
    expect(grid.evictedChunkCount).toBe(0);
    expect(validateWorld(grid).valid).toBe(true);
  });

  it("removeChunk 会连持久化载荷一起删掉（彻底遗忘，与逐出不同）", () => {
    const store = new MemoryChunkStore();
    const grid = new WorldGrid({ chunkStore: store });
    grid.ensureChunk(0, 0, 0, ROCK);
    grid.damageCell(0.5, 0.5, 100);
    grid.evictChunk(0, 0);
    expect(store.has(0, 0, 0)).toBe(true);

    expect(grid.removeChunk(0, 0)).toBe(true);
    expect(grid.getChunkResidency(0, 0)).toBe("ungenerated");
    expect(store.has(0, 0, 0)).toBe(false);
    expect(grid.evictedChunkCount).toBe(0);
    // 已经没有记录，自然不能再按载荷恢复
    expect(() => grid.restoreEvictedChunk(0, 0, 0, {
      layer: 0,
      chunkX: 0,
      chunkZ: 0,
      size: 64,
      revision: 1,
      modified: true,
      checksum: 0,
      material: new Uint16Array(4096),
      damage: new Uint16Array(4096),
    })).toThrow(ChunkRecoveryError);
  });
});
