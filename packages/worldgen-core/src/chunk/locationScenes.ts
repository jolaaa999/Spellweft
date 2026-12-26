/**
 * 把特殊地点（POI）落进 Chunk 地形（WorldGen-0.2）。
 *
 * 与随机场景的区别：
 * - 地点是**先规划再落地**的：位置、入口、抵达方式在 planSpecialLocations 阶段就定了，
 *   这里只把对应地形结构画上去，不重新选点（因此 Chunk 生成顺序无关）。
 * - 地点保证"门是开的"：access.entry 那一格在这里被强制改成可通行地形；
 *   关键地点还会从入口一路打通到锚点，保证玩家站在锚点上不会被墙埋住。
 * - 地点产出的敌人/资源/事件来自 SpecialLocation.content（不是模板），
 *   这样 Integration 只读一份数据就知道"这个地方有什么"。
 */

import type {
  ChunkSpawn,
  GeneratedWorld,
  PlacedSceneInstance,
  SpecialLocation,
  TileBounds,
  Vec2,
} from "../types.ts";
import { getProfile } from "../biome/profiles.ts";
import { createRng, hashString, mix32 } from "../rng.ts";
import { pickCorridorTerrain } from "../templates/sceneTemplate.ts";
import { getSceneTemplate } from "../templates/registry.ts";
import { applySceneWrites } from "../templates/placement.ts";
import { locationCarveTiles, locationConnectorTiles } from "../locations/planner.ts";
import type { ChunkBuffer } from "./chunkBuffer.ts";

/** 相邻 chunk 的搜索半径：连接线可能从隔壁 chunk 伸进来，要一起保护 */
const NEIGHBOR_RADIUS = 1;

export interface LocationSceneResult {
  scenes: PlacedSceneInstance[];
  spawns: ChunkSpawn[];
  locationIds: string[];
  /** 地点本体矩形（chunk 局部坐标），随机场景不得重叠 */
  reservedRects: TileBounds[];
  /** 安全区矩形（chunk 局部坐标，已按 safeRadius 外扩）：禁止生物群系刷怪 */
  safeRects: TileBounds[];
  /** 必须保持原样的格（"x,z" 局部坐标）：地点本体 + 抵达连接线 */
  reservedTiles: Set<string>;
}

/**
 * 生成本 chunk 内的特殊地点地形与内容。
 *
 * 同时算出"保留格"：地点本体和它到主通路的连接线都不允许被随机场景覆盖，
 * 否则"地点可达"这个承诺会被生成后期的随机场景自己破坏掉。
 */
