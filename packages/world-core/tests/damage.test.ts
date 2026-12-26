import { describe, expect, it } from "vitest";
import { DEFAULT_MATERIAL_IDS, WorldGrid } from "../src/index";
import { fillCellRegion } from "./helpers";

const ROCK = DEFAULT_MATERIAL_IDS.rock;
const DIRT = DEFAULT_MATERIAL_IDS.dirt;
const WOOD = DEFAULT_MATERIAL_IDS.wood;
const EMPTY = DEFAULT_MATERIAL_IDS.empty;

describe("damageCell：耐久与摧毁", () => {
  it("伤害不足时不摧毁，只累积", () => {
    const grid = new WorldGrid();
    grid.setMaterial(0.5, 0.5, DIRT); // 耐久 80，抗性 0
    const result = grid.damageCell(0.5, 0.5, 50);

    expect(result.changed).toBe(true);
    expect(result.removed).toBe(false);
    expect(result.appliedDamage).toBe(50);
    expect(result.damage).toBe(50);
    expect(result.remaining).toBe(30);
    expect(grid.isSolid(0.5, 0.5)).toBe(true);

    const sample = grid.getCell(0.5, 0.5);
    expect(sample.material).toBe(DIRT);
    expect(sample.damage).toBe(50);
  });

  it("累积到耐久后摧毁，空气格伤害归零", () => {
    const grid = new WorldGrid();
    grid.setMaterial(0.5, 0.5, DIRT);
    grid.damageCell(0.5, 0.5, 50);
    const result = grid.damageCell(0.5, 0.5, 50);

    expect(result.removed).toBe(true);
    expect(result.material).toBe(DIRT);
    expect(result.damage).toBe(0);
    expect(result.remaining).toBe(0);
    expect(grid.isSolid(0.5, 0.5)).toBe(false);
    expect(grid.getMaterialAt(0.5, 0.5)).toBe(EMPTY);
    expect(grid.getCell(0.5, 0.5).damage).toBe(0);
  });

  it("破坏抗性削减伤害：岩石吃一半，木头吃四分之三", () => {
    const grid = new WorldGrid();
    grid.setMaterial(0.5, 0.5, ROCK);
    grid.setMaterial(2.5, 0.5, WOOD);

    const rock = grid.damageCell(0.5, 0.5, 100);
    const wood = grid.damageCell(2.5, 0.5, 100);

    expect(rock.appliedDamage).toBe(50); // 抗性 0.5
    expect(rock.remaining).toBe(250); // 耐久 300
    expect(wood.appliedDamage).toBe(75); // 抗性 0.25
    expect(wood.remaining).toBe(85); // 耐久 160
  });

  it("同样一击下不同物质结果不同：泥土碎、木头伤、岩石只掉皮", () => {
    const grid = new WorldGrid();
    grid.setMaterial(0.5, 0.5, DIRT);
    grid.setMaterial(2.5, 0.5, WOOD);
    grid.setMaterial(4.5, 0.5, ROCK);

    const dirt = grid.damageCell(0.5, 0.5, 100);
    const wood = grid.damageCell(2.5, 0.5, 100);
    const rock = grid.damageCell(4.5, 0.5, 100);

    expect(dirt.removed).toBe(true);
    expect(wood.removed).toBe(false);
    expect(rock.removed).toBe(false);
    expect(grid.isSolid(0.5, 0.5)).toBe(false);
    expect(grid.isSolid(2.5, 0.5)).toBe(true);
    expect(grid.isSolid(4.5, 0.5)).toBe(true);
  });

  it("摧毁所需击数符合耐久关系：泥土 1 击、木头 3 击、岩石 6 击", () => {
    const count = (material: number): number => {
      const grid = new WorldGrid();
      grid.setMaterial(0.5, 0.5, material);
      for (let hit = 1; hit <= 50; hit += 1) {
        if (grid.damageCell(0.5, 0.5, 100).removed) return hit;
      }
      return Number.POSITIVE_INFINITY;
    };
    expect(count(DIRT)).toBe(1); // 100 >= 80
    expect(count(WOOD)).toBe(3); // 75 * 3 = 225 >= 160
    expect(count(ROCK)).toBe(6); // 50 * 6 = 300 >= 300
  });

  it("空单元 / 未生成区块 / 零伤害都是「无变化」，也不会创建区块", () => {
    const grid = new WorldGrid();
    grid.setMaterial(0.5, 0.5, ROCK);

    expect(grid.damageCell(5.5, 5.5, 100).changed).toBe(false); // 空气
    expect(grid.damageCell(1000.5, 1000.5, 100).changed).toBe(false); // 区块未生成
    expect(grid.damageCell(0.5, 0.5, 0).changed).toBe(false); // 零伤害
    expect(grid.damageCell(0.5, 0.5, -10).changed).toBe(false); // 负伤害

    expect(grid.chunkCount).toBe(1);
    expect(grid.getCell(0.5, 0.5).damage).toBe(0);
  });

  it("破坏后的碰撞与射线立刻使用新地形（无缓存）", () => {
    const grid = new WorldGrid();
    grid.setMaterial(10.5, 0.5, DIRT);

    const before = grid.castTerrainRay({ x: 0.5, z: 0.5 }, { x: 1, z: 0 }, 100);
    expect(before.hit?.cellX).toBe(10);
    expect(grid.isSolid(10.5, 0.5)).toBe(true);

    grid.damageCell(10.5, 0.5, 80);

    expect(grid.isSolid(10.5, 0.5)).toBe(false);
    const after = grid.castTerrainRay({ x: 0.5, z: 0.5 }, { x: 1, z: 0 }, 100);
    expect(after.hit).toBeNull();
  });
});

