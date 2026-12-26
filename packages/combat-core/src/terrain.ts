/**
 * 地形接触的抽象接口。
 *
 * 为什么把它放在 combat-core 里、由实现方注入：
 * - combat-core 不能直接依赖 world-core（那会让战斗核心绑死在一个地形实现上，
 *   也会把「纯战斗单测」变成「必须先造一个世界」）；
 * - 所以这里只定义**战斗核心需要地形回答的问题**，实现放在适配层
 *   （本轮是 packages/world-runtime 的 makeTerrainService）。
 *
 * 三条不可违背的约定：
 * 1. `"unloaded"` 表示未知，不是空气。未知区域按「墙」处理（见 resolveActorMove），
 *    否则玩家与弹丸会穿过还没生成的区块。
 * 2. `power` / `durability` 都是耐久点，`radius` 是世界单位，别把两者写反。
 * 3. 地形破坏只在 resolveExplosion 里调用一次；渲染/特效层永远不写地形。
 */

/** 地形三态：不知道就别猜 */
export type TerrainSolidity = "solid" | "empty" | "unloaded";

/** 圆形与地形的接触：法线朝外，penetration 是沿法线推出的距离 */
export interface TerrainContactInfo {
  readonly normalX: number;
  readonly normalZ: number;
  readonly penetration: number;
}

/** 圆形查询结果：contacts 已按渗透深度降序 */
export interface TerrainCircleQuery {
  readonly blocked: boolean;
  readonly contacts: readonly TerrainContactInfo[];
  /** 查询范围碰到了未加载区块：结果不完整，调用方必须自己决定策略 */
  readonly touchesUnloaded: boolean;
}

/** 地形射线命中：坐标是世界单位 */
export interface TerrainRayHit {
  /** 从起点出发的距离（世界单位） */
  readonly distance: number;
  readonly x: number;
  readonly z: number;
  readonly normalX: number;
  readonly normalZ: number;
  /** 射线路径经过未加载区块：此时「没命中」不能当成「畅通」 */
  readonly crossedUnloaded: boolean;
}

/** 爆炸对地形的影响 */
export interface TerrainExplosionOutcome {
  readonly cellsRemoved: number;
  /** 有单元落在未加载区块：这些格需要等区块加载后补齐结算 */
  readonly incomplete: boolean;
}

export interface SpawnFloorRequest {
  origin: { x: number; z: number };
  desired: { x: number; z: number };
  footprint: number;
  minDistance: number;
  maxDistance?: number;
  boundary: number;
  occupied: readonly { position: { x: number; z: number }; alive: boolean }[];
}

export interface TerrainService {
  /** 具体世界可将候选点投到同一生成环内可通行的位置。无可站立格时等待下一次补员。 */
  spawnFloor?(request: SpawnFloorRequest): { x: number; z: number } | null;
  /** 权威查询：三态，能区分「空气」与「未知」 */
  solidityAt(x: number, z: number): TerrainSolidity;
  queryCircle(x: number, z: number, radius: number): TerrainCircleQuery;
  /** delta 不需要归一化；maxDistance 与返回值都是世界单位 */
  castRay(origin: { x: number; z: number }, delta: { x: number; z: number }, maxDistance: number): TerrainRayHit | null;
  /** power 单位是耐久点（与物质 durability 同量纲） */
  explode(x: number, z: number, radius: number, power: number): TerrainExplosionOutcome;
  /**
   * 单格破坏：直击弹丸「啃」掉命中的那一格。
   * 没有它的话，只有带爆炸的法术才能改变地形，便宜法术打岩壁会像打在空气上。
   */
  damageCell(x: number, z: number, power: number): { remaining: number; removed: boolean };
}

/**
 * 法术伤害 → 地形破坏力的换算比例。
 *
 * 取值依据（本轮的实测数值，不是拍脑袋）：
 * - 世界生成里最硬的物质硬度 5，映射成耐久 300、抗性 0.35，等效需要约 462 点原始破坏力；
 * - 火球爆炸中心伤害 40，乘 12 = 480，恰好能炸开最硬的墙，边缘衰减后炸不动；
 * - 硬度 1–2 的壤土/碎石（耐久 60–120、无抗性）会被溅射顺手带走。
 * 想让破坏更「钝」就调小这个数，不要改世界里的物质耐久（那是内容数据）。
 */
