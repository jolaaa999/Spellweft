import { describe, expect, it } from "vitest";
import {
  DEFAULT_MATERIAL_IDS,
  MaterialRegistry,
  WorldGrid,
  createWorldSnapshot,
  defineMaterial,
  restoreWorldSnapshot,
  validateWorld,
  worldChecksum,
} from "../src/index";
import { fillCellRegion, fillWorldRect } from "./helpers";

const ROCK = DEFAULT_MATERIAL_IDS.rock;
const DIRT = DEFAULT_MATERIAL_IDS.dirt;
const EMPTY = DEFAULT_MATERIAL_IDS.empty;

/**
 * 边界测试：零伤害、异常参数、单元/区块精确边界、以及存档恢复后的查询行为。
 *
 * 这些用例的共同点是「只有在边界上才会出错」：
 * 平时跑得好好的，一到 x = 64 正好落在区块缝上、或者伤害被削到 0，就会静默错位/静默无效。
 */

describe("零伤害与无效破坏", () => {
  it("0 / 负数伤害不改变任何数据，也不会产生事件", () => {
    const grid = new WorldGrid();
    grid.setMaterial(0.5, 0.5, ROCK);
    grid.drainEvents();

    for (const amount of [0, -1, -1000]) {
      const result = grid.damageCell(0.5, 0.5, amount);
      expect(result.changed).toBe(false);
      expect(result.reason).toBe("no-effective-damage");
      expect(result.appliedDamage).toBe(0);
    }
    expect(grid.getCell(0.5, 0.5).damage).toBe(0);
    expect(grid.drainEvents()).toEqual([]);
  });

  it("极小伤害被下限抬到 1 点（不会出现打不动的墙）", () => {
    const grid = new WorldGrid();
    grid.setMaterial(0.5, 0.5, ROCK); // 抗性 0.5
    const result = grid.damageCell(0.5, 0.5, 0.5); // floor(0.25) = 0 → 抬到 1
    expect(result.appliedDamage).toBe(1);
    expect(result.damage).toBe(1);
    expect(result.reason).toBe("damaged");
  });

  it("NaN / Infinity 破坏力属于调用方 bug，直接抛错", () => {
    const grid = new WorldGrid();
    grid.setMaterial(0.5, 0.5, ROCK);
    expect(() => grid.damageCell(0.5, 0.5, Number.NaN)).toThrow(RangeError);
    expect(() => grid.damageCell(0.5, 0.5, Number.POSITIVE_INFINITY)).toThrow(RangeError);
    expect(grid.getCell(0.5, 0.5).damage).toBe(0);
  });

  it("零/负半径与零/负破坏力的爆炸是无操作", () => {
    const grid = new WorldGrid();
    fillCellRegion(grid, -2, -2, 2, 2, DIRT);
    grid.drainEvents();
    const revision = grid.worldRevision;

    for (const spec of [
      { radius: 0, power: 500 },
      { radius: -3, power: 500 },
      { radius: 3, power: 0 },
      { radius: 3, power: -500 },
    ]) {
      const result = grid.explode({ x: 0.5, z: 0.5, ...spec });
      expect(result.cellsRemoved).toBe(0);
      expect(result.cellsDamaged).toBe(0);
      expect(result.damagedChunks).toEqual([]);
    }
    expect(grid.worldRevision).toBe(revision);
    expect(grid.drainEvents()).toEqual([]);
  });

  it("异常坐标/参数会立刻抛错，不污染世界数据", () => {
    const grid = new WorldGrid();
    expect(() => grid.setMaterial(Number.NaN, 0.5, ROCK)).toThrow(RangeError);
    expect(() => grid.setMaterial(0.5, Number.POSITIVE_INFINITY, ROCK)).toThrow(RangeError);
    expect(() => grid.damageCircle(Number.NaN, 0, 3, 100)).toThrow(RangeError);
    expect(() => grid.damageCircle(0, 0, Number.NaN, 100)).toThrow(RangeError);
    expect(() => grid.damageCircle(0, 0, 3, Number.POSITIVE_INFINITY)).toThrow(RangeError);
    expect(() => grid.castTerrainRay({ x: Number.NaN, z: 0 }, { x: 1, z: 0 }, 10)).toThrow(RangeError);
    expect(grid.chunkCount).toBe(0);
  });

  it("超额破坏力不会溢出 Uint16：先摧毁，再归零", () => {
    const grid = new WorldGrid();
    grid.setMaterial(0.5, 0.5, ROCK);
    const result = grid.damageCell(0.5, 0.5, 1e9);
    expect(result.removed).toBe(true);
    expect(result.damage).toBe(0);
    const sample = grid.getCell(0.5, 0.5);
    expect(sample.material).toBe(EMPTY);
    expect(sample.damage).toBe(0);
  });

  it("耐久接近 Uint16 上限时累积伤害仍然精确", () => {
    const tough = new MaterialRegistry([
      defineMaterial({ id: 0, key: "empty", name: "空气", solid: false }),
      defineMaterial({ id: 1, key: "bedrock", name: "基岩", durability: 65535, resistance: 0 }),
    ]);
    const grid = new WorldGrid({ materials: tough });
    grid.setMaterial(0.5, 0.5, 1);

    grid.damageCell(0.5, 0.5, 60000);
    expect(grid.getCell(0.5, 0.5).damage).toBe(60000);
    expect(validateWorld(grid).valid).toBe(true);

    const second = grid.damageCell(0.5, 0.5, 60000);
    expect(second.removed).toBe(true);
    expect(grid.getCell(0.5, 0.5).damage).toBe(0);
  });
});

