/** 组装 GeneratedWorld：把拓扑、布局、区域视图粘合成一份可序列化的世界描述。 */

import type { GeneratedRegion, GeneratedWorld, WorldSkeleton } from "./types.ts";
import { resolveConfig, type WorldgenConfig } from "./config.ts";
import { toSeedNumber } from "./rng.ts";
import { buildAdjacency, generateRegionGraph } from "./topology/regionGraph.ts";
import { layoutRegionGraph } from "./layout/regionLayout.ts";
import { rectHeight, rectWidth } from "./layout/geometry.ts";
import { planSpecialLocations } from "./locations/planner.ts";

export interface GenerateWorldOptions {
  config?: Partial<WorldgenConfig>;
}

/**
 * 生成世界（拓扑 + 布局）。
 *
 * 注意：这里**不生成任何 chunk**。chunk 是按需、纯函数式生成的，
 * 这样存档只需要保存 seed + config，就能恢复出完全相同的世界（要求 8）。
 */
export function generateWorld(seedInput: string | number, options: GenerateWorldOptions = {}): GeneratedWorld {
  const config = resolveConfig(options.config);
  const seed = toSeedNumber(seedInput);
  const graph = generateRegionGraph(seed, config);
  const layout = layoutRegionGraph(graph, seed, config);
  const adjacency = buildAdjacency(graph);

  const regions: GeneratedRegion[] = graph.nodes.map((node) => {
    const placement = layout.placements.find((entry) => entry.regionId === node.id);
    if (!placement) throw new Error("区域 " + node.id + " 缺少布局");
    return {
      id: node.id,
      biomeId: node.biomeId,
      role: node.role,
      label: node.label,
      depth: node.depth,
      dangerLevel: node.dangerLevel,
      hidden: node.role === "hidden",
      profileId: node.biomeId,
      tileBounds: placement.tileBounds,
      chunkBounds: placement.chunkBounds,
      center: placement.center,
      neighbors: adjacency.get(node.id) ?? [],
      chunkCount:
        rectWidth(placement.tileBounds) * rectHeight(placement.tileBounds) /
        (config.chunkSizeTiles * config.chunkSizeTiles),
    };
  });

  const worldBounds = layout.worldBounds;
  const skeleton: WorldSkeleton = {
    contractVersion: 2,
    seedInput: String(seedInput),
    seed,
    config,
    graph,
    layout,
    regions,
    startRegionId: graph.startId,
    bossRegionId: graph.bossId,
    chunkSizeTiles: config.chunkSizeTiles,
    worldBounds,
  };

  // 特殊地点在"骨架"上规划：规划阶段不需要 locations 自身，
  // 因此 GeneratedWorld 的构造顺序是 骨架 → locations → 完整世界。
  const locations = planSpecialLocations(skeleton);

  return {
    ...skeleton,
    locations,
    stats: {
      regionCount: regions.length,
      edgeCount: graph.edges.length,
      hiddenCount: regions.filter((region) => region.hidden).length,
      chunkColumns:
        Math.floor((worldBounds.maxX - worldBounds.minX + 1) / config.chunkSizeTiles) *
        Math.floor((worldBounds.maxZ - worldBounds.minZ + 1) / config.chunkSizeTiles),
      locationCount: locations.length,
    },
  };
}

/** 世界范围内的 chunk 坐标范围（闭区间） */
export function worldChunkRange(world: GeneratedWorld): {
  minChunkX: number;
  minChunkZ: number;
  maxChunkX: number;
  maxChunkZ: number;
} {
  const size = world.chunkSizeTiles;
  return {
    minChunkX: Math.floor(world.worldBounds.minX / size),
    minChunkZ: Math.floor(world.worldBounds.minZ / size),
    maxChunkX: Math.floor(world.worldBounds.maxX / size),
    maxChunkZ: Math.floor(world.worldBounds.maxZ / size),
  };
}

/** 从 seed + config 复原世界：用于校验"确定性存档恢复" */
export function restoreWorld(seedInput: string, config: WorldgenConfig): GeneratedWorld {
  return generateWorld(seedInput, { config });
}
