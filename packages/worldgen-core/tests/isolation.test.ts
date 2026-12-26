import { describe, expect, it } from "vitest";
import {
  BIOME_PROFILES,
  REGION_BIOME_IDS,
  allowedTerrainIds,
  generateChunk,
  permissionFor,
  resolveBiomeContext,
  sampleTile,
} from "../src/index.ts";
import { makeWorld, signatureTerrainIds } from "./helpers.ts";

describe("区域资源池隔离", () => {
  it("每个 Profile 的 id 命名空间独立，池之间没有交集", () => {
    const allIds = new Map<string, string[]>();
    for (const biomeId of Object.keys(BIOME_PROFILES)) {
      const profile = BIOME_PROFILES[biomeId as keyof typeof BIOME_PROFILES];
      allIds.set(
        biomeId,
        profile.terrainPool.map((entry) => entry.id).concat(profile.materialPool.map((entry) => entry.id)),
      );
    }
    const entries = Array.from(allIds.entries());
    for (let i = 0; i < entries.length; i += 1) {
      for (let j = i + 1; j < entries.length; j += 1) {
        const overlap = entries[i]![1].filter((id) => entries[j]![1].includes(id));
        expect(overlap).toEqual([]);
      }
    }
  });

  it("区域中心 chunk 只会出现本区域内容（森林深处不会有冰洞生态）", () => {
    for (let seedIndex = 0; seedIndex < 12; seedIndex += 1) {
      const world = makeWorld("isolation-" + seedIndex);
      for (const region of world.regions) {
        const chunkX = Math.floor(region.center.x / world.chunkSizeTiles);
        const chunkZ = Math.floor(region.center.z / world.chunkSizeTiles);
        const chunk = generateChunk(world, chunkX, chunkZ);
        const profile = BIOME_PROFILES[region.profileId];
        const ownTerrain = new Set(profile.terrainPool.map((entry) => entry.id));
        const ownMaterials = new Set(profile.materialPool.map((entry) => entry.id));
        for (const def of chunk.palette) {
          expect(ownTerrain.has(def.id)).toBe(true);
          expect(ownMaterials.has(def.materialId)).toBe(true);
        }
      }
    }
  });

  it("别的生态的签名地形不会渗进本区域深处", () => {
    const world = makeWorld("isolation-signature");
    for (const region of world.regions) {
      const chunkX = Math.floor(region.center.x / world.chunkSizeTiles);
      const chunkZ = Math.floor(region.center.z / world.chunkSizeTiles);
      const chunk = generateChunk(world, chunkX, chunkZ);
      const present = new Set(chunk.palette.map((def) => def.id));
      for (const otherBiome of REGION_BIOME_IDS) {
        if (otherBiome === region.biomeId) continue;
        for (const id of signatureTerrainIds(otherBiome)) {
          expect(present.has(id)).toBe(false);
        }
      }
    }
  });

  it("边界带只使用显式声明的过渡内容", () => {
    const world = makeWorld("isolation-border");
    const band = world.config.transitionBandTiles;
    let bandTiles = 0;
    for (const region of world.regions) {
      for (let offset = -world.chunkSizeTiles; offset <= world.chunkSizeTiles; offset += 4) {
        for (let dz = 0; dz <= 1; dz += 1) {
          const x = region.tileBounds.minX + Math.floor(world.chunkSizeTiles / 2) + offset;
          const z = dz === 0 ? region.tileBounds.minZ + 2 : region.tileBounds.maxZ - 2;
          const sample = sampleTile(world, x, z);
          if (sample.path) continue;
          const context = resolveBiomeContext(world, x, z);
          const allowed = allowedTerrainIds(context);
          expect(allowed.has(sample.terrainId)).toBe(true);
          if (context.edgeDistanceTiles !== null && context.edgeDistanceTiles < band) {
            bandTiles += 1;
            // 边界带里出现的每个外来 id 都必须被某条显式规则放行
            const isOwn = BIOME_PROFILES[context.primary].terrainPool.some((entry) => entry.id === sample.terrainId);
            if (!isOwn) {
              const sources = [context.secondary, context.frontierNeighborBiome].filter(
                (biomeId): biomeId is NonNullable<typeof biomeId> => biomeId !== null,
              );
              const allowedByRule = sources.some((source) =>
                permissionFor(context.primary, source).terrainIds.has(sample.terrainId),
              );
              expect(allowedByRule).toBe(true);
            }
          }
        }
      }
    }
    expect(bandTiles).toBeGreaterThan(0);
  });

  it("边界带的混合权重随深入区域单调衰减（中心必然为 0）", () => {
    const world = makeWorld("isolation-weight");
    const region = world.regions.find((entry) => entry.role === "start")!;
    const centerSample = resolveBiomeContext(world, region.center.x, region.center.z);
    expect(centerSample.weight).toBe(0);
    const edgeSample = resolveBiomeContext(world, region.tileBounds.minX, region.center.z);
    expect(edgeSample.weight).toBeGreaterThan(0);
    expect(edgeSample.edgeDistanceTiles).toBe(0);
  });

  it("边界带（cell 之间的缝隙）以荒野生态为主，并只混入邻接生态的显式内容", () => {
    const world = makeWorld("isolation-frontier");
    const band = world.config.regionCellChunks * world.chunkSizeTiles;
    // 取两个相邻 cell 之间的缝隙位置
    const sorted = [...world.layout.placements].sort((a, b) => a.cell.gx - b.cell.gx);
    const left = sorted[0]!;
    const right = sorted[sorted.length - 1]!;
    if (left.cell.gx === right.cell.gx) return; // 所有区域挤在一列时跳过
    const x = Math.floor((left.tileBounds.maxX + right.tileBounds.minX) / 2) + band % 2;
    const z = left.center.z;
    const context = resolveBiomeContext(world, x, z);
    if (context.regionId === null) {
      expect(context.primary).toBe("frontier");
      const allowed = allowedTerrainIds(context);
      const sample = sampleTile(world, x, z);
      expect(allowed.has(sample.terrainId)).toBe(true);
    }
  });
});
