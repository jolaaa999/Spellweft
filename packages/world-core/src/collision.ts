/**
 * 地形碰撞查询：固体判定、圆形接触、射线检测。
 *
 * 全部是「读当前网格」的无状态函数：破坏发生后立刻调用即可拿到新结果，
 * 不需要任何缓存失效机制——缓存一致性是这类系统最常见的 bug 来源，
 * 这里刻意不做缓存，把它留给整合层的渲染侧。
 *
 * 这些函数只依赖 TerrainSampler 这个最小接口，因此可以脱离 WorldGrid 单独测试。
 *
 * ── 「未加载 ≠ 空气」──────────────────────────
 * 未生成的区块里什么都可能是石头。所有查询都会把这种单元单独标出来
 * （`crossedUnloaded` / `touchesUnloaded` / `solidStateAt` 返回 `"unloaded"`），
 * 让调用方可以决定「先加载再说」还是「按可通行处理」——但**默认结果里绝不谎报安全**：
 * 只要射线/圆形路径上出现过未加载区块，结果就会被显式标记。
 *
 * ── 「已逐出」也走同一条保守路径 ──────────────
 * 被逐出的区块数据不在内存里，但它的内容**存在**（外部载荷或可确定性重建）。
 * 对碰撞/射线来说它和未加载一样「此刻无法判定」，因此：
 * - `crossedUnloaded` / `touchesUnloaded` 依旧为 true（保守，战斗层不会当成畅通）；
 * - 额外提供 `crossedEvicted` / `touchesEvicted`，让流式加载层知道「先读回来就行」。
 *
 * ── World Micro 0.2：两级几何 ──────────────────
 * 查询先看大格是否被细化（`sampler.micro.blockForCell`）：
 * - 已细化：逐微单元做 AABB/射线判定，碰撞与视觉天然同步（同一个权威平面）；
 * - 未细化：沿用原来的整格判定，静态地形不多付任何成本。
 * 两级判定返回的是同一组 `TerrainContact` / `TerrainRayHit` 结构，
 * 所以 combat-core 与 world-runtime 不需要知道微单元存在。
 */
import { cellRangeForCircle, cellToChunk, cellToWorldCenter, worldToCell, type GridLayout } from "./coords";
import type { MaterialRegistry } from "./materials";
import {
  microIndexInBlock,
  worldToMicro,
  type MicroBlockView,
  type MicroTerrainReader,
} from "./micro";
import type { CellCoord, CellStatus, MaterialId, Vec2 } from "./types";

/** 碰撞查询需要的最小世界视图。WorldGrid 天然满足。 */
export interface TerrainSampler {
  readonly layout: GridLayout;
  readonly materials: MaterialRegistry;
  /**
   * 微单元层（可选）：存在时点/圆/射线查询会在细化区域走微单元几何。
   * 省略则保持旧的整格行为（独立测试与轻量 sampler 不需要造微单元）。
   */
  readonly micro?: MicroTerrainReader;
  /** 世界坐标 → 物质（**未加载区块返回空气**，只用于「就是想画个默认值」的场合） */
  getMaterialAt(x: number, z: number): MaterialId;
  /** 单元索引 → 物质（同上，未加载返回空气） */
  getMaterialAtCell(cellX: number, cellZ: number): MaterialId;
  /**
   * 单元索引 → 物质，**未加载区块返回 null**。
   * 这是未细化区域碰撞/射线的唯一数据源：`null` 与空气（0）必须能区分开。
   */
  readMaterialCell(cellX: number, cellZ: number): MaterialId | null;
  /** 世界坐标所在区块是否已加载 */
  isLoadedAt(x: number, z: number): boolean;
  /** 单元索引所在区块是否已加载 */
  isLoadedAtCell(cellX: number, cellZ: number): boolean;
  /**
   * 单元索引所在区块是否**已逐出**（内存已释放但有持久化状态）。
   *
   * 可选方法：手写的极简 sampler 不实现它也能跑，只是无法区分
   * 「从未生成」与「已逐出」——两者在安全语义上都是「不可判定」。
   */
  isEvictedAtCell?(cellX: number, cellZ: number): boolean;
}

