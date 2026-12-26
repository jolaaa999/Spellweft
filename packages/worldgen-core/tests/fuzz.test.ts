import { describe, expect, it } from "vitest";
import {
  BIOME_PROFILES,
  bfsDepths,
  generateChunk,
  generateWorld,
  rectsOverlap,
  verifyGeneratedWorld,
  worldChunkRange,
} from "../src/index.ts";
import { DEFAULT_WORLDGEN_CONFIG } from "../src/config.ts";
import { TEST_CONFIG } from "./helpers.ts";

/**
 * 大量随机种子压力测试。
 *
 * 这一步是"生成器真的能用"的门槛：不是挑几个好看的种子，
 * 而是几百个种子都能生成合法、连通、隔离、不重叠的世界。
 */
describe("大量随机种子", () => {
  const SEEDS = 120;

  it(SEEDS + " 个种子的世界全部通过结构校验", () => {
    for (let i = 0; i < SEEDS; i += 1) {
      const seed = "fuzz-" + i;
      let world;
      try {
        world = generateWorld(seed, { config: TEST_CONFIG });
      } catch (error) {
        throw new Error("种子 " + seed + " 生成失败：" + String(error));
      }
      // 1) 区域图连通，Boss 可达
      const depths = bfsDepths(world.graph.nodes.map((node) => node.id), world.graph.edges, world.startRegionId);
      expect(depths.has(world.bossRegionId)).toBe(true);

      // 2) 区域空间不重叠
      const placements = world.layout.placements;
      for (let a = 0; a < placements.length; a += 1) {
        for (let b = a + 1; b < placements.length; b += 1) {
          expect(rectsOverlap(placements[a]!.tileBounds, placements[b]!.tileBounds)).toBe(false);
        }
      }

      // 3) 至少能生成 chunk，且每个区域中心 chunk 内容合法
      const range = worldChunkRange(world);
      expect(range.maxChunkX).toBeGreaterThan(range.minChunkX);
      for (const region of world.regions) {
        const chunk = generateChunk(
          world,
          Math.floor(region.center.x / world.chunkSizeTiles),
          Math.floor(region.center.z / world.chunkSizeTiles),
        );
        expect(chunk.palette.length).toBeGreaterThan(0);
        const ownTerrain = new Set(BIOME_PROFILES[region.profileId].terrainPool.map((entry) => entry.id));
        for (const def of chunk.palette) expect(ownTerrain.has(def.id)).toBe(true);
      }
    }
  }, 300000);

  it("抽样种子跑完整自检（含地形层连通与场景安全）", () => {
    for (let i = 0; i < 12; i += 1) {
      const world = generateWorld("fuzz-verify-" + i, { config: TEST_CONFIG });
      const report = verifyGeneratedWorld(world, { chunksPerRegion: 1 });
      if (!report.ok) {
        const failures = report.checks.filter((check) => !check.ok).map((check) => check.name + ":" + check.detail);
        throw new Error("种子 fuzz-verify-" + i + " 自检失败 -> " + failures.join(" | "));
      }
      expect(report.ok).toBe(true);
    }
  }, 300000);

  it("生产配置（chunk 32 / cell 8 / 边界带 40 tile）同样通过自检", () => {
    for (const seed of ["spellweft", "production-a", "production-b"]) {
      const world = generateWorld(seed, { config: DEFAULT_WORLDGEN_CONFIG });
      const report = verifyGeneratedWorld(world, { chunksPerRegion: 2 });
      if (!report.ok) {
        const failures = report.checks.filter((check) => !check.ok).map((check) => check.name + ":" + check.detail);
        throw new Error("生产配置种子 " + seed + " 自检失败 -> " + failures.join(" | "));
      }
      expect(world.worldBounds.maxX - world.worldBounds.minX).toBeGreaterThan(500);
    }
  }, 300000);

  it("极端种子（空串/超长/数字/零）也能稳定工作或明确报错", () => {
    expect(() => generateWorld("", { config: TEST_CONFIG })).toThrowError(/不能是空字符串/);
    expect(() => generateWorld("x".repeat(2000), { config: TEST_CONFIG })).not.toThrow();
    expect(() => generateWorld(0, { config: TEST_CONFIG })).not.toThrow();
    expect(() => generateWorld(-12345, { config: TEST_CONFIG })).not.toThrow();
    expect(() => generateWorld(Number.POSITIVE_INFINITY, { config: TEST_CONFIG })).toThrowError(/有限数字/);
  });
});
