import { Form, TAU, azure, bronze, glint, gold, iron, slate, unit, type P, type Paint } from "./realmForm";
export { hoist, oreWagon } from "./regionArt/mine";

const sandstone: Paint = [0x2e273d, 0x948084, 0xcca98a, "stone"];
const worn: Paint = [0x403348, 0xaa9090, 0xe4c7a1, "stone"];
const verdigris: Paint = [0x132334, 0x356062, 0x69988b, "metal"];
const blueSlate: Paint = [0x181b32, 0x33405c, 0x607583, "stone"];
const vine: Paint = [0x172337, 0x324e48, 0x5d8248, "leaf"];
const leaf: Paint = [0x202436, 0x57734d, 0xb1a94d, "leaf"];

function foundation(m: Form): void {
  m.spin([0, 0, 0], [[-.22, .439, slate], [.091, .487, slate], [.169, .492, sandstone],
    [.206, .438, worn], [.29, .395, slate], [.38, .432, sandstone]], 8, .054, .94, .39);
  m.spray([-.13, .15, -.13], -1.87, .47, .43, .65, vine, leaf, 7);
  m.spray([.15, .078, .055], -.42, .49, .36, .74, vine, leaf, 5);
}

function ivy(m: Form, a: P, h: number): void {
  for (let i = 0; i < 3; i++) {
    const p: P = [a[0] + .104 * (i - 1), a[1] - .077 * (i % 2), a[2] + .047 * Math.cos(i)];
    m.spray(p, i * .52 - 2.03, .24, -h * (.65 + .28 * Math.sin(2.46 * i + .5)), .52, leaf, vine, 12, 1.26);
  }
  m.spray(a, -1.41, .28, .21, .54, vine, leaf, 5);
}

/** 黄铜接缝与刻度遵循同一倾斜刻度盘，断裂处留出可见缺口。 */
export function meridian(m: Form): void {
  foundation(m);
  m.spin([0, .32, 0], [[0, .361, slate], [.15, .391, sandstone], [.26, .31, slate],
    [.39, .429, sandstone], [.511, .557, worn], [.62, .508, slate]], 8, .055, .78, .39);
  m.spin([0, .904, 0], [[0, .527, verdigris], [.05, .571, bronze], [.12, .504, gold]], 8, .01, .81, .39);
  for (const s of [-1, 1]) {
    m.sweep([[.19 * s, .63, .017], [.58 * s, .98, .023], [.84 * s, 1.22, .05], [.91 * s, 1.59, .09]],
      [.21, .154, .133, .105], sandstone, 6);
    m.strut([.44 * s, .72, -.16], [.91 * s, 1.42, -.02], .054, .044, bronze);
    m.shard([s * .879, 1.17, -.003], [s * 1.051, 1.78, .086], .124, verdigris);
  }
  const hub: P = [0, 1.91, .031];
  const tilt = .51 + .13 * m.edition;
  const pos = (a: number, r: number, front = 0): P => [
    r * Math.cos(a), hub[1] + Math.sin(a) * r * Math.cos(tilt) + front * Math.sin(tilt),
    hub[2] + Math.sin(a) * r * Math.sin(tilt) - front * Math.cos(tilt),
  ];
  const start = m.edition ? .41 : -.54;
  m.arc(hub, 1.025, .084, .097, tilt, start, 4.42, 21, verdigris);
  m.arc(hub, 1.111, .017, .106, tilt, start + .01, 4.39, 21, gold);
  m.arc(hub, .943, .028, .106, tilt, start, 4.44, 21, bronze);
  m.arc(hub, .681, .042, .042, 1.39, .08, 5.72, 20, bronze);
  for (let i = 0; i < 16; i++) {
    const a = start + .149 + i * .271;
    const end = i % 3 === 0 ? .837 : .975;
    m.panel(i % 3 ? sandstone : gold, [pos(a - .026, 1.088, .111), pos(a + .021, 1.088, .111),
      pos(a + .009, end, .111), pos(a - .009, end, .111)], [.77, .91, 1.04, .95], [0, .85, -.53]);
  }
  for (const a of [start, start + 4.42, 1.57]) {
    m.shard(pos(a, .872, .022), pos(a, 1.27, .038), .092, bronze);
  }
  m.strut(pos(3.89, 1.04), pos(.749, 1.08), .038, .054, bronze);
  m.shard([-.15, 1.31, -.21], [.174, 2.57, .18], .278, azure, 7);
  m.shard([-.131, 1.584, -.314], [.014, 2.194, -.19], .068, glint);
  ivy(m, [-.862, 2.243, .11], 1.04);
  ivy(m, [.24, 1.014, -.39], .637);
}