/** 射线最多跨越多少单元就强制放弃：纯防御，正常 maxDistance 会先用完。 */
const MAX_RAY_STEPS = 1_000_000;

/** 微单元内部 DDA 的单格步数上限：单格最多 N×N 个微单元，2N+2 是安全上界。 */
const MICRO_STEP_SLACK = 2;

/**
 * 进入微单元 DDA 时用于消解「正好落在边界上」的探针偏移（世界单位）。
 *
 * 为什么需要：射线从大格边界进入时，另一条轴也可能正好压在微单元边界上，
 * 直接 floor 可能落在上一格。沿射线方向推进 1e-9 后 floor 得到的是「实际进入的微单元」。
 * 这个量远小于微单元尺寸（0.25），不会跨格，也不影响命中距离（距离仍用 tEnter）。
 */
const MICRO_PROBE = 1e-9;

/** 射线命中信息。distance 是沿「单位方向」走过的长度，与 maxDistance 同一量纲。 */
export interface TerrainRayHit {
  readonly distance: number;
  /** 命中点世界坐标（位于进入面边界上；起点在实体内时等于起点） */
  readonly x: number;
  readonly z: number;
  readonly cellX: number;
  readonly cellZ: number;
  readonly chunkX: number;
  readonly chunkZ: number;
  readonly layer: number;
  readonly material: MaterialId;
  /** 命中面法线（指向射线来的一侧，长度 1） */
  readonly normalX: number;
  readonly normalZ: number;
  /**
   * 命中单元（微单元或大格）的中心世界坐标。
   *
   * 适配层必须用这个值当爆炸中心，而不是把 hit.x/hit.z 直接 floor：
   * 命中点落在两个单元的分界面上，floor 会掉到上游那一个（off-by-one）。
   */
  readonly centerX: number;
  readonly centerZ: number;
  /** 命中发生在微单元层时的地址；命中整格时为 null */
  readonly micro: { readonly x: number; readonly z: number; readonly size: number } | null;
}

export interface TerrainRayResult {
  /** 无命中为 null；不返回 undefined，方便 if 判断 */
  readonly hit: TerrainRayHit | null;
  /** 实际检查过的单元数（细化区域内按微单元计；性能调试用） */
  readonly cellsTested: number;
  /**
   * 路径上是否经过**不可判定的区块**（未生成或已逐出）。
   * 为 true 时「没有命中」**不代表畅通**，只代表「已知部分畅通」。
   */
  readonly crossedUnloaded: boolean;
  /** 首个未知格的进入距离。保留后方实体命中供诊断，战斗在本边界停止。 */
  readonly firstUnloadedDistance?: number;
  /** 路径上是否经过**已逐出**的区块（`crossedUnloaded` 的子集，用于区分「先加载」与「先生成」） */
  readonly crossedEvicted: boolean;
}

/** 一个固体单元与查询圆的接触。 */
export interface TerrainContact {
  readonly cellX: number;
  readonly cellZ: number;
  readonly chunkX: number;
  readonly chunkZ: number;
  readonly layer: number;
  readonly material: MaterialId;
  /** 从该单元指向查询圆心的单位法线（沿它推开即可脱离） */
  readonly normalX: number;
  readonly normalZ: number;
  /** 渗透深度 > 0：圆心在单元内时等于 半径 + 圆心到最近面的距离 */
  readonly penetration: number;
}

export interface CircleQueryResult {
  readonly blocked: boolean;
  /** 按渗透深度降序、再按 cellZ / cellX 升序（确定性排序） */
  readonly contacts: readonly TerrainContact[];
  /** 查询范围内是否包含不可判定区块（未生成或已逐出）；true 时 blocked=false 不能当作「绝对安全」 */
  readonly touchesUnloaded: boolean;
  /** 是否包含**已逐出**的区块（`touchesUnloaded` 的子集） */
  readonly touchesEvicted: boolean;
}

