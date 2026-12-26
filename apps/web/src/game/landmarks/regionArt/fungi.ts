import { Form, TAU, unit, type Paint, type P } from "../realmForm";

const moss: Paint = [0x0e2132, 0x204544, 0x649053, "leaf"];
const plum: Paint = [0x241730, 0x602c59, 0xa65378, "leaf"];
const plumLight: Paint = [0x542b5d, 0xa7537a, 0xeb987f, "leaf"];
const blue: Paint = [0x151c3a, 0x3c386e, 0x7964a4, "leaf"];
const blueLight: Paint = [0x353067, 0x68519a, 0xcd95bc, "leaf"];
const flesh: Paint = [0x23223e, 0x95647b, 0xe6ac93, "leaf"];
const teal: Paint = [0x142d42, 0x166565, 0x52aa99, "leaf"];
const vein: Paint = [0x215269, 0x48aeab, 0x86d6b4, "leaf"];
const pearl: Paint = [0x499790, 0xa7e2be, 0xffe9bc, "leaf"];

function floor(m: Form): void {
  m.spin([0, 0, 0], [[-.22, .41, moss], [.14, .435, moss], [.28, .27, teal]], 8, .25);
  for (let i = 0; i < 8; i++) {
    const t = 2.4 * i;
    m.spray([0, .19, 0], t, .43 + .26 * m.noise(i), .14 + .43 * m.noise(9 + i), .59, moss, i % 2 ? teal : vein, 7);
  }
}

/** 菌盖、雀斑与放射线共用同一参数曲面。斑点只隆起一层薄釉，不再突出成方钉。 */
function mushroom(m: Form, at: P, r: number, phase: number, warm: boolean): void {
  const [x, y, z] = at;
  const base = warm ? plum : blue, bright = warm ? plumLight : blueLight;
  const point = (a: number, d: number, lift = 0): P => {
    const w = d * (1 + .065 * Math.cos(a * 5 + phase) + .049 * Math.sin(a * 3.0));
    const h = .74 * (1 - d * d) + d * (.09 * Math.cos(a) + .04 * Math.sin(a * 4 + phase));
    return [x + r * (w * Math.cos(a) - .13 * (1 - d)), y + r * (lift + h), z + r * w * .94 * Math.sin(a)];
  };
  const cols = r > .8 ? 18 : 13;
  const radii = [0, .22, .4, .62, .79, .946, .99, 1];
  const tones = [bright, bright, base, base, base, base, bright, teal];
  const capNormal = (a: number, d: number) => unit(d * Math.cos(a), .64, d * Math.sin(a));
  m.grid(cols, 7, "leaf", (i, j) => {
    const a = i * TAU / cols, d = radii[j];
    const shade = 1 - d * .17 + .13 * d * Math.cos(5 * a + phase) + (j === 6 ? .24 : 0);
    return { p: point(a, d), n: capNormal(a, d), ink: tones[j], shade };
  });
  m.grid(cols, 3, "leaf", (i, j) => {
    const a = i * TAU / cols, d = [.093, .56, .91, 1][j];
    const p = point(a, d);
    p[1] = y - r * [.235, .142, .096, 0][j] + d * (point(a, 1)[1] - y);
    return { p, n: unit(Math.cos(a), -.3, Math.sin(a)), ink: [blue, teal, vein, pearl][j],
      shade: (i % cols) % 2 === 0 ? 1.1 : .71 };
  });
  const spots = r > .8 ? 15 : 7;
  for (let i = 0; i < spots; i++) {
    const a = 2.4 * i + phase, d = .26 + .59 * m.noise(i + 17);
    const radius = .029 + .069 * m.noise(i + 33);
    const speck: P[] = [];
    for (let j = 0; j < 6; j++) {
      const k = j * TAU / 6;
      speck.push(point(a + radius * Math.sin(k) / d, d + radius * .78 * Math.cos(k), .027));
    }
    m.panel(i % 3 ? flesh : pearl, speck, [.71, .98, 1.09, 1.04, .9, .72], capNormal(a, d));
  }
  for (let j = 0; j < 7; j++) {
    const a = .159 + phase + TAU * j / 7;
    const q = (d: number, s: number) => point(a + .051 * Math.sin(11 * d + j) + s, d, .025);
    m.panel(bright, [q(.52, 0), q(.72, -.031), q(.895, .004), q(.72, .022)], [.77, 1.1, .87, .8], capNormal(a, .73));
  }
}

