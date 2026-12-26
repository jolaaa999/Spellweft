/**
 * 特殊地点（POI）规划器（WorldGen-0.2）。
 *
 * 输入：世界骨架（拓扑 + 布局 + 区域视图）。
 * 输出：SpecialLocation[]，一份纯数据的地点分布，不含任何玩法实现。
 *
 * 五条硬约束的实现方式：
 * 1. **同种子同分布**：每个 (种子, 种类, 区域) 一条独立随机流，
 *    不读任何全局状态，也不依赖"先算了谁"。
 * 2. **不破坏重要通路**：地点矩形与主通路（走廊中心线 + 铺设半径 + 净空）相交就换位置。
 * 3. **可达性**：每个地点都要算出 routeAnchor（最近通路格）与 entry（入口格），
 *    并沿 4 连通台阶线逐格采样地形，判断是"普通能走"还是"要挖几格"。
 *    关键地点（出生区/Boss/撤离点）要求 digTiles = 0，否则直接放弃这个候选。
 * 4. **不重叠**：全局比对已放置地点的包围盒（含 minSpacingTiles 间距）。
 * 5. **Chunk 顺序无关**：规划是 chunk 生成之前的一次性纯计算，
 *    chunk 生成只读取结果，不会再调用随机数。
 */

import type {
  LocationAccess,
  LocationContent,
  LocationEnemyRef,
  LocationResourceRef,
  GeneratedRegion,
  SpecialLocation,
  TileBounds,
  Vec2,
  WorldSkeleton,
} from "../types.ts";
import { getProfile } from "../biome/profiles.ts";
import { isCorridorTile } from "../layout/corridor.ts";
import { inflateRect, rectCenter, rectContains, rectsOverlap } from "../layout/geometry.ts";
import { clamp01, createRng, hashString, mix32, type Rng } from "../rng.ts";
import { getSceneTemplate } from "../templates/registry.ts";
import type { SceneTemplate } from "../templates/sceneTemplate.ts";
import { sampleTile } from "../chunk/tileField.ts";
import {
  LOCATION_KIND_ORDER,
  countForRegion,
  resolveLocationDefinition,
  type LocationDefinition,
} from "./definitions.ts";

/** 规划器自己的哈希盐：改动它等于换一套地点分布（而不是换地形） */
const PLANNER_SALT = 0x51a7;

/** 采样开放比例时的步长：地点尺寸小，隔格采样就够，省一半开销 */
const OPEN_RATIO_STEP = 2;

/** 规划入口：生成世界的特殊地点分布 */
export function planSpecialLocations(world: WorldSkeleton): SpecialLocation[] {
  const config = world.config.locations;
  if (!config.enabled) return [];

  const placed: SpecialLocation[] = [];
  const worldCount = new Map<string, number>();

  for (const kind of LOCATION_KIND_ORDER) {
    for (const region of world.regions) {
      if (kind === "spawn" && region.id !== world.startRegionId) continue;
      if (kind === "boss_lair" && region.id !== world.bossRegionId) continue;
      if (kind !== "spawn" && kind !== "boss_lair") {
        // Boss 区域是终局场地：只保留精英巢穴当"门前杂兵"，不塞宝库抢戏
        if (region.role === "boss" && kind !== "elite_nest") continue;
        // 出生区域是教学区：不放精英巢穴
        if (region.role === "start" && kind === "elite_nest") continue;
      }

      const def = resolveLocationDefinition(kind, region.biomeId);
      const rng = createRng(mix32(world.seed, hashString("locations.v1"), PLANNER_SALT, hashString(kind), hashString(region.id)));
      const wanted = countForRegion(def, region, rng);

      for (let index = 0; index < wanted; index += 1) {
        const cap = def.count.worldCap;
        const used = worldCount.get(kind) ?? 0;
        if (cap !== undefined && used >= cap) break;
        const location = tryPlaceLocation({
          world,
          region,
          def,
          index,
          placed,
          rng: rng.fork("slot-" + index),
        });
        // 放不下就少一个地点：宁可密度低一点，也不要把地点硬塞进通路或岩层
        if (!location) break;
        placed.push(location);
        worldCount.set(kind, used + 1);
      }
    }
  }

  return placed;
}