/** 点查询结果：material 为 null 表示未加载；micro 非 null 表示命中微单元层。 */
function pointMaterial(
  sampler: TerrainSampler,
  x: number,
  z: number,
): { material: MaterialId | null; micro: TerrainRayHit["micro"] } {
  const microLayer = sampler.micro;
  if (microLayer) {
    const microX = worldToMicro(x, microLayer.layout);
    const microZ = worldToMicro(z, microLayer.layout);
    const material = microLayer.materialAtMicro(microX, microZ);
    if (material !== null) {
      return {
        material,
        micro: { x: microX, z: microZ, size: microLayer.layout.microSize },
      };
    }
  }
  const cellX = worldToCell(x, sampler.layout.cellSize);
  const cellZ = worldToCell(z, sampler.layout.cellSize);
  return { material: sampler.readMaterialCell(cellX, cellZ), micro: null };
}

/**
 * 单元状态的三态查询：未加载 / 空气 / 实心。
 * 细化区域按微单元回答，因此「炸开的洞」在这里就是可通行。
 */
export function solidStateAt(sampler: TerrainSampler, x: number, z: number): CellStatus {
  const { material } = pointMaterial(sampler, x, z);
  if (material === null) return "unloaded";
  return sampler.materials.isSolid(material) ? "solid" : "empty";
}

/**
 * 点是否在固体内。
 * 未加载区块返回 `false`（按「暂时可通行」处理，这是给表现/AI 的默认值）；
 * 需要区分「确实是空气」和「还不知道」时请用 {@link solidStateAt}。
 */
export function isSolidAt(sampler: TerrainSampler, x: number, z: number): boolean {
  const { material } = pointMaterial(sampler, x, z);
  if (material === null) return false;
  return sampler.materials.isSolid(material);
}

/** 构造一个接触记录。 */
function makeContact(
  sampler: TerrainSampler,
  cellX: number,
  cellZ: number,
  material: MaterialId,
  normalX: number,
  normalZ: number,
  penetration: number,
): TerrainContact {
  const { chunkSize } = sampler.layout;
  return {
    cellX,
    cellZ,
    chunkX: cellToChunk(cellX, chunkSize),
    chunkZ: cellToChunk(cellZ, chunkSize),
    layer: 0,
    material,
    normalX,
    normalZ,
    penetration,
  };
}

/**
 * 圆 vs 轴对齐矩形的接触判定（整格与微单元共用同一套数学）。
 *
 * 返回 null 表示不相交（切触也算接触，与旧实现一致）。
 */
function contactAgainstBox(
  sampler: TerrainSampler,
  x: number,
  z: number,
  radius: number,
  radiusSquared: number,
  minX: number,
  minZ: number,
  maxX: number,
  maxZ: number,
  material: MaterialId,
  cellX: number,
  cellZ: number,
): TerrainContact | null {
  // 矩形上离圆心最近的点：这是圆 vs AABB 的标准判定，边界切触也算接触
  const closestX = Math.min(Math.max(x, minX), maxX);
  const closestZ = Math.min(Math.max(z, minZ), maxZ);
  const dx = x - closestX;
  const dz = z - closestZ;
  const distanceSquared = dx * dx + dz * dz;

  if (distanceSquared > 0) {
    if (distanceSquared >= radiusSquared) return null;
    const distance = Math.sqrt(distanceSquared);
    return makeContact(sampler, cellX, cellZ, material, dx / distance, dz / distance, radius - distance);
  }

  // 圆心落在实体内部：沿「最近的面」推出去，深度 = 半径 + 到该面的距离
  const toMinX = x - minX;
  const toMaxX = maxX - x;
  const toMinZ = z - minZ;
  const toMaxZ = maxZ - z;
  let penetration = toMinX;
  let normalX = -1;
  let normalZ = 0;
  if (toMaxX < penetration) {
    penetration = toMaxX;
    normalX = 1;
    normalZ = 0;
  }
  // <= 比较保证 X 轴优先的并列规则固定，结果与遍历顺序无关
  if (toMinZ <= penetration) {
    penetration = toMinZ;
    normalX = 0;
    normalZ = -1;
  }
  if (toMaxZ < penetration) {
    penetration = toMaxZ;
    normalX = 0;
    normalZ = 1;
  }
  return makeContact(sampler, cellX, cellZ, material, normalX, normalZ, radius + penetration);
}

