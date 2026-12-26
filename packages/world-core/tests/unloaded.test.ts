import { describe, expect, it } from "vitest";
import { DEFAULT_MATERIAL_IDS, WorldGrid } from "../src/index";

const ROCK = DEFAULT_MATERIAL_IDS.rock;
const EMPTY = DEFAULT_MATERIAL_IDS.empty;

/**
 * 「未加载 ≠ 空气」契约测试。
 *
 * 未生成的区块里什么都可能是石头。如果把未知当空气，
 * 流式加载时玩家可以直接穿过还没生成的墙——这类 bug 一旦进入手感就很难查。
 * 所以这里逐条锁死三态查询、以及碰撞/射线/破坏在未加载区域的返回值。
 */

describe("区块加载状态查询（无副作用）", () => {
  it("未生成的区块可以查到「未加载」，且不会因此创建区块", () => {
    const grid = new WorldGrid();

    const state = grid.getChunkState(3, -2);
    expect(state).toEqual({
      loaded: false,
      layer: 0,
      chunkX: 3,
      chunkZ: -2,
      revision: 0,
      dirty: false,
      residency: "ungenerated",
      modified: false,
    });
    expect(grid.isChunkLoaded(3, -2)).toBe(false);
    expect(grid.isLoadedAt(3 * 64 + 0.5, -2 * 64 + 0.5)).toBe(false);
    expect(grid.isLoadedAtCell(200, -100)).toBe(false);
    expect(grid.chunkCount).toBe(0);
  });

  it("三态查询把「未加载」「空气」「实心」分开", () => {
    const grid = new WorldGrid();
    grid.ensureChunk(0, 0); // 已加载但全空气
    grid.setMaterial(10.5, 10.5, ROCK);

    expect(grid.getCellStatus(5.5, 5.5)).toBe("empty"); // 已加载的空气
    expect(grid.getCellStatus(10.5, 10.5)).toBe("solid");
    expect(grid.getCellStatus(5000.5, 5000.5)).toBe("unloaded"); // 未加载
  });

  it("getCell 的 status / exists 与三态一致", () => {
    const grid = new WorldGrid();
    grid.ensureChunk(0, 0);

    const unloaded = grid.getCell(5000.5, 0.5);
    expect(unloaded.status).toBe("unloaded");
    expect(unloaded.exists).toBe(false);
    expect(unloaded.solid).toBe(false);
    expect(unloaded.material).toBe(EMPTY); // 便利字段仍是空气，但 status 说明了真相

    const empty = grid.getCell(5.5, 5.5);
    expect(empty.status).toBe("empty");
    expect(empty.exists).toBe(true);

    grid.setMaterial(5.5, 5.5, ROCK);
    const solid = grid.getCell(5.5, 5.5);
    expect(solid.status).toBe("solid");
    expect(solid.exists).toBe(true);
    expect(solid.solid).toBe(true);
  });

  it("isSolidKnown 能回答「不知道」，isSolid 只是它的降级版本", () => {
    const grid = new WorldGrid();
    grid.ensureChunk(0, 0);
    grid.setMaterial(1.5, 1.5, ROCK);

    expect(grid.isSolidKnown(1.5, 1.5)).toBe(true);
    expect(grid.isSolidKnown(2.5, 2.5)).toBe(false); // 确实是空气
    expect(grid.isSolidKnown(5000.5, 5000.5)).toBeNull(); // 未知
    // isSolid 为了兼容保留了「未加载按可通行」的默认值，但绝不能作为权威判据
    expect(grid.isSolid(5000.5, 5000.5)).toBe(false);
  });

  it("readMaterialAt 区分 null 与空气，getMaterialAt 是它的便利包装", () => {
    const grid = new WorldGrid();
    grid.ensureChunk(0, 0);

    expect(grid.getMaterialAt(5.5, 5.5)).toBe(EMPTY);
    expect(grid.readMaterialAt(5.5, 5.5)).toBe(EMPTY);
    expect(grid.getMaterialAt(5000.5, 5000.5)).toBe(EMPTY);
    expect(grid.readMaterialAt(5000.5, 5000.5)).toBeNull();
  });

  it("区块写入后 revision / dirty 状态可查", () => {
    const grid = new WorldGrid();
    grid.setMaterial(0.5, 0.5, ROCK);
    const before = grid.getChunkState(0, 0);
    expect(before.loaded).toBe(true);
    expect(before.revision).toBeGreaterThanOrEqual(1);
    expect(before.dirty).toBe(true);

    grid.drainDirtyChunks();
    const after = grid.getChunkState(0, 0);
    expect(after.dirty).toBe(false);
    // drain 只清脏标记，不改 revision
    expect(after.revision).toBe(before.revision);
  });
});

