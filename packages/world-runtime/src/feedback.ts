/**
 * 世界修改 → 表现层反馈的聚合层。
 *
 * 为什么需要这一层（Integration-World-0.1）：
 * - world-core 每次改格都会往**有界事件队列**里排一条 `cell-damaged` / `cell-removed`，
 *   契约明确写了「这是可丢弃的表现层通知，整合层必须 drain」；本仓库此前没有任何消费方，
 *   队列一路涨到上限（65536）后开始静默丢弃，等于世界事件白生成、还占着内存。
 * - 表现层也不该逐条消费：一次半径 2.4 的爆炸就有几十条事件，
 *   一条一颗粒子既费又会糊成一团。这里把同一小片区域的修改合并成「反馈簇」，
 *   由表现层按簇播一次尘土/碎石。
 *
 * 边界（与 world-core / combat-core 的分工）：
 * - 这里**只读事件、不读也不写地形**；地形是否被破坏永远以 WorldGrid 为准，
 *   事件只是「世界刚刚发生了什么」的通知，丢了最多少一撮土，不会影响任何规则。
 * - 颜色来自 `WorldMaterials.colorOf`（worldgen 的地形条目颜色），
 *   不在这里另外维护一份材质色表——两份色表迟早对不上。
 */
import type { WorldEvent, WorldGrid } from "@spellweft/world-core";
import type { WorldMaterials } from "./materials.ts";

/** 反馈点：世界坐标（已经减掉网格偏移，可以直接交给表现层） */
export interface TerrainFeedbackPoint {
  readonly x: number;
  readonly z: number;
  /** 该点处被破坏材质的颜色：一趟爆炸里混着石头和土时，碎屑颜色要各是各的 */
  readonly color: string;
}

/** 一簇地形修改：同一小片区域内的破坏合并成一次表现 */
export interface TerrainFeedbackCluster {
  /** 簇中心（世界坐标，按受影响格的平均位置算） */
  readonly x: number;
  readonly z: number;
  /** 本簇里被摧毁的格数 */
  readonly removed: number;
  /** 本簇里只受损、仍然存在的格数 */
  readonly damaged: number;
  /** 主导材质颜色（十六进制字符串，取自世界材质表） */
  readonly color: string;
  /** 采样点：表现层在这几个位置播粒子，数量有上限，避免一簇几百颗 */
  readonly points: readonly TerrainFeedbackPoint[];
}

/** 一帧（或一次 drain）的地形修改汇总 */
export interface TerrainFeedback {
  readonly removedCells: number;
  readonly damagedCells: number;
  readonly clusters: readonly TerrainFeedbackCluster[];
  /**
   * 事件队列累计丢弃条数（> 0 说明过去某一帧没有及时 drain）。
   * 只用于排查「特效偶尔少一下」，不影响地形数据本身。
   */
  readonly droppedEvents: number;
}

export interface TerrainFeedbackOptions {
  /** 簇的量化边长（世界单位）：同一格内的修改会合并 */
  readonly clusterSize?: number;
  /** 一帧最多输出几个簇（按破坏量降序，远处的先丢） */
  readonly maxClusters?: number;
  /** 每个簇最多保留几个采样点 */
  readonly maxPointsPerCluster?: number;
  /** 材质没有配颜色时的兜底色 */
  readonly fallbackColor?: string;
}

const DEFAULT_CLUSTER_SIZE = 4;
const DEFAULT_MAX_CLUSTERS = 6;
const DEFAULT_MAX_POINTS = 8;
const DEFAULT_FALLBACK_COLOR = "#4b5563";

interface BucketAccumulator {
  readonly bucketX: number;
  readonly bucketZ: number;
  removed: number;
  damaged: number;
  sumX: number;
  sumZ: number;
  cells: number;
  /** 材质色 → 命中次数；Map 的插入顺序 = 事件顺序，所以「同分取先出现」是确定的 */
  readonly colors: Map<string, number>;
  readonly points: TerrainFeedbackPoint[];
}

/**
 * 按「均匀降采样」挑出采样点。
 * 为什么不是取前 N 个：一簇通常是爆炸边缘往中心连成的一片，
 * 取前 N 个会让粒子全部堆在最先被遍历到的角落里。
 */
function samplePoints(points: readonly TerrainFeedbackPoint[], limit: number): TerrainFeedbackPoint[] {
  if (points.length <= limit) return [...points];
  const picked: TerrainFeedbackPoint[] = [];
  // 用 (i + 0.5) / limit 取中点，保证首尾都不会被系统性排除
  for (let index = 0; index < limit; index += 1) {
    const at = Math.min(points.length - 1, Math.floor(((index + 0.5) / limit) * points.length));
    picked.push(points[at]);
  }
  return picked;
}