interface PlaceArgs {
  world: WorldSkeleton;
  region: GeneratedRegion;
  def: LocationDefinition;
  index: number;
  placed: SpecialLocation[];
  rng: Rng;
}

/**
 * 在区域内找一个合法位置，失败返回 null（调用方决定"少一个地点"）。
 *
 * 关键地点（出生区 / Boss）走两轮：先严格，再放宽。
 * 原因：这两类地点"必须存在"，否则世界不可通关；而模板本身会铺地板，
 * 所以即使落点原始地形很封闭，也只是变成"凿出来的圣所/王座"，不是坏结果。
 */
function tryPlaceLocation(args: PlaceArgs): SpecialLocation | null {
  const strict = searchCandidates(args, { relaxed: false, systematic: false, limit: 0 });
  if (strict) return strict;

  if (args.def.access === "open_required") {
    // 关键地点：放宽判定 + 系统扫描，务必放下
    return searchCandidates(
      { ...args, rng: args.rng.fork("relaxed") },
      { relaxed: true, systematic: true, limit: RELAXED_MAX_CANDIDATES },
    );
  }
  // 探索类地点：判定不放宽，但再多系统扫一遍，
  // 免得"随机抽样运气差"导致某一类地点在整张图上彻底缺席（分布会变得很怪）
  return searchCandidates(
    { ...args, rng: args.rng.fork("sweep") },
    { relaxed: false, systematic: true, limit: SWEEP_MAX_CANDIDATES },
  );
}

/** 放宽轮最多扫描多少个候选矩形：兜底路径必须是有界的，不能把世界生成拖成秒级 */
const RELAXED_MAX_CANDIDATES = 240;
/** 探索类地点的"严格补扫"上限：够覆盖一个区域内的大部分空位，又不至于拖慢生成 */
const SWEEP_MAX_CANDIDATES = 64;

interface SearchMode {
  /** 是否放宽判定（跳过开放比例、净空降到 0、允许更长的连接线） */
  relaxed: boolean;
  /** true = 系统扫描（确定性顺序、覆盖全区域）；false = 随机抽样 */
  systematic: boolean;
  /** 系统扫描的候选上限 */
  limit: number;
}

function searchCandidates(args: PlaceArgs, mode: SearchMode): SpecialLocation | null {
  const { world, region, def, index, placed, rng } = args;
  const config = world.config;
  const size = config.chunkSizeTiles;
  const template = getSceneTemplate(def.sceneTemplateId);
  // 地点必须整体装进一个 chunk，并留 1 格缓冲：跨 chunk 地点是后续版本的事
  if (template.width + 2 > size || template.height + 2 > size) return null;

  const chunkRange = innerChunkRange(world, region);
  if (!chunkRange) return null;
  const centerChunkX = clampInt(Math.floor(region.center.x / size), chunkRange.minChunkX, chunkRange.maxChunkX);
  const centerChunkZ = clampInt(Math.floor(region.center.z / size), chunkRange.minChunkZ, chunkRange.maxChunkZ);

  const candidates = mode.systematic
    ? systematicCandidates(world, template, chunkRange, centerChunkX, centerChunkZ, mode.limit)
    : randomCandidates(world, rng, def, template, chunkRange, centerChunkX, centerChunkZ);

  // 放宽轮不再要求"离主通路足够远"，只要求**主通路不被压到**（净空 0）。
  // 原因：走廊在区域内四通八达，11x11 的 Boss 场留着 2 格净空几乎找不到落脚点；
  // 而地点只要不压住通路格子，就构不成"破坏路径"。
  const clearance = mode.relaxed ? 0 : config.locations.routeClearanceTiles;
  const limits = mode.relaxed
    ? {
        ...config.locations,
        maxSpurTiles: config.locations.maxSpurTiles + size,
        maxCarveTiles: config.locations.maxCarveTiles + 4,
      }
    : config.locations;

  for (const candidate of candidates) {
    const bounds: TileBounds = {
      minX: candidate.x0,
      minZ: candidate.z0,
      maxX: candidate.x0 + template.width - 1,
      maxZ: candidate.z0 + template.height - 1,
    };
    // 检查顺序 = 从最便宜到最贵，绝大多数候选在前两步就被否掉
    if (hasRouteWithin(world, bounds, clearance)) continue;
    if (conflictsWithPlaced(bounds, placed, config.locations.minSpacingTiles)) continue;
    // 放宽轮跳过"开放比例"：模板会自己铺地板，落点封闭只意味着"凿出来的结构"
    if (!mode.relaxed && measureOpenRatio(world, bounds) < template.requiredOpenRatio) continue;

    const access = resolveAccess(world, bounds, def, limits);
    if (!access) continue;

    return buildLocation({
      world,
      region,
      def,
      templateId: template.id,
      bounds,
      chunkX: candidate.chunkX,
      chunkZ: candidate.chunkZ,
      index,
      access,
      attempt: candidate.attempt,
    });
  }
  return null;
}

