import {
  TAU, bronze, gold, iron, slate, timber, type Form, type P, type Paint,
} from "../landmarks/realmForm";
import { amber, aquamarine, bud, copper, juniper, lagoon, lime, porcelain, shale, socket, tarnish } from "./brush";

/** 掩进石缝的黄铜观星仪。转轴延长到缺环两端，表盘与金刻度保持同一倾斜角。 */
export function dial(m: Form): void {
  socket(m, slate, porcelain);
  const tilt = .84 + m.edition * .23;
  const cx = -.028, cy = .343, cz = -.025;
  const point = (angle: number, r: number, d: number): P => [
    cx + Math.cos(angle) * r,
    cy + Math.sin(angle) * r * Math.cos(tilt) + d * Math.sin(tilt),
    cz + Math.sin(angle) * r * Math.sin(tilt) - d * Math.cos(tilt),
  ];
  const start = m.edition ? -1.59 : -.49;
  m.arc([cx, cy, cz], .347, .057, .045, tilt, start, 4.42, 10, tarnish);
  m.arc([cx, cy, cz], .385, .014, .054, tilt, start, 4.42, 10, gold);
  for (let i = 0; i < 7; i++) {
    const a = start + .24 + .64 * i;
    m.panel(gold, [point(a - .066, .34, .046), point(a + .064, .34, .046), point(a, i % 3 ? .265 : .20, .05)],
      [1, .85, 1.06], [0, .94, -.36]);
  }
  m.strut(point(.65, .372, 0), point(.65, -.34, 0), .025, .038, bronze, 4);
  m.strut([0, .052, .027], [cx, cy, cz], .11, .082, bronze);
  bud(m, [cx, cy + .038, cz], .101, lagoon, .142);
  m.blade([.18, .04, -.068], -.58, .297, .172, .103, juniper, lime);
  m.blade([.11, -.02, -.14], -1.06, .279, .264, .071, juniper, juniper);
}

/** 斜靠半截碑身，缺角上还能辨出古金与孔雀石镶边。 */
export function tablet(m: Form): void {
  socket(m, slate, porcelain, .417);
  const h = .67 + m.edition * .14;
  const at = (x: number, t: number, d = 0): P => [x + .134 * t - .051, t * h, d + .23 * t - .182];
  const xs = [-.264, -.146, -.075, .128, .224], ts = [.74, .91, .82, 1, .97];
  for (let i = 0; i < xs.length - 1; i++) {
    const x = xs[i], u = xs[i + 1];
    const a = at(x, ts[i]), b = at(u, ts[i + 1]);
    const c = at(u, ts[i + 1], .172), d = at(x, ts[i], .172);
    m.panel(porcelain, [at(x, .04), a, b, at(u, .04)], [.52, 1.11, 1.04, .62]);
    m.panel(slate, [at(x, .04, .172), at(u, .04, .172), c, d]);
    m.panel(porcelain, [a, d, c, b], [1.19, .94, .76, 1.08]);
    if (!i) m.panel(slate, [at(x, .04), at(x, .04, .172), d, a]);
    if (i === xs.length - 2) m.panel(slate, [at(u, .04), b, c, at(u, .04, .172)]);
  }
  for (const s of [-1, 1]) {
    const u = s * .179;
    m.stroke([at(u, .18, -.008), at(u, s < 0 ? .72 : .91, -.008)], [.017, 0, 0], bronze);
    m.stroke([at(u - .011, .5, -.012), at(u - .011, .73, -.012)], [.006, 0, 0], gold);
  }
  m.panel(tarnish, [at(0, .29, -.012), at(-.145, .55, -.012), at(0, .76, -.012), at(.145, .55, -.012)]);
  m.panel(gold, [at(0, .35, -.018), at(-.07, .55, -.018), at(0, .732, -.018), at(.07, .55, -.018)]);
  const root: P = [-.192, .063, -.096];
  for (let i = 0; i < 4; i++) m.blade(root, 1.55 + i * .96, .207, .16 + i * .045, .08, juniper, i % 2 ? juniper : lime);
  for (const a of [-2.43, -3.23]) m.blade([-.155, .051, .15], a, .209, .273, .087, juniper, lime);
}

