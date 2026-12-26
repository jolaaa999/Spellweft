import { describe, expect, it } from "vitest";
import {
  DEFAULT_WORLDGEN_CONFIG,
  generateChunk,
  locationCarveTiles,
  locationConnectorTiles,
  sampleTile,
  verifyGeneratedWorld,
  type GeneratedWorld,
} from "../src/index.ts";
import { makeWorld, reachableFrom } from "./helpers.ts";

/**
 * 可达性口径：地形场里的通行格 + 生成器主动开凿的格（门/门槛/连接线）。
 *
 * 开凿格在 chunk 里就是真实地形（另有专门的测试逐格确认），
 * 但它们不出现在全局地形场里，所以这里显式补进可达性判定，
 * 否则测出来的会是"规划前的世界"，而不是玩家实际进入的世界。
 */
function reachableWithCarves(world: GeneratedWorld, start: { x: number; z: number }) {
  const carved = new Set<string>();
  for (const location of world.locations) {
    for (const tile of locationCarveTiles(location)) carved.add(tile.x + "," + tile.z);
  }
  return reachableFrom(world, start, (x, z) => carved.has(x + "," + z));
}

/** 可达性是"必须成立"的硬约束，所以跨多个种子反复验证 */
const SEEDS = Array.from({ length: 6 }, (_, index) => "poi-reach-" + index);

describe("特殊地点真实可达性", () => {
  it("出生区 → Boss 在真实地形中可走通（flood fill）", () => {
    for (const seed of SEEDS) {
      const world = makeWorld(seed);
      const spawn = world.locations.find((location) => location.kind === "spawn")!;
      const boss = world.locations.find((location) => location.kind === "boss_lair")!;
      const reachable = reachableWithCarves(world, spawn.anchor);
      expect(reachable(spawn.access.entry), seed + " 出生区入口不可达").toBe(true);
      expect(reachable(boss.access.entry), seed + " Boss 入口不可达").toBe(true);
      expect(reachable(boss.anchor), seed + " Boss 锚点不可达").toBe(true);
      // 撤离点同样必须能走到：否则"撤回"就是一句空话
      for (const extraction of world.locations.filter((location) => location.kind === "extraction")) {
        expect(reachable(extraction.access.entry), seed + " 撤离点不可达 " + extraction.id).toBe(true);
      }
    }
  }, 180000);

  it("所有普通通行地点（open_route）的入口都在可达集合里", () => {
    for (const seed of SEEDS) {
      const world = makeWorld(seed);
      const spawn = world.locations.find((location) => location.kind === "spawn")!;
      const reachable = reachableWithCarves(world, spawn.anchor);
      const openRoute = world.locations.filter((location) => location.access.mode === "open_route");
      expect(openRoute.length).toBeGreaterThan(0);
      for (const location of openRoute) {
        expect(reachable(location.access.entry), seed + " " + location.id + " 入口不可达").toBe(true);
      }
    }
  }, 180000);

  it("连接线落地后逐格可通行，且锚点确实是通路格", () => {
    for (const seed of SEEDS) {
      const world = makeWorld(seed);
      for (const location of world.locations) {
        // routeAnchor 必须是主通路格：这是"锚点贴着走廊"的证据
        expect(sampleTile(world, location.access.routeAnchor.x, location.access.routeAnchor.z).path,
          seed + " " + location.id + " 锚点不在通路上").toBe(true);

        const chunkCache = new Map<string, ReturnType<typeof generateChunk>>();
        const chunkAt = (x: number, z: number) => {
          const chunkX = Math.floor(x / world.chunkSizeTiles);
          const chunkZ = Math.floor(z / world.chunkSizeTiles);
          const key = chunkX + ":" + chunkZ;
          const cached = chunkCache.get(key);
          if (cached) return cached;
          const chunk = generateChunk(world, chunkX, chunkZ);
          chunkCache.set(key, chunk);
          return chunk;
        };
        // 用 chunk 落地的调色板判断通行性：这正是玩家实际看到的地形
        const walkable = (x: number, z: number): boolean => {
          const chunk = chunkAt(x, z);
          const localX = x - chunk.origin.x;
          const localZ = z - chunk.origin.z;
          return chunk.palette[chunk.tiles[localZ * chunk.size + localX]!]!.kind !== "solid";
        };

        // 入口格：不论哪种抵达方式，门都必须是开的
        expect(walkable(location.access.entry.x, location.access.entry.z),
          seed + " " + location.id + " 入口被填成了墙").toBe(true);

        const connector = locationConnectorTiles(location.access);
        const solidOnLine = connector.filter((tile) => !walkable(tile.x, tile.z)).length;
        if (location.access.mode === "open_route") {
          // open_route 的承诺是"现在就走着去"，连接线必须整条通行
          expect(solidOnLine, seed + " " + location.id + " 连接线仍有实体格").toBe(0);
        } else {
          // dig_route 的承诺是"挖 digTiles 格就能进"，必须和契约完全一致
          expect(location.access.digTiles).toBeGreaterThan(0);
          expect(solidOnLine, seed + " " + location.id + " 实际要挖的格数与契约不符").toBe(location.access.digTiles);
          expect(location.access.digTiles)
            .toBeLessThanOrEqual(world.config.locations.maxDigDepthTiles);
        }
      }
    }
  }, 180000);

  it("封闭式地点多数在挖开之前走不进去（挖掘契约不是摆设）", () => {
    let digRoute = 0;
    let sealed = 0;
    for (const seed of SEEDS) {
      const world = makeWorld(seed);
      const spawn = world.locations.find((location) => location.kind === "spawn")!;
      const reachable = reachableWithCarves(world, spawn.anchor);
      for (const location of world.locations) {
        if (location.access.mode !== "dig_route") continue;
        digRoute += 1;
        // 入口被岩层封住时，flood fill 就不该摸到它
        if (!reachable(location.access.entry)) sealed += 1;
        expect(location.access.digTiles, location.id + " 标了 dig_route 却不需要挖").toBeGreaterThan(0);
      }
    }
    expect(digRoute).toBeGreaterThan(0);
    // 允许少数地点"恰好还有别的天然开口"——那是好事，不是契约错误；
    // 但绝大多数封闭式地点必须真的需要挖，否则 digTiles 就是一句空话
    expect(sealed / digRoute, "封闭式地点被封住的比例过低").toBeGreaterThanOrEqual(0.5);
  }, 180000);

  it("生产配置（chunk 32 / 边界带 40）同样通过自检与可达性抽样", () => {
    for (let index = 0; index < 3; index += 1) {
      const seed = "poi-reach-prod-" + index;
      const world = makeWorld(seed, DEFAULT_WORLDGEN_CONFIG);
      const report = verifyGeneratedWorld(world, { chunksPerRegion: 1 });
      expect(report.checks.filter((check) => !check.ok).map((check) => check.name + ":" + check.detail)).toEqual([]);

      const spawn = world.locations.find((location) => location.kind === "spawn")!;
      const boss = world.locations.find((location) => location.kind === "boss_lair")!;
      const reachable = reachableWithCarves(world, spawn.anchor);
      expect(reachable(boss.anchor), seed + " 生产配置下 Boss 不可达").toBe(true);
      for (const location of world.locations) {
        if (location.access.mode !== "open_route") continue;
        expect(reachable(location.access.entry), seed + " " + location.id + " 入口不可达").toBe(true);
      }
    }
  }, 300000);
});