interface Candidate {
  chunkX: number;
  chunkZ: number;
  x0: number;
  z0: number;
  attempt: number;
}

/** 严格轮：少量随机抽样，靠"偏向区域中心"提高命中率（走廊端点就在中心） */
function randomCandidates(
  world: WorldSkeleton,
  rng: Rng,
  def: LocationDefinition,
  template: SceneTemplate,
  chunkRange: { minChunkX: number; minChunkZ: number; maxChunkX: number; maxChunkZ: number },
  centerChunkX: number,
  centerChunkZ: number,
): Candidate[] {
  const size = world.config.chunkSizeTiles;
  // 关键地点多试一倍：它们数量少、位置重要，值得多花这点采样预算
  const attempts = world.config.locations.placementAttempts * (def.access === "open_required" ? 2 : 1);
  const candidates: Candidate[] = [];
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const biasToCenter = def.access === "open_required" && attempt % 2 === 0;
    const chunkX = biasToCenter
      ? clampInt(centerChunkX + rng.int(-1, 1), chunkRange.minChunkX, chunkRange.maxChunkX)
      : rng.int(chunkRange.minChunkX, chunkRange.maxChunkX);
    const chunkZ = biasToCenter
      ? clampInt(centerChunkZ + rng.int(-1, 1), chunkRange.minChunkZ, chunkRange.maxChunkZ)
      : rng.int(chunkRange.minChunkZ, chunkRange.maxChunkZ);
    const offsetX = rng.int(1, Math.max(1, size - template.width - 1));
    const offsetZ = rng.int(1, Math.max(1, size - template.height - 1));
    candidates.push({
      chunkX,
      chunkZ,
      x0: chunkX * size + offsetX,
      z0: chunkZ * size + offsetZ,
      attempt,
    });
  }
  return candidates;
}

/**
 * 放宽轮：由近到远把候选矩形排成一条确定性的序列，逐个试。
 * 这是"关键地点必须存在"的兜底，所以宁可多扫一些候选，也不接受"少一个 Boss"。
 */
function systematicCandidates(
  world: WorldSkeleton,
  template: SceneTemplate,
  chunkRange: { minChunkX: number; minChunkZ: number; maxChunkX: number; maxChunkZ: number },
  centerChunkX: number,
  centerChunkZ: number,
  limit: number,
): Candidate[] {
  const size = world.config.chunkSizeTiles;
  const chunks: { chunkX: number; chunkZ: number; distance: number }[] = [];
  for (let chunkZ = chunkRange.minChunkZ; chunkZ <= chunkRange.maxChunkZ; chunkZ += 1) {
    for (let chunkX = chunkRange.minChunkX; chunkX <= chunkRange.maxChunkX; chunkX += 1) {
      chunks.push({
        chunkX,
        chunkZ,
        distance: Math.abs(chunkX - centerChunkX) + Math.abs(chunkZ - centerChunkZ),
      });
    }
  }
  // 排序键全部来自整数坐标/距离，和遍历顺序一起构成确定性顺序
  chunks.sort((a, b) => a.distance - b.distance || a.chunkZ - b.chunkZ || a.chunkX - b.chunkX);

  const maxOffsetX = Math.max(1, size - template.width - 1);
  const maxOffsetZ = Math.max(1, size - template.height - 1);
  const offsetsX = orderAroundCenter(Math.floor(maxOffsetX / 2), 1, maxOffsetX);
  const offsetsZ = orderAroundCenter(Math.floor(maxOffsetZ / 2), 1, maxOffsetZ);

  const candidates: Candidate[] = [];
  for (const chunk of chunks) {
    for (const offsetZ of offsetsZ) {
      for (const offsetX of offsetsX) {
        candidates.push({
          chunkX: chunk.chunkX,
          chunkZ: chunk.chunkZ,
          x0: chunk.chunkX * size + offsetX,
          z0: chunk.chunkZ * size + offsetZ,
          attempt: candidates.length,
        });
        if (candidates.length >= limit) return candidates;
      }
    }
  }
  return candidates;
}

