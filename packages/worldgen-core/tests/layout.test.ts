import { describe, expect, it } from "vitest";
import { findPlacementAt, rectContains, rectsOverlap, worldChunkRange } from "../src/index.ts";
import { makeWorld } from "./helpers.ts";

describe("区域空间布局", () => {
  it("不同区域的空间矩形互不重叠", () => {
    for (let i = 0; i < 40; i += 1) {
      const world = makeWorld("layout-" + i);
      const placements = world.layout.placements;
      for (let a = 0; a < placements.length; a += 1) {
        for (let b = a + 1; b < placements.length; b += 1) {
          expect(rectsOverlap(placements[a]!.tileBounds, placements[b]!.tileBounds)).toBe(false);
        }
      }
    }
  });

  it("区域边界明确：任意坐标最多属于一个区域", () => {
    const world = makeWorld("layout-ownership");
    for (const placement of world.layout.placements) {
      const center = placement.center;
      const owner = findPlacementAt(world.layout, center.x, center.z);
      expect(owner?.regionId).toBe(placement.regionId);
      // 矩形角点也必须是自己的（说明边界是整数坐标、无模糊地带）
      expect(findPlacementAt(world.layout, placement.tileBounds.minX, placement.tileBounds.minZ)?.regionId).toBe(
        placement.regionId,
      );
      expect(findPlacementAt(world.layout, placement.tileBounds.maxX, placement.tileBounds.maxZ)?.regionId).toBe(
        placement.regionId,
      );
    }
  });

  it("相邻区域之间存在边界带（不会直接贴合）", () => {
    const world = makeWorld("layout-gaps");
    const placements = world.layout.placements;
    let minGap = Number.POSITIVE_INFINITY;
    for (let a = 0; a < placements.length; a += 1) {
      for (let b = 0; b < placements.length; b += 1) {
        if (a === b) continue;
        const left = placements[a]!.tileBounds;
        const right = placements[b]!.tileBounds;
        const gapX = Math.max(right.minX - left.maxX - 1, left.maxX < right.minX ? left.maxX - right.minX - 1 : 0);
        const gapZ = Math.max(right.minZ - left.maxZ - 1, left.maxZ < right.minZ ? left.maxZ - right.minZ - 1 : 0);
        const gap = Math.max(0, Math.min(gapX || Number.POSITIVE_INFINITY, gapZ || Number.POSITIVE_INFINITY));
        if (Number.isFinite(gap)) minGap = Math.min(minGap, gap);
      }
    }
    // 配置里 regionPaddingChunks = 1，相邻 cell 之间应留出 2 个 chunk 的空白
    expect(minGap).toBeGreaterThan(0);
  });

  it("世界范围完整覆盖所有区域", () => {
    for (let i = 0; i < 20; i += 1) {
      const world = makeWorld("layout-bounds-" + i);
      const bounds = world.worldBounds;
      for (const placement of world.layout.placements) {
        expect(rectContains(bounds, placement.tileBounds.minX, placement.tileBounds.minZ)).toBe(true);
        expect(rectContains(bounds, placement.tileBounds.maxX, placement.tileBounds.maxZ)).toBe(true);
      }
      const range = worldChunkRange(world);
      expect(range.minChunkX).toBeLessThanOrEqual(range.maxChunkX);
      expect(range.minChunkZ).toBeLessThanOrEqual(range.maxChunkZ);
    }
  });

  it("每个区域都有对应的 GeneratedRegion 视图，邻接关系与图一致", () => {
    const world = makeWorld("layout-regions");
    expect(world.regions.length).toBe(world.graph.nodes.length);
    for (const region of world.regions) {
      const node = world.graph.nodes.find((entry) => entry.id === region.id)!;
      expect(region.biomeId).toBe(node.biomeId);
      expect(region.role).toBe(node.role);
      expect(region.neighbors.length).toBe(
        world.graph.edges.filter((edge) => edge.from === region.id || edge.to === region.id).length,
      );
      expect(region.profileId).toBe(region.biomeId);
    }
  });

  it("区域布局具有随机性：同一种子稳定，不同种子不同", () => {
    const a = makeWorld("layout-a");
    const b = makeWorld("layout-a");
    const c = makeWorld("layout-b");
    const cells = (world: typeof a) =>
      world.layout.placements.map((placement) => placement.cell.gx + ":" + placement.cell.gz).join(",");
    expect(cells(a)).toBe(cells(b));
    expect(cells(a) === cells(c) && a.graph.nodes.map((n) => n.biomeId).join() === c.graph.nodes.map((n) => n.biomeId).join()).toBe(
      false,
    );
  });
});
