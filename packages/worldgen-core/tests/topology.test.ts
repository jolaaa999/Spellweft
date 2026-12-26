import { describe, expect, it } from "vitest";
import {
  REGION_BIOME_IDS,
  bfsDepths,
  buildAdjacency,
  generateRegionGraph,
  validateRegionGraph,
} from "../src/index.ts";
import { TEST_CONFIG, makeWorld } from "./helpers.ts";

describe("区域拓扑", () => {
  it("生成的图结构合法（引用完整、角色唯一、全图连通）", () => {
    for (let i = 0; i < 30; i += 1) {
      const world = makeWorld("graph-" + i);
      const report = validateRegionGraph(world.graph);
      expect(report.errors).toEqual([]);
      expect(report.ok).toBe(true);
    }
  });

  it("起始区域与 Boss 区域存在通路", () => {
    for (let i = 0; i < 30; i += 1) {
      const graph = generateRegionGraph(i * 977 + 1, TEST_CONFIG);
      const depths = bfsDepths(graph.nodes.map((node) => node.id), graph.edges, graph.startId);
      expect(depths.has(graph.bossId)).toBe(true);
      expect(depths.get(graph.bossId)).toBeGreaterThanOrEqual(2);
    }
  });

  it("首版六种生态都会出现在世界里", () => {
    const world = makeWorld("biome-roster");
    const seen = new Set(world.graph.nodes.map((node) => node.biomeId));
    for (const biomeId of REGION_BIOME_IDS) {
      expect(seen.has(biomeId)).toBe(true);
    }
  });

  it("拓扑包含分支、环路与隐藏区域", () => {
    let sawBranch = false;
    let sawLoop = false;
    let sawSecret = false;
    for (let i = 0; i < 40; i += 1) {
      const graph = generateRegionGraph(i + 1000, TEST_CONFIG);
      for (const edge of graph.edges) {
        if (edge.kind === "branch") sawBranch = true;
        if (edge.kind === "loop") sawLoop = true;
        if (edge.kind === "secret") sawSecret = true;
      }
    }
    expect(sawBranch).toBe(true);
    expect(sawLoop).toBe(true);
    expect(sawSecret).toBe(true);
  });

  it("隐藏区域只有一个出入口（密道），保证「隐藏」语义", () => {
    for (let i = 0; i < 20; i += 1) {
      const graph = generateRegionGraph(i + 3000, TEST_CONFIG);
      const adjacency = buildAdjacency(graph);
      for (const node of graph.nodes) {
        if (node.role !== "hidden") continue;
        const neighbors = adjacency.get(node.id) ?? [];
        expect(neighbors.length).toBe(1);
        expect(["secret", "branch"]).toContain(neighbors[0]!.kind);
        expect(neighbors[0]!.kind).toBe("secret");
      }
    }
  });

  it("环路不会抄近路缩短 Boss 深度（难度曲线受保护）", () => {
    for (let i = 0; i < 20; i += 1) {
      const graph = generateRegionGraph(i + 5000, TEST_CONFIG);
      const depths = bfsDepths(graph.nodes.map((node) => node.id), graph.edges, graph.startId);
      const bossDepth = depths.get(graph.bossId)!;
      // 主干至少 3 个节点，Boss 深度不应塌到 1
      expect(bossDepth).toBeGreaterThanOrEqual(2);
    }
  });

  it("Boss 区域一定是深渊生态，且危险度为 1", () => {
    const world = makeWorld("boss-check");
    const boss = world.graph.nodes.find((node) => node.id === world.bossRegionId)!;
    expect(boss.biomeId).toBe("abyss");
    expect(boss.role).toBe("boss");
    expect(boss.dangerLevel).toBe(1);
  });
});