/** 1..max 的下标序列，从 from 开始向两侧交替展开（确定性顺序） */
function orderAroundCenter(from: number, min: number, max: number): number[] {
  const out: number[] = [];
  for (let delta = 0; delta <= max - min; delta += 1) {
    const high = from + delta;
    const low = from - delta;
    if (high <= max) out.push(high);
    if (delta > 0 && low >= min) out.push(low);
  }
  return out;
}

/** 组装一份地点数据（纯数据，Integration 直接消费） */
function buildLocation(args: {
  world: WorldSkeleton;
  region: GeneratedRegion;
  def: LocationDefinition;
  templateId: string;
  bounds: TileBounds;
  chunkX: number;
  chunkZ: number;
  index: number;
  access: LocationAccess;
  attempt: number;
}): SpecialLocation {
  const { world, region, def, templateId, bounds, chunkX, chunkZ, index, access, attempt } = args;
  const id = "loc." + def.kind + "." + region.id + "." + index;
  // 地点的随机流与"世界种子 + 地点身份"绑定，因此重算必然一致
  const seed = mix32(world.seed, hashString("location-content"), hashString(id), attempt);
  const profile = getProfile(region.profileId);
  const content = buildContent(profile.id, def, createRng(seed));

  return {
    id,
    kind: def.kind,
    regionId: region.id,
    biomeId: region.biomeId,
    profileId: region.profileId,
    displayName: def.displayName + " · " + region.label,
    seed,
    anchor: rectCenter(bounds),
    bounds,
    chunk: { chunkX, chunkZ },
    regionDepth: region.depth,
    // Boss 地点恒为最高危险度：它是整个世界的终点
    dangerLevel: def.kind === "boss_lair" ? 1 : clamp01(region.dangerLevel * def.dangerMultiplier),
    hidden: def.hidden,
    safe: def.safe,
    safeRadius: def.safe ? def.safeRadius : 0,
    sceneTemplateId: templateId,
    sceneInstanceId: templateId + "@" + chunkX + "," + chunkZ + "#" + id,
    access,
    content,
    tags: def.tags,
  };
}

/** 内容全部来自所属区域的 BiomeProfile：跨生态混用在这里不可能发生 */
function buildContent(profileId: GeneratedRegion["profileId"], def: LocationDefinition, rng: Rng): LocationContent {
  const profile = getProfile(profileId);
  const enemies: LocationEnemyRef[] = [];
  // 安全区（出生点/撤离点）不刷敌对生物，这是一条玩法承诺，不只是数据
  if (!def.safe) {
    const normalCount = rng.int(def.content.normalEnemies.min, def.content.normalEnemies.max);
    for (let i = 0; i < normalCount && profile.enemyPool.length > 0; i += 1) {
      const entry = rng.weighted(profile.enemyPool, (item) => item.weight);
      enemies.push({ id: entry.id, danger: entry.danger, elite: false });
    }
    const eliteCount = rng.int(def.content.eliteEnemies.min, def.content.eliteEnemies.max);
    if (eliteCount > 0 && profile.enemyPool.length > 0) {
      // 精英只从本生态危险度最高的三分之一里挑：否则会出现"精英是最弱杂兵"的荒谬配置
      const sorted = [...profile.enemyPool].sort((a, b) => b.danger - a.danger || a.id.localeCompare(b.id));
      const top = sorted.slice(0, Math.max(1, Math.ceil(sorted.length / 3)));
      for (let i = 0; i < eliteCount; i += 1) {
        const entry = rng.pick(top);
        enemies.push({ id: entry.id, danger: entry.danger, elite: true });
      }
    }
  }

  const resources: LocationResourceRef[] = [];
  const resourceCount = rng.int(def.content.resources.min, def.content.resources.max);
  for (let i = 0; i < resourceCount && profile.resourcePool.length > 0; i += 1) {
    const entry = rng.weighted(profile.resourcePool, (item) => item.weight);
    resources.push({ id: entry.id, amount: rng.int(entry.amount[0], entry.amount[1]) });
  }

  const events: string[] = [];
  const eventCount = rng.int(def.content.events.min, def.content.events.max);
  for (let i = 0; i < eventCount && profile.eventPool.length > 0; i += 1) {
    events.push(rng.weighted(profile.eventPool, (item) => item.weight).id);
  }

  const materials: string[] = [];
  if (def.content.listMaterials && profile.materialPool.length > 0) {
    // 矿脉的"区域专属"就体现在这里：材质来自本区域材质池，而且不重复
    const count = Math.min(profile.materialPool.length, rng.int(1, 2));
    const pool = [...profile.materialPool];
    for (let i = 0; i < count; i += 1) {
      const entry = rng.weighted(pool, (item) => item.weight);
      materials.push(entry.id);
      const at = pool.findIndex((item) => item.id === entry.id);
      if (at >= 0) pool.splice(at, 1);
    }
  }

  return { structures: [def.sceneTemplateId], materials, enemies, resources, events };
}