export function umbrella(m: Form): void {
  floor(m);
  const s = m.edition ? -.13 : .08;
  m.spin([0, 0, 0], [
    [.07, .324, plum], [.57, .31, flesh, -.067], [1.08, .196, plum, -.13, -.068],
    [1.76, .18, flesh, .06, .08], [2.205, .216, flesh, .19, .15], [2.37, .31, teal, .21, .15],
  ], 9, .14, .83);
  m.sweep([[.03, .28, -.212], [-.205, 1.03, -.229], [.04, 1.73, -.051], [.175, 2.24, -.047]],
    [.08, .036, .035, .055], vein, 4);
  mushroom(m, [.21, 2.42, .14], 1.01, .32, !!m.edition);
  m.sweep([[-.1, .44, 0], [-.62, .97, -.08], [-.74, 1.35 + s, -.1], [-.7, 1.64 + s, -.11]],
    [.14, .104, .092, .162], flesh);
  mushroom(m, [-.71, 1.7 + s, -.1], .568, .83, !m.edition);
  m.sweep([[.06, .36, 0], [.44, .57, -.29], [.55, .83 - s, -.33]], [.141, .078, .12], flesh);
  mushroom(m, [.55, .91 - s, -.34], .447, 1.44, true);
  for (let i = 0; i < 4; i++) m.spray([-.11, 1.05, -.08], i * 1.71, .54, .27, .5, moss, teal, 5);
}

/** 青灯花的萼片贴着灯腹弯折。花瓣和垂珠均由上方的藤梢承重。 */
function lantern(m: Form, p: P, d: number, phase: number): void {
  const [x, y, z] = p;
  m.spin(p, [[-1.03 * d, .04 * d, vein], [-.93 * d, .209 * d, pearl], [-.73 * d, .3 * d, vein],
    [-.55 * d, .281 * d, teal], [-.35 * d, .152 * d, vein], [-.21 * d, .083 * d, moss], [0, .059 * d, teal]],
  9, .09);
  for (let k = 0; k < 5; k++) {
    const a = TAU * k / 5 + phase;
    m.grid(2, 3, "leaf", (i, j) => {
      const width = [.34, .57, .49, .06][j];
      const t = a + width * (i - 1) + .079 * j;
      const r = ([.08, .211, .334, .371][j] + (i === 1 ? .044 : 0)) * d;
      const h = [.19, .34, .46, .696][j] * d + (i === 1 ? .015 : 0);
      return { p: [x + r * Math.cos(t), y - h, z + r * Math.sin(t)],
        n: unit(Math.cos(t), .75, Math.sin(t)), shade: i === 1 ? 1.03 : .78,
        ink: [moss, blue, plum, plumLight][j] };
    });
  }
  m.spin([x, y - 1.066 * d, z], [[-.13 * d, .023 * d, pearl], [-.066 * d, .052 * d, vein],
    [.064 * d, .028 * d, teal]], 5);
}

export function glowbells(m: Form): void {
  floor(m);
  const y = m.edition ? 2.69 : 2.39;
  m.sweep([[.02, .15, .05], [.07, .77, .06], [.233, 1.39, .1], [.106, 1.96, .08],
    [-.23, y, .04], [-.65, y + .09, .07], [-.86, y - .048, -.01], [-.91, y - .22, -.065]],
  [.224, .153, .131, .107, .087, .075, .064, .055], moss, 8);
  lantern(m, [-.91, y - .22, -.065], .904, .33);
  m.sweep([[.23, 1.38, .09], [.592, 2.041, .21], [.87, 2.15, .157], [1.028, 2.01, .081],
    [1.034, 1.89, .047]], [.107, .071, .061, .052, .046], teal);
  lantern(m, [1.034, 1.89, .047], .82, .21);
  m.sweep([[.11, .71, .03], [.21, 1.15, -.33], [.044, 1.39, -.57], [-.18, 1.28, -.73]],
    [.098, .068, .056, .041], teal);
  lantern(m, [-.18, 1.28, -.73], .554, .66);
  for (let j = 0; j < 8; j++) {
    const h = .36 + .174 * j;
    m.spray([.11, h, .047], j * 2.4, .49 + .27 * Math.sin(j), .14 + .36 * Math.cos(j * 4.19),
      .612, moss, j % 2 ? teal : vein, 5);
  }
  for (let j = 0; j < 6; j++) {
    m.spray([-.27, y - .023, .08], j * 2.36, .54 + .13 * Math.sin(j), .33 + .15 * Math.cos(j),
      .652, moss, j % 3 ? teal : blueLight, 6);
  }
}
