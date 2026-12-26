import type { RuntimeLocation, WorldRuntime } from "@spellweft/world-runtime";
import { type ForestBatch, type Point, mossRock } from "./forestGrowth";
import { crownAt, RIDGE_HEIGHT } from "./ridgeModel";
import { zonesFor } from "./expedition/reservations";
import { locationRadius } from "./locationMarkers";
import { Relief } from "./landmarks/metalwork";

const turn = Math.PI * 2;
const colors = [0x32b8be, 0x166878, 0x3dd0bc, 0x1b7d86] as const;

type Solid = (i: number, j: number) => boolean;


export interface MarkerClearance {
  (x: number, z: number): boolean;
  /** 净空包含法阵外围的缓冲。只有地点本身的孤柱才使用它的柱饰。 */
  siteAt?(x: number, z: number): RuntimeLocation | undefined;
}

/** 粗格、微块、树影都避让地点的显示半径。五格外扩覆盖投影源与斜向树冠，跨区块法阵也留空。 */
export function crownClipsMarker(reserved: MarkerClearance | undefined, x: number, z: number): boolean {
  if (!reserved) return false;
  return reserved(x, z) || reserved(x + 1.18, z) || reserved(x - 1.18, z)
    || reserved(x, z + 1.18) || reserved(x, z - 1.18);
}

export function markerClearance(runtime: WorldRuntime, biome: string | undefined, originX: number,
  originZ: number, span: number): MarkerClearance | undefined {
  if (!biome || !runtime.locations?.all) return;
  const x0 = runtime.cellToWorldX(originX - 5), z0 = runtime.cellToWorldZ(originZ - 5);
  const x1 = runtime.cellToWorldX(originX + span + 4), z1 = runtime.cellToWorldZ(originZ + span + 4);
  const nearby: { x: number; z: number; radius2: number; site: RuntimeLocation }[] = [];
  for (const site of runtime.locations.all()) {
    const { x, z } = site.anchorWorld;
    // 留出一格有余，覆盖格内位置偏移和斜伸的蕨叶、垂藤。
    const reach = locationRadius(site.kind) + 1.28;
    if (x + reach < x0 || x - reach > x1 || z + reach < z0 || z - reach > z1) continue;
    nearby.push({ x, z, radius2: reach * reach, site });
  }
  const station=zonesFor(runtime)?.filter(c=>c.x>=x0&&c.x<=x1&&c.z>=z0&&c.z<=z1);
  if (!nearby.length&&!station?.length) return;
  const reserved: MarkerClearance = (x, z) => {
    if(station)for(const point of station){
      if((x-point.x)**2+(z-point.z)**2<=point.radius2)return true;
    }
    for (const marker of nearby) {
      if ((x - marker.x) ** 2 + (z - marker.z) ** 2 <= marker.radius2) return true;
    }
    return false;
  };
  reserved.siteAt = (x, z) => {
    for (const marker of nearby) {
      const { anchor, bounds } = marker.site;
      const dx = x - marker.x, dz = z - marker.z;
      if (dx * dx + dz * dz > marker.radius2) continue;
      if (anchor.x + dx >= bounds.minX && anchor.x + dx <= bounds.maxX &&
          anchor.z + dz >= bounds.minZ && anchor.z + dz <= bounds.maxZ) return marker.site;
    }
  };
  return reserved;
}

/** 调用处已确认当前格是完整实心格。 */
export function openSides(i: number, j: number, solid: Solid): boolean {
  return !solid(i, j - 1) && !solid(i, j + 1) && !solid(i - 1, j) && !solid(i + 1, j);
}

/** 孤柱四周的地面让出一格，避免碎石、灌木或图集道具压住灯座。 */
export function besidePillar(i: number, j: number, solid: Solid): boolean {
  const isolated = (x: number, z: number) => solid(x, z) && openSides(x, z, solid);
  return isolated(i - 1, j) || isolated(i + 1, j) || isolated(i, j - 1) || isolated(i, j + 1);
}

