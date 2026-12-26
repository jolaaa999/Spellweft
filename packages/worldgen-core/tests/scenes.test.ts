import { describe, expect, it } from "vitest";
import { BIOME_PROFILES, SCENE_TEMPLATES, generateChunk, isCorridorTile, worldChunkRange } from "../src/index.ts";
import { makeWorld } from "./helpers.ts";

function sampleChunks(seed: string, limit: number) {
  const world = makeWorld(seed);
  const range = worldChunkRange(world);
  const chunks = [];
  for (let z = range.minChunkZ; z <= range.maxChunkZ && chunks.length < limit; z += 1) {
    for (let x = range.minChunkX; x <= range.maxChunkX && chunks.length < limit; x += 1) {
      chunks.push(generateChunk(world, x, z));
    }
  }
  return { world, chunks };
}

describe("特殊场景", () => {
  it("场景模板全部已注册，且尺寸/要求合法", () => {
    for (const template of Object.values(SCENE_TEMPLATES)) {
      expect(template.width).toBeGreaterThan(1);
      expect(template.height).toBeGreaterThan(1);
      expect(template.requiredOpenRatio).toBeGreaterThan(0);
      expect(template.requiredOpenRatio).toBeLessThanOrEqual(1);
    }
  });

  it("场景不覆盖主通路，且通路格仍然可通行", () => {
    const { world, chunks } = sampleChunks("scene-path", 80);
    let sceneCount = 0;
    for (const chunk of chunks) {
      for (const scene of chunk.scenes) {
        sceneCount += 1;
        for (let z = scene.bounds.minZ; z <= scene.bounds.maxZ; z += 1) {
          for (let x = scene.bounds.minX; x <= scene.bounds.maxX; x += 1) {
            // 场景矩形内不允许出现任何通路格，否则等于把主通路改造成了房间
            expect(isCorridorTile(world.layout.corridors, x, z)).toBe(false);
          }
        }
      }
      // chunk 里所有通路格必须不是实体（场景/噪声都不许封死通路）
      for (let index = 0; index < chunk.pathMask.length; index += 1) {
        if (chunk.pathMask[index] !== 1) continue;
        expect(chunk.palette[chunk.tiles[index]!]!.kind).not.toBe("solid");
      }
    }
    // 整张图确实放置了场景，否则这条测试会"空过"
    expect(sceneCount).toBeGreaterThan(0);
  }, 60000);

  it("场景只使用所属区域的内容池", () => {
    const { world, chunks } = sampleChunks("scene-pools", 60);
    for (const chunk of chunks) {
      const profile = BIOME_PROFILES[chunk.biomeId];
      const ownTerrain = new Set(profile.terrainPool.map((entry) => entry.id));
      const ownResources = new Set(profile.resourcePool.map((entry) => entry.id));
      const ownEnemies = new Set(profile.enemyPool.map((entry) => entry.id));
      const ownEvents = new Set(profile.eventPool.map((entry) => entry.id));
      for (const scene of chunk.scenes) {
        expect(Object.keys(SCENE_TEMPLATES)).toContain(scene.templateId);
        for (const spawn of chunk.spawns.filter((entry) => entry.sceneId === scene.instanceId)) {
          if (spawn.kind === "resource") expect(ownResources.has(spawn.id)).toBe(true);
          if (spawn.kind === "enemy") expect(ownEnemies.has(spawn.id)).toBe(true);
          if (spawn.kind === "event") expect(ownEvents.has(spawn.id)).toBe(true);
        }
      }
      // 纯区域 chunk（不在边界带混合）里，任何内容都必须来自本区域池
      if (chunk.blendBiomeIds.length === 0) {
        for (const def of chunk.palette) {
          expect(ownTerrain.has(def.id)).toBe(true);
        }
      }
      void world;
    }
  }, 60000);

  it("场景之间互不重叠，且整体落在单个 chunk 内", () => {
    const { chunks } = sampleChunks("scene-overlap", 90);
    let sceneCount = 0;
    for (const chunk of chunks) {
      const chunkBounds = {
        minX: chunk.origin.x,
        minZ: chunk.origin.z,
        maxX: chunk.origin.x + chunk.size - 1,
        maxZ: chunk.origin.z + chunk.size - 1,
      };
      for (let i = 0; i < chunk.scenes.length; i += 1) {
        sceneCount += 1;
        const a = chunk.scenes[i]!;
        expect(a.bounds.minX).toBeGreaterThanOrEqual(chunkBounds.minX);
        expect(a.bounds.maxX).toBeLessThanOrEqual(chunkBounds.maxX);
        expect(a.bounds.minZ).toBeGreaterThanOrEqual(chunkBounds.minZ);
        expect(a.bounds.maxZ).toBeLessThanOrEqual(chunkBounds.maxZ);
        for (let j = i + 1; j < chunk.scenes.length; j += 1) {
          const b = chunk.scenes[j]!;
          const overlap =
            a.bounds.minX <= b.bounds.maxX &&
            b.bounds.minX <= a.bounds.maxX &&
            a.bounds.minZ <= b.bounds.maxZ &&
            b.bounds.minZ <= a.bounds.maxZ;
          expect(overlap).toBe(false);
        }
      }
    }
    expect(sceneCount).toBeGreaterThan(0);
  }, 60000);

  it("多种场景模板都能被嵌入（宝库/遗迹/矿脉/危险区/资源袋）", () => {
    const seen = new Set<string>();
    for (const seed of ["scene-kind-a", "scene-kind-b", "scene-kind-c"]) {
      const { chunks } = sampleChunks(seed, 80);
      for (const chunk of chunks) {
        for (const scene of chunk.scenes) seen.add(scene.kind);
      }
    }
    // 首版只要求"模板机制可靠"，这里验证至少覆盖 3 种模板
    expect(seen.size).toBeGreaterThanOrEqual(3);
  }, 120000);
});