/** 八角铜瓦逐层压住下面的瓦口。缺失的一跨露出拱起的屋架。 */
function tiles(m: Form, eave: number): void {
  const shift = m.edition ? -.166 : .09;
  const point = (j: number, r: number, up: number): P => {
    const a = j * TAU / 8 + .39;
    const rise = 1 - r;
    return [.034 + shift * rise + r * Math.cos(a), eave + up + .08 * Math.sin(3 * a) * r, .1 * rise + r * Math.sin(a)];
  };
  for (let j = 0; j < 8; j++) {
    const t = (j + .5) * TAU / 8 + .39;
    const normal = unit(Math.cos(t), 1, Math.sin(t));
    const broken = j === (m.edition ? 4 : 7);
    for (let k = 0; k < 3; k++) {
      if (broken || (k === 0 && j === 5 + m.edition)) continue;
      const r = [.92, .685, .434][k], end = [.65, .394, .112][k];
      const y = [.054, .214, .438][k], h = [.225, .461, .784][k];
      m.panel((j + k) % 4 ? blueSlate : verdigris, [
        point(j, r, y), point(j, end, h), point(j + 1, end, h), point(j + 1, r, y),
      ], [1.13, .59, .77, .99], normal);
      m.panel(k === 0 ? bronze : verdigris, [
        point(j, r, y), point(j + 1, r, y), point(j + 1, r, y - .052), point(j, r, y - .052),
      ], [1.09, 1, .6, .52], normal);
    }
    const hip = broken ? .742 : .925;
    m.sweep([point(j, hip, .05), point(j, .584, .329), point(j, .141, .769)],
      [.033, .043, .025], j % 3 ? bronze : verdigris, 4);
  }
  const top = point(0, 0, .741);
  m.spin(top, [[-.028, .157, bronze], [.076, .167, gold], [.135, .094, verdigris], [.374, .018, bronze]], 7);
}

export function bellTower(m: Form): void {
  foundation(m);
  m.spin([.02, .34, 0], [[0, .409, slate], [.21, .443, sandstone], [.34, .488, worn],
    [.413, .425, slate], [.94, .421, sandstone], [1.086, .584, slate], [1.197, .615, worn]],
  8, .02, 1, .39);
  for (let j = 0; j < 6; j++) {
    const a = j * TAU / 6 + .07, x = .02 + .49 * Math.cos(a), z = .49 * Math.sin(a);
    m.spin([x, 1.48, z], [[0, .142, sandstone], [.113, .097, worn], [.179, .079, slate], [.587, .074, sandstone],
      [.691, .155, worn], [.739, .118, slate]], 5);
    m.strut([x * .89, .673, z * .89], [x * .92, 1.45, z * .94], .073, .103, sandstone, 4);
  }
  m.spin([0, 2.2, 0], [[-.086, .58, slate], [.014, .682, sandstone], [.103, .738, worn], [.15, .669, slate]],
    8, .037, .98, .39);
  tiles(m, 2.273);
  m.spin([.01, 1.6, -.014], [[.012, .258, bronze], [.093, .244, gold], [.15, .158, verdigris],
    [.355, .124, bronze], [.413, .066, gold]], 8);
  m.strut([0, 1.93, 0], [0, 2.21, 0], .04, .04, iron);
  m.strut([0, 1.554, -.08], [0, 1.704, -.07], .038, .03, bronze);
  m.arc([0, 1.046, -.396], .145, .036, .038, .18, 0, TAU, 10, bronze);
  m.shard([0, .88, -.418], [0, 1.23, -.397], .104, azure);
  ivy(m, [-.445, 2.39, -.507], 1.03);
  ivy(m, [.361, 1.527, -.439], .73);
}
