/**
 * 世界自检（要求 6 的验证 4/5/8/9 在运行时也能自查）。
 *
 * 测试只覆盖若干固定种子，但游戏里遇到奇怪的种子时，
 * 可以在启动阶段调用 verifyGeneratedWorld 快速定位是拓扑、布局还是地形层出问题。
 */

import type { GeneratedChunk, GeneratedWorld, TileSample } from "./types.ts";
import { getProfile } from "./biome/profiles.ts";
import { resolveBiomeContext } from "./biome/transition.ts";
import { validateRegionGraph } from "./topology/regionGraph.ts";
import { rectContains, rectsOverlap } from "./layout/geometry.ts";
import { generateChunk } from "./chunk/chunkGenerator.ts";
import { sampleTile } from "./chunk/tileField.ts";
import { worldChunkRange } from "./world.ts";
import { locationConnectorTiles, locationTouchesPath } from "./locations/planner.ts";

export interface VerifyCheck {
  name: string;
  ok: boolean;
  detail: string;
}

export interface VerifyReport {
  ok: boolean;
  checks: VerifyCheck[];
}

export interface VerifyOptions {
  /** 每个区域抽查多少个 chunk（默认 2，值越大越慢但越稳） */
  chunksPerRegion?: number;
}

export function verifyGeneratedWorld(world: GeneratedWorld, options: VerifyOptions = {}): VerifyReport {
  const checks: VerifyCheck[] = [];
  const chunksPerRegion = options.chunksPerRegion ?? 2;

  const graphReport = validateRegionGraph(world.graph);
  checks.push({
    name: "区域图有效且 Boss 可达",
    ok: graphReport.ok,
    detail: graphReport.ok ? "通过" : graphReport.errors.join("；"),
  });

  const overlaps: string[] = [];
  for (let i = 0; i < world.layout.placements.length; i += 1) {
    for (let j = i + 1; j < world.layout.placements.length; j += 1) {
      const a = world.layout.placements[i]!;
      const b = world.layout.placements[j]!;
      if (rectsOverlap(a.tileBounds, b.tileBounds)) overlaps.push(a.regionId + "/" + b.regionId);
    }
  }
  checks.push({
    name: "区域空间不重叠",
    ok: overlaps.length === 0,
    detail: overlaps.length === 0 ? "通过" : "重叠：" + overlaps.join(","),
  });

  // 特殊地点的连接线是生成器主动开凿的（"门"和"到主通路的小径"），
  // 它们天然不等于全局地形场，属于设计内的例外，逐格比对时要跳过。
  const carvedTileKeys = new Set<string>();
  for (const location of world.locations) {
    if (location.access.mode !== "open_route") continue;
    for (const tile of locationConnectorTiles(location.access)) {
      const insideBounds =
        tile.x >= location.bounds.minX && tile.x <= location.bounds.maxX &&
        tile.z >= location.bounds.minZ && tile.z <= location.bounds.maxZ;
      if (insideBounds) continue; // 矩形内部由场景覆盖，另有判定
      carvedTileKeys.add(tile.x + "," + tile.z);
    }
  }

  const placementById = new Map(world.layout.placements.map((placement) => [placement.regionId, placement]));
  const endpointIssues: string[] = [];
  for (const corridor of world.layout.corridors) {
    const from = placementById.get(corridor.from);
    const to = placementById.get(corridor.to);
    const first = corridor.points[0]!;
    const last = corridor.points[corridor.points.length - 1]!;
    if (!from || !to) {
      endpointIssues.push(corridor.edgeId + " 端点区域缺失");
      continue;
    }
    if (!rectContains(from.tileBounds, first.x, first.z)) endpointIssues.push(corridor.edgeId + " 起点不在源区域");
    if (!rectContains(to.tileBounds, last.x, last.z)) endpointIssues.push(corridor.edgeId + " 终点不在目标区域");
  }
  checks.push({
    name: "走廊端点落在对应区域内",
    ok: endpointIssues.length === 0,
    detail: endpointIssues.length === 0 ? "通过" : endpointIssues.join("；"),
  });

  // 走廊上的每一段都必须可通行（这是"区域之间可连接"在真实地形层的保证）
  const blocked: string[] = [];
  for (const corridor of world.layout.corridors) {
    for (let i = 0; i < corridor.points.length - 1; i += 1) {
      const a = corridor.points[i]!;
      const b = corridor.points[i + 1]!;
      for (let step = 0; step <= 6; step += 1) {
        const t = step / 6;
        const x = Math.round(a.x + (b.x - a.x) * t);
        const z = Math.round(a.z + (b.z - a.z) * t);
        const sample = sampleTile(world, x, z);
        if (sample.kind === "solid" || !sample.path) blocked.push(corridor.edgeId + "@" + x + "," + z);
      }
    }
  }
  checks.push({
    name: "主通路在地形层可通行",
    ok: blocked.length === 0,
    detail: blocked.length === 0 ? "通过" : "被阻塞：" + blocked.slice(0, 6).join(","),
  });

  // 区域深处（中心 chunk）只能出现本区域内容池
  const leaks: string[] = [];
  const scenePathIssues: string[] = [];
  const fieldIssues: string[] = [];
  for (const region of world.regions) {
    const profile = getProfile(region.profileId);
    const ownTerrain = new Set(profile.terrainPool.map((entry) => entry.id));
    const centerChunkX = Math.floor(region.center.x / world.chunkSizeTiles);
    const centerChunkZ = Math.floor(region.center.z / world.chunkSizeTiles);
    const offsets = [0, 1, -1];
    let sampled = 0;
    for (const offset of offsets) {
      if (sampled >= chunksPerRegion) break;
      const chunkX = centerChunkX + offset;
      const chunkZ = centerChunkZ + offset;
      let chunk;
      try {
        chunk = generateChunk(world, chunkX, chunkZ);
      } catch {
        continue; // 中心附近可能刚好压到世界边界，跳过即可
      }
      sampled += 1;
      // 只校验"真正深处"的格子：离区域边界超过过渡带宽度才要求纯本区域内容。
      // 边界带里出现显式过渡内容是设计意图，不该在这里被判为越池。
      for (let localZ = 0; localZ < chunk.size; localZ += 4) {
        for (let localX = 0; localX < chunk.size; localX += 4) {
          const worldX = chunk.origin.x + localX;
          const worldZ = chunk.origin.z + localZ;
          const context = resolveBiomeContext(world, worldX, worldZ);
          const sample = sampleTile(world, worldX, worldZ);
          if (sample.path) continue;
          if (context.weight > 0) continue;
          if (context.edgeDistanceTiles !== null && context.edgeDistanceTiles < world.config.transitionBandTiles) continue;
          if (!ownTerrain.has(sample.terrainId)) leaks.push(region.id + ":" + sample.terrainId);
        }
      }
      for (const scene of chunk.scenes) {
        for (let z = scene.bounds.minZ; z <= scene.bounds.maxZ; z += 1) {
          for (let x = scene.bounds.minX; x <= scene.bounds.maxX; x += 1) {
            const sample: TileSample = sampleTile(world, x, z);
            if (sample.path) scenePathIssues.push(scene.instanceId + "@" + x + "," + z);
          }
        }
      }
      // 场与 chunk 内容必须逐格一致（Chunk 只是场的窗口）
      for (let lz = 0; lz < chunk.size; lz += 3) {
        for (let lx = 0; lx < chunk.size; lx += 3) {
          const sample = sampleTile(world, chunk.origin.x + lx, chunk.origin.z + lz);
          const def = chunk.palette[chunk.tiles[lz * chunk.size + lx]!]!;
          if (chunk.pathMask[lz * chunk.size + lx] === 1) continue;
          // 注意括号：少了括号，z + lz 会被当成字符串拼接，key 永远匹配不上
          if (carvedTileKeys.has(chunk.origin.x + lx + "," + (chunk.origin.z + lz))) continue;
          if (def.id !== sample.terrainId && !chunk.scenes.some((scene) =>
            chunk.origin.x + lx >= scene.bounds.minX && chunk.origin.x + lx <= scene.bounds.maxX &&
            chunk.origin.z + lz >= scene.bounds.minZ && chunk.origin.z + lz <= scene.bounds.maxZ)) {
            fieldIssues.push(chunkX + "," + chunkZ + "#" + lx + "," + lz);
          }
        }
      }
    }
  }
  checks.push({
    name: "区域深处资源池隔离",
    ok: leaks.length === 0,
    detail: leaks.length === 0 ? "通过" : "越池内容：" + Array.from(new Set(leaks)).slice(0, 6).join(","),
  });
  checks.push({
    name: "特殊场景不占用主通路",
    ok: scenePathIssues.length === 0,
    detail: scenePathIssues.length === 0 ? "通过" : scenePathIssues.slice(0, 6).join(","),
  });
  checks.push({
    name: "Chunk 内容与全局地形场一致",
    ok: fieldIssues.length === 0,
    detail: fieldIssues.length === 0 ? "通过" : "不一致格：" + fieldIssues.slice(0, 6).join(","),
  });

  const chunkRange = worldChunkRange(world);
  checks.push({
    name: "世界范围合法",
    ok: chunkRange.maxChunkX >= chunkRange.minChunkX && chunkRange.maxChunkZ >= chunkRange.minChunkZ,
    detail: "chunk 范围 " + chunkRange.minChunkX + ".." + chunkRange.maxChunkX + " / " + chunkRange.minChunkZ + ".." + chunkRange.maxChunkZ,
  });

  // 走廊必须精确连接两个区域中心，否则会出现"走廊指向空地"的视觉 bug
  const centerIssues: string[] = [];
  for (const corridor of world.layout.corridors) {
    const from = placementById.get(corridor.from);
    const to = placementById.get(corridor.to);
    if (!from || !to) continue;
    const start = corridor.points[0]!;
    const end = corridor.points[corridor.points.length - 1]!;
    if (Math.abs(start.x - from.center.x) > 1 || Math.abs(start.z - from.center.z) > 1) {
      centerIssues.push(corridor.edgeId + " 起点偏离中心");
    }
    if (Math.abs(end.x - to.center.x) > 1 || Math.abs(end.z - to.center.z) > 1) {
      centerIssues.push(corridor.edgeId + " 终点偏离中心");
    }
  }
  checks.push({
    name: "走廊连接区域中心",
    ok: centerIssues.length === 0,
    detail: centerIssues.length === 0 ? "走廊数 " + world.layout.corridors.length : centerIssues.join("；"),
  });

  // ---- WorldGen-0.2：特殊地点（POI）自检 ----
  // 地点之间不能重叠：重要地点挨在一起会让"探索密度"变成"一坨内容"
  const locationOverlapIssues: string[] = [];
  for (let i = 0; i < world.locations.length; i += 1) {
    for (let j = i + 1; j < world.locations.length; j += 1) {
      const a = world.locations[i]!;
      const b = world.locations[j]!;
      if (rectsOverlap(a.bounds, b.bounds)) locationOverlapIssues.push(a.id + "/" + b.id);
    }
  }
  // 地点也不能压住主通路：压住就等于把"区域可连接"这个承诺变成随机事件
  const locationRouteIssues = world.locations.filter((location) => locationTouchesPath(world, location)).map((location) => location.id);
  checks.push({
    name: "特殊地点互不重叠且不压主通路",
    ok: locationOverlapIssues.length === 0 && locationRouteIssues.length === 0,
    detail:
      locationOverlapIssues.length === 0 && locationRouteIssues.length === 0
        ? "地点数 " + world.locations.length
        : "重叠：" + locationOverlapIssues.slice(0, 4).join(",") + " 压通路：" + locationRouteIssues.slice(0, 4).join(","),
  });

  // 出生区 / Boss / 撤离点必须存在且普通可达：这三类是"不能卡住玩家"的地点
  const criticalIssues: string[] = [];
  const spawnLocation = world.locations.find((location) => location.kind === "spawn");
  const bossLocation = world.locations.find((location) => location.kind === "boss_lair");
  if (!spawnLocation) criticalIssues.push("缺少玩家出生区");
  else if (spawnLocation.regionId !== world.startRegionId) criticalIssues.push("出生区不在起始区域");
  if (!bossLocation) criticalIssues.push("缺少 Boss 地点");
  else if (bossLocation.regionId !== world.bossRegionId) criticalIssues.push("Boss 地点不在 Boss 区域");
  for (const location of world.locations) {
    if (location.kind !== "spawn" && location.kind !== "boss_lair" && location.kind !== "extraction") continue;
    if (location.access.mode !== "open_route") criticalIssues.push(location.id + " 缺少普通通行路线");
  }
  checks.push({
    name: "出生区 / Boss / 撤离点普通可达",
    ok: criticalIssues.length === 0,
    detail: criticalIssues.length === 0 ? "通过" : criticalIssues.join("；"),
  });

  // 地点内容隔离：敌人/资源/事件必须是本生态前缀，材质必须来自本生态材质池
  const locationContentIssues: string[] = [];
  for (const location of world.locations) {
    const profile = getProfile(location.profileId);
    const prefix = location.biomeId + ".";
    const check = (kind: string, id: string): void => {
      if (!id.startsWith(prefix)) locationContentIssues.push(location.id + ":" + kind + ":" + id);
    };
    for (const enemy of location.content.enemies) check("enemy", enemy.id);
    for (const resource of location.content.resources) check("resource", resource.id);
    for (const event of location.content.events) check("event", event);
    for (const materialId of location.content.materials) {
      if (!profile.materialPool.some((entry) => entry.id === materialId)) {
        locationContentIssues.push(location.id + ":material:" + materialId);
      }
    }
    if (location.content.structures[0] !== location.sceneTemplateId) {
      locationContentIssues.push(location.id + ":structure:" + location.content.structures.join("|"));
    }
  }
  checks.push({
    name: "地点内容属于所属区域",
    ok: locationContentIssues.length === 0,
    detail: locationContentIssues.length === 0 ? "通过" : locationContentIssues.slice(0, 6).join(","),
  });

  // 地点落地后，入口与"到主通路的连接线"必须真的能走（不然可达性只是一句口号）
  const chunkCache = new Map<string, GeneratedChunk | null>();
  const chunkAt = (chunkX: number, chunkZ: number): GeneratedChunk | null => {
    const key = chunkX + "," + chunkZ;
    if (chunkCache.has(key)) return chunkCache.get(key)!;
    let chunk: GeneratedChunk | null = null;
    try {
      chunk = generateChunk(world, chunkX, chunkZ);
    } catch {
      chunk = null;
    }
    chunkCache.set(key, chunk);
    return chunk;
  };
  const walkIssues: string[] = [];
  for (const location of world.locations) {
    if (location.access.mode !== "open_route") continue;
    const tiles = [location.access.entry, ...locationConnectorTiles(location.access)];
    for (const tile of tiles) {
      const chunk = chunkAt(Math.floor(tile.x / world.chunkSizeTiles), Math.floor(tile.z / world.chunkSizeTiles));
      if (!chunk) {
        walkIssues.push(location.id + " 越界");
        break;
      }
      const localX = tile.x - chunk.origin.x;
      const localZ = tile.z - chunk.origin.z;
      const def = chunk.palette[chunk.tiles[localZ * chunk.size + localX]!]!;
      if (def.kind === "solid") {
        walkIssues.push(location.id + "@" + tile.x + "," + tile.z);
        break;
      }
    }
  }
  checks.push({
    name: "地点入口与连接线落地后可通行",
    ok: walkIssues.length === 0,
    detail: walkIssues.length === 0 ? "通过" : walkIssues.slice(0, 6).join(","),
  });

  return { ok: checks.every((check) => check.ok), checks };
}