describe("damageCircle：爆炸半径与衰减", () => {
  it("按半径与破坏力削掉圆内地形，圆外完全不受影响", () => {
    const grid = new WorldGrid();
    fillCellRegion(grid, -6, -6, 6, 6, DIRT); // 13×13 泥土，覆盖整个包围盒
    grid.drainDirtyChunks();

    const result = grid.damageCircle(0.5, 0.5, 4, 400);

    // 圆内（距离 <= 4）的单元数：整数偏移 (a,b) 满足 a²+b² <= 16 共 49 个
    expect(result.cellsScanned).toBe(49);
    // 原始伤害 >= 80（泥土耐久）等价于 距离 <= 3.2 → 37 个
    expect(result.cellsRemoved).toBe(37);
    // 原始伤害 >= 1 等价于 距离 < 4 → 45 个（距离正好 4 的 4 个单元不受影响）
    expect(result.cellsDamaged).toBe(45);
    expect(result.removedByMaterial).toEqual({ [DIRT]: 37 });

    // 中心直接被摧毁
    expect(grid.getMaterialAt(0.5, 0.5)).toBe(EMPTY);
    // 距离 2 / 3 的单元也被摧毁
    expect(grid.getMaterialAt(2.5, 0.5)).toBe(EMPTY);
    expect(grid.getMaterialAt(3.5, 0.5)).toBe(EMPTY);
    // 距离 √13 ≈ 3.61 的单元只掉血不摧毁：400 × (1 - √13/4) ≈ 39.4 → 39
    const grazing = grid.getCell(2.5, 3.5);
    expect(grazing.material).toBe(DIRT);
    expect(grazing.damage).toBe(39);
    // 距离正好 4 的单元衰减到 0，完全不受影响
    expect(grid.getCell(4.5, 0.5)).toMatchObject({ material: DIRT, damage: 0 });
    // 距离 5 的单元在包围盒内、但在半径外，也不受影响
    expect(grid.getCell(4.5, 3.5)).toMatchObject({ material: DIRT, damage: 0 });
  });

  it("爆炸会波及多个区块，并把它们都标记为 dirty", () => {
    const grid = new WorldGrid();
    fillCellRegion(grid, 57, 0, 71, 15, DIRT); // 跨越 x=64 的区块边界
    grid.drainDirtyChunks();

    const result = grid.damageCircle(64.5, 8.5, 6, 400);

    expect(result.damagedChunks).toEqual([
      { layer: 0, x: 0, z: 0 },
      { layer: 0, x: 1, z: 0 },
    ]);
    // 边界两侧都被打穿
    expect(grid.getMaterialAt(61.5, 8.5)).toBe(EMPTY);
    expect(grid.getMaterialAt(67.5, 8.5)).toBe(EMPTY);
    expect(grid.isDirty(0, 0)).toBe(true);
    expect(grid.isDirty(1, 0)).toBe(true);
    expect(grid.drainDirtyChunks()).toEqual([
      { layer: 0, x: 0, z: 0 },
      { layer: 0, x: 1, z: 0 },
    ]);
  });

  it("径向抗性差异会改变被摧毁的数量（同一次爆炸）", () => {
    const make = (material: number): number => {
      const grid = new WorldGrid();
      fillCellRegion(grid, -6, -6, 6, 6, material);
      return grid.damageCircle(0.5, 0.5, 4, 400).cellsRemoved;
    };
    const dirtRemoved = make(DIRT);
    const woodRemoved = make(WOOD);
    const rockRemoved = make(ROCK);
    expect(dirtRemoved).toBeGreaterThan(woodRemoved);
    expect(woodRemoved).toBeGreaterThan(rockRemoved);
    expect(rockRemoved).toBeGreaterThanOrEqual(0);
  });

  it("空气里的爆炸不产生任何修改，也不会凭空创建区块", () => {
    const grid = new WorldGrid();
    const result = grid.damageCircle(100.5, 100.5, 8, 1000);
    expect(result.cellsRemoved).toBe(0);
    expect(result.cellsDamaged).toBe(0);
    expect(result.damagedChunks).toEqual([]);
    expect(grid.chunkCount).toBe(0);
    expect(grid.pendingEventCount).toBe(0);
  });

  it("非法参数（NaN / 负半径）不会污染世界数据", () => {
    const grid = new WorldGrid();
    fillCellRegion(grid, -2, -2, 2, 2, ROCK);
    expect(() => grid.damageCircle(Number.NaN, 0.5, 3, 100)).toThrow(RangeError);
    expect(() => grid.damageCircle(0.5, 0.5, Number.POSITIVE_INFINITY, 100)).toThrow(RangeError);

    const zeroRadius = grid.damageCircle(0.5, 0.5, 0, 500);
    expect(zeroRadius.cellsRemoved).toBe(0);
    const zeroPower = grid.damageCircle(0.5, 0.5, 3, 0);
    expect(zeroPower.cellsRemoved).toBe(0);
    expect(grid.getCell(0.5, 0.5).material).toBe(ROCK);
  });
});