/** 一体成型的苔岩灯座。四角沿真实岩顶取样，向上过渡至找平的八角青铜镶边。 */
export function lantern(b: ForestBatch, x: number, z: number, foot: Point, angle: number, site?: RuntimeLocation): void {
  const firstUv = b.uvs.length;
  const [cx, , cz] = foot;
  const corners = [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]]
    .map(([dx, dz]) => crownAt(x + dx, z + dz, RIDGE_HEIGHT, true));
  const y = Math.max(...corners.map(p => p[1])) + 0.021;
  const beacon = site?.kind === "extraction";
  const around = (i: number, r: number, lift: number): Point => {
    const t = (i - 2.5) * turn / 8;
    // 四角锚向矩形扣件内收，信标保留方肩，营地沿用八角罗盘。
    const edge = Math.round(i) % 2 ? -.183 : .183;
    return [cx + r * Math.cos(beacon ? t + edge : t), y + lift, cz + r * Math.sin(beacon ? t + edge : t)];
  };
  let last = 0;
  const ring = (r: number, lift: number, color: number, base = false): void => {
    let first = 0;
    for (let i = 0; i < 8; i++) {
      let p = around(i, r, lift);
      if (base) {
        const a = corners[i >> 1], c = corners[((i >> 1) + 1) % 4];
        const k = i % 2 ? 0.79 : 0.21;
        p = [a[0] * (1 - k) + c[0] * k, a[1] * (1 - k) + c[1] * k - 0.16, a[2] * (1 - k) + c[2] * k];
      }
      const patina = site ? .91 + .095 * Math.cos(i * 4 + angle) : 1;
      const j = b.vertex(...p, color, patina * (.85 + .25 * Math.cos((i - 1) * Math.PI / 4)));
      if (!i) first = j;
    }
    if (!base) for (let i = 0; i < 8; i++) {
      const j = (i + 1) % 8;
      b.indices.push(last + i, last + j, first + i, last + j, first + j, first + i);
    }
    last = first;
  };
  ring(0, 0, 0x254447, true);
  ring(0.54, -0.062, beacon ? 0x224943 : 0x47585c);
  ring(0.56, -0.043, beacon ? 0x2f5149 : 0x4f3c31);
  ring(0.555, 0.014, beacon ? 0x47755a : 0x7a593b);
  ring(0.552, 0.036, 0xffce7d);
  ring(0.523, 0.054, 0xc18946);
  ring(0.491, 0.058, beacon ? 0x183727 : 0x382c2e);
  ring(0.47, 0.089, beacon ? 0x438875 : 0x536975);
  ring(0.437, 0.098, beacon ? 0x1d594a : 0x365157);
  ring(0.32, 0.098, 0x142734);
  ring(0.296, 0.132, 0xd3994c);
  ring(0.258, 0.139, 0xffdf94);
  ring(0.196, 0.135, 0x386363);
  const well = b.vertex(cx, y + 0.137, cz, 0x15434d, 1);
  for (let i = 0; i < 8; i++) {
    b.indices.push(last + i, well, last + (i + 1) % 8);
    const k = b.vertex(...around(i, 0.454, 0.091), 0x805239, 1);
    b.vertex(...around(i - 0.123, 0.389, 0.106), 0xffeb97, 1);
    b.vertex(...around(i, 0.328, 0.109), 0xd6964e, 1);
    b.vertex(...around(i + 0.123, 0.389, 0.105), 0x976b46, 1);
    b.indices.push(k, k + 1, k + 2, k, k + 2, k + 3);
  }
  if (site) {
    const back = z > site.anchorWorld.z;
    const cap = new Relief(b, [cx, y + .137, cz], Math.sign(x - site.anchorWorld.x) || 1);
    if (beacon) {
      // 后柱以镂空羽翎托住向上指的翡翠箭头，靠镜头的前柱只保留矮箭簇。
      const h = back ? .862 : .356;
      cap.jewel(0, h * .48, 0, .202, h * .52, 0x00af61, 0xe0ff9c);
      for (const s of [-1, 1]) {
        cap.taper([[s * .12, -.03, -.07, .068], [s * .31, h * .37, -.04, .061],
          [s * .39, h * .86, .09, 0]], 0x573225, 0xd79a4a);
        cap.tri([0, h * .63, -.185], [s * .23, h * .41, -.18], [0, h, -.035], 0xb96e32, 0xffe49a);
        cap.tri([0, h * .63, -.187], [s * .112, h * .52, -.196], [0, h * .82, -.135], 0x00ac5e, 0xeaffb7);
      }
    } else {
      // 与罗盘同向的四芒星。柱前方留低，背面两根支起更高的蓝晶。
      for (let i = 0; i < 4; i++) {
        const a = i * Math.PI / 2;
        const tip: Point = [.421 * Math.cos(a), .014, .421 * Math.sin(a)];
        const ridge: Point = [.132 * Math.cos(a), .127, .132 * Math.sin(a)];
        for (const s of [-1, 1]) {
          const flank: Point = [.144 * Math.cos(a + s * .8), .008, .144 * Math.sin(a + s * .8)];
          cap.tri(tip, flank, ridge, s > 0 ? 0xd99643 : 0x673e32, 0xffe5a8);
        }
      }
      const h = back ? .292 : .123;
      cap.jewel(0, h, 0, .157, h, 0x02979b, 0xf0fff7);
      cap.jewel(0, h * 1.15, -.103, .042, h * .44, 0x97fff7, 0xffffff);
    }
    // 使用枝叶图集左上角的白色静止区域，沿用林冠的前景裁剪，避免高柱挡住人物。
    for (let i = firstUv; i < b.uvs.length; i += 2) b.uvs[i] = .095;
    return;
  }
  // 每面单独着色，亮边与暗边交错。菱形金丝沿晶面压出中空刻印。
  for (let i = 0; i < 4; i++) {
    const a = around(2 * i + 0.5, 0.226, 0.35), c = around(2 * i + 2.5, 0.226, 0.35);
    const k = b.vertex(cx, y + 0.065, cz, 0x123849, 1);
    b.vertex(...a, colors[i], 0.88);
    b.vertex(...c, colors[i], 1.18);
    b.vertex(cx, y + 0.669, cz, 0xe0ffeb, 1.24);
    b.indices.push(k, k + 1, k + 2, k + 1, k + 2, k + 3);
    const t = i * 2 + 1.5;
    const u = b.vertex(...around(t, 0.105, 0.232), 0xfaaf5b, 1);
    b.vertex(...around(t - 0.54, 0.19, 0.35), 0xffe896, 1);
    b.vertex(...around(t, 0.098, 0.5), 0xffffdd, 1);
    b.vertex(...around(t + 0.54, 0.19, 0.35), 0xe9bc6a, 1);
    b.vertex(...around(t, 0.174, 0.35), 0xefffdb, 1.12);
    for (let j = 0; j < 4; j++) b.indices.push(u + j, u + (j + 1) % 4, u + 4);
  }
  // 一侧保留被苔蚀的断口，石屑不盖过刻面。
  for (let j = 0; j < 3; j++) {
    mossRock(b, around(angle + j * 0.41, 0.45, 0.077), 0.064 + j * 0.018, angle + j);
  }
}
