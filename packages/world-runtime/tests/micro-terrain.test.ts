/**
 * World Micro 0.2 的适配层集成测试：Combat Core 的 TerrainService 契约不变，
 * 但一次爆炸/直击真的会在格内挖出局部坑洞，并且立刻影响碰撞与射线。
 */
import { describe, expect, it } from "vitest";
import { DEFAULT_MATERIAL_IDS, WorldGrid } from "@spellweft/world-core";
import { createTerrainService, drainTerrainFeedback } from "../src/index.ts";

const ROCK = DEFAULT_MATERIAL_IDS.rock;
const DIRT = DEFAULT_MATERIAL_IDS.dirt;

function fill(grid: WorldGrid, minCellX: number, minCellZ: number, maxCellX: number, maxCellZ: number, material: number): void {
  for (let cellZ = minCellZ; cellZ <= maxCellZ; cellZ += 1) {
    for (let cellX = minCellX; cellX <= maxCellX; cellX += 1) {
      grid.setMaterial(cellX + 0.5, cellZ + 0.5, material);
    }
  }
}

describe("TerrainService × World Micro", () => {
  it("火球爆炸在岩壁上打出可通过的局部缺口（不是整格消失才叫破坏）", () => {
    const grid = new WorldGrid();
    fill(grid, 10, 8, 11, 14, ROCK);
    const terrain = createTerrainService(grid, { x: 0, z: 0 });

    expect(terrain.queryCircle(10.5, 10.5, 0.48).blocked).toBe(true);
    const outcome = terrain.explode(10.5, 10.5, 1.2, 480);
    expect(outcome.cellsRemoved).toBeGreaterThan(0);
    expect(grid.micro.blockCount).toBeGreaterThan(0);
    payloadCrater(grid, terrain);
  });

  it("直击的局部圆坑半径约等于旧「一格」预算，且连续直击才会挖穿", () => {
    const grid = new WorldGrid();
    fill(grid, 10, 10, 10, 10, ROCK);
    const terrain = createTerrainService(grid, { x: 0, z: 0 });

    terrain.damageCell(10.5, 10.5, 1200);
    // 圆心附近被削掉，格子边缘仍是实心：证明不是整格删除
    expect(grid.isSolid(10.5, 10.5)).toBe(false);
    expect(grid.isSolid(10.94, 10.94)).toBe(true);
    expect(terrain.queryCircle(10.5, 10.5, 0.1).blocked).toBe(false);
  });

  it("直击返回命中点剩余耐久（不再固定为 0）", () => {
    const grid = new WorldGrid();
    fill(grid, 10, 10, 10, 10, ROCK);
    const terrain = createTerrainService(grid, { x: 0, z: 0 });

    // 120 原始伤害、半径 0.55 衰减、岩石抗性 0.5：命中微单元掉一部分血但没碎
    const result = terrain.damageCell(10.5, 10.5, 120);
    expect(result.removed).toBe(false);
    expect(result.remaining).toBeGreaterThan(0);
    expect(result.remaining).toBeLessThan(105);
  });

  it("射线命中点用微单元中心（偏移世界也能正确换算）", () => {
    const grid = new WorldGrid();
    fill(grid, 10, 10, 10, 10, ROCK);
    // 必须先细化，否则射线走的是未细化的整格路径（中心 10.5）
    expect(grid.refineMicroAtCell(10, 10)).toBe(true);
    const offset = { x: 30, z: -12 };
    const terrain = createTerrainService(grid, offset);

    // 世界坐标 = 网格坐标 - offset
    const hit = terrain.castRay({ x: 9.5 - offset.x, z: 10.125 - offset.z }, { x: 1, z: 0 }, 5);
    expect(hit).not.toBeNull();
    // 命中中心必须落在墙内（10..11），而不是墙前的空气格
    // 微单元中心是 10.125（0.25 网格）；旧的整格中心是 10.5。
    // 只断言 10<x<11 的话，未接微单元的实现也会通过。
    const gridHitX = hit!.x + offset.x;
    expect(gridHitX).toBeCloseTo(10.125, 5);
  });

  it("同一片爆炸里，岩石与泥土的碎屑颜色各自保留", () => {
    const grid = new WorldGrid();
    fill(grid, 10, 10, 11, 11, ROCK);
    fill(grid, 12, 10, 13, 11, DIRT);
    grid.damageMicroCircle(11.5, 11.5, 2.2, 600);
    const feedback = drainTerrainFeedback(grid, {
      colorOf: (id: number) => (id === ROCK ? "#777777" : id === DIRT ? "#8b5a2b" : undefined),
    }, { x: 0, z: 0 }, { maxClusters: 4 });
    const colors = new Set<string>();
    for (const cluster of feedback.clusters) {
      for (const point of cluster.points) colors.add(point.color);
    }
    expect(colors.size).toBeGreaterThanOrEqual(2);
  });
});

function payloadCrater(grid: WorldGrid, terrain: ReturnType<typeof createTerrainService>): void {
  expect(grid.isSolid(10.5, 10.5)).toBe(false);
  expect(terrain.queryCircle(10.5, 10.5, 0.48).blocked).toBe(false);
  // 穿过被打穿的第一格后，射线停在第二格残存的微单元边界上
  const hit = terrain.castRay({ x: 8.5, z: 10.375 }, { x: 1, z: 0 }, 4);
  expect(hit).not.toBeNull();
  // 适配层返回命中微单元的中心（Combat Core 用它当爆炸中心），不是入口边界
  expect(hit!.x).toBeCloseTo(11.375, 6);
  // 洞外仍是墙
  expect(grid.isSolid(10.5, 8.5)).toBe(true);
}
