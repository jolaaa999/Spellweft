/**
 * 场景嵌入（要求 5 的"可靠性"部分）。
 *
 * 放置流程是纯确定性的：
 * 1. 由 (worldSeed, chunkX, chunkZ) 派生随机流，因此 Chunk 生成顺序无关紧要。
 * 2. 反复挑候选位置，直到找到不压主通路、不与已放置场景重叠、且本身有足够开放空间的位置。
 * 3. 找不到就放弃（而不是破坏地形硬塞），保证"场景不破坏主要通路"。
 */

import type {
  BiomeProfile,
  ChunkTileDef,
  GeneratedWorld,
  PlacedSceneInstance,
  TileBounds,
  TileKind,
} from "../types.ts";
import { createRng, hashString, mix32 } from "../rng.ts";
import type { ChunkBuffer } from "../chunk/chunkBuffer.ts";
import { getSceneTemplate } from "./registry.ts";
import type { ScenePaintContext, SceneSpawnWrite, SceneWrite } from "./sceneTemplate.ts";

export interface SceneEmbedResult {
  scenes: PlacedSceneInstance[];
  /** 世界坐标的生成点 */
  spawns: (SceneSpawnWrite & { source: "scene"; sceneId: string })[];
}

/** 随机场景放置时需要避开的额外区域（来自特殊地点） */
export interface SceneEmbedOptions {
  /**
   * 必须保持原样的格（"x,z" 键集合）：特殊地点本体 + 它们与主通路的连接线。
   * 连接线一旦被随机场景盖住，"地点可达"就不再成立，所以按格保护而不是只按矩形。
   */
  reservedTiles?: Set<string>;
  /** 已被特殊地点占用的矩形（chunk 局部坐标） */
  placedRects?: TileBounds[];
}

const PLACEMENT_ATTEMPTS = 18;

export function embedScenes(
  world: GeneratedWorld,
  chunkX: number,
  chunkZ: number,
  buffer: ChunkBuffer,
  profile: BiomeProfile,
  options: SceneEmbedOptions = {},
): SceneEmbedResult {
  const rng = createRng(mix32(world.seed, hashString("scene-embed.v1"), chunkX, chunkZ));
  const rules = profile.generationRules;
  const sceneCount = rng.int(rules.sceneCount.min, rules.sceneCount.max);
  const scenes: PlacedSceneInstance[] = [];
  const spawns: (SceneSpawnWrite & { source: "scene"; sceneId: string })[] = [];
  const placedRects: TileBounds[] = [...(options.placedRects ?? [])];
  const reservedTiles = options.reservedTiles;
  const size = buffer.size;

  for (let slot = 0; slot < sceneCount; slot += 1) {
    if (profile.structurePool.length === 0) break;
    const slotRng = rng.fork("slot-" + slot);
    const templateEntry = slotRng.weighted(profile.structurePool, (entry) => entry.weight);
    const template = getSceneTemplate(templateEntry.templateId);
    // 场景必须整体落在 chunk 内并留 1 格缓冲，避免跨越 chunk 边界产生"半截结构"
    if (template.width + 2 > size || template.height + 2 > size) continue;

    for (let attempt = 0; attempt < PLACEMENT_ATTEMPTS; attempt += 1) {
      const x0 = slotRng.int(1, size - template.width - 1);
      const z0 = slotRng.int(1, size - template.height - 1);
      const rect: TileBounds = {
        minX: x0,
        minZ: z0,
        maxX: x0 + template.width - 1,
        maxZ: z0 + template.height - 1,
      };
      if (!isPlacementValid(buffer, rect, template.requiredOpenRatio, placedRects, reservedTiles)) continue;

      const paintRng = createRng(mix32(world.seed, hashString("scene-paint"), chunkX, chunkZ, slot, attempt));
      const context: ScenePaintContext = {
        x0,
        z0,
        width: template.width,
        height: template.height,
        profile,
        rng: paintRng,
        worldSeed: world.seed,
        kindAt: (x, z): TileKind => buffer.kindAt(x, z),
        worldOrigin: buffer.origin,
      };
      const painted = template.paint(context);
      applySceneWrites(buffer, profile, painted.writes);

      const instanceId = template.id + "@" + chunkX + "," + chunkZ + "#" + slot;
      scenes.push({
        instanceId,
        templateId: template.id,
        kind: template.kind,
        bounds: {
          minX: buffer.origin.x + rect.minX,
          minZ: buffer.origin.z + rect.minZ,
          maxX: buffer.origin.x + rect.maxX,
          maxZ: buffer.origin.z + rect.maxZ,
        },
        anchor: {
          x: buffer.origin.x + Math.floor((rect.minX + rect.maxX) / 2),
          z: buffer.origin.z + Math.floor((rect.minZ + rect.maxZ) / 2),
        },
        seed: paintRng.seed,
      });
      for (const spawn of painted.spawns) {
        spawns.push({
          ...spawn,
          x: buffer.origin.x + spawn.x,
          z: buffer.origin.z + spawn.z,
          source: "scene",
          sceneId: instanceId,
        });
      }
      placedRects.push(rect);
      break;
    }
  }

  return { scenes, spawns };
}

