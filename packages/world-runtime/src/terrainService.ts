/**
 * 把 WorldGrid 包成 combat-core 需要的 TerrainService。
 *
 * 这一层**只做形状转换**，不做任何规则判断：
 * - 三态如实透传（world-core 说 unloaded，战斗层就知道别把它当空气）；
 * - 破坏力单位原样传递（都是耐久点）；
 * - 不缓存任何地形状态（缓存会让「炸完墙立刻能走过去」变成需要同步的坑）。
 *
 * World Micro 0.2 起破坏走微单元 API：同一个爆炸会在格内啃出局部坑洞，
 * 而不是整格删除。Combat Core 的契约与数值完全不变，只有「地形怎么变」更细。
 */
import type {
  TerrainCircleQuery,
  TerrainExplosionOutcome,
  TerrainRayHit,
  TerrainService,
  TerrainSolidity,
} from "@spellweft/combat-core";
import type { WorldGrid } from "@spellweft/world-core";

/**
 * 直击/挖掘的局部破坏半径。
 *
 * 为什么是 0.55：旧实现一次点破坏会删掉整个 1×1 大格（面积 1.0）。
 * 换成微单元后，用面积相近的圆（π·0.55² ≈ 0.95）承接同一个预算，
 * 既不会让一枪打穿半面墙，也保证 0.5 半径的敌人能挖出可通过的洞。
 * 这是适配层的玩法常量，不属于 World Core 的数据规则。
 */
const POINT_DAMAGE_RADIUS = 0.55;

export function createTerrainService(grid: WorldGrid, offset: { x: number; z: number } = { x: 0, z: 0 }): TerrainService {
  // 世界坐标 → 网格坐标的平移：网格长在 tile 空间（0 起），战斗层在世界空间（原点居中）。
  // 只在这里做一次转换，避免每个调用点各自加偏移（那是迟早会有一处漏掉的 bug）。
  return {
    solidityAt(x: number, z: number): TerrainSolidity {
      return grid.getCellStatus(x + offset.x, z + offset.z);
    },

    queryCircle(x: number, z: number, radius: number): TerrainCircleQuery {
      const result = grid.queryTerrainCircle(x + offset.x, z + offset.z, radius);
      return {
        blocked: result.blocked,
        contacts: result.contacts.map((contact) => ({
          normalX: contact.normalX,
          normalZ: contact.normalZ,
          penetration: contact.penetration,
        })),
        touchesUnloaded: result.touchesUnloaded,
      };
    },

    castRay(origin, delta, maxDistance): TerrainRayHit | null {
      const localOrigin = { x: origin.x + offset.x, z: origin.z + offset.z };
      const result = grid.castTerrainRay(localOrigin, delta, maxDistance);
      // 同一条射线可能越过缺失区又撞到远墙。弹体只允许在第一个缺口之前结算。
      if (result.crossedUnloaded) {
        const distance = result.firstUnloadedDistance ?? 0;
        const scale = distance / (Math.hypot(delta.x, delta.z) || 1);
        return {
          distance,
          x: origin.x + delta.x * scale,
          z: origin.z + delta.z * scale,
          normalX: 0,
          normalZ: 0,
          crossedUnloaded: true,
        };
      }
      if (result.hit) {
        // 命中点取 world-core 给出的「命中中心」：未细化时是格心，
        // 细化后是被击中的那一个微单元中心。
        // 为什么不用格边交点：格边交点恰好落在两格之间，直接 floor 会落到上游那一格
        // （实测 off-by-one），于是「打中墙」变成「打中墙前面的空气」。
        return {
          distance: result.hit.distance,
          x: result.hit.centerX - offset.x,
          z: result.hit.centerZ - offset.z,
          normalX: result.hit.normalX,
          normalZ: result.hit.normalZ,
          crossedUnloaded: result.crossedUnloaded,
        };
      }
      return null;
    },

    damageCell(x: number, z: number, power: number): { remaining: number; removed: boolean } {
      // 点破坏在微单元层展开成一个小圆：保留「一次大约一格」的旧预算，
      // 但坑是圆的、边缘只受损——这样敌人挖出来的洞才够它自己走过去。
      const result = grid.damageMicroCircle(x + offset.x, z + offset.z, POINT_DAMAGE_RADIUS, power, {
        cause: "damage",
      });
      // remaining 契约是「命中点还剩多少耐久」：细化后读命中微单元，
      // 不再用 0 冒充「已经打穿」，否则任何新消费者都会被误导。
      return {
        remaining: grid.microRemainingAt(x + offset.x, z + offset.z),
        removed: result.cellsCleared > 0,
      };
    },

    explode(x: number, z: number, radius: number, power: number): TerrainExplosionOutcome {
      const result = grid.damageMicroCircle(x + offset.x, z + offset.z, radius, power, {
        cause: "explosion",
      });
      // cellsRemoved 的口径是「整格被清空」，与旧实现同名同义；
      // 局部坑洞（只有部分微单元消失）由 World 的逐格事件驱动表现层，不在这里重复计数。
      return { cellsRemoved: result.cellsCleared, incomplete: result.incomplete };
    },
  };
}
