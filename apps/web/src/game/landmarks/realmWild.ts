import { Form, TAU, bronze, gold, iron, slate, timber, type Paint, type P, unit } from "./realmForm";
export { frostCurl, fir } from "./regionArt/winter";
export { umbrella, glowbells } from "./regionArt/fungi";

const redBark: Paint = [0x22172c, 0x693631, 0xb5734b, "wood"];
const garnet: Paint = [0x331831, 0x802f36, 0xc45939, "leaf"];
const copper: Paint = [0x512437, 0xaa4230, 0xe48336, "leaf"];
const harvest: Paint = [0x66312e, 0xcc7131, 0xf7b845, "leaf"];
const sparks: Paint = [0x91322c, 0xe88d3d, 0xffcf68, "leaf"];
const straw: Paint = [0x502f35, 0xa5693b, 0xd2ae54, "leaf"];
const pennon: Paint = [0x161d2e, 0x20435b, 0x53818b, "leaf"];
const torn: Paint = [0x201b2b, 0x391f38, 0x704148, "leaf"];
const stitched: Paint = [0x573c35, 0xb68752, 0xe2bd79, "wood"];

function scrub(m: Form): void {
  for (let i = 0; i < 7; i++) {
    const a = 2.4 * i;
    m.spray([.21 * Math.cos(a), .08, .21 * Math.sin(a)], a, .29 + m.noise(i) * .33, .14 + m.noise(12 + i) * .33,
      .45, garnet, i % 2 ? straw : harvest, i % 3 ? 7 : 5);
  }
}

/** 冠体的连续深阴连到枝条。浅色叶簇集中在斜上方，外围散出细梢。 */
function autumnCrown(m: Form, site: P, radius: number, phase: number, leader: boolean): void {
  const [x, y, z] = site;
  const r = radius;
  const warm = leader || Math.sin(phase * .83) > 0;
  const upper = warm ? harvest : copper;
  const leaf = warm ? sparks : harvest;
  m.spin(site, [
    [-.37 * r, .19 * r, garnet], [-.14 * r, .71 * r, garnet],
    [.16 * r, .77 * r, copper], [.46 * r, .57 * r, upper], [.64 * r, .18 * r, upper, -.11, .05],
  ], 8, .24, .88, phase, warm ? 2 : 1);
  for (let j = 0; j < 9; j++) {
    const a = phase + j * TAU / 9, d = r * (.88 + .14 * Math.sin(a * 3.17));
    const root: P = [x + .21 * r * Math.cos(a), y + .27 * r, z + .21 * r * Math.sin(a)];
    m.spray(root, a, d, -r * (.5 + .18 * Math.cos(a * 1.4)), r * .98,
      garnet, j % 3 ? upper : copper, 5, .95 + .15 * Math.sin(a * 2.27));
    if (!(j % 2)) {
      m.spray([x, y + .44 * r, z], a + .31, .93 * d, r * (.13 + .21 * Math.sin(a * 3.7)), .94 * r,
        copper, j % 4 ? leaf : upper, 5, 1.11);
    }
  }
}

export function maple(m: Form): void {
  scrub(m);
  const lean = m.edition ? .27 : -.14;
  m.spin([0, 0, 0], [
    [-.2, .32, redBark], [.09, .35, redBark], [.44, .21, redBark, .07],
    [1.01, .167, redBark, .2, -.04], [1.48, .125, redBark, -.055, .03],
    [1.91, .113, redBark, -.12, .09], [2.62, .04, redBark, lean, .16],
  ], 8, .21);
  for (const side of [-1, 1]) {
    m.sweep([[.04, .52, -.04], [.23 * side, .19, -.19], [.6 * side, -.115, -.22]],
      [.128, .133, .044], redBark, 5);
  }
  m.stroke([[.027, .31, -.235], [.163, .68, -.177], [.128, 1.04, -.178], [-.079, 1.42, -.119]],
    [.035, 0, 0], timber);
  for (let i = 0; i < 6; i++) {
    const angle = 2.4 * i + m.edition * .97;
    const distance = .59 + m.noise(22 + i) * .19;
    const x = distance * Math.cos(angle), z = .83 * distance * Math.sin(angle);
    const y = 1.35 + i * .202 + .14 * Math.cos(angle);
    m.sweep([[i < 3 ? .17 : -.04, i < 3 ? .86 : 1.47, .02], [x * .63, y - .38, z * .61], [x, y, z]],
      [.114, .078, .047], redBark, 5);
    autumnCrown(m, [x, y, z], .49 + .11 * m.noise(31 + i), angle, false);
  }
  autumnCrown(m, [lean, 2.67, .15], .73, .37 + m.edition * .9, true);
}

