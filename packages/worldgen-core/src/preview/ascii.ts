/**
 * ASCII 预览工具（不依赖 Babylon.js，也不依赖浏览器）。
 *
 * 三种视图：
 * - renderWorldAscii：以 chunk 为单位的全图俯瞰（看区域拓扑/布局/边界带）
 * - renderTileAscii：以 tile 为单位的降采样地形图（看地形连续性）
 * - renderChunkAscii：单个 chunk 的精确 tile 图（看洞穴/场景/通路细节）
 */

import type { GeneratedWorld, SpecialLocation, SpecialLocationKind } from "../types.ts";
import { getProfile } from "../biome/profiles.ts";
import { findPlacementAt } from "../layout/regionLayout.ts";
import { isCorridorTile } from "../layout/corridor.ts";
import { generateChunk } from "../chunk/chunkGenerator.ts";
import { sampleTile } from "../chunk/tileField.ts";
import { worldChunkRange } from "../world.ts";
import { createRng, hashString, mix32 } from "../rng.ts";

export interface WorldAsciiOptions {
  /** 是否用 '+' 标记主通路经过的 chunk */
  showPaths?: boolean;
  /** 是否用 'S' 标记含特殊场景的 chunk */
  showScenes?: boolean;
  /** 是否标出特殊地点（POI）所在的 chunk */
  showLocations?: boolean;
}

/** 特殊地点的 ASCII 标记：同一 chunk 有多个地点时按这个顺序取优先级 */
export const LOCATION_ASCII_MARKERS: Record<SpecialLocationKind, string> = {
  spawn: "@",
  boss_lair: "X",
  extraction: "H",
  hidden_vault: "$",
  arcane_ruin: "A",
  ore_vein: "V",
  elite_nest: "N",
};

const LOCATION_MARKER_PRIORITY: SpecialLocationKind[] = [
  "spawn",
  "boss_lair",
  "extraction",
  "hidden_vault",
  "arcane_ruin",
  "ore_vein",
  "elite_nest",
];

export const WORLD_ASCII_LEGEND =
  "大写字母=区域生态  . 边界带  + 主通路  S 可能含随机场景  @ 出生区  X Boss 巢穴  H 撤离点  $ 宝库  A 魔法遗迹  V 矿脉  N 精英巢穴";

/** 全图俯瞰：一个 chunk 一个字符。大写字母 = 区域生态，'.' = 边界带。 */
export function renderWorldAscii(world: GeneratedWorld, options: WorldAsciiOptions = {}): string {
  const showPaths = options.showPaths ?? true;
  const showScenes = options.showScenes ?? true;
  const showLocations = options.showLocations ?? true;
  const range = worldChunkRange(world);

  // 一个 chunk 可能有多个地点：按优先级只画最重要的那个，否则地图会糊成一片
  const locationMarks = new Map<string, string>();
  if (showLocations) {
    for (const kind of LOCATION_MARKER_PRIORITY) {
      for (const location of world.locations) {
        if (location.kind !== kind) continue;
        locationMarks.set(location.chunk.chunkX + "," + location.chunk.chunkZ, LOCATION_ASCII_MARKERS[kind]);
      }
    }
  }

  const lines: string[] = [];
  for (let chunkZ = range.minChunkZ; chunkZ <= range.maxChunkZ; chunkZ += 1) {
    let line = "";
    for (let chunkX = range.minChunkX; chunkX <= range.maxChunkX; chunkX += 1) {
      const centerX = chunkX * world.chunkSizeTiles + Math.floor(world.chunkSizeTiles / 2);
      const centerZ = chunkZ * world.chunkSizeTiles + Math.floor(world.chunkSizeTiles / 2);
      const placement = findPlacementAt(world.layout, centerX, centerZ);
      let char = placement ? getProfile(placement.biomeId).asciiChar : getProfile("frontier").asciiChar;
      if (showPaths && isCorridorTile(world.layout.corridors, centerX, centerZ)) char = "+";
      const mark = locationMarks.get(chunkX + "," + chunkZ);
      if (mark) {
        // 地点优先于一切：它是"值得跑过去看一眼"的东西
        char = mark;
      } else if (showScenes) {
        // 只用哈希判断"该 chunk 可能有场景"，避免预览时把整张图都生成一遍（太慢）
        const rng = createRng(mix32(world.seed, hashString("scene-preview"), chunkX, chunkZ));
        const candidate = rng.next();
        if (candidate < 0.12 && char !== "+") char = "S";
      }
      line += char;
    }
    lines.push(line);
  }
  return lines.join("\n");
}

/** 地形降采样图：每个字符代表 step x step 个 tile */
export function renderTileAscii(world: GeneratedWorld, step = 8): string {
  const bounds = world.worldBounds;
  const lines: string[] = [];
  for (let z = bounds.minZ; z <= bounds.maxZ; z += step) {
    let line = "";
    for (let x = bounds.minX; x <= bounds.maxX; x += step) {
      const sample = sampleTile(world, x, z);
      if (sample.path) line += "=";
      else if (sample.kind === "solid") line += "#";
      else if (sample.kind === "liquid") line += "~";
      else if (sample.kind === "hazard") line += "%";
      else line += ".";
    }
    lines.push(line);
  }
  return lines.join("\n");
}