export const TERRAIN_POWER_PER_DAMAGE = 12;

/** 把法术伤害换算成耐久点破坏力 */
export function terrainPowerFromDamage(damage: number): number {
  return Math.max(0, damage) * TERRAIN_POWER_PER_DAMAGE;
}

/**
 * 地形足迹上限（世界单位）。
 *
 * 为什么需要它：地形是**格子**碰撞（world-core 用「圆 vs 格 AABB」判定），
 * 而世界生成的通路窄处只有 1 格宽。半径 > 0.5 的圆在任何 1 格宽的通路里都会
 * 与两侧墙接触，于是「玩家卡在走廊里」——实测 0.55 时有 46/579 个地点连接格、
 * 45/2494 个主走廊格被判定为不可通行（三个种子都复现）。
 *
 * 0.48 留了 0.02 的余量（半径恰好 0.5 时与墙面相切仍可能因浮点擦碰被判为接触），
 * 并把同一套数值用在出生点校验与可达性校验上，避免「出生点判定能站、实际走不动」。
 *
 * 注意：这是**地形足迹**，不是战斗半径。受击/命中判定仍用实体自己的 radius，
 * 所以缩小足迹不会让玩家更难被打中。
 */
export const TERRAIN_FOOTPRINT_LIMIT = 0.48;

/** 把实体半径换算成地形足迹：只允许缩小，不放大 */
export function terrainFootprint(radius: number): number {
  if (!Number.isFinite(radius) || radius <= 0) return TERRAIN_FOOTPRINT_LIMIT;
  return Math.min(radius, TERRAIN_FOOTPRINT_LIMIT);
}

/** 单轴是否可站立：被挡或碰到未知区域都算「不可通过」 */
function canOccupy(terrain: TerrainService, x: number, z: number, radius: number): boolean {
  const query = terrain.queryCircle(x, z, radius);
  return !query.blocked && !query.touchesUnloaded;
}

/**
 * 单位移动的地形解算（俯视 XZ 平面）。
 *
 * 策略刻意很简单：
 * - 整步可以通过就直接走；
 * - 否则分轴尝试，让角色沿着墙「滑」而不是被完全粘住（这是手感的关键）；
 * - 两轴都不行就原地不动。
 *
 * 未加载区域按墙处理：宁可卡一下，也不让玩家走进一个还没生成的世界。
 */
export function resolveActorMove(
  terrain: TerrainService,
  from: { x: number; z: number },
  to: { x: number; z: number },
  radius: number,
): { x: number; z: number } {
  if (canOccupy(terrain, to.x, to.z, radius)) return { x: to.x, z: to.z };

  const slideX = canOccupy(terrain, to.x, from.z, radius);
  const slideZ = canOccupy(terrain, from.x, to.z, radius);
  if (slideX && slideZ) {
    // 两轴都能走时选位移更大的那一轴，避免斜向贴墙时出现「抖动式原地」
    return Math.abs(to.x - from.x) >= Math.abs(to.z - from.z) ? { x: to.x, z: from.z } : { x: from.x, z: to.z };
  }
  if (slideX) return { x: to.x, z: from.z };
  if (slideZ) return { x: from.x, z: to.z };
  return { x: from.x, z: from.z };
}

/**
 * 本步位移的扫掠判定。
 * 按帧采样位置会在高速弹丸上「穿墙」，所以一律用射线扫掠这一段位移。
 */
export function sweepTerrain(
  terrain: TerrainService,
  origin: { x: number; z: number },
  velocity: { x: number; z: number },
  dt: number,
): TerrainRayHit | null {
  const dx = velocity.x * dt;
  const dz = velocity.z * dt;
  const length = Math.hypot(dx, dz);
  if (length < 1e-6) return null;
  return terrain.castRay({ x: origin.x, z: origin.z }, { x: dx, z: dz }, length);
}