/**
 * 圆形与地形的接触查询。
 *
 * 为什么给「接触 + 法线」而不是直接返回修正后的位置：
 * 位移该如何响应（滑动、反弹、被击退）是 Combat Core 的策略，
 * 世界核心只负责给出「撞到了什么、往哪推」。
 *
 * 细化区域逐微单元返回接触：一个 1 单位宽的洞若真的炸通了，
 * 这里就凑不出接触，玩家才能穿过去；视觉与碰撞共用同一份微单元平面，不会各说各话。
 */
export function queryTerrainCircle(
  sampler: TerrainSampler,
  x: number,
  z: number,
  radius: number,
): CircleQueryResult {
  const { cellSize } = sampler.layout;
  if (!Number.isFinite(x) || !Number.isFinite(z)) {
    throw new RangeError("圆形查询中心必须是有限数");
  }
  const r = Number.isFinite(radius) && radius > 0 ? radius : 0;
  const range = cellRangeForCircle(x, z, r, cellSize);

  const contacts: TerrainContact[] = [];
  const rSquared = r * r;
  let touchesUnloaded = false;
  let touchesEvicted = false;
  // 提到循环外：可选方法每次查找都会产生属性访问开销，而这条路径每帧要跑很多次
  const isEvictedAtCell = sampler.isEvictedAtCell;
  const microLayer = sampler.micro;

  for (let cellZ = range.minCellZ; cellZ <= range.maxCellZ; cellZ += 1) {
    const minZ = cellZ * cellSize;
    const maxZ = minZ + cellSize;
    for (let cellX = range.minCellX; cellX <= range.maxCellX; cellX += 1) {
      const block: MicroBlockView | null = microLayer ? microLayer.blockForCell(cellX, cellZ) : null;
      if (block) {
        const { blockDim, microPerCell, microSize } = microLayer!.layout;
        const baseMicroX = block.mx * blockDim;
        const baseMicroZ = block.mz * blockDim;
        const originMicroX = cellX * microPerCell;
        const originMicroZ = cellZ * microPerCell;
        const localCellX = originMicroX - baseMicroX;
        const localCellZ = originMicroZ - baseMicroZ;
        for (let dz = 0; dz < microPerCell; dz += 1) {
          const microZ = originMicroZ + dz;
          const microMinZ = microZ * microSize;
          const microMaxZ = microMinZ + microSize;
          for (let dx = 0; dx < microPerCell; dx += 1) {
            const index = microIndexInBlock(localCellX + dx, localCellZ + dz, blockDim);
            const material = block.material[index];
            if (material === 0 || !sampler.materials.isSolid(material)) continue;
            const microX = originMicroX + dx;
            const microMinX = microX * microSize;
            const contact = contactAgainstBox(
              sampler,
              x,
              z,
              r,
              rSquared,
              microMinX,
              microMinZ,
              microMinX + microSize,
              microMaxZ,
              material,
              cellX,
              cellZ,
            );
            if (contact) contacts.push(contact);
          }
        }
        continue;
      }

      const material = sampler.readMaterialCell(cellX, cellZ);
      if (material === null) {
        // 不可判定：未生成或已逐出，两者都必须让 blocked=false 变成「未知」而不是「安全」
        touchesUnloaded = true;
        if (isEvictedAtCell?.call(sampler, cellX, cellZ)) touchesEvicted = true;
        continue;
      }
      if (!sampler.materials.isSolid(material)) continue;
      const contact = contactAgainstBox(
        sampler,
        x,
        z,
        r,
        rSquared,
        cellX * cellSize,
        minZ,
        cellX * cellSize + cellSize,
        maxZ,
        material,
        cellX,
        cellZ,
      );
      if (contact) contacts.push(contact);
    }
  }

  // 明确定义的排序：先挑最深的接触（通常就是位移该解决的那个），再按坐标打破并列
  contacts.sort((a, b) => {
    if (b.penetration !== a.penetration) return b.penetration - a.penetration;
    if (a.cellZ !== b.cellZ) return a.cellZ - b.cellZ;
    return a.cellX - b.cellX;
  });

  return { blocked: contacts.length > 0, contacts, touchesUnloaded, touchesEvicted };
}