/**
 * 计算抵达方式。
 *
 * 做法：找最近的主通路格（routeAnchor）→ 取矩形边界上离它最近的格（entry）→
 * 沿 4 连通台阶线逐格采样，数有多少格是实体地形。
 * 0 格 = 普通通行；否则需要挖那么多格，超过上限就判定"不可达"。
 */
export function resolveAccess(
  world: WorldSkeleton,
  bounds: TileBounds,
  def: LocationDefinition,
  limits: { maxDigDepthTiles: number; maxSpurTiles: number; maxCarveTiles: number },
): LocationAccess | null {
  const routePoint = nearestRoutePoint(world, rectCenter(bounds));
  if (!routePoint) return null;
  const routeAnchor = { x: routePoint.x, z: routePoint.z };
  // 走廊中心线必然是被打通的通路；不是的话说明数据异常，宁可放弃这个候选
  if (sampleTile(world, routeAnchor.x, routeAnchor.z).kind === "solid") return null;

  const entry = entryTileFor(bounds, routePoint);
  const line = staircaseLine(routeAnchor, entry);
  // 统计连接线上的实体格。**不含入口格**：入口在 Chunk 生成时一定会被打通，
  // 所以它不该算进"玩家需要挖几格"。
  let solidOnLine = 0;
  let distanceToRoute = 0;
  for (let i = 1; i < line.length; i += 1) {
    const tile = line[i]!;
    distanceToRoute += 1;
    if (i === line.length - 1) continue;
    if (sampleTile(world, tile.x, tile.z).kind === "solid") solidOnLine += 1;
  }

  if (def.access === "open_required") {
    // 关键地点：连接线必须短，且生成器最多替玩家挖开 maxCarveTiles 格
    if (distanceToRoute > limits.maxSpurTiles) return null;
    if (solidOnLine > limits.maxCarveTiles) return null;
    return {
      mode: "open_route",
      entry,
      routeAnchor,
      distanceToRoute,
      digTiles: 0,
      carvedTiles: solidOnLine,
    };
  }

  // 探索类地点：允许被岩层封住，但打通代价不能超过上限
  const digLimit = Math.min(def.maxDigTiles, limits.maxDigDepthTiles);
  if (solidOnLine > digLimit) return null;
  return {
    mode: solidOnLine === 0 ? "open_route" : "dig_route",
    entry,
    routeAnchor,
    distanceToRoute,
    digTiles: solidOnLine,
    carvedTiles: 0,
  };
}

/** 地点与主通路之间的连接线（不含地点自身范围内的格）：Chunk 生成用它保护连通性 */
export function locationConnectorTiles(line: LocationAccess): Vec2[] {
  return staircaseLine(line.routeAnchor, line.entry);
}

