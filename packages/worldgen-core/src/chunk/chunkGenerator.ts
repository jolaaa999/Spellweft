/**
 * Chunk 生成（要求 4）。
 *
 * 三条硬性约束的实现方式：
 * 1. 顺序无关：所有随机都由 (worldSeed, chunkX, chunkZ, salt) 哈希派生，
 *    没有任何跨 Chunk 共享的可变状态。
 * 2. 边缘连续：地形不是"按 chunk 生成"的，而是从全局标量场 sampleTile(x, z) 里取窗口，
 *    相邻 Chunk 在边界上采样的是同一个连续场，因此不会出现非预期断裂。
 * 3. 区域隔离：内容池由 chunk 中心所属区域决定，边界带只允许显式过渡内容。
 */

import type {
  BiomeId,
  ChunkSpawn,
  ChunkStats,
  ChunkTileDef,
  GeneratedChunk,
  GeneratedWorld,
  TileBounds,
  TileKind,
  Vec2,
} from "../types.ts";
import { getProfile } from "../biome/profiles.ts";
import { resolveBiomeContext } from "../biome/transition.ts";
import { createRng, hashString, mix32 } from "../rng.ts";
import { worldChunkRange } from "../world.ts";
import { ChunkBuffer } from "./chunkBuffer.ts";
import { sampleTile } from "./tileField.ts";
import { embedScenes } from "../templates/placement.ts";
import { embedLocationScenes } from "./locationScenes.ts";

const SPAWN_SALT = 0x7a3;

/** 生成单个 chunk（纯函数：同参数永远同结果） */
export function generateChunk(world: GeneratedWorld, chunkX: number, chunkZ: number): GeneratedChunk {
  if (!Number.isInteger(chunkX) || !Number.isInteger(chunkZ)) {
    throw new RangeError("chunk 坐标必须是整数");
  }
  const range = worldChunkRange(world);
  if (chunkX < range.minChunkX || chunkX > range.maxChunkX || chunkZ < range.minChunkZ || chunkZ > range.maxChunkZ) {
    throw new RangeError(
      "chunk (" + chunkX + "," + chunkZ + ") 超出世界范围 [" + range.minChunkX + ".." + range.maxChunkX + "] x [" + range.minChunkZ + ".." + range.maxChunkZ + "]",
    );
  }
  const size = world.chunkSizeTiles;
  const origin: Vec2 = { x: chunkX * size, z: chunkZ * size };
  const buffer = new ChunkBuffer(size, origin);

  // 1) 地形：逐格从全局标量场取样
  for (let lz = 0; lz < size; lz += 1) {
    for (let lx = 0; lx < size; lx += 1) {
      const sample = sampleTile(world, origin.x + lx, origin.z + lz);
      const def: ChunkTileDef = {
        id: sample.terrainId,
        kind: sample.kind,
        materialId: sample.materialId,
        color: sample.color,
      };
      buffer.write(lx, lz, def);
      if (sample.path) buffer.setPath(lx, lz);
    }
  }

  // 2) chunk 级生态归属：用中心点的上下文，避免"一个 chunk 同时属于两个区域"
  const center = { x: origin.x + Math.floor(size / 2), z: origin.z + Math.floor(size / 2) };
  const context = resolveBiomeContext(world, center.x, center.z);
  const profile = getProfile(context.primary);
  const blendBiomeIds: BiomeId[] = [];
  if (context.secondary && context.weight > 0.02) blendBiomeIds.push(context.secondary);

  // 3) 特殊地点（POI）：位置在规划阶段就定死了，这里只负责落地
  const locationResult = embedLocationScenes(world, chunkX, chunkZ, buffer);

  // 4) 随机场景：必须避开地点本体、地点的抵达连接线、以及"保留格"
  const sceneResult = embedScenes(world, chunkX, chunkZ, buffer, profile, {
    reservedTiles: locationResult.reservedTiles,
    placedRects: locationResult.reservedRects,
  });

  // 5) 区域自身的生成点（怪物/资源/事件）
  const spawns: ChunkSpawn[] = [...locationResult.spawns, ...sceneResult.spawns];
  const spawnRng = createRng(mix32(world.seed, hashString("chunk-spawns.v1"), SPAWN_SALT, chunkX, chunkZ));
  // 安全区（出生营地 / 撤离信标）里不刷怪：这是玩法承诺，不只是数值调整
  const openCells = collectOpenCells(buffer, locationResult.safeRects);
  const rules = profile.generationRules;

  const enemyCount = spawnRng.int(rules.enemySpawnCount.min, rules.enemySpawnCount.max);
  for (let i = 0; i < enemyCount && openCells.length > 0; i += 1) {
    const enemy = spawnRng.weighted(profile.enemyPool, (entry) => entry.weight);
    const cell = spawnRng.pick(openCells);
    spawns.push({
      kind: "enemy",
      id: enemy.id,
      x: origin.x + cell.x,
      z: origin.z + cell.z,
      danger: enemy.danger,
      source: "biome",
    });
  }

  const resourceCount = spawnRng.int(rules.resourceSpawnCount.min, rules.resourceSpawnCount.max);
  for (let i = 0; i < resourceCount && profile.resourcePool.length > 0 && openCells.length > 0; i += 1) {
    const resource = spawnRng.weighted(profile.resourcePool, (entry) => entry.weight);
    const cell = spawnRng.pick(openCells);
    spawns.push({
      kind: "resource",
      id: resource.id,
      x: origin.x + cell.x,
      z: origin.z + cell.z,
      amount: spawnRng.int(resource.amount[0], resource.amount[1]),
      source: "biome",
    });
  }

  if (profile.eventPool.length > 0 && spawnRng.chance(rules.eventChance) && openCells.length > 0) {
    const event = spawnRng.weighted(profile.eventPool, (entry) => entry.weight);
    const cell = spawnRng.pick(openCells);
    spawns.push({
      kind: "event",
      id: event.id,
      x: origin.x + cell.x,
      z: origin.z + cell.z,
      danger: event.danger,
      source: "biome",
    });
  }

  return {
    chunkX,
    chunkZ,
    size,
    origin,
    regionId: context.regionId,
    biomeId: context.primary,
    blendBiomeIds,
    edgeDistanceTiles: context.edgeDistanceTiles,
    tiles: buffer.codes,
    palette: buffer.palette,
    pathMask: buffer.pathMask,
    scenes: [...locationResult.scenes, ...sceneResult.scenes],
    locationIds: locationResult.locationIds,
    spawns,
    stats: computeStats(buffer),
  };
}

