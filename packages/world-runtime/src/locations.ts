/**
 * worldgen 的 SpecialLocation → 运行时地点对象。
 *
 * 这里**只做投影**，不重新发明地点：位置、抵达方式、内容全部来自
 * `GeneratedWorld.locations`（生成期已算好，确定性由 worldgen 保证）。
 * 适配层唯一新增的信息是「世界坐标」——战斗层与渲染层用的是以原点为中心的世界坐标，
 * 而 worldgen 用 0..767 的 tile 坐标，换算必须在一处统一完成。
 *
 * 为什么不在这里重新算位置/内容：
 * - 重新算就等于维护第二套生成算法，两边一旦不同步，就变成「小地图上的地点和实际地形对不上」；
 * - 地点的 `id` 是稳定的（"loc.<kind>.<region>.<n>"），存档、去重、奖励领取都靠它。
 */
import type {
  BiomeId,
  LocationAccess,
  LocationAccessMode,
  LocationContent,
  SpecialLocation,
  SpecialLocationKind,
  TileBounds,
  Vec2,
} from "@spellweft/worldgen-core";

/** tile 坐标 → 世界坐标（由 WorldRuntime 提供，保证与地形解算用同一套平移） */
export type TileToWorld = (tileX: number, tileZ: number) => { x: number; z: number };

/**
 * 运行时地点对象。
 *
 * 字段名与 worldgen 的 `SpecialLocation` 保持一致的那部分是**契约**：
 * `locationId / kind / regionId / anchor / entry / routeAnchor / access / content`。
 * 多出来的是运行时需要的派生信息（世界坐标、危险度、安全区半径等）。
 */
export interface RuntimeLocation {
  /** 稳定地点标识（等于 worldgen 的 location.id）：存档、去重、奖励都以此为主键 */
  readonly locationId: string;
  readonly kind: SpecialLocationKind;
  readonly regionId: string;
  readonly displayName: string;
  readonly biomeId: BiomeId;
  readonly regionDepth: number;
  readonly dangerLevel: number;
  readonly hidden: boolean;
  readonly safe: boolean;
  /** 安全区半径（tile），仅 safe = true 有意义 */
  readonly safeRadius: number;
  /** 地点种子：后续复算战利品/编排细节时用它，别自己再造随机 */
  readonly seed: number;
  /** 交互锚点（tile 坐标，权威） */
  readonly anchor: Vec2;
  /** 互动锚点的世界坐标（已做格心换算） */
  readonly anchorWorld: { x: number; z: number };
  /** 占用范围（tile 闭区间） */
  readonly bounds: TileBounds;
  /** 归属 chunk（v0.2 的地点都完整落在单个 chunk 内） */
  readonly chunk: { chunkX: number; chunkZ: number };
  /** 入口格（tile），生成期保证这一格是通的 */
  readonly entry: Vec2;
  readonly entryWorld: { x: number; z: number };
  /** 最近主通路格（tile） */
  readonly routeAnchor: Vec2;
  readonly routeAnchorWorld: { x: number; z: number };
  /** 抵达契约（原样保留：mode / distanceToRoute / digTiles / carvedTiles） */
  readonly access: LocationAccess;
  /** 内容引用（原样保留，实例化由上层按需做，这里不复制内容生成逻辑） */
  readonly content: LocationContent;
  readonly tags: string[];
  readonly sceneTemplateId: string;
}

/** 安全区：给「禁止刷怪」这类规则用的最小信息 */
export interface SafeZone {
  readonly locationId: string;
  readonly kind: SpecialLocationKind;
  readonly anchorWorld: { x: number; z: number };
  readonly radiusWorld: number;
}

export class LocationDirectory {
  private readonly list: RuntimeLocation[];
  private readonly index = new Map<string, RuntimeLocation>();
  private readonly byKindIndex = new Map<SpecialLocationKind, RuntimeLocation[]>();

  constructor(locations: readonly SpecialLocation[], toWorld: TileToWorld) {
    this.list = locations.map((location) => project(location, toWorld));
    for (const location of this.list) {
      this.index.set(location.locationId, location);
      const bucket = this.byKindIndex.get(location.kind);
      if (bucket) bucket.push(location);
      else this.byKindIndex.set(location.kind, [location]);
    }
  }

  /** 全部地点，顺序与 worldgen 一致（按种类 + 区域稳定排列） */
  all(): readonly RuntimeLocation[] {
    return this.list;
  }

