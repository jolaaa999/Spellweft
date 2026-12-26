import { describe, expect, it } from "vitest";
import { bfsDepths, isCorridorTile, sampleTile } from "../src/index.ts";
import { floodFill, makeWorld } from "./helpers.ts";

describe("连通性", () => {
  it("区域图层面所有区域可达（含隐藏区域）", () => {
    for (let i = 0; i < 20; i += 1) {
      const world = makeWorld("connect-graph-" + i);
      const depths = bfsDepths(world.graph.nodes.map((node) => node.id), world.graph.edges, world.startRegionId);
      for (const node of world.graph.nodes) {
        expect(depths.has(node.id)).toBe(true);
      }
    }
  });

  it("起始区域到 Boss 区域在真实地形中可走通（flood fill）", () => {
    const world = makeWorld("connect-tiles");
    const start = world.regions.find((region) => region.id === world.startRegionId)!;
    const boss = world.regions.find((region) => region.id === world.bossRegionId)!;
    const result = floodFill(world, start.center, boss.center);
    expect(result.reached).toBe(true);
  }, 60000);

  it("主通路线全程可通行，且被标记为通路格", () => {
    const world = makeWorld("connect-corridor");
    for (const corridor of world.layout.corridors) {
      for (let i = 0; i < corridor.points.length - 1; i += 1) {
        const a = corridor.points[i]!;
        const b = corridor.points[i + 1]!;
        const steps = 12;
        for (let step = 0; step <= steps; step += 1) {
          const t = step / steps;
          const x = Math.round(a.x + (b.x - a.x) * t);
          const z = Math.round(a.z + (b.z - a.z) * t);
          expect(isCorridorTile(world.layout.corridors, x, z)).toBe(true);
          const sample = sampleTile(world, x, z);
          expect(sample.kind).not.toBe("solid");
          expect(sample.path).toBe(true);
        }
      }
    }
  });

  it("区域之间不会出现「孤岛」：每个区域中心都能通到自己的邻居中心", () => {
    const world = makeWorld("connect-neighbors");
    const checked: string[] = [];
    for (const region of world.regions) {
      for (const neighbor of region.neighbors) {
        const other = world.regions.find((entry) => entry.id === neighbor.regionId)!;
        const key = [region.id, other.id].sort().join("-");
        if (checked.includes(key)) continue;
        checked.push(key);
        const result = floodFill(world, region.center, other.center);
        expect(result.reached).toBe(true);
      }
    }
  }, 120000);
});