export function embedLocationScenes(
  world: GeneratedWorld,
  chunkX: number,
  chunkZ: number,
  buffer: ChunkBuffer,
): LocationSceneResult {
  const result: LocationSceneResult = {
    scenes: [],
    spawns: [],
    locationIds: [],
    reservedRects: [],
    safeRects: [],
    reservedTiles: new Set<string>(),
  };
  if (world.locations.length === 0) return result;

  const size = buffer.size;
  const origin = buffer.origin;

  // 1) 保留格：地点本体 + 连接线（含邻接 chunk 的地点）
  for (const location of world.locations) {
    if (Math.abs(location.chunk.chunkX - chunkX) > NEIGHBOR_RADIUS) continue;
    if (Math.abs(location.chunk.chunkZ - chunkZ) > NEIGHBOR_RADIUS) continue;
    markRect(result.reservedTiles, location.bounds, origin, size);
    for (const tile of locationConnectorTiles(location.access)) {
      const localX = tile.x - origin.x;
      const localZ = tile.z - origin.z;
      if (localX < 0 || localZ < 0 || localX >= size || localZ >= size) continue;
      result.reservedTiles.add(localX + "," + localZ);
    }
  }

  // 2) 先画地点地形结构（只画，不打通：打通要等其他地点也画完）
  const own = world.locations.filter(
    (location) => location.chunk.chunkX === chunkX && location.chunk.chunkZ === chunkZ,
  );
  for (const location of own) {
    const template = getSceneTemplate(location.sceneTemplateId);
    const x0 = location.bounds.minX - origin.x;
    const z0 = location.bounds.minZ - origin.z;
    // 防御性判断：规划阶段已保证单 chunk 内，这里再挡一次越界写入
    if (x0 < 0 || z0 < 0 || x0 + template.width > size || z0 + template.height > size) continue;

    // 地点只用自己的 Profile：即使 chunk 生态判断出错，也不会把别家内容画进来
    const profile = getProfile(location.profileId);
    const paintRng = createRng(mix32(location.seed, hashString("location-paint"), chunkX, chunkZ));
    const painted = template.paint({
      x0,
      z0,
      width: template.width,
      height: template.height,
      profile,
      rng: paintRng,
      worldSeed: world.seed,
      kindAt: (x, z) => buffer.kindAt(x, z),
      worldOrigin: origin,
    });
    applySceneWrites(buffer, profile, painted.writes);

    result.scenes.push({
      instanceId: location.sceneInstanceId,
      templateId: template.id,
      kind: template.kind,
      bounds: location.bounds,
      anchor: location.anchor,
      seed: paintRng.seed,
    });
    result.locationIds.push(location.id);
    result.reservedRects.push({
      minX: x0,
      minZ: z0,
      maxX: x0 + template.width - 1,
      maxZ: z0 + template.height - 1,
    });

    if (location.safe && location.safeRadius > 0) {
      result.safeRects.push(
        clampRect(
          {
            minX: x0 - location.safeRadius,
            minZ: z0 - location.safeRadius,
            maxX: x0 + template.width - 1 + location.safeRadius,
            maxZ: z0 + template.height - 1 + location.safeRadius,
          },
          size,
        ),
      );
    }
  }

  // 3) 再统一打通：门 + （仅 open_route 的）连接线。
  //    放在所有模板画完之后，是因为相邻地点/连接线可能互相压到，
  //    "最后打通"才能保证地点的可达性不会被别人的墙壁破坏。
  for (const location of world.locations) {
    const isOwn = location.chunk.chunkX === chunkX && location.chunk.chunkZ === chunkZ;
    const isNear =
      Math.abs(location.chunk.chunkX - chunkX) <= NEIGHBOR_RADIUS &&
      Math.abs(location.chunk.chunkZ - chunkZ) <= NEIGHBOR_RADIUS;
    if (!isOwn && !isNear) continue;
    carveLocation(buffer, location);
  }

  // 4) 最后放内容：此时地形已定稿，生成点不会落到刚被填成墙的格子上
  for (const location of own) spawnLocationContent(location, buffer, result);

  return result;
}

/** 地点内容 → Chunk 生成点（确定性地散在矩形内的可通行格上） */
function spawnLocationContent(location: SpecialLocation, buffer: ChunkBuffer, result: LocationSceneResult): void {
  const rng = createRng(
    mix32(location.seed, hashString("location-spawns"), location.chunk.chunkX, location.chunk.chunkZ),
  );
  const localRect: TileBounds = {
    minX: location.bounds.minX - buffer.origin.x,
    minZ: location.bounds.minZ - buffer.origin.z,
    maxX: location.bounds.maxX - buffer.origin.x,
    maxZ: location.bounds.maxZ - buffer.origin.z,
  };
  const open = collectOpenTiles(buffer, localRect);
  if (open.length === 0) return;
  const taken = new Set<string>();

  const takeTile = (): Vec2 => {
    // 尽量不重复占用同一格：地点面积不大，重叠会让内容挤成一团
    for (let attempt = 0; attempt < 8; attempt += 1) {
      const tile = rng.pick(open);
      const key = tile.x + "," + tile.z;
      if (!taken.has(key)) {
        taken.add(key);
        return tile;
      }
    }
    return rng.pick(open);
  };

  for (const enemy of location.content.enemies) {
    const tile = takeTile();
    result.spawns.push({
      kind: "enemy",
      id: enemy.id,
      x: buffer.origin.x + tile.x,
      z: buffer.origin.z + tile.z,
      danger: enemy.danger,
      source: "location",
      locationId: location.id,
      sceneId: location.sceneInstanceId,
    });
  }
  for (const resource of location.content.resources) {
    const tile = takeTile();
    result.spawns.push({
      kind: "resource",
      id: resource.id,
      x: buffer.origin.x + tile.x,
      z: buffer.origin.z + tile.z,
      amount: resource.amount,
      source: "location",
      locationId: location.id,
      sceneId: location.sceneInstanceId,
    });
  }
  for (const event of location.content.events) {
    const tile = takeTile();
    result.spawns.push({
      kind: "event",
      id: event,
      x: buffer.origin.x + tile.x,
      z: buffer.origin.z + tile.z,
      source: "location",
      locationId: location.id,
      sceneId: location.sceneInstanceId,
    });
  }
}

