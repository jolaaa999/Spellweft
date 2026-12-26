import { describe, expect, it } from "vitest";
import {
  DEFAULT_MATERIAL_IDS,
  WorldGrid,
  castTerrainRay,
  createDefaultMaterialRegistry,
  createGridLayout,
  isSolidAt,
  queryTerrainCircle,
  worldToCell,
  type TerrainSampler,
} from "../src/index";
import { fillCellRegion } from "./helpers";

const ROCK = DEFAULT_MATERIAL_IDS.rock;
const DIRT = DEFAULT_MATERIAL_IDS.dirt;
const EMPTY = DEFAULT_MATERIAL_IDS.empty;

describe("固体碰撞查询", () => {
  it("isSolid 只看当前数据：放置即实心、清除即空心", () => {
    const grid = new WorldGrid();
    expect(grid.isSolid(5.5, 5.5)).toBe(false);
    grid.setMaterial(5.5, 5.5, ROCK);
    expect(grid.isSolid(5.5, 5.5)).toBe(true);
    grid.setMaterial(5.5, 5.5, EMPTY);
    expect(grid.isSolid(5.5, 5.5)).toBe(false);
  });

  it("同一单元内的任意世界坐标结果一致（单元归属由 floor 决定）", () => {
    const grid = new WorldGrid();
    grid.setMaterial(5.5, 5.5, ROCK);
    expect(grid.isSolid(5.001, 5.001)).toBe(true);
    expect(grid.isSolid(5.999, 5.999)).toBe(true);
    expect(grid.isSolid(4.999, 5.5)).toBe(false);
    expect(grid.isSolid(5.5, 6.001)).toBe(false);
  });

  it("负坐标同样正确", () => {
    const grid = new WorldGrid();
    grid.setMaterial(-0.5, -0.5, ROCK); // 单元 (-1,-1)
    expect(grid.isSolid(-0.001, -0.001)).toBe(true);
    expect(grid.isSolid(-0.999, -0.999)).toBe(true);
    expect(grid.isSolid(-1.001, -0.5)).toBe(false);
    expect(grid.isSolid(0.5, -0.5)).toBe(false);
  });
});

describe("圆形接触查询", () => {
  it("贴着实体不接触、稍有重叠就报告接触与法线", () => {
    const grid = new WorldGrid();
    grid.setMaterial(10.5, 0.5, ROCK); // 占据世界 x∈[10,11], z∈[0,1]

    const touching = grid.queryTerrainCircle(9.5, 0.5, 0.5);
    expect(touching.blocked).toBe(false); // 距离正好 = 半径，边界切触不算侵入

    const overlapping = grid.queryTerrainCircle(9.6, 0.5, 0.5);
    expect(overlapping.blocked).toBe(true);
    expect(overlapping.contacts).toHaveLength(1);
    const contact = overlapping.contacts[0]!;
    expect(contact).toMatchObject({ cellX: 10, cellZ: 0, chunkX: 0, chunkZ: 0, material: ROCK });
    expect(contact.normalX).toBeCloseTo(-1, 10);
    expect(contact.normalZ).toBeCloseTo(0, 10);
    expect(contact.penetration).toBeCloseTo(0.1, 10);
  });

  it("圆心落在实体内部：沿最近的面推出，深度 = 半径 + 到该面的距离", () => {
    const grid = new WorldGrid();
    grid.setMaterial(10.5, 0.5, ROCK);

    const result = grid.queryTerrainCircle(10.5, 0.5, 0.3);
    expect(result.blocked).toBe(true);
    const contact = result.contacts[0]!;
    // 单元中心到四个面等距，按「X 优先、再 Z」的固定并列规则选 -Z 面
    expect(contact.normalX).toBe(0);
    expect(contact.normalZ).toBe(-1);
    expect(contact.penetration).toBeCloseTo(0.8, 10);
  });

  it("多个接触按渗透深度降序排列，并列时按坐标升序", () => {
    const grid = new WorldGrid();
    grid.setMaterial(10.5, 0.5, ROCK);
    grid.setMaterial(11.5, 0.5, ROCK);
    fillCellRegion(grid, 10, 2, 12, 2, ROCK); // 远处一排

    const result = grid.queryTerrainCircle(11, 0.5, 0.3);
    expect(result.blocked).toBe(true);
    expect(result.contacts).toHaveLength(2);
    expect(result.contacts.map((contact) => contact.cellX)).toEqual([10, 11]);
  });

  it("半径 0 退化为点查询：点在实体内接触、在空气里不接触", () => {
    const grid = new WorldGrid();
    grid.setMaterial(10.5, 0.5, ROCK);
    expect(grid.queryTerrainCircle(10.5, 0.5, 0).blocked).toBe(true);
    expect(grid.queryTerrainCircle(20.5, 0.5, 0).blocked).toBe(false);
  });

  it("破坏后接触立即消失", () => {
    const grid = new WorldGrid();
    grid.setMaterial(10.5, 0.5, DIRT);
    expect(grid.queryTerrainCircle(10.5, 0.5, 0.4).blocked).toBe(true);
    grid.damageCircle(10.5, 0.5, 1, 500);
    expect(grid.queryTerrainCircle(10.5, 0.5, 0.4).blocked).toBe(false);
  });
});

describe("碰撞查询与 WorldGrid 解耦", () => {
  it("最小 TerrainSampler 即可驱动全部碰撞查询（便于单测与服务端复用）", () => {
    const layout = createGridLayout({ chunkSize: 8, cellSize: 1 });
    const solids = new Set<string>(["3,0", "0,3"]);
    // 手写 sampler：证明碰撞查询不依赖 WorldGrid，只需要 TerrainSampler 这几个方法
    const readMaterialCell = (cellX: number, cellZ: number): number | null =>
      solids.has(`${cellX},${cellZ}`) ? ROCK : EMPTY;
    const sampler: TerrainSampler = {
      layout,
      materials: createDefaultMaterialRegistry(),
      getMaterialAt: (x, z) => (solids.has(`${worldToCell(x, 1)},${worldToCell(z, 1)}`) ? ROCK : EMPTY),
      getMaterialAtCell: (cellX, cellZ) => readMaterialCell(cellX, cellZ) ?? EMPTY,
      readMaterialCell,
      isLoadedAt: (x, z) => worldToCell(x, 1) >= 0 && worldToCell(z, 1) >= 0,
      isLoadedAtCell: (cellX, cellZ) => cellX >= 0 && cellZ >= 0,
    };

    expect(isSolidAt(sampler, 3.5, 0.5)).toBe(true);
    expect(isSolidAt(sampler, 3.5, 1.5)).toBe(false);

    const ray = castTerrainRay(sampler, { x: 0.5, z: 0.5 }, { x: 1, z: 0 }, 10);
    expect(ray.hit?.cellX).toBe(3);
    expect(ray.hit?.material).toBe(ROCK);

    const circle = queryTerrainCircle(sampler, 3.5, 0.5, 0.2);
    expect(circle.blocked).toBe(true);
    expect(circle.contacts[0]?.cellX).toBe(3);
  });
});