/** 斜劈开的硫化矿中透出两层金属脉，青铜包边沿着矿面走。 */
export function geode(m: Form): void {
  socket(m, shale, iron, .42);
  const peak = .64 + m.edition * .18;
  const reach = .075 + m.edition * .14;
  m.shard([-.05, -.16, .06], [-reach, peak, .038], .208, copper);
  m.shard([.069, -.049, -.012], [.321, peak * .79, -.064], .139, amber, 4);
  m.shard([.032, -.085, -.12], [-.044, peak * .54, -.287], .119, m.edition ? aquamarine : amber, 4);
  m.shard([-.117, .07, -.043], [-.36, peak * .43, -.125], .112, shale, 4);
  m.strut([-.268, .187, -.101], [-.089, .152, -.253], .032, .039, gold, 4);
  m.strut([-.089, .152, -.253], [.194, .256, -.112], .039, .02, gold, 4);
}

/** 半埋的坑木带有短金属箍、方钉和一盏有实体提梁的矿灯。 */
export function timberLamp(m: Form): void {
  socket(m, shale, shale, .413);
  m.block([-.198, -.117, .066], .084, m.edition ? .799 : .874, .102, timber, .89, -.038);
  m.block([-.121, .527, .053], .318, .129, .131, timber, .94, m.edition ? -.043 : .041);
  m.strut([-.19, .164, -.057], [.078, .628, -.057], .065, .049, copper, 4);
  m.block([-.185, .512, .062], .068, .17, .15, iron, 1, .008);
  m.strut([-.196, .593, -.07], [-.196, .593, -.12], .046, .044, gold, 5);
  m.arc([.192, .51, -.043], .09, .014, .017, .18, 0, TAU / 2, 5, iron);
  m.spin([.192, .277, -.041], [[-.096, .087, iron], [-.04, .159, bronze], [.015, .127, amber],
    [.14, .122, amber], [.193, .159, bronze], [.264, .061, copper]], 7, .03);
  for (const s of [-1, 1]) m.strut([.192 + s * .092, .25, -.132], [.192 + s * .092, .453, -.13], .017, .017, iron, 4);
  const tip: P = m.edition ? [-.146, .278, -.196] : [-.042, .194, -.268];
  m.shard([.005, -.08, -.126], tip, .105, m.edition ? aquamarine : copper, 4);
}

/** 只用于四周均悬空的营地/撤离点石柱。靠近镜头的柱顶压低，后排保留立体剪影。 */
export function compass(m: Form, body: Paint, jewel: Paint, beacon: boolean): void {
  const rear = m.edition === 1;
  const center: P = [0, 0, 0];
  m.spin(center, [[-.235, .371, body], [.057, .429, slate], [.109, .413, gold], [.149, .391, body],
    [.205, .37, bronze], [.231, .311, body]], 8, 0, 1, TAU / 16);
  if (beacon) {
    const wing = rear ? .642 : .465;
    for (const s of [-1, 1]) {
      m.sweep([[s * .064, .196, 0], [s * .222, .311, 0], [s * .32, wing, .066]],
        [.051, .061, .022], gold, 4);
      m.panel(body, [[s * .025, .231, -.024], [s * .205, .311, -.042], [s * .312, wing, .061],
        [s * .069, wing - .07, -.008]], [.62, .76, 1.08, 1], [.14 * s, .53, -.86]);
    }
    m.shard([0, .212, 0], [0, wing + .177, .036], .149, lagoon, 5);
  } else {
    const tilt = rear ? .523 : 1.34;
    m.arc([0, .439, 0], .231, .036, .03, tilt, -.45, 3.9, 10, bronze);
    for (const a of [-.45, 3.45]) {
      const x = Math.cos(a) * .231, y = Math.sin(a) * .231;
      m.strut([x, .187, 0], [x, .439 + y * Math.cos(tilt), y * Math.sin(tilt)], .038, .025, bronze, 4);
    }
    for (let i = 0; i < 4; i++) {
      const n = TAU * i / 4, x = Math.cos(n), z = Math.sin(n);
      const tip: P = [.336 * x, .258, .336 * z];
      const spine: P = [.168 * x, .335, .168 * z];
      for (const s of [-1, 1]) m.panel(gold, [[s * .103 * z, .245, -s * .103 * x], tip, spine, [0, .236, 0]],
        [.83, 1.14, 1.07, .64], [x * .2 + s * z * .46, .87, z * .2 - s * x * .46]);
    }
    m.shard([0, .197, 0], [0, rear ? .836 : .545, 0], .144, jewel);
  }
}