/**
 * 把一批世界事件聚合成反馈簇（纯函数，便于单测）。
 *
 * `offset` 是「网格坐标 → 游戏世界坐标」的平移量，与 terrainService 用的是同一个：
 * 世界生成长在正象限（tile 从 0 开始），战斗层以原点为中心，两者只在这一处换算。
 */
export function aggregateTerrainFeedback(
  events: readonly WorldEvent[],
  materials: Pick<WorldMaterials, "colorOf">,
  offset: { x: number; z: number },
  options: TerrainFeedbackOptions = {},
): TerrainFeedback {
  const clusterSize = options.clusterSize ?? DEFAULT_CLUSTER_SIZE;
  const maxClusters = options.maxClusters ?? DEFAULT_MAX_CLUSTERS;
  const maxPoints = options.maxPointsPerCluster ?? DEFAULT_MAX_POINTS;
  const fallbackColor = options.fallbackColor ?? DEFAULT_FALLBACK_COLOR;
  if (!Number.isFinite(clusterSize) || clusterSize <= 0) {
    throw new RangeError("clusterSize 必须是正的有限数，收到 " + String(clusterSize));
  }

  const buckets = new Map<string, BucketAccumulator>();
  let removedCells = 0;
  let damagedCells = 0;

  for (const event of events) {
    if (event.kind !== "cell-removed" && event.kind !== "cell-damaged") continue;
    const x = event.worldX - offset.x;
    const z = event.worldZ - offset.z;
    const bucketX = Math.floor(x / clusterSize);
    const bucketZ = Math.floor(z / clusterSize);
    const key = String(bucketX) + "," + String(bucketZ);
    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = {
        bucketX,
        bucketZ,
        removed: 0,
        damaged: 0,
        sumX: 0,
        sumZ: 0,
        cells: 0,
        colors: new Map<string, number>(),
        points: [],
      };
      buckets.set(key, bucket);
    }
    if (event.kind === "cell-removed") {
      bucket.removed += 1;
      removedCells += 1;
    } else {
      bucket.damaged += 1;
      damagedCells += 1;
    }
    bucket.sumX += x;
    bucket.sumZ += z;
    bucket.cells += 1;
    const color = materials.colorOf(event.material) ?? fallbackColor;
    bucket.colors.set(color, (bucket.colors.get(color) ?? 0) + 1);
    // 点自带颜色：微单元事件可能一个簇里混着岩石/泥土/木头，碎屑颜色跟着各自材质走
    bucket.points.push({ x, z, color });
  }

  const clusters: TerrainFeedbackCluster[] = [];
  for (const bucket of buckets.values()) {
    let bestColor = fallbackColor;
    let bestCount = -1;
    for (const [color, count] of bucket.colors) {
      if (count > bestCount) {
        bestColor = color;
        bestCount = count;
      }
    }
    clusters.push({
      x: bucket.sumX / bucket.cells,
      z: bucket.sumZ / bucket.cells,
      removed: bucket.removed,
      damaged: bucket.damaged,
      color: bestColor,
      points: samplePoints(bucket.points, maxPoints),
    });
  }

  // 排序：破坏量大的优先（表现预算不够时先保大场面），同分按坐标保证确定性
  clusters.sort((a, b) => {
    const weightA = a.removed * 2 + a.damaged;
    const weightB = b.removed * 2 + b.damaged;
    if (weightA !== weightB) return weightB - weightA;
    if (a.x !== b.x) return a.x - b.x;
    return a.z - b.z;
  });

  return {
    removedCells,
    damagedCells,
    clusters: clusters.slice(0, Math.max(0, maxClusters)),
    droppedEvents: 0,
  };
}

/**
 * 从 WorldGrid 取走本帧的全部修改事件并聚合成反馈簇。
 *
 * 必须在**每帧**调用一次：不调用的话事件队列会一直堆积到上限再开始丢事件
 * （世界数据不受影响，但「刚炸开的墙没有尘土」会变成常态）。
 */
export function drainTerrainFeedback(
  grid: Pick<WorldGrid, "drainEvents" | "droppedEventCount">,
  materials: Pick<WorldMaterials, "colorOf">,
  offset: { x: number; z: number },
  options: TerrainFeedbackOptions = {},
): TerrainFeedback {
  const events = grid.drainEvents();
  const feedback = aggregateTerrainFeedback(events, materials, offset, options);
  return { ...feedback, droppedEvents: grid.droppedEventCount };
}