function isPlacementValid(
  buffer: ChunkBuffer,
  rect: TileBounds,
  requiredOpenRatio: number,
  placedRects: TileBounds[],
  reservedTiles?: Set<string>,
): boolean {
  // 0) 不得压到特殊地点本体或它们的抵达连接线（那是玩家必须能走的路）
  if (reservedTiles && reservedTiles.size > 0) {
    for (let z = rect.minZ - 1; z <= rect.maxZ + 1; z += 1) {
      for (let x = rect.minX - 1; x <= rect.maxX + 1; x += 1) {
        if (reservedTiles.has(x + "," + z)) return false;
      }
    }
  }
  // 1) 不得压到主通路（外扩 1 格，避免"场景墙贴着通路把宽度吃掉"）
  for (let z = rect.minZ - 1; z <= rect.maxZ + 1; z += 1) {
    for (let x = rect.minX - 1; x <= rect.maxX + 1; x += 1) {
      if (buffer.isPath(x, z)) return false;
    }
  }
  // 2) 不得与已放置场景重叠（外扩 1 格）
  for (const other of placedRects) {
    if (!(rect.maxX + 1 < other.minX || other.maxX + 1 < rect.minX || rect.maxZ + 1 < other.minZ || other.maxZ + 1 < rect.minZ)) {
      return false;
    }
  }
  // 3) 需要有足够开放空间，否则硬塞会在地形里留下"补丁"
  let open = 0;
  let total = 0;
  for (let z = rect.minZ; z <= rect.maxZ; z += 1) {
    for (let x = rect.minX; x <= rect.maxX; x += 1) {
      total += 1;
      if (buffer.kindAt(x, z) !== "solid") open += 1;
    }
  }
  if (total === 0 || open / total < requiredOpenRatio) return false;
  // 4) 边界上至少有 1 格可通行，保证场景能进得去
  for (let x = rect.minX; x <= rect.maxX; x += 1) {
    if (buffer.kindAt(x, rect.minZ) !== "solid" || buffer.kindAt(x, rect.maxZ) !== "solid") return true;
  }
  for (let z = rect.minZ; z <= rect.maxZ; z += 1) {
    if (buffer.kindAt(rect.minX, z) !== "solid" || buffer.kindAt(rect.maxX, z) !== "solid") return true;
  }
  return false;
}

/** 把模板写入落到 buffer（特殊地点也复用这套规则，保证"永不覆盖主通路"） */
export function applySceneWrites(buffer: ChunkBuffer, profile: BiomeProfile, writes: SceneWrite[]): void {
  for (const write of writes) {
    // 二次保险：任何情况下都不允许把主通路改成实体
    if (buffer.isPath(write.x, write.z)) continue;
    const resolved = resolveTerrainDef(buffer, profile, write.terrainId);
    if (!resolved) continue;
    buffer.write(write.x, write.z, resolved);
    buffer.markScene(write.x, write.z);
  }
}

/**
 * 模板只给地形 id，这里补齐完整定义。
 * 优先从本区域 Profile 取（类型/材质/颜色都正确），
 * 其次看当前 chunk 调色板是否已包含该 id，最后才用兜底值（洋红色，预览里一眼能看出异常）。
 */
export function resolveTerrainDef(buffer: ChunkBuffer, profile: BiomeProfile, terrainId: string): ChunkTileDef | null {
  const fromProfile = profile.terrainPool.find((entry) => entry.id === terrainId);
  if (fromProfile) {
    return {
      id: fromProfile.id,
      kind: fromProfile.kind,
      materialId: fromProfile.materialId,
      color: fromProfile.color,
    };
  }
  for (const def of buffer.palette) {
    if (def.id === terrainId) return def;
  }
  return { id: terrainId, kind: "solid", materialId: terrainId, color: "#ff00ff" };
}