describe("单元与区块的精确边界", () => {
  it("世界坐标落在单元边界上时归右侧单元", () => {
    const grid = new WorldGrid();
    grid.setMaterial(10, 10, ROCK); // 正好在边界 → 单元 (10,10)
    expect(grid.getCell(10, 10).cellX).toBe(10);
    expect(grid.isSolid(10, 10)).toBe(true);
    expect(grid.isSolid(10.999, 10.999)).toBe(true);
    expect(grid.isSolid(9.999, 9.999)).toBe(false);
  });

  it("区块边界：x = 64 属于区块 1，63.999 属于区块 0", () => {
    const grid = new WorldGrid();
    grid.setMaterial(64, 0.5, ROCK);
    expect(grid.getChunk(1, 0)).toBeDefined();
    expect(grid.getChunk(0, 0)).toBeUndefined();
    expect(grid.getCell(64, 0.5).cellX).toBe(64);

    grid.setMaterial(63.999, 0.5, ROCK);
    expect(grid.getCell(63.999, 0.5).cellX).toBe(63);
  });

  it("负坐标边界：-0.0001 属于区块 -1，0 属于区块 0", () => {
    const grid = new WorldGrid();
    grid.setMaterial(-0.0001, -0.0001, ROCK);
    expect(grid.getChunk(-1, -1)).toBeDefined();
    expect(grid.getCell(-0.0001, -0.0001).cellX).toBe(-1);
    expect(grid.getCell(0, 0).cellX).toBe(0);
  });

  it("极大坐标不会溢出或错位", () => {
    const grid = new WorldGrid();
    const cell = 1_000_000;
    grid.setMaterial(cell + 0.5, -(cell + 0.5), ROCK);
    const sample = grid.getCell(cell + 0.5, -(cell + 0.5));
    expect(sample.cellX).toBe(cell);
    // -(cell + 0.5) 落在单元 -(cell + 1)（floor 语义），这里顺便验证负坐标不会错一格
    expect(sample.cellZ).toBe(-cell - 1);
    expect(sample.chunkX).toBe(15625);
    expect(sample.chunkZ).toBe(Math.floor((-cell - 1) / 64));
    expect(sample.status).toBe("solid");
  });

  it("非 1 的 cellSize 下边界归属仍然按 floor（世界单位）", () => {
    const grid = new WorldGrid({ cellSize: 0.5 });
    grid.setMaterial(1.0, 1.0, ROCK); // 世界 1.0 → 单元 2（占用世界 [1.0, 1.5)）
    expect(grid.getCell(1.0, 1.0).cellX).toBe(2);
    // 边界左侧属于单元 1，右侧属于单元 2
    expect(grid.isSolid(0.999, 1.0)).toBe(false);
    expect(grid.isSolid(1.0, 1.0)).toBe(true);
    expect(grid.isSolid(1.499, 1.499)).toBe(true);
    expect(grid.isSolid(1.5, 1.5)).toBe(false);
  });

  it("射线起点正好在单元边界上时结果稳定", () => {
    const grid = new WorldGrid();
    grid.setMaterial(10.5, 0.5, ROCK);
    const fromBoundary = grid.castTerrainRay({ x: 0, z: 0 }, { x: 1, z: 0 }, 100).hit!;
    expect(fromBoundary.distance).toBeCloseTo(10, 10);
    const fromCenter = grid.castTerrainRay({ x: 0.5, z: 0.5 }, { x: 1, z: 0 }, 100).hit!;
    expect(fromCenter.distance).toBeCloseTo(9.5, 10);
  });
});