/** 微单元 DDA 的结果（在单个大格内部的局部坐标）。 */
interface MicroRayHit {
  readonly distance: number;
  readonly localX: number;
  readonly localZ: number;
  readonly material: MaterialId;
  readonly normalX: number;
  readonly normalZ: number;
  readonly steps: number;
}

/**
 * 在单个已细化的大格内部做微单元级 DDA。
 *
 * 输入：大格层的进入距离 tEnter 与「刚跨过哪条轴」（0=起点就在格内，1=X，2=Z）。
 * 输出：命中第一个实体微单元；整个大格在射线路径上都是空气/空微单元时返回 null，
 * 由调用方继续跨到大格的下一个邻居。
 */
function castMicroWithinCell(
  sampler: TerrainSampler,
  block: MicroBlockView,
  cellX: number,
  cellZ: number,
  origin: Vec2,
  dirX: number,
  dirZ: number,
  tEnter: number,
  entryAxis: 0 | 1 | 2,
  maxDistance: number,
  fallbackNormalX: number,
  fallbackNormalZ: number,
): MicroRayHit | null {
  const microLayer = sampler.micro!;
  const { blockDim, microPerCell, microSize } = microLayer.layout;
  const originMicroX = cellX * microPerCell;
  const originMicroZ = cellZ * microPerCell;
  const localCellX = originMicroX - block.mx * blockDim;
  const localCellZ = originMicroZ - block.mz * blockDim;

  const clampLocal = (value: number): number => Math.min(Math.max(value, 0), microPerCell - 1);
  const probe = tEnter + MICRO_PROBE;
  // 刚跨过的那条轴用方向决定进入的微单元（避免边界 floor 落回上一格）；另一条轴用探针点
  let lx: number;
  if (entryAxis === 1) {
    lx = dirX > 0 ? 0 : microPerCell - 1;
  } else {
    lx = clampLocal(Math.floor((origin.x + dirX * probe) / microSize) - originMicroX);
  }
  let lz: number;
  if (entryAxis === 2) {
    lz = dirZ > 0 ? 0 : microPerCell - 1;
  } else {
    lz = clampLocal(Math.floor((origin.z + dirZ * probe) / microSize) - originMicroZ);
  }

  const stepX = dirX > 0 ? 1 : dirX < 0 ? -1 : 0;
  const stepZ = dirZ > 0 ? 1 : dirZ < 0 ? -1 : 0;
  const tDeltaX = stepX === 0 ? Infinity : microSize / Math.abs(dirX);
  const tDeltaZ = stepZ === 0 ? Infinity : microSize / Math.abs(dirZ);
  const microWorldMinX = originMicroX * microSize;
  const microWorldMinZ = originMicroZ * microSize;
  let tMaxX =
    stepX === 0 ? Infinity : ((microWorldMinX + (lx + (stepX > 0 ? 1 : 0)) * microSize) - origin.x) / dirX;
  let tMaxZ =
    stepZ === 0 ? Infinity : ((microWorldMinZ + (lz + (stepZ > 0 ? 1 : 0)) * microSize) - origin.z) / dirZ;
  // 边界正好等于进入点：允许本格立即被检查，然后下一步跨出去
  if (!(tMaxX >= tEnter)) tMaxX = tEnter;
  if (!(tMaxZ >= tEnter)) tMaxZ = tEnter;

  let current = tEnter;
  let normalX = fallbackNormalX;
  let normalZ = fallbackNormalZ;
  const stepLimit = microPerCell * 2 + MICRO_STEP_SLACK;

  for (let step = 0; step < stepLimit; step += 1) {
    if (current > maxDistance) return null;
    const material = block.material[microIndexInBlock(localCellX + lx, localCellZ + lz, blockDim)];
    if (material !== 0 && sampler.materials.isSolid(material)) {
      return { distance: current, localX: lx, localZ: lz, material, normalX, normalZ, steps: step + 1 };
    }

    if (tMaxX < tMaxZ) {
      current = tMaxX;
      lx += stepX;
      tMaxX += tDeltaX;
      normalX = -stepX;
      normalZ = 0;
    } else {
      current = tMaxZ;
      lz += stepZ;
      tMaxZ += tDeltaZ;
      normalX = 0;
      normalZ = -stepZ;
    }

    if (lx < 0 || lx >= microPerCell || lz < 0 || lz >= microPerCell) {
      return null;
    }
  }
  // 走完上限还没离开大格：理论上不可达（微单元是有限网格），保守返回 null
  return null;
}

