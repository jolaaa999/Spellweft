import { TAU, bronze, type Form, type P, type Paint } from "../landmarks/realmForm";
import {
  amber, amethyst, aquamarine, blossom, bud, coral, juniper, lagoon, lilac, lime, pearl, peat, snow, socket,
} from "./brush";

/** 白桦林下的弯柄花序。下层叶片遮住根部，花瓣围住暖色花心。 */
export function foxglove(m: Form): void {
  socket(m, peat, juniper);
  const root: P = [-.042, .055, 0];
  for (let j = 0; j < 7; j++) {
    const a = j * 2.4 - 1.2;
    m.blade(root, a, .327 + .117 * m.noise(j), .258 + .21 * m.noise(j + 15), .093, juniper, j % 2 ? lime : juniper);
  }
  const h = .694 + .104 * m.edition;
  m.sweep([root, [.065, .424, .02], [.016, h - .103, .032], [-.063, h, .047]],
    [.036, .029, .022, .014], juniper, 4);
  const tint = m.edition ? amber : blossom;
  for (const side of [-1, 1]) {
    const p: P = [side < 0 ? -.062 : .065, side < 0 ? h - .032 : .542, .028];
    for (let j = 0; j < 5; j++) {
      const a = 1.2 + j * TAU / 5;
      m.blade(p, a, side < 0 ? .178 : .134, .059 + .077 * Math.sin(a), .069, tint, tint);
    }
    bud(m, [p[0], p[1] + .051, p[2]], .059, amber, .042);
  }
}

/** 饱满的钩状卷叶，副枝从主茎下缘接出。 */
export function fiddlehead(m: Form): void {
  socket(m, peat, juniper);
  for (const side of [-1, 1]) {
    const h = side < 0 ? .78 - m.edition * .109 : .56 + m.edition * .196;
    const center: P = [side * (.166 + m.edition * .042), h, side * .082];
    const path: P[] = [[0, -.032, 0], [-side * .048, .291, 0]];
    for (let i = 0; i < 10; i++) {
      const a = 3.68 - i * .57;
      const r = .187 - i * .017;
      path.push([center[0] + side * r * Math.cos(a), h + r * Math.sin(a), center[2] + r * Math.sin(a) * .35]);
    }
    m.sweep(path, path.map((_, i) => .046 - i * .0023), side < 0 ? lime : juniper, 4);
    for (const a of [-.72, .21, 1.674]) {
      m.blade([side * .025, .14, side * .025], a * side + (side < 0 ? Math.PI : 0),
        .386, .256 + .078 * side, .071, juniper, lime, .72);
    }
  }
  for (const a of [-.97, -1.74, -2.55]) m.blade([0, .083, -.13], a, .309, .324, .091, juniper, lime);
}

function cap(m: Form, p: P, width: number, ink: Paint): void {
  const [x, height, z] = p;
  const w = width;
  m.spin([x * .67, 0, z * .57], [[-.108, w * .226, juniper], [height * .442, w * .231, juniper],
    [height - .094, w * .334, lagoon, x * .33, z * .43]], 5, .153);
  const lost = .062 * m.edition;
  m.spin(p, [[-.153, w * .356, lagoon], [-.087, w * .852, lagoon], [-.048, w, pearl],
    [.031, w * .872, ink], [.163 - lost, w * .291, ink, -.042, .021]], 8, .126, .93);
  // 沿菌盖上两圈插值。萤斑下缘埋入菌肉，斜后方看也不悬空。
  for (let j = 0; j < 3; j++) {
    const a = -2.26 + j * .689;
    const u = x + .593 * w * Math.cos(a) - .02, v = z + .55 * w * Math.sin(a) + .01;
    const r = w * (j === 1 ? .119 : .089);
    m.spin([u, height + .089 - .48 * lost, v], [[-.077, r, lagoon], [.027, r * .68, pearl]], 4);
  }
}

/** 两种高度的菌盖朝外倾，薄缘与下面偏绿的菌褶分开。 */
export function goblets(m: Form): void {
  socket(m, peat, juniper);
  cap(m, [-.086, .635 + .098 * m.edition, .041], .328, lilac);
  cap(m, [.211, .367, -.126], .176, m.edition ? coral : blossom);
  for (const a of [-1.86, -2.75]) m.blade([.021, .068, -.019], a, .399, .268, .096, juniper, lagoon);
}