/** 门槛点：从入口朝锚点方向向内 2 格。保证"进门立刻有落脚点"，不多挖 */
export function thresholdPoint(entry: Vec2, anchor: Vec2): Vec2 {
  const dx = Math.sign(anchor.x - entry.x);
  const dz = Math.sign(anchor.z - entry.z);
  const steps = Math.min(2, Math.max(Math.abs(anchor.x - entry.x), Math.abs(anchor.z - entry.z)));
  return { x: entry.x + dx * steps, z: entry.z + dz * steps };
}

/**
 * 生成器会主动开凿的格子（世界坐标）：
 * - 所有地点：入口 + 门槛（关键地点直接从入口打到锚点，保证锚点不是被墙埋着的）；
 * - open_route 地点：再加上通往主通路的连接线。
 *
 * 这是**契约的一部分**：Chunk 生成照它开凿，测试用它判断"哪些格不是天然地形"，
 * Integration 也可以用它做挖掘提示或美术差异（"这条路是人凿的"）。
 */
export function locationCarveTiles(location: SpecialLocation): Vec2[] {
  const def = resolveLocationDefinition(location.kind, location.biomeId);
  const target = def.carveToAnchor ? location.anchor : thresholdPoint(location.access.entry, location.anchor);
  const tiles = staircaseLine(location.access.entry, target);
  if (location.access.mode === "open_route") {
    for (const tile of locationConnectorTiles(location.access)) tiles.push(tile);
  }
  return tiles;
}

/** 找离某点最近的主通路格（走廊中心线按格取整） */
function nearestRoutePoint(world: WorldSkeleton, point: Vec2): Vec2 | null {
  let best: Vec2 | null = null;
  let bestDistance = Infinity;
  for (const corridor of world.layout.corridors) {
    const points = corridor.points;
    for (let i = 0; i + 1 < points.length; i += 1) {
      const a = points[i]!;
      const b = points[i + 1]!;
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const lengthSq = dx * dx + dz * dz;
      let t = lengthSq === 0 ? 0 : ((point.x - a.x) * dx + (point.z - a.z) * dz) / lengthSq;
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      const px = Math.round(a.x + t * dx);
      const pz = Math.round(a.z + t * dz);
      const distance = Math.hypot(px - point.x, pz - point.z);
      if (distance < bestDistance) {
        bestDistance = distance;
        best = { x: px, z: pz };
      }
    }
  }
  return best;
}

/** 入口格：矩形边界上离通路最近的那一格（入口必须在边界上，不能开在墙里） */
function entryTileFor(bounds: TileBounds, point: Vec2): Vec2 {
  const cx = clampInt(Math.round(point.x), bounds.minX, bounds.maxX);
  const cz = clampInt(Math.round(point.z), bounds.minZ, bounds.maxZ);
  const dxMin = cx - bounds.minX;
  const dxMax = bounds.maxX - cx;
  const dzMin = cz - bounds.minZ;
  const dzMax = bounds.maxZ - cz;
  const shortest = Math.min(dxMin, dxMax, dzMin, dzMax);
  if (shortest === dxMin) return { x: bounds.minX, z: cz };
  if (shortest === dxMax) return { x: bounds.maxX, z: cz };
  if (shortest === dzMin) return { x: cx, z: bounds.minZ };
  return { x: cx, z: bounds.maxZ };
}

/**
 * 4 连通台阶线（先横向再纵向交替推进）。
 *
 * 为什么不用 Bresenham：Bresenham 会走对角，对角一步在格子世界里可能穿墙，
 * 那样"需要挖几格"就会算少。台阶线保证了每一步都是上下左右。
 */
export function staircaseLine(from: Vec2, to: Vec2): Vec2[] {
  const line: Vec2[] = [{ x: from.x, z: from.z }];
  let x = from.x;
  let z = from.z;
  const dx = Math.sign(to.x - from.x);
  const dz = Math.sign(to.z - from.z);
  const totalX = Math.abs(to.x - from.x);
  const totalZ = Math.abs(to.z - from.z);
  let movedX = 0;
  let movedZ = 0;
  while (movedX < totalX || movedZ < totalZ) {
    const preferX = movedX * totalZ <= movedZ * totalX;
    if (preferX && movedX < totalX) {
      x += dx;
      movedX += 1;
    } else if (movedZ < totalZ) {
      z += dz;
      movedZ += 1;
    } else if (movedX < totalX) {
      x += dx;
      movedX += 1;
    } else {
      break;
    }
    line.push({ x, z });
  }
  return line;
}

