import { describe, expect, it } from "vitest";
import {
  DEFAULT_MATERIAL_IDS,
  WorldGrid,
  castTerrainRay,
  createGridLayout,
  isTerrainLineBlocked,
} from "../src/index";
import { fillCellRegion } from "./helpers";

const ROCK = DEFAULT_MATERIAL_IDS.rock;
const DIRT = DEFAULT_MATERIAL_IDS.dirt;

describe("地形射线", () => {
  it("命中最近的固体单元，距离与命中点精确到单元边界", () => {
    const grid = new WorldGrid();
    grid.setMaterial(10.5, 0.5, ROCK); // 单元 (10,0)，世界 x∈[10,11]

    const result = grid.castTerrainRay({ x: 0.5, z: 0.5 }, { x: 1, z: 0 }, 100);
    expect(result.hit).not.toBeNull();
    const hit = result.hit!;
    expect(hit.distance).toBeCloseTo(9.5, 10); // 0.5 → 10 的边界
    expect(hit.x).toBeCloseTo(10, 10);
    expect(hit.z).toBeCloseTo(0.5, 10);
    expect(hit.material).toBe(ROCK);
    expect(hit).toMatchObject({ cellX: 10, cellZ: 0, chunkX: 0, chunkZ: 0, layer: 0 });
    // 从 -X 方向进入 → 命中面法线是 -X
    expect(hit.normalX).toBeCloseTo(-1, 10);
    expect(hit.normalZ).toBeCloseTo(0, 10);
    // 起点单元 (0,0) 到 (10,0) 共 11 个单元
    expect(result.cellsTested).toBe(11);
    // 自由函数与网格方法必须给出完全相同的结果（两套入口只有一份实现）
    expect(JSON.stringify(castTerrainRay(grid, { x: 0.5, z: 0.5 }, { x: 1, z: 0 }, 100))).toBe(
      JSON.stringify(result),
    );
  });

  it("射程边界：正好等于命中距离算命中，短一点就不算", () => {
    const grid = new WorldGrid();
    grid.setMaterial(10.5, 0.5, ROCK);
    expect(grid.castTerrainRay({ x: 0.5, z: 0.5 }, { x: 1, z: 0 }, 9.5).hit).not.toBeNull();
    expect(grid.castTerrainRay({ x: 0.5, z: 0.5 }, { x: 1, z: 0 }, 9.4).hit).toBeNull();
  });

  it("方向不需要归一化", () => {
    const grid = new WorldGrid();
    grid.setMaterial(10.5, 0.5, ROCK);
    const unit = grid.castTerrainRay({ x: 0.5, z: 0.5 }, { x: 1, z: 0 }, 100).hit!;
    const scaled = grid.castTerrainRay({ x: 0.5, z: 0.5 }, { x: 5, z: 0 }, 100).hit!;
    expect(scaled.distance).toBeCloseTo(unit.distance, 10);
    expect(scaled.cellX).toBe(unit.cellX);
  });

  it("反方向没有命中；零方向与零射程直接返回未命中", () => {
    const grid = new WorldGrid();
    grid.setMaterial(10.5, 0.5, ROCK);
    expect(grid.castTerrainRay({ x: 0.5, z: 0.5 }, { x: -1, z: 0 }, 100).hit).toBeNull();
    const zero = grid.castTerrainRay({ x: 0.5, z: 0.5 }, { x: 0, z: 0 }, 100);
    expect(zero.hit).toBeNull();
    expect(zero.cellsTested).toBe(0);
    expect(grid.castTerrainRay({ x: 0.5, z: 0.5 }, { x: 1, z: 0 }, 0).hit).toBeNull();
  });

  it("起点在实体内：零距离命中，法线朝向射线来向", () => {
    const grid = new WorldGrid();
    grid.setMaterial(10.5, 0.5, ROCK);
    const result = grid.castTerrainRay({ x: 10.5, z: 0.5 }, { x: 1, z: 0 }, 100);
    const hit = result.hit!;
    expect(hit.distance).toBe(0);
    expect(hit.cellX).toBe(10);
    expect(hit.cellZ).toBe(0);
    expect(hit.normalX).toBeCloseTo(-1, 10);
    expect(hit.normalZ).toBeCloseTo(0, 12);
    expect(result.cellsTested).toBe(1);
  });

  it("斜射：命中点落在直线与单元边界交点上，法线是轴对齐的进入面", () => {
    const grid = new WorldGrid();
    fillCellRegion(grid, 5, 0, 5, 20, ROCK); // 一整面墙：x 单元 5，全部 z

    const result = grid.castTerrainRay({ x: 0.5, z: 0.5 }, { x: 1, z: 0.3 }, 100);
    const hit = result.hit!;
    // 方向 (1,0.3) 归一化后，沿 4.5 的 x 位移对应距离 4.5 × √1.09
    expect(hit.distance).toBeCloseTo(4.5 * Math.sqrt(1.09), 10);
    expect(hit.x).toBeCloseTo(5, 10);
    expect(hit.z).toBeCloseTo(1.85, 10);
    expect(hit.cellX).toBe(5);
    expect(hit.cellZ).toBe(1);
    expect(hit.normalX).toBeCloseTo(-1, 10);
    expect(hit.normalZ).toBeCloseTo(0, 12);
  });

  it("负坐标方向同样正确，法线随之翻转", () => {
    const grid = new WorldGrid();
    grid.setMaterial(-9.5, 0.5, ROCK); // 单元 (-10,0)，世界 x∈[-10,-9]
    const hit = grid.castTerrainRay({ x: 0.5, z: 0.5 }, { x: -1, z: 0 }, 100).hit!;
    expect(hit.distance).toBeCloseTo(9.5, 10);
    expect(hit.x).toBeCloseTo(-9, 10);
    expect(hit.cellX).toBe(-10);
    expect(hit.normalX).toBeCloseTo(1, 10);
    expect(hit.normalZ).toBeCloseTo(0, 12);
  });

  it("支持非 1 的单元尺寸", () => {
    const grid = new WorldGrid({ cellSize: 0.5 });
    const layout = createGridLayout({ cellSize: 0.5 });
    expect(grid.layout).toEqual(layout);
    grid.setMaterial(5.25, 0.25, ROCK); // 单元 (10,0) → x∈[5,5.5]
    const hit = grid.castTerrainRay({ x: 0, z: 0.25 }, { x: 1, z: 0 }, 100).hit!;
    expect(hit.distance).toBeCloseTo(5, 10);
    expect(hit.cellX).toBe(10);
  });

  it("有洞的墙：先命中第一层，打洞后射线穿透到第二层", () => {
    const grid = new WorldGrid();
    fillCellRegion(grid, 10, 0, 10, 5, ROCK);
    fillCellRegion(grid, 20, 0, 20, 5, DIRT);

    const first = grid.castTerrainRay({ x: 0.5, z: 0.5 }, { x: 1, z: 0 }, 100).hit!;
    expect(first.cellX).toBe(10);
    expect(first.material).toBe(ROCK);

    // 把第一层那格削掉
    grid.damageCell(10.5, 0.5, 1000);
    const second = grid.castTerrainRay({ x: 0.5, z: 0.5 }, { x: 1, z: 0 }, 100).hit!;
    expect(second.cellX).toBe(20);
    expect(second.material).toBe(DIRT);
  });

  it("线段阻挡判定与射线结果一致", () => {
    const grid = new WorldGrid();
    grid.setMaterial(10.5, 0.5, ROCK);
    expect(isTerrainLineBlocked(grid, { x: 0.5, z: 0.5 }, { x: 20.5, z: 0.5 })).toBe(true);
    expect(isTerrainLineBlocked(grid, { x: 0.5, z: 0.5 }, { x: 5.5, z: 0.5 })).toBe(false);
    expect(isTerrainLineBlocked(grid, { x: 0.5, z: 0.5 }, { x: 20.5, z: 0.5 }, 5)).toBe(false);
  });

  it("非有限参数抛错（不允许 NaN 起点污染结果）", () => {
    const grid = new WorldGrid();
    expect(() => grid.castTerrainRay({ x: Number.NaN, z: 0 }, { x: 1, z: 0 }, 10)).toThrow(RangeError);
    expect(() => grid.castTerrainRay({ x: 0, z: 0 }, { x: Number.POSITIVE_INFINITY, z: 0 }, 10)).toThrow(
      RangeError,
    );
  });

  it("斜向穿越的路径与并列规则是确定的（重复执行结果完全一致）", () => {
    const grid = new WorldGrid();
    fillCellRegion(grid, 0, 0, 20, 20, ROCK);
    grid.damageCircle(10.5, 10.5, 6, 4000);
    const first = grid.castTerrainRay({ x: 0.5, z: 0.5 }, { x: 1, z: 1 }, 100);
    const second = grid.castTerrainRay({ x: 0.5, z: 0.5 }, { x: 1, z: 1 }, 100);
    expect(JSON.stringify(first)).toBe(JSON.stringify(second));
  });
});