/** 开口朝上的荧光孢囊。每瓣纵向褶皱收在自己的根颈。 */
export function lanternPods(m: Form): void {
  socket(m, peat, lagoon);
  for (let j = 0; j < 3; j++) {
    const a = j * 2.46 + .283;
    const h = [.71, .466, .375][j] + (j === m.edition ? .057 : 0), w = [.156, .129, .108][j];
    const x = .198 * Math.cos(a), z = .198 * Math.sin(a);
    m.sweep([[.036, -.068, .053], [x * .49, h * .314, z * .447], [x, h, z]],
      [.057, .048, .025], juniper, 5);
    m.spin([x, h, z], [[-w, w * .196, juniper], [-.031, w, lilac], [.082, w * .966, coral],
      [.111, w * .52, lagoon]], 6, .159);
    bud(m, [x, h + .09, z], w * .49, lagoon, .083);
    m.blade([0, .125, 0], a + .99, .44, h * .54, .087, juniper, lagoon);
  }
}

/** 挡风侧长出尖晶，背风侧积出薄层的雪帽。 */
export function rime(m: Form): void {
  socket(m, aquamarine, snow, .444);
  const fan = m.edition ? -.257 : .193;
  const at = (x: number, z: number, h: number, w: number) => {
    const end: P = [x + fan * h, h, z + h * .14];
    m.shard([x * .67, -.158, z], end, w, aquamarine, 4);
    m.shard([x * .81, h * .27, z - w * .44],
      [end[0] - w * .41, h * .892, end[2] - w * .217], w * .605, snow, 3);
  };
  at(.039, .061, 1.061, .168);
  at(-.162, -.064, .657, .111);
  at(.223, -.199, .421, .113);
  m.spin([-.04, 0, -.179], [[.01, .284, aquamarine], [.144, .283, snow], [.217, .19, snow]], 7, .164, .73);
}

/** 同一股山风把三片雪檐朝一个方向卷起。内侧留蓝灰色的第二道折面。 */
export function cornice(m: Form): void {
  socket(m, aquamarine, snow, .442);
  for (let j = 0; j < 3; j++) {
    const y = .161 - j * .035, z = .185 - j * .154, h = (1 - .26 * j) * (m.edition ? .64 : .74);
    const path: P[] = [[-.374, y - .081, z], [-.214, y + h * .26, z], [.093, y + h * .29, z + .027],
      [.279, y + h * .65, z + .035], [.215, y + h, z]];
    m.sweep(path, [.106, .153, .139, .084, .013], aquamarine, 5);
    m.sweep(path.map(([x, height, u], i): P => i === 4 ? [x, height, u] : [x - .039, height + .085, u - .014]),
      [.047, .097, .093, .05, .008], snow, 5);
  }
}

/** 海床上的两枝骨珊瑚。分叉以同一节点为起点，枝梢有珍珠般的圆节。 */
export function fanCoral(m: Form): void {
  socket(m, amethyst, lilac);
  for (const s of [-1, 1]) {
    const h = s > 0 ? .67 + .153 * m.edition : .874 - .113 * m.edition;
    const mid: P = [s * .063, .379, .02 * s];
    const fork: P = [s * .202, h * .76, .084 * s];
    const tip: P = [s * .184, h, s * .177];
    const tine: P = [s * .384, h * .83, .017];
    const tint = s > 0 ? lilac : coral;
    m.sweep([[0, -.083, 0], mid, fork, tip], [.11, .078, .048, .031], tint, 5);
    m.sweep([mid, [s * .283, .441, -.083], tine], [.057, .042, .026], tint, 4);
    m.sweep([fork, [s * .063, h - .08, -.086], [s * .032, h + .051, -.109]],
      [.042, .033, .013], tint, 4);
    bud(m, tip, .057, pearl, .07);
    bud(m, tine, .044, m.edition ? pearl : coral);
  }
}

export function conch(m: Form): void {
  socket(m, amethyst, lilac);
  const path: P[] = [];
  for (let i = 0; i < 16; i++) {
    const a = .33 * m.edition - 1.41 + i * .603;
    const r = .334 - i * .021;
    path.push([Math.cos(a) * r, .405 + Math.sin(a) * r * .926, .047 + Math.sin(a) * r * .337]);
  }
  m.sweep(path, path.map((_, j) => .143 - .0082 * j), lilac, 6);
  for (let k = 2; k < 9; k += 2) {
    const a = path[k], r = .139 - .008 * k;
    m.spin([a[0], a[1], a[2] - r * .77], [[-.034, r * .46, bronze], [.033, r * .73, pearl]], 4, .091);
  }
  for (const s of [-1, 1]) {
    m.blade([.085 * s, .103, -.128], s > 0 ? -.64 : -2.5, .36, .25, .072, amethyst, coral, .84);
  }
}