/** 地点矩形（含净空）是否碰到主通路：同时考虑走廊铺设半径 */
function hasRouteWithin(world: WorldSkeleton, bounds: TileBounds, clearance: number): boolean {
  const expanded = inflateRect(bounds, clearance);
  for (const corridor of world.layout.corridors) {
    if (!rectsOverlap(corridor.bounds, expanded)) continue;
    const points = corridor.points;
    for (let i = 0; i + 1 < points.length; i += 1) {
      if (segmentTouchesRect(points[i]!, points[i + 1]!, expanded, corridor.radiusTiles)) return true;
    }
  }
  return false;
}

/** 线段是否进入矩形（按 1 tile 步长采样 + 走廊半径外扩；走廊宽度远大于 1 格，不会漏检） */
function segmentTouchesRect(a: Vec2, b: Vec2, rect: TileBounds, radius: number): boolean {
  const steps = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z)));
  for (let i = 0; i <= steps; i += 1) {
    const t = i / steps;
    const x = Math.round(a.x + (b.x - a.x) * t);
    const z = Math.round(a.z + (b.z - a.z) * t);
    if (rectContains(rect, x, z)) return true;
    const nearX = clampInt(x, rect.minX, rect.maxX);
    const nearZ = clampInt(z, rect.minZ, rect.maxZ);
    if (Math.hypot(x - nearX, z - nearZ) <= radius) return true;
  }
  return false;
}

/** 与已放置地点的间距检查（含 minSpacingTiles 间距） */
function conflictsWithPlaced(bounds: TileBounds, placed: SpecialLocation[], spacing: number): boolean {
  const padded = inflateRect(bounds, spacing);
  return placed.some((other) => rectsOverlap(padded, other.bounds));
}

/** 矩形内的开放比例（隔格采样） */
function measureOpenRatio(world: WorldSkeleton, bounds: TileBounds): number {
  let open = 0;
  let total = 0;
  const step = OPEN_RATIO_STEP;
  for (let z = bounds.minZ; z <= bounds.maxZ; z += step) {
    for (let x = bounds.minX; x <= bounds.maxX; x += step) {
      total += 1;
      if (sampleTile(world, x, z).kind !== "solid") open += 1;
    }
  }
  return total === 0 ? 0 : open / total;
}

/**
 * 区域内部可用的 chunk 范围：chunk 中心离区域边界至少 transitionBandTiles。
 *
 * 这样地点一定落在"纯本区域内容"的 chunk 里，不会踩到边界过渡带的混合地形，
 * 生态隔离因此是结构性的，而不是靠后面再筛一遍。
 */
function innerChunkRange(
  world: WorldSkeleton,
  region: GeneratedRegion,
): { minChunkX: number; minChunkZ: number; maxChunkX: number; maxChunkZ: number } | null {
  const size = world.config.chunkSizeTiles;
  const band = world.config.transitionBandTiles;
  const bounds = region.chunkBounds;
  const half = Math.floor(size / 2);
  const minChunkX = Math.ceil((bounds.minChunkX * size + band - half) / size);
  const maxChunkX = Math.floor(((bounds.maxChunkX + 1) * size - 1 - band - half) / size);
  const minChunkZ = Math.ceil((bounds.minChunkZ * size + band - half) / size);
  const maxChunkZ = Math.floor(((bounds.maxChunkZ + 1) * size - 1 - band - half) / size);
  if (maxChunkX < minChunkX || maxChunkZ < minChunkZ) return null;
  return { minChunkX, minChunkZ, maxChunkX, maxChunkZ };
}

function clampInt(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

/** 是否与主通路格重合（给 Chunk 生成做二次校验用） */
export function locationTouchesPath(world: WorldSkeleton, location: SpecialLocation): boolean {
  for (let z = location.bounds.minZ; z <= location.bounds.maxZ; z += 1) {
    for (let x = location.bounds.minX; x <= location.bounds.maxX; x += 1) {
      if (isCorridorTile(world.layout.corridors, x, z)) return true;
    }
  }
  return false;
}
