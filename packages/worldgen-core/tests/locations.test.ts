import { describe, expect, it } from "vitest";
import { generateChunk, sampleTile } from "../src/index.ts";
import { getProfile } from "../src/biome/profiles.ts";
import { LOCATION_DEFINITIONS } from "../src/locations/definitions.ts";
import { makeWorld } from "./helpers.ts";

/** 分布类断言要跨多个种子看：单种子偶然缺失某个地点不该算 bug */
const SEEDS = Array.from({ length: 10 }, (_, index) => "poi-dist-" + index);

describe("特殊地点（POI）分布", () => {
  it("契约完整：版本号、统计、chunk 反查都能对上", () => {
    const world = makeWorld("poi-contract");
    expect(world.contractVersion).toBe(2);
    expect(world.stats.locationCount).toBe(world.locations.length);
    expect(world.locations.length).toBeGreaterThan(0);

    const ids = new Set<string>();
    for (const location of world.locations) {
      expect(ids.has(location.id)).toBe(false);
      ids.add(location.id);
      // 单 chunk 约束：v0.2 的地点不允许跨 chunk
      expect(location.bounds.maxX - location.bounds.minX).toBeLessThan(world.chunkSizeTiles);
      expect(location.bounds.maxZ - location.bounds.minZ).toBeLessThan(world.chunkSizeTiles);
      expect(location.bounds.minX).toBeGreaterThanOrEqual(location.chunk.chunkX * world.chunkSizeTiles);
      expect(location.bounds.maxX).toBeLessThan((location.chunk.chunkX + 1) * world.chunkSizeTiles);
      expect(location.bounds.minZ).toBeGreaterThanOrEqual(location.chunk.chunkZ * world.chunkSizeTiles);
      expect(location.bounds.maxZ).toBeLessThan((location.chunk.chunkZ + 1) * world.chunkSizeTiles);
      // 锚点必须在自己的矩形里，否则"走过去交互"就是假的
      expect(location.anchor.x).toBeGreaterThanOrEqual(location.bounds.minX);
      expect(location.anchor.x).toBeLessThanOrEqual(location.bounds.maxX);
      expect(location.anchor.z).toBeGreaterThanOrEqual(location.bounds.minZ);
      expect(location.anchor.z).toBeLessThanOrEqual(location.bounds.maxZ);
      expect(location.sceneInstanceId.length).toBeGreaterThan(0);
      expect(location.sceneTemplateId).toBe(LOCATION_DEFINITIONS[location.kind].sceneTemplateId);
      expect(location.access.distanceToRoute).toBeGreaterThan(0);
      expect(location.access.digTiles).toBeGreaterThanOrEqual(0);
      expect(location.access.carvedTiles).toBeGreaterThanOrEqual(0);
    }

    // Chunk 生成结果必须能反查回地点 id（Integration 靠这个做流式加载）
    for (const location of world.locations.slice(0, 8)) {
      const chunk = generateChunk(world, location.chunk.chunkX, location.chunk.chunkZ);
      expect(chunk.locationIds).toContain(location.id);
    }
  });

  it("同种子地点分布完全一致，换种子则分布不同", () => {
    const a = makeWorld("poi-same-seed");
    const b = makeWorld("poi-same-seed");
    expect(JSON.stringify(a.locations)).toBe(JSON.stringify(b.locations));

    const c = makeWorld("poi-other-seed");
    expect(JSON.stringify(c.locations)).not.toBe(JSON.stringify(a.locations));
  });

  it("关键地点必然存在：出生区 1 个、Boss 1 个、撤离点 1..3 个", () => {
    for (const seed of SEEDS) {
      const world = makeWorld(seed);
      const spawn = world.locations.filter((location) => location.kind === "spawn");
      const boss = world.locations.filter((location) => location.kind === "boss_lair");
      const extraction = world.locations.filter((location) => location.kind === "extraction");
      expect(spawn.length, seed + " 缺出生区").toBe(1);
      expect(boss.length, seed + " 缺 Boss").toBe(1);
      expect(extraction.length, seed + " 撤离点数量越界").toBeGreaterThanOrEqual(1);
      expect(extraction.length, seed + " 撤离点数量越界").toBeLessThanOrEqual(world.config.locations.maxExtractionSites);
      // 出生区在起始区域、Boss 在 Boss 区域：不属于这两个区域的地点不该出现
      expect(spawn[0]!.regionId).toBe(world.startRegionId);
      expect(boss[0]!.regionId).toBe(world.bossRegionId);
    }
  }, 60000);

  it("任意两个地点互不重叠且保留间距", () => {
    for (const seed of SEEDS) {
      const world = makeWorld(seed);
      const spacing = world.config.locations.minSpacingTiles;
      for (let i = 0; i < world.locations.length; i += 1) {
        for (let j = i + 1; j < world.locations.length; j += 1) {
          const a = world.locations[i]!.bounds;
          const b = world.locations[j]!.bounds;
          const apart =
            a.maxX + spacing < b.minX ||
            b.maxX + spacing < a.minX ||
            a.maxZ + spacing < b.minZ ||
            b.maxZ + spacing < a.minZ;
          expect(apart, seed + " " + world.locations[i]!.id + " 与 " + world.locations[j]!.id + " 重叠").toBe(true);
        }
      }
    }
  }, 60000);

  it("地点绝不压主通路（矩形内没有任何通路格）", () => {
    for (const seed of SEEDS) {
      const world = makeWorld(seed);
      for (const location of world.locations) {
        for (let z = location.bounds.minZ; z <= location.bounds.maxZ; z += 1) {
          for (let x = location.bounds.minX; x <= location.bounds.maxX; x += 1) {
            expect(sampleTile(world, x, z).path, seed + " " + location.id + " 压到了通路 @" + x + "," + z).toBe(false);
          }
        }
      }
    }
  }, 60000);

  it("地点内容只取所属区域的资源池", () => {
    for (const seed of SEEDS) {
      const world = makeWorld(seed);
      for (const location of world.locations) {
        const profile = getProfile(location.profileId);
        const enemyIds = new Set(profile.enemyPool.map((entry) => entry.id));
        const resourceIds = new Set(profile.resourcePool.map((entry) => entry.id));
        const materialIds = new Set(profile.materialPool.map((entry) => entry.id));
        const structureIds = new Set(profile.structurePool.map((entry) => entry.templateId));

        for (const enemy of location.content.enemies) {
          expect(enemyIds.has(enemy.id), location.id + " 敌人越池 " + enemy.id).toBe(true);
        }
        for (const resource of location.content.resources) {
          expect(resourceIds.has(resource.id), location.id + " 资源越池 " + resource.id).toBe(true);
        }
        for (const material of location.content.materials) {
          expect(materialIds.has(material), location.id + " 材质越池 " + material).toBe(true);
        }
        for (const structure of location.content.structures) {
          // 地点自己的场景模板必然不在 structurePool 里（它就是地点本体）
          const own = structure === location.sceneTemplateId;
          expect(own || structureIds.has(structure), location.id + " 结构越池 " + structure).toBe(true);
        }
      }
    }
  }, 60000);

  it("安全区不刷敌对生物，宝库保持隐藏", () => {
    for (const seed of SEEDS) {
      const world = makeWorld(seed);
      for (const location of world.locations) {
        if (location.safe) {
          expect(location.content.enemies.length, location.id + " 安全区不该有敌人").toBe(0);
        }
        if (location.kind === "hidden_vault") expect(location.hidden).toBe(true);
        if (location.kind === "spawn") {
          expect(location.safe).toBe(true);
          expect(location.safeRadius).toBeGreaterThan(0);
        }
        if (location.kind === "extraction") expect(location.safe).toBe(true);
      }
    }
  }, 60000);

  it("地点落地后的地形只用所属生态的地形 id", () => {
    // 地形 id 是 "<biome>.<name>" 命名空间，因此前缀就是最强的隔离证据
    for (const seed of SEEDS.slice(0, 4)) {
      const world = makeWorld(seed);
      for (const location of world.locations) {
        const chunk = generateChunk(world, location.chunk.chunkX, location.chunk.chunkZ);
        for (let z = location.bounds.minZ; z <= location.bounds.maxZ; z += 1) {
          for (let x = location.bounds.minX; x <= location.bounds.maxX; x += 1) {
            const localX = x - chunk.origin.x;
            const localZ = z - chunk.origin.z;
            const def = chunk.palette[chunk.tiles[localZ * chunk.size + localX]!]!;
            expect(def.id.startsWith(location.biomeId + "."), location.id + " 出现了别家地形 " + def.id).toBe(true);
          }
        }
      }
    }
  }, 60000);

  it("探索类地点在多随机种子下都会出现，且分散在不同生态", () => {
    const seen = new Map<string, Set<string>>();
    let totalLocations = 0;
    for (const seed of SEEDS) {
      const world = makeWorld(seed);
      totalLocations += world.locations.length;
      for (const location of world.locations) {
        const biomes = seen.get(location.kind) ?? new Set<string>();
        biomes.add(location.biomeId);
        seen.set(location.kind, biomes);
      }
    }
    for (const kind of Object.keys(LOCATION_DEFINITIONS) as (keyof typeof LOCATION_DEFINITIONS)[]) {
      const biomes = seen.get(kind);
      expect(biomes, "整批种子里完全没有 " + kind).toBeDefined();
      // 出生区/Boss 每个世界各一个，天然只落在单一生态，不参与"跨生态"检查
      if (kind === "spawn" || kind === "boss_lair") continue;
      // 其余地点至少要落在 2 个不同生态里：否则"区域专属"就退化成"全图同款"
      expect(biomes!.size, kind + " 只出现在单一生态").toBeGreaterThanOrEqual(2);
    }
    // 密度下限：一个世界至少要有出生区/Boss/撤离点之外的可探索内容
    expect(totalLocations / SEEDS.length).toBeGreaterThanOrEqual(8);
  }, 60000);

  it("地点落在区域内层，不侵入边界过渡带", () => {
    for (const seed of SEEDS.slice(0, 4)) {
      const world = makeWorld(seed);
      const band = world.config.transitionBandTiles;
      for (const location of world.locations) {
        const region = world.regions.find((entry) => entry.id === location.regionId);
        expect(region, location.id + " 所属区域不存在").toBeDefined();
        const bounds = region!.tileBounds;
        expect(location.bounds.minX - bounds.minX).toBeGreaterThanOrEqual(band);
        expect(bounds.maxX - location.bounds.maxX).toBeGreaterThanOrEqual(band);
        expect(location.bounds.minZ - bounds.minZ).toBeGreaterThanOrEqual(band);
        expect(bounds.maxZ - location.bounds.maxZ).toBeGreaterThanOrEqual(band);
      }
    }
  }, 60000);
});