/**
 * 打通"门"。
 *
 * - 所有地点：入口格 + 向内 2 格门槛改成可通行地形，保证门是开的、能站进去；
 * - 关键地点（carveToAnchor）：从入口一路打通到锚点，保证锚点本身不是被墙埋住的；
 * - 封闭式地点（宝库/矿脉）：只开门，不多挖——里面的路留给玩家。
 */
/** 按契约开凿：门 + 门槛（关键地点一路到锚点），open_route 另有到主通路的连接线 */
function carveLocation(buffer: ChunkBuffer, location: SpecialLocation): void {
  carveTiles(buffer, getProfile(location.profileId), locationCarveTiles(location));
}

/** 把若干世界坐标格改成可通行地形（越界/主通路自动跳过） */
function carveTiles(buffer: ChunkBuffer, profile: ReturnType<typeof getProfile>, tiles: { x: number; z: number }[]): void {
  const corridorTerrain = pickCorridorTerrain(profile);
  for (const tile of tiles) {
    const x = tile.x - buffer.origin.x;
    const z = tile.z - buffer.origin.z;
    if (x < 0 || z < 0 || x >= buffer.size || z >= buffer.size) continue;
    // 二次保险：主通路永不被改写（规划阶段已留净空，这里只是兜底）
    if (buffer.isPath(x, z)) continue;
    buffer.write(x, z, {
      id: corridorTerrain.id,
      kind: corridorTerrain.kind,
      materialId: corridorTerrain.materialId,
      color: corridorTerrain.color,
    });
    buffer.markScene(x, z);
  }
}

/** 门槛点：从入口向锚点方向走 2 格（不足 2 格时走到锚点） */
/** 把世界坐标矩形落进 chunk 局部，超出部分裁掉 */
function markRect(target: Set<string>, bounds: TileBounds, origin: Vec2, size: number): void {
  for (let z = bounds.minZ; z <= bounds.maxZ; z += 1) {
    const localZ = z - origin.z;
    if (localZ < 0 || localZ >= size) continue;
    for (let x = bounds.minX; x <= bounds.maxX; x += 1) {
      const localX = x - origin.x;
      if (localX < 0 || localX >= size) continue;
      target.add(localX + "," + localZ);
    }
  }
}

function collectOpenTiles(buffer: ChunkBuffer, rect: TileBounds): Vec2[] {
  const tiles: Vec2[] = [];
  for (let z = rect.minZ; z <= rect.maxZ; z += 1) {
    for (let x = rect.minX; x <= rect.maxX; x += 1) {
      if (x < 0 || z < 0 || x >= buffer.size || z >= buffer.size) continue;
      if (buffer.kindAt(x, z) !== "solid") tiles.push({ x, z });
    }
  }
  return tiles;
}

function clampRect(rect: TileBounds, size: number): TileBounds {
  return {
    minX: Math.max(0, rect.minX),
    minZ: Math.max(0, rect.minZ),
    maxX: Math.min(size - 1, rect.maxX),
    maxZ: Math.min(size - 1, rect.maxZ),
  };
}