/**
 * 2D DDA 地形射线（Amanatides & Woo）。
 *
 * 选 DDA 而不是「按步长采样」：采样会漏掉薄墙（步长 > 墙厚），
 * 而 DDA 每次精确跨过一个单元边界，绝不漏格，并且能给出精确命中距离与面法线。
 * 细化区域内套一层微单元 DDA，命中距离与法线同样精确到 0.25 的微单元边界。
 * direction 不需要预先归一化；长度为 0 时返回未命中。
 */
export function castTerrainRay(
  sampler: TerrainSampler,
  origin: Vec2,
  direction: Vec2,
  maxDistance: number,
): TerrainRayResult {
  const { cellSize, chunkSize } = sampler.layout;
  if (!Number.isFinite(origin.x) || !Number.isFinite(origin.z)) {
    throw new RangeError("射线起点必须是有限数");
  }
  if (!Number.isFinite(direction.x) || !Number.isFinite(direction.z)) {
    throw new RangeError("射线方向必须是有限数");
  }

  const length = Math.hypot(direction.x, direction.z);
  // 零长度方向或非正射程直接判定未命中：不要用 epsilon 猜一个方向出来
  if (!(length > 1e-9) || !(maxDistance > 0)) {
    return { hit: null, cellsTested: 0, crossedUnloaded: false, crossedEvicted: false };
  }

  const dirX = direction.x / length;
  const dirZ = direction.z / length;

  let cellX = worldToCell(origin.x, cellSize);
  let cellZ = worldToCell(origin.z, cellSize);

  const stepX = dirX > 0 ? 1 : dirX < 0 ? -1 : 0;
  const stepZ = dirZ > 0 ? 1 : dirZ < 0 ? -1 : 0;

  // 到下一个单元边界的 t 值，以及之后每次跨格的 t 增量
  const tDeltaX = stepX === 0 ? Infinity : cellSize / Math.abs(dirX);
  const tDeltaZ = stepZ === 0 ? Infinity : cellSize / Math.abs(dirZ);
  let tMaxX = stepX === 0 ? Infinity : ((cellX + (stepX > 0 ? 1 : 0)) * cellSize - origin.x) / dirX;
  let tMaxZ = stepZ === 0 ? Infinity : ((cellZ + (stepZ > 0 ? 1 : 0)) * cellSize - origin.z) / dirZ;

  // 起点就在实体内：零距离命中，法线取射线反方向
  let normalX = -dirX;
  let normalZ = -dirZ;
  let distance = 0;
  let cellsTested = 0;
  let crossedUnloaded = false;
  let firstUnloadedDistance: number | undefined;
  let crossedEvicted = false;
  // 提到循环外：可选方法每次查找都会产生属性访问开销，而这条路径每帧要跑很多次
  const isEvictedAtCell = sampler.isEvictedAtCell;
  let entryAxis: 0 | 1 | 2 = 0;
  const microLayer = sampler.micro;

  const makeHit = (
    hitDistance: number,
    hitCellX: number,
    hitCellZ: number,
    material: MaterialId,
    hitNormalX: number,
    hitNormalZ: number,
    micro: { x: number; z: number },
  ): TerrainRayHit => {
    const { microSize } = microLayer!.layout;
    return {
      distance: hitDistance,
      x: origin.x + dirX * hitDistance,
      z: origin.z + dirZ * hitDistance,
      cellX: hitCellX,
      cellZ: hitCellZ,
      chunkX: cellToChunk(hitCellX, chunkSize),
      chunkZ: cellToChunk(hitCellZ, chunkSize),
      layer: 0,
      material,
      normalX: hitNormalX,
      normalZ: hitNormalZ,
      centerX: (micro.x + 0.5) * microSize,
      centerZ: (micro.z + 0.5) * microSize,
      micro: { x: micro.x, z: micro.z, size: microSize },
    };
  };

  for (;;) {
    cellsTested += 1;
    const block: MicroBlockView | null = microLayer ? microLayer.blockForCell(cellX, cellZ) : null;
    if (block) {
      const hit = castMicroWithinCell(
        sampler,
        block,
        cellX,
        cellZ,
        origin,
        dirX,
        dirZ,
        distance,
        entryAxis,
        maxDistance,
        normalX,
        normalZ,
      );
      if (hit) {
        cellsTested += hit.steps;
        const { microPerCell } = microLayer!.layout;
        const microX = cellX * microPerCell + hit.localX;
        const microZ = cellZ * microPerCell + hit.localZ;
        return {
          hit: makeHit(hit.distance, cellX, cellZ, hit.material, hit.normalX, hit.normalZ, {
            x: microX,
            z: microZ,
          }),
          cellsTested,
          crossedUnloaded, firstUnloadedDistance,
          crossedEvicted,
        };
      }
    } else {
      const material = sampler.readMaterialCell(cellX, cellZ);
      if (material === null) {
        // 不可判定（未生成 / 已逐出）：绝不判定为命中，但要记录下来告诉调用方「结果不完整」
        firstUnloadedDistance ??= Math.max(0, distance);
        crossedUnloaded = true;
        if (isEvictedAtCell?.call(sampler, cellX, cellZ)) crossedEvicted = true;
      } else if (sampler.materials.isSolid(material)) {
        return {
          hit: {
            distance,
            x: origin.x + dirX * distance,
            z: origin.z + dirZ * distance,
            cellX,
            cellZ,
            chunkX: cellToChunk(cellX, chunkSize),
            chunkZ: cellToChunk(cellZ, chunkSize),
            layer: 0,
            material,
            normalX,
            normalZ,
            centerX: (cellX + 0.5) * cellSize,
            centerZ: (cellZ + 0.5) * cellSize,
            micro: null,
          },
          cellsTested,
          crossedUnloaded, firstUnloadedDistance,
          crossedEvicted,
        };
      }
    }

    // 跨过最近的那个边界；并列时固定选 Z 轴，保证结果确定
    let travelled: number;
    if (tMaxX < tMaxZ) {
      travelled = tMaxX;
      cellX += stepX;
      tMaxX += tDeltaX;
      normalX = -stepX;
      normalZ = 0;
      entryAxis = 1;
    } else {
      travelled = tMaxZ;
      cellZ += stepZ;
      tMaxZ += tDeltaZ;
      normalX = 0;
      normalZ = -stepZ;
      entryAxis = 2;
    }

    // 下一个单元已超出射程 → 未命中（射程边界上的命中算命中，所以用 > 判断）
    if (travelled > maxDistance) {
      return { hit: null, cellsTested, crossedUnloaded, firstUnloadedDistance, crossedEvicted };
    }
    distance = travelled;

    if (cellsTested >= MAX_RAY_STEPS) {
      return { hit: null, cellsTested, crossedUnloaded, firstUnloadedDistance, crossedEvicted };
    }
  }
}