describe("存档恢复后的查询行为", () => {
  function buildAndRestore(): { source: WorldGrid; restored: WorldGrid } {
    const source = new WorldGrid();
    fillWorldRect(source, 0, 0, 20, 20, ROCK);
    fillWorldRect(source, 2, 2, 6, 6, DIRT);
    source.damageCell(4.5, 4.5, 40); // 泥土耐久 80 → 只掉一半
    return { source, restored: restoreWorldSnapshot(createWorldSnapshot(source)) };
  }

  it("恢复后已加载区块是 empty/solid，而不是 unloaded（回归点）", () => {
    const { restored } = buildAndRestore();

    expect(restored.getCellStatus(1.5, 1.5)).toBe("solid");
    expect(restored.getCellStatus(4.5, 4.5)).toBe("solid");
    expect(restored.getCell(1.5, 1.5).exists).toBe(true);
    expect(restored.isSolidKnown(1.5, 1.5)).toBe(true);

    // 存档里没有的区块仍然是「未知」，不会被补成空气
    expect(restored.getCellStatus(5000.5, 5000.5)).toBe("unloaded");
    expect(restored.isSolidKnown(5000.5, 5000.5)).toBeNull();
    expect(restored.isChunkLoaded(78, 0)).toBe(false);
  });

  it("恢复保留累积伤害：同一格再打一次就碎", () => {
    const { restored } = buildAndRestore();
    expect(restored.getCell(4.5, 4.5).damage).toBe(40);
    expect(restored.getCell(4.5, 4.5).remaining).toBe(40);

    const result = restored.damageCell(4.5, 4.5, 40);
    expect(result.removed).toBe(true);
    expect(restored.getMaterialAt(4.5, 4.5)).toBe(EMPTY);
  });

  it("恢复后射线与圆形查询结果与源世界一致（含未加载标记）", () => {
    const { source, restored } = buildAndRestore();
    const rayA = source.castTerrainRay({ x: -500.5, z: 10.5 }, { x: 1, z: 0 }, 900);
    const rayB = restored.castTerrainRay({ x: -500.5, z: 10.5 }, { x: 1, z: 0 }, 900);
    expect(JSON.stringify(rayB)).toBe(JSON.stringify(rayA));
    expect(rayB.crossedUnloaded).toBe(true); // 起点附近区块确实没生成

    const circleA = source.queryTerrainCircle(1.5, 1.5, 1);
    const circleB = restored.queryTerrainCircle(1.5, 1.5, 1);
    expect(JSON.stringify(circleB)).toBe(JSON.stringify(circleA));
    expect(circleB.touchesUnloaded).toBe(false);
  });

  it("恢复后 revision 保持、区块被标记为脏；没有待上报的修改", () => {
    const { source, restored } = buildAndRestore();
    const sourceRevision = source.getChunkState(0, 0).revision;
    const restoredState = restored.getChunkState(0, 0);
    expect(restoredState.revision).toBe(sourceRevision);
    expect(restoredState.dirty).toBe(true); // 表现层需要重建
    expect(restored.takeChangedChunks()).toEqual([]);
    // 只应有 chunk-created 事件（恢复过程本身的通知），没有逐格修改
    expect(restored.drainEvents().every((event) => event.kind === "chunk-created")).toBe(true);
    expect(worldChecksum(restored)).toBe(worldChecksum(source));
  });

  it("空世界快照恢复后所有查询都安全", () => {
    const restored = restoreWorldSnapshot(createWorldSnapshot(new WorldGrid()));
    expect(restored.chunkCount).toBe(0);
    expect(restored.getCellStatus(0.5, 0.5)).toBe("unloaded");
    expect(restored.isSolid(0.5, 0.5)).toBe(false);
    expect(restored.isSolidKnown(0.5, 0.5)).toBeNull();
    expect(restored.castTerrainRay({ x: 0.5, z: 0.5 }, { x: 1, z: 0 }, 100)).toMatchObject({
      hit: null,
      crossedUnloaded: true,
    });
    expect(restored.damageCell(0.5, 0.5, 100).reason).toBe("unloaded-chunk");
  });

  it("恢复后继续修改，世界仍然通过不变量校验", () => {
    const { restored } = buildAndRestore();
    restored.damageCircle(10.5, 10.5, 6, 3000);
    const report = validateWorld(restored);
    expect(report.valid).toBe(true);
    expect(report.chunksChecked).toBe(restored.chunkCount);
  });
});
