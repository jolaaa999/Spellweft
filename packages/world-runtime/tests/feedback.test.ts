import { DEFAULT_MATERIAL_IDS, WorldGrid, createDefaultMaterialRegistry } from "@spellweft/world-core";
import { describe, expect, it } from "vitest";
import { aggregateTerrainFeedback, drainTerrainFeedback } from "../src/index.ts";

/**
 * 世界修改 → 表现反馈的聚合层测试（Integration-World-0.1）。
 *
 * 这些用例钉住三件事：
 * 1. 事件必须被 drain（否则有界队列会涨到上限再静默丢弃）；
 * 2. 同一小片区域的破坏要合并成一簇，不能一格一次爆发；
 * 3. 颜色/坐标必须来自世界自身（材质表 + 网格偏移），聚合层不得自己编数值。
 */

const COLOR_BY_KEY: Record<number, string> = {
  [DEFAULT_MATERIAL_IDS.rock]: "#5b6472",
  [DEFAULT_MATERIAL_IDS.dirt]: "#7a5a3a",
};
const materials = { colorOf: (id: number) => COLOR_BY_KEY[id] };

function makeGrid(fill: number = DEFAULT_MATERIAL_IDS.rock): WorldGrid {
  const grid = new WorldGrid({ chunkSize: 8, cellSize: 1, materials: createDefaultMaterialRegistry() });
  grid.ensureChunk(0, 0, 0, fill);
  return grid;
}

describe("地形反馈聚合", () => {
  it("摧毁相邻格合并成一个簇，并带上材质颜色与采样点", () => {
    const grid = makeGrid();
    grid.damageCell(2, 2, 1000);
    grid.damageCell(3, 2, 1000);
    grid.damageCell(2, 3, 1000);

    const feedback = drainTerrainFeedback(grid, materials, { x: 0, z: 0 });
    expect(feedback.removedCells).toBe(3);
    expect(feedback.damagedCells).toBe(0);
    expect(feedback.clusters).toHaveLength(1);
    const cluster = feedback.clusters[0];
    expect(cluster.removed).toBe(3);
    expect(cluster.color).toBe("#5b6472");
    // 簇中心应是三格中心的平均：x=(2.5+3.5+2.5)/3, z=(2.5+2.5+3.5)/3
    expect(cluster.x).toBeCloseTo(2.8333, 3);
    expect(cluster.z).toBeCloseTo(2.8333, 3);
    expect(cluster.points.length).toBe(3);
  });

  it("只受损没被摧毁的格单独计数，不混进 removed", () => {
    const grid = makeGrid(DEFAULT_MATERIAL_IDS.dirt);
    // 泥土耐久 80、无抗性：10 点伤害只累积伤害
    grid.damageCell(1, 1, 10);

    const feedback = drainTerrainFeedback(grid, materials, { x: 0, z: 0 });
    expect(feedback.removedCells).toBe(0);
    expect(feedback.damagedCells).toBe(1);
    expect(feedback.clusters).toHaveLength(1);
    expect(feedback.clusters[0].damaged).toBe(1);
    expect(feedback.clusters[0].removed).toBe(0);
  });

  it("相距很远的破坏不会被合并成一簇", () => {
    const grid = makeGrid();
    // 只填了 chunk(0,0)（8×8 格）：两格都必须在已加载区块里，否则伤害会被忽略
    grid.damageCell(1, 1, 1000);
    grid.damageCell(6, 6, 1000);

    const feedback = drainTerrainFeedback(grid, materials, { x: 0, z: 0 });
    expect(feedback.removedCells).toBe(2);
    expect(feedback.clusters).toHaveLength(2);
  });

  it("drain 之后队列清空：第二次调用什么都拿不到", () => {
    const grid = makeGrid();
    grid.damageCell(1, 1, 1000);
    expect(grid.pendingEventCount).toBeGreaterThan(0);

    const first = drainTerrainFeedback(grid, materials, { x: 0, z: 0 });
    expect(first.removedCells).toBe(1);
    expect(grid.pendingEventCount).toBe(0);

    const second = drainTerrainFeedback(grid, materials, { x: 0, z: 0 });
    expect(second.removedCells).toBe(0);
    expect(second.clusters).toHaveLength(0);
  });

  it("世界坐标 = 网格坐标 - 偏移（与 terrainService 用同一个平移量）", () => {
    const grid = makeGrid();
    grid.damageCell(5, 5, 1000);

    const feedback = drainTerrainFeedback(grid, materials, { x: 400, z: 400 });
    expect(feedback.clusters).toHaveLength(1);
    // 格心 5.5 - 400
    expect(feedback.clusters[0].x).toBeCloseTo(-394.5, 6);
    expect(feedback.clusters[0].z).toBeCloseTo(-394.5, 6);
  });

  it("材质没有颜色时用兜底色，不抛错", () => {
    const grid = makeGrid();
    grid.damageCell(1, 1, 1000);

    const feedback = drainTerrainFeedback(grid, { colorOf: () => undefined }, { x: 0, z: 0 });
    expect(feedback.clusters[0].color).toBe("#4b5563");
  });

  it("采样点与簇数量有上限（表现层不该被一次大爆炸淹没）", () => {
    const grid = makeGrid();
    for (let x = 0; x < 8; x += 1) {
      for (let z = 0; z < 8; z += 1) grid.damageCell(x, z, 1000);
    }

    const feedback = drainTerrainFeedback(grid, materials, { x: 0, z: 0 }, { maxClusters: 2, maxPointsPerCluster: 3 });
    expect(feedback.removedCells).toBe(64);
    expect(feedback.clusters.length).toBeLessThanOrEqual(2);
    for (const cluster of feedback.clusters) expect(cluster.points.length).toBeLessThanOrEqual(3);
  });

  it("chunk-created 之类的非破坏事件不会被当成地形反馈", () => {
    const feedback = aggregateTerrainFeedback(
      [{ kind: "chunk-created", layer: 0, chunkX: 0, chunkZ: 0 }],
      materials,
      { x: 0, z: 0 },
    );
    expect(feedback.removedCells).toBe(0);
    expect(feedback.clusters).toHaveLength(0);
  });
});