/** 旗布的上下边都有卷曲与磨损。金边、暗纹和针脚取同一片布的位置。 */
function swallowtail(m: Form): void {
  const columns = 12;
  const point = (i: number, v: number, front = 0): P => {
    const u = i / columns;
    const worn = Math.max(0, 1 - 1.9 * Math.abs(v - .45)) * Math.max(0, (u - .64) * .88);
    const x = -.135 + (u - worn) * 1.49;
    const fold = u * 8.8 - v * .89 + m.edition * .54;
    return [x, 1.5 + .98 * v + .23 * u + .079 * Math.cos(u * 6.1) - .09 * m.noise(i) * (1 - v),
      -.105 + .156 * Math.sin(fold) * Math.min(1, .32 + 2 * u) + .058 * v - front];
  };
  const ink = m.edition ? torn : pennon;
  const rows = [0, .075, .22, .44, .72, .92, 1];
  for (let i = 0; i < columns; i++) {
    const n = unit(1.18 * Math.cos((i + .5) * .72 - .4 + .54 * m.edition), .44, -1);
    for (let j = 1; j < rows.length; j++) {
      const a = rows[j - 1], b = rows[j];
      if (i === 11 && (j === 3 || j === 4)) continue;
      const border = j === 1 || j === rows.length - 1;
      const trim = i === 1 || (i === 2 && (j === 2 || j === 5));
      const color = border || trim ? stitched : ink;
      const t = border ? 1.1 : .79 + b * .28;
      m.panel(color, [point(i, a), point(i, b), point(i + 1, b), point(i + 1, a)],
        [t * .76, t, t * .93, t * .87], n);
    }
  }
  // 两道织出的短菱纹，沿每一条褶线分片，避开旗尾断口。
  for (const i of [4, 5, 6, 7]) {
    const d = (k: number) => [0, .082, .3, .082, 0][k - 4];
    const a = point(i, .5 + d(i), .034), b = point(i + 1, .5 + d(i + 1), .034);
    const c = point(i + 1, .5 - d(i + 1), .034), e = point(i, .5 - d(i), .034);
    const edge: P[] = i === 4 ? [a, b, c] : i === 7 ? [e, a, b] : [a, b, c, e];
    m.panel(stitched, edge, undefined, [0, .85, -.53]);
  }
  for (const h of [.22, .45, .92]) {
    const p = point(0, h);
    m.strut([p[0] - .078, p[1], -.02], p, .047, .041, bronze, 4);
  }
}

export function pennant(m: Form): void {
  m.spin([0, 0, 0], [[-.22, .41, slate], [.08, .47, slate], [.27, .39, slate], [.38, .31, iron]], 7, .15);
  m.spin([0, .28, 0], [[0, .24, iron], [.12, .23, bronze], [.28, .178, iron]], 7);
  m.strut([0, .28, 0], [-.18, 2.94, .02], .12, .061, timber, 7);
  for (const y of [.7, 1.41, 2.65, 2.76]) {
    m.spin([-.063 * y, y, .012], [[0, .13, bronze], [.062, .117, gold]], 6);
  }
  m.sweep([[-.99, 2.8, 0], [-.7, 2.76, 0], [-.18, 2.86, 0], [.59, 2.99, 0]], [.044, .058, .066, .038], bronze, 5);
  m.panel(gold, [[-1.27, 2.84, 0], [-.86, 2.98, 0], [-.97, 2.81, 0], [-.8, 2.69, 0]],
    [1.15, .76, .94, .63], [0, .59, -.81]);
  for (let j = 0; j < 3; j++) {
    const x = .19 + j * .139;
    m.panel(stitched, [[x, 2.91, -.01], [x + .145, 3.16 - .048 * j, .01], [x + .22, 3.17 - .048 * j, -.01],
      [x + .09, 2.92, -.01]], [1.02, .8, 1.11, .87], [0, .69, -.72]);
  }
  m.shard([-.18, 2.77, .01], [-.18, 3.29, 0], .105, bronze);
  m.strut([-.04, .81, .05], [-.76, 1.41, -.019], .076, .043, timber);
  m.strut([-.74, 1.39, 0], [-.74, .86, 0], .016, .016, bronze, 4);
  m.spin([-.74, .74, 0], [[-.065, .117, bronze], [.037, .085, gold], [.148, .026, bronze]], 7);
  swallowtail(m);
  scrub(m);
}