/** 批量生成：顺序不影响结果（测试会显式打乱顺序验证） */
export function generateChunks(
  world: GeneratedWorld,
  coords: { chunkX: number; chunkZ: number }[],
): GeneratedChunk[] {
  return coords.map((coord) => generateChunk(world, coord.chunkX, coord.chunkZ));
}

function collectOpenCells(buffer: ChunkBuffer, blocked: TileBounds[] = []): Vec2[] {
  const cells: Vec2[] = [];
  for (let z = 0; z < buffer.size; z += 1) {
    for (let x = 0; x < buffer.size; x += 1) {
      const kind: TileKind = buffer.kindAt(x, z);
      if (kind === "solid") continue;
      if (blocked.length > 0 && blocked.some((rect) => x >= rect.minX && x <= rect.maxX && z >= rect.minZ && z <= rect.maxZ)) {
        continue;
      }
      cells.push({ x, z });
    }
  }
  return cells;
}

function computeStats(buffer: ChunkBuffer): ChunkStats {
  const stats: ChunkStats = {
    openTiles: 0,
    solidTiles: 0,
    liquidTiles: 0,
    hazardTiles: 0,
    pathTiles: 0,
    openRatio: 0,
  };
  for (let index = 0; index < buffer.codes.length; index += 1) {
    const def = buffer.palette[buffer.codes[index]!]!;
    if (def.kind === "solid") stats.solidTiles += 1;
    else if (def.kind === "liquid") stats.liquidTiles += 1;
    else if (def.kind === "hazard") stats.hazardTiles += 1;
    else stats.openTiles += 1;
    if (buffer.pathMask[index] === 1) stats.pathTiles += 1;
  }
  const total = buffer.codes.length;
  stats.openRatio = total > 0 ? (stats.openTiles + stats.liquidTiles + stats.hazardTiles) / total : 0;
  return stats;
}

/** 便于预览的 helper：取某 chunk 的 ASCII 行（不依赖 ASCII 模块，避免循环引用） */
export function chunkTilesAsCodes(chunk: GeneratedChunk): number[][] {
  const rows: number[][] = [];
  for (let z = 0; z < chunk.size; z += 1) {
    const row: number[] = [];
    for (let x = 0; x < chunk.size; x += 1) row.push(chunk.tiles[z * chunk.size + x]!);
    rows.push(row);
  }
  return rows;
}