  get size(): number {
    return this.list.length;
  }

  byId(locationId: string): RuntimeLocation | null {
    return this.index.get(locationId) ?? null;
  }

  byKind(kind: SpecialLocationKind): readonly RuntimeLocation[] {
    return this.byKindIndex.get(kind) ?? [];
  }

  /** 出生地点：正常世界恰好一个；旧版/异常世界可能没有 */
  spawn(): RuntimeLocation | null {
    return this.byKind("spawn")[0] ?? null;
  }

  bossLair(): RuntimeLocation | null {
    return this.byKind("boss_lair")[0] ?? null;
  }

  extractions(): readonly RuntimeLocation[] {
    return this.byKind("extraction");
  }

  /** 落在某个 chunk 里的地点（流式加载时用来决定「这个区块要挂什么」） */
  inChunk(chunkX: number, chunkZ: number): RuntimeLocation[] {
    return this.list.filter((location) => location.chunk.chunkX === chunkX && location.chunk.chunkZ === chunkZ);
  }

  /** 安全区列表（出生点/撤离点）：给动态刷怪排除用 */
  safeZones(): SafeZone[] {
    return this.list
      .filter((location) => location.safe)
      .map((location) => ({
        locationId: location.locationId,
        kind: location.kind,
        anchorWorld: location.anchorWorld,
        radiusWorld: location.safeRadius,
      }));
  }

  /**
   * 确定性的地点摘要：测试与调试用它比对「同种子两次生成是否完全一致」，
   * 不含任何运行时进度（发现状态、奖励领取在 LocationProgress 里）。
   */
  snapshot(): {
    locationId: string;
    kind: SpecialLocationKind;
    regionId: string;
    anchor: Vec2;
    mode: LocationAccessMode;
    entry: Vec2;
    routeAnchor: Vec2;
    digTiles: number;
    carvedTiles: number;
    contentDigest: string;
  }[] {
    return this.list.map((location) => ({
      locationId: location.locationId,
      kind: location.kind,
      regionId: location.regionId,
      anchor: { x: location.anchor.x, z: location.anchor.z },
      mode: location.access.mode,
      entry: { x: location.entry.x, z: location.entry.z },
      routeAnchor: { x: location.routeAnchor.x, z: location.routeAnchor.z },
      digTiles: location.access.digTiles,
      carvedTiles: location.access.carvedTiles,
      contentDigest: digestContent(location.content),
    }));
  }
}

/** 内容摘要：只用于比对一致性，不参与玩法 */
function digestContent(content: LocationContent): string {
  const enemies = content.enemies.map((enemy) => enemy.id + ":" + enemy.danger + (enemy.elite ? "!" : "")).join(",");
  const resources = content.resources.map((resource) => resource.id + "x" + resource.amount).join(",");
  return [
    "s=" + [...content.structures].join(","),
    "m=" + [...content.materials].join(","),
    "e=" + enemies,
    "r=" + resources,
    "v=" + [...content.events].join(","),
  ].join("|");
}

function project(location: SpecialLocation, toWorld: TileToWorld): RuntimeLocation {
  return {
    locationId: location.id,
    kind: location.kind,
    regionId: location.regionId,
    displayName: location.displayName,
    biomeId: location.biomeId,
    regionDepth: location.regionDepth,
    dangerLevel: location.dangerLevel,
    hidden: location.hidden,
    safe: location.safe,
    safeRadius: location.safeRadius,
    seed: location.seed,
    anchor: { x: location.anchor.x, z: location.anchor.z },
    anchorWorld: toWorld(location.anchor.x, location.anchor.z),
    bounds: { ...location.bounds },
    chunk: { chunkX: location.chunk.chunkX, chunkZ: location.chunk.chunkZ },
    entry: { x: location.access.entry.x, z: location.access.entry.z },
    entryWorld: toWorld(location.access.entry.x, location.access.entry.z),
    routeAnchor: { x: location.access.routeAnchor.x, z: location.access.routeAnchor.z },
    routeAnchorWorld: toWorld(location.access.routeAnchor.x, location.access.routeAnchor.z),
    // 抵达契约与内容按引用保留：这是 worldgen 的权威数据，运行时不得就地改写
    access: location.access,
    content: location.content,
    tags: location.tags,
    sceneTemplateId: location.sceneTemplateId,
  };
}