export const CHUNK_ASCII_LEGEND =
  "# 实体  . 可通行  ~ 液体  % 危险  = 主通路  , 场景覆盖  * 特殊地点";

/** 单 chunk 精确视图（会真的生成该 chunk） */
export function renderChunkAscii(world: GeneratedWorld, chunkX: number, chunkZ: number): string {
  const chunk = generateChunk(world, chunkX, chunkZ);
  const inScene = (x: number, z: number): boolean =>
    chunk.scenes.some(
      (scene) =>
        x >= scene.bounds.minX && x <= scene.bounds.maxX && z >= scene.bounds.minZ && z <= scene.bounds.maxZ,
    );
  // 特殊地点要能一眼看出来：它在数据上比随机场景重要得多
  const inLocation = (x: number, z: number): boolean =>
    world.locations.some(
      (location) =>
        x >= location.bounds.minX && x <= location.bounds.maxX && z >= location.bounds.minZ && z <= location.bounds.maxZ,
    );
  const lines: string[] = [];
  for (let z = 0; z < chunk.size; z += 1) {
    let line = "";
    for (let x = 0; x < chunk.size; x += 1) {
      const index = z * chunk.size + x;
      const def = chunk.palette[chunk.tiles[index]!]!;
      const worldX = chunk.origin.x + x;
      const worldZ = chunk.origin.z + z;
      let char: string;
      if (chunk.pathMask[index] === 1) char = "=";
      else if (def.kind === "solid") char = "#";
      else if (def.kind === "liquid") char = "~";
      else if (def.kind === "hazard") char = "%";
      else char = ".";
      if (char !== "=" && inScene(worldX, worldZ)) char = inLocation(worldX, worldZ) ? "*" : ",";
      line += char;
    }
    lines.push(line);
  }
  const header =
    "chunk(" + chunkX + "," + chunkZ + ") 生态=" + chunk.biomeId + " 区域=" + (chunk.regionId ?? "边界带") +
    " 开放率=" + chunk.stats.openRatio.toFixed(2) + " 场景=" + chunk.scenes.length +
    " 地点=" + (chunk.locationIds.length > 0 ? chunk.locationIds.join(",") : "无");
  return header + "\n" + lines.join("\n") + "\n图例: " + CHUNK_ASCII_LEGEND;
}

/** 特殊地点清单：地点分布、抵达方式、内容概要一眼可查（Integration 对接时最常看这个） */
export function renderLocationList(world: GeneratedWorld): string {
  const lines: string[] = [];
  lines.push(
    "特殊地点共 " + world.locations.length + " 个（地形 chunk " + world.chunkSizeTiles + " tile）",
  );
  for (const location of world.locations) {
    lines.push(describeLocation(location));
  }
  return lines.join("\n");
}

function describeLocation(location: SpecialLocation): string {
  const access = location.access.mode === "open_route"
    ? "普通可达"
    : "需挖掘 " + location.access.digTiles + " 格";
  const content = [
    "敌=" + location.content.enemies.length,
    "资=" + location.content.resources.length,
    "事=" + location.content.events.length,
    "材=" + (location.content.materials.length > 0 ? location.content.materials.join("/") : "-"),
  ].join(" ");
  return [
    location.id.padEnd(30),
    location.kind.padEnd(12),
    location.biomeId.padEnd(8),
    "chunk(" + location.chunk.chunkX + "," + location.chunk.chunkZ + ")",
    "锚=(" + location.anchor.x + "," + location.anchor.z + ")",
    access,
    "危险=" + location.dangerLevel.toFixed(2),
    location.hidden ? "隐藏" : location.safe ? "安全区" : "公开",
    content,
  ].join(" ");
}

/** 区域清单（逻辑层视图） */
export function renderRegionList(world: GeneratedWorld): string {
  const lines: string[] = [];
  lines.push("起始区域: " + world.startRegionId + "   Boss 区域: " + world.bossRegionId);
  for (const region of world.regions) {
    const neighbors = region.neighbors
      .map((neighbor) => neighbor.regionId + "(" + neighbor.kind + ")")
      .join(" ");
    lines.push(
      [
        region.id,
        region.biomeId,
        "角色=" + region.role,
        "深度=" + region.depth,
        "危险=" + region.dangerLevel,
        "格=" + "(" + Math.floor(region.center.x / (world.config.regionCellChunks * world.chunkSizeTiles)) +
          "," + Math.floor(region.center.z / (world.config.regionCellChunks * world.chunkSizeTiles)) + ")",
        "邻接=" + (neighbors || "无"),
      ].join(" "),
    );
  }
  return lines.join("\n");
}
