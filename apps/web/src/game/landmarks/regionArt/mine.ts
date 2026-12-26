import { Form, TAU, azure, bronze, glint, gold, iron, slate, timber, type P, type Paint } from "../realmForm";

const dark: Paint = [0x101120, 0x222136, 0x424255, "metal"];
const coal: Paint = [0x111324, 0x292c3e, 0x46485c, "stone"];
const rust: Paint = [0x281b2a, 0x784134, 0xae6842, "metal"];
const grain: Paint = [0x3a2032, 0x995139, 0xd49a65, "wood"];
const jasper: Paint = [0x261b45, 0x633c78, 0xc691c9, "crystal"];
const topaz: Paint = [0x582539, 0xb65d39, 0xe5b572, "crystal"];
const lamp: Paint = [0x8b3828, 0xf69738, 0xffdf83, "crystal"];

function wheel(m: Form, p: P, r: number, spokes: number): void {
  const [x, y, z] = p;
  m.arc(p, r * .9, r * .117, r * .16, 0, 0, TAU, spokes * 2, iron);
  m.arc([x, y, z - r * .164], r * .825, r * .056, r * .064, 0, 0, TAU, spokes * 2, bronze);
  for (let i = 0; i < spokes; i++) {
    const a = TAU * i / spokes + .23;
    m.strut([x, y, z], [x + r * .821 * Math.cos(a), y + r * .821 * Math.sin(a), z],
      r * .108, r * .081, i % 2 ? iron : rust, 4);
  }
  m.strut([x, y, z + r * .179], [x, y, z - r * .281], r * .283, r * .206, bronze, 6);
  m.strut([x, y, z - r * .321], [x, y, z - r * .228], r * .109, r * .102, gold, 5);
}

/** 压着晶簇的岩基，两个方向都埋入地形。 */
function foot(m: Form): void {
  m.spin([0, 0, 0], [[-.221, .454, coal], [.081, .487, slate], [.19, .461, iron],
    [.295, .396, slate]], 8, .099, .92);
  for (const sign of [-1, 1]) {
    m.spin([sign * .359, .061, -.031], [[-.22, .208, coal], [.056, .349, slate],
      [.215, .281, iron]], 6, .178, .92);
  }
}

function lantern(m: Form, x: number, y: number, z: number): void {
  m.spin([x, y, z], [[0, .128, rust], [.078, .244, bronze], [.119, .234, iron]], 6);
  m.spin([x, y, z], [[.09, .154, topaz], [.184, .184, lamp], [.396, .148, lamp], [.449, .128, topaz]], 7);
  for (let j = 0; j < 4; j++) {
    const t = j * TAU / 4 + .63, u = x + .169 * Math.cos(t), v = z + .169 * Math.sin(t);
    m.strut([u, y + .09, v], [u, y + .455, v], .024, .021, iron, 4);
  }
  m.spin([x, y, z], [[.408, .223, iron], [.488, .19, bronze], [.578, .073, rust]], 6);
}

/** 井架包含交叉支撑、错开的绞轮和绕过小滑轮的灯绳。 */
export function hoist(m: Form): void {
  foot(m);
  for (const side of [-1, 1]) {
    const x = side * .372;
    const toe: P = [x, .168, -.025];
    m.strut(toe, [-.284 + side * .23, 2.278, .041], .187, .129, timber, 4);
    m.strut([x, .16, .047], [side * .924, 2.407 + side * .121, .025], .153, .117, timber, 4);
    m.strut([x, .231, -.038], [x - .057, .571, -.028], .213, .16, iron, 4);
    m.stroke([[x - .01, .622, -.151], [side * .677, 1.417, -.091], [side * .815, 2.187, -.073]],
      [.016, 0, 0], grain);
  }
  m.block([.021, 1.014, -.042], .631, .167, .121, timber, 1.035, .058);
  m.strut([-.59, 1.032, -.203], [.931, 2.451, -.094], .117, .099, grain, 4);
  m.block([.064, 2.293, .012], 1.207, .225, .165, timber, 1.014, .16);
  m.block([.10, 2.49, .01], 1.17, .074, .174, iron, 1.019, .154);
  for (const x of [-.997, -.23, .686, 1.092]) {
    m.block([x, 2.275 + x * .131, .009], .057, .314, .18, x > 1 ? rust : iron, 1, .006);
  }
  wheel(m, [-.354, 2.187, -.236], .554, 7);
  wheel(m, [1.041, 2.494, -.22], .218, 5);
  const bottom = m.edition ? .81 : 1.159;
  m.sweep([[-.792, 1.116, -.213], [-.864, 2.312, -.232], [-.68, 2.646, -.228], [-.387, 2.748, -.229],
    [.423, 2.691, -.218], [1.07, 2.715, -.22], [1.259, 2.487, -.218], [1.259, bottom + .56, -.218]],
  [.026, .024, .026, .025, .022, .024, .029, .029], bronze, 4);
  lantern(m, 1.259, bottom, -.218);
  for (let i = 0; i < 4; i++) {
    const x = -.431 - i * .121;
    m.shard([-.27, .17, -.118], [x, .47 + .43 * m.noise(i + 10), -.48 + i * .066],
      .107, i === 2 ? glint : azure);
  }
}