describe("碰撞查询在未加载区域的行为", () => {
  it("射线经过未加载区块时会被标记，且不会谎报「畅通」", () => {
    const grid = new WorldGrid();
    grid.ensureChunk(0, 0); // 已加载的空气
    // 区块 1 故意不加载，区块 2 是岩石
    grid.ensureChunk(2, 0, 0, ROCK);

    const result = grid.castTerrainRay({ x: 0.5, z: 0.5 }, { x: 1, z: 0 }, 200);
    expect(result.hit?.cellX).toBe(128); // 命中区块 2 的第一格
    expect(result.hit?.distance).toBeCloseTo(127.5, 10);
    expect(result.crossedUnloaded).toBe(true); // 中间穿过了未加载的区块 1
    // 查询本身不会顺手加载区块
    expect(grid.isChunkLoaded(1, 0)).toBe(false);
  });

  it("整条射线都在未加载区域时：未命中 + crossedUnloaded", () => {
    const grid = new WorldGrid();
    const result = grid.castTerrainRay({ x: 0.5, z: 0.5 }, { x: 1, z: 0 }, 10);
    expect(result.hit).toBeNull();
    expect(result.crossedUnloaded).toBe(true);
    expect(result.cellsTested).toBe(11);
    expect(grid.chunkCount).toBe(0);
  });

  it("完全在已加载空气里射线的 crossedUnloaded 为 false", () => {
    const grid = new WorldGrid();
    grid.ensureChunk(0, 0);
    const result = grid.castTerrainRay({ x: 0.5, z: 0.5 }, { x: 1, z: 0 }, 10);
    expect(result.hit).toBeNull();
    expect(result.crossedUnloaded).toBe(false);
  });

  it("圆形查询会报告范围内是否存在未加载区块", () => {
    const grid = new WorldGrid();
    grid.ensureChunk(0, 0, 0, ROCK);

    // 完全落在区块 0 内
    const inside = grid.queryTerrainCircle(30.5, 30.5, 2);
    expect(inside.blocked).toBe(true);
    expect(inside.touchesUnloaded).toBe(false);

    // 跨越到未加载的区块 1（x >= 64）
    const crossing = grid.queryTerrainCircle(63.5, 30.5, 2);
    expect(crossing.touchesUnloaded).toBe(true);
    expect(crossing.blocked).toBe(true);
    expect(grid.isChunkLoaded(1, 0)).toBe(false);
  });

  it("全部压在未加载区块上的圆形查询：blocked = false 但明确标记未知", () => {
    const grid = new WorldGrid();
    const result = grid.queryTerrainCircle(500.5, 500.5, 1.5);
    expect(result.blocked).toBe(false);
    expect(result.touchesUnloaded).toBe(true);
    expect(result.contacts).toEqual([]);
    expect(grid.chunkCount).toBe(0);
  });
});

describe("破坏命令在未加载区域的行为", () => {
  it("damageCell 打到未加载区块：reason = unloaded-chunk，且不创建区块", () => {
    const grid = new WorldGrid();
    const result = grid.damageCell(5000.5, 5000.5, 1000);

    expect(result.changed).toBe(false);
    expect(result.removed).toBe(false);
    expect(result.reason).toBe("unloaded-chunk");
    expect(result.appliedDamage).toBe(0);
    expect(grid.chunkCount).toBe(0);
    expect(grid.pendingEventCount).toBe(0);
  });

  it("damageCell 打到已加载的空气：reason = empty-cell（与未加载区分开）", () => {
    const grid = new WorldGrid();
    grid.ensureChunk(0, 0);
    const result = grid.damageCell(5.5, 5.5, 1000);
    expect(result.reason).toBe("empty-cell");
    expect(result.changed).toBe(false);
  });

  it("爆炸跨到未加载区块时会被标记 incomplete，已加载部分照常破坏", () => {
    const grid = new WorldGrid();
    grid.ensureChunk(0, 0, 0, ROCK);
    grid.drainDirtyChunks();

    // 岩石耐久 300、抗性 0.5 → power 2000 才能在爆心打碎
    const result = grid.damageCircle(62.5, 32.5, 6, 2000);

    expect(result.cellsDamaged).toBeGreaterThan(0); // 区块 0 内照样破坏
    expect(result.cellsRemoved).toBeGreaterThan(0);
    expect(result.cellsUnloaded).toBeGreaterThan(0); // 区块 1 未加载
    expect(result.incomplete).toBe(true);
    expect(grid.isChunkLoaded(1, 0)).toBe(false); // 不会被凭空创建
    expect(grid.chunkCount).toBe(1);
    // 已破坏的格立刻生效
    expect(grid.isSolid(62.5, 32.5)).toBe(false);
  });

  it("爆炸完全落在已加载区域时 incomplete 为 false", () => {
    const grid = new WorldGrid();
    grid.ensureChunk(0, 0, 0, ROCK);
    const result = grid.damageCircle(30.5, 30.5, 4, 400);
    expect(result.cellsUnloaded).toBe(0);
    expect(result.incomplete).toBe(false);
  });
});
