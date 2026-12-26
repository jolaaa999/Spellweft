import type { WorldRuntime } from "@spellweft/world-runtime";
import { valueNoise } from "../noise";
import { trailAt } from "../forestFloor";

type Point = { x: number; z: number };
type Leg = { x: number; z: number; dx: number; dz: number; inv: number; width: number; wear: number };
export type Trail = (x: number, z: number) => number;

const STRIDE = 16;
const tile = (n: number) => Math.floor(n / STRIDE);
const id = (x: number, z: number) => x * 65536 + z;
const worlds = new WeakMap<WorldRuntime, Trail>();

/**
 * 道路只参考现有走廊的中心线与已开通的入口，不查询或生成未驻留区块。
 * 以世界坐标分桶。相邻区块从同一段曲线取样，开凿和重载都不改变旧道。
 * 隐藏宝库与待开凿地点不铺引路线，保持探索信息的边界。
 */
export function woodlandRoute(runtime: WorldRuntime): Trail {
  const cached = worlds.get(runtime);
  if (cached) return cached;
  const paths = runtime.world.layout?.corridors ?? [];
  if (!paths.length) return trailAt;
  const buckets = new Map<number, Leg[]>();
  function add(start: Point, end: Point, width: number, wear: number) {
    const dx = end.x - start.x, dz = end.z - start.z;
    const length2 = dx * dx + dz * dz;
    if (length2 < .001) return;
    const leg: Leg = { ...start, dx, dz, inv: 1 / length2, width, wear };
    const pad = width * 1.95 + .7;
    const x0 = tile(Math.min(start.x, end.x) - pad), x1 = tile(Math.max(start.x, end.x) + pad);
    const z0 = tile(Math.min(start.z, end.z) - pad), z1 = tile(Math.max(start.z, end.z) + pad);
    for (let i = x0; i <= x1; i++) for (let j = z0; j <= z1; j++) {
      const key = id(i, j);
      const list = buckets.get(key);
      if (list) list.push(leg);
      else buckets.set(key, [leg]);
    }
  }

  for (const route of paths) {
    const width = Math.max(.88, Math.min(2.85, route.radiusTiles * .77));
    const points = route.points.map(({ x, z }) => ({ x: runtime.cellToWorldX(x), z: runtime.cellToWorldZ(z) }));
    for (let i = 1; i < points.length; i++) add(points[i - 1], points[i], width, 1);
  }
  for (const place of runtime.locations?.all() ?? []) {
    if (place.hidden || place.access?.mode !== "open_route") continue;
    add(place.routeAnchorWorld, place.entryWorld, 1.31, .83);
    if (place.safe) add(place.entryWorld, place.anchorWorld, 1.64, .92);
  }

  const sample: Trail = (x, z) => {
    const list = buckets.get(id(tile(x), tile(z)));
    if (!list) return 0;
    let cover = 0;
    // 温和的侧向起伏使路径能在保证可走的地带内变化，中心总有连贯的磨痕。
    const turn = valueNoise(x * .27, z * .27, 11239) - .5;
    const bowX = valueNoise(x * .16, z * .22, 11251) - .5;
    const bowZ = valueNoise(x * .23, z * .15, 11257) - .5;
    const fray = valueNoise(x * .91, z * .91, 11243) - .5;
    for (const leg of list) {
      // 在通道半宽内迂回，岔路共用相同偏移，路口自然汇合。
      const sway = leg.width * .89;
      const rx = x - leg.x + sway * bowX, rz = z - leg.z + sway * bowZ;
      const t = Math.max(0, Math.min(1, (rx * leg.dx + rz * leg.dz) * leg.inv));
      const rad = leg.width * (.83 + turn * .44 + fray * .49);
      const d2 = (rx - t * leg.dx) ** 2 + (rz - t * leg.dz) ** 2;
      if (d2 >= rad * rad) continue;
      const k = Math.min(1, (1 - Math.sqrt(d2) / rad) * 1.58);
      cover = Math.max(cover, k * k * (3 - 2 * k) * leg.wear * (.91 + .14 * fray));
    }
    return cover;
  };
  worlds.set(runtime, sample);
  return sample;
}