/** 斜轨运矿车。斗壁按真实深度围成开口，矿渣和碎晶落在斗内。 */
export function oreWagon(m: Form): void {
  foot(m);
  const tilt = m.edition ? -.126 : .068;
  const p = (x: number, y: number, z: number): P => [x, y + tilt * x, z];
  // 短枕、铁轨和车轮的高度共用同一条斜线。
  for (const x of [-.54, 0, .54]) m.block(p(x, .196, 0), .097, .125, .538, timber, 1, tilt * .097);
  for (const s of [-1, 1]) {
    m.block([0, .31, .384 * s], 1.077, .096, .064, iron, 1, tilt * 1.077);
    const x = .53 * s;
    wheel(m, p(x, .671, -.393), .269, 5);
    m.arc(p(x, .671, .38), .241, .041, .066, 0, 0, TAU, 10, iron);
    m.strut(p(x, .671, -.435), p(x, .671, .46), .081, .072, iron);
  }
  m.block([0, .739, 0], .798, .147, .45, iron, 1, tilt * .798);
  m.block([0, .868, 0], .769, .291, .379, coal, 1.02, tilt * .769);
  for (const s of [-1, 1]) {
    for (let row = 0; row < 3; row++) {
      const y = .882 + row * .169, radius = .791 + .057 * row;
      const depth = s * (.396 + .04 * row);
      // 横板分缝，端板封住侧面。内沿比外沿暗。
      const a = p(-radius, y, depth), b = p(radius, y, depth);
      const c = p(radius + .057, y + .158, depth + s * .041);
      const d = p(-radius - .057, y + .158, depth + s * .041);
      m.panel(row === 1 ? grain : timber, [a, b, c, d], [.62, .68, .93, 1.14], [0, .31, s * .95]);
      m.stroke([a, b], [0, .014, 0], dark);
      m.panel(timber, [p(s * radius, y, -.405 - .04 * row), p(s * radius, y, .405 + .04 * row),
        p(s * (radius + .057), y + .164, .445 + .04 * row), p(s * (radius + .057), y + .164, -.445 - .04 * row)],
      [.7, .65, 1.08, .96], [s, .218, 0]);
    }
    m.block([0, 1.369, s * .503], .998, .095, .057, rust, 1.016, tilt * .998);
    m.block(p(s * .951, 1.369, 0), .064, .079, .471, iron, 1, tilt * .064);
    m.stroke([p(-.956, 1.466, .494 * s), p(.966, 1.466, .494 * s)], [0, 0, .022], bronze);
    for (const end of [-1, 1]) {
      const x = .671 * end;
      m.strut(p(x, .81, s * .426), p(x * 1.147, 1.467, s * .544), .09, .093, iron, 4);
      if (s < 0) for (const t of [0, 1]) {
        const side = x * (1 + .123 * t);
        m.strut(p(side, .93 + .423 * t, -.471 - .071 * t), p(side, .93 + .423 * t, -.523 - .071 * t),
          .043, .039, bronze, 5);
      }
    }
  }
  for (let j = 0; j < 11; j++) {
    const a = j * 2.4 + .23;
    const base = p(.636 * Math.cos(a), 1.157, .29 * Math.sin(a));
    const h = .161 + .137 * m.noise(14 + j);
    m.spin(base, [[-.087, .183, coal], [.033, .253, iron], [h, .083, slate]], 5, .183, .91, a);
  }
  for (let j = 0; j < 7; j++) {
    const t = j * 2.401 + m.edition;
    const x = .497 * Math.cos(t), z = .19 * Math.sin(t);
    const alt = m.edition ? jasper : topaz;
    const pigment = j === 2 ? glint : j % 3 ? azure : alt;
    m.shard(p(x * .88, 1.13, z), p(x * 1.42 - .143, 1.73 + m.noise(9 + j) * .59, z * 1.5),
      .102 + m.noise(j) * .104, pigment);
  }
  for (const side of [-1, 1]) {
    m.shard([side * .331, .015, -.21], [side * .791, .373, -.52], .108, side === 1 ? azure : topaz);
  }
}