/** 便捷：判断「从 from 到 to 的线段」是否被固体阻挡（不关心命中细节时用它）。 */
export function isTerrainLineBlocked(
  sampler: TerrainSampler,
  from: Vec2,
  to: Vec2,
  maxDistance = Number.POSITIVE_INFINITY,
): boolean {
  const dx = to.x - from.x;
  const dz = to.z - from.z;
  const length = Math.hypot(dx, dz);
  if (!(length > 1e-9)) {
    return isSolidAt(sampler, from.x, from.z);
  }
  const limit = Math.min(length, maxDistance);
  return castTerrainRay(sampler, from, { x: dx, z: dz }, limit).hit !== null;
}

/** 单元中心世界坐标（暴露给需要与碰撞结果对齐的调用方）。 */
export function cellCenter(cellX: number, cellZ: number, layout: GridLayout): Vec2 {
  const { cellSize } = layout;
  return {
    x: cellToWorldCenter(cellX, cellSize),
    z: cellToWorldCenter(cellZ, cellSize),
  };
}

/** 单元坐标（导出给需要把命中点换算成单元的适配层）。 */
export function cellOfWorld(x: number, z: number, layout: GridLayout): CellCoord {
  return { x: worldToCell(x, layout.cellSize), z: worldToCell(z, layout.cellSize) };
}
