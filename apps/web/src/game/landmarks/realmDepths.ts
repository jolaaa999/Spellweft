import { Form, TAU, bronze, iron, type Paint, type P, unit } from "./realmForm";

const basalt: Paint = [0x0f1025, 0x342942, 0x6c5a82, "stone"];
const shadow: Paint = [0x0b0a1d, 0x1e152f, 0x423151, "stone"];
const obsidian: Paint = [0x080b1a, 0x241936, 0x504882, "crystal"];
const bone: Paint = [0x35253e, 0x836372, 0xc6a78c, "stone"];
const ash: Paint = [0x2f203a, 0x655269, 0x917381, "stone"];
const seal: Paint = [0x20132e, 0x563344, 0x956049, "metal"];
const coral: Paint = [0x481435, 0x992649, 0xc65163, "crystal"];
const rift: Paint = [0x952144, 0xe44b67, 0xffb786, "crystal"];
const violet: Paint = [0x382351, 0x703d7c, 0xb680b6, "crystal"];

function dais(m: Form): void {
  m.spin([0, 0, 0], [[-.224, .466, shadow], [.096, .48, basalt], [.187, .42, obsidian],
    [.257, .39, basalt], [.341, .37, shadow]], 8, .14, .92, .39);
  for (let j = 0; j < 5; j++) {
    const t = TAU * j / 5 + .21;
    const x = Math.cos(t), z = Math.sin(t);
    m.shard([.17 * x, .05, .17 * z], [.688 * x, .37 + m.noise(j) * .22, .668 * z],
      .141, j % 2 ? shadow : basalt, 4);
  }
}

/** 破裂的黑曜石壳包住红色内层。沿真实开口做出切面和发光细边。 */
function heart(m: Form, p: P): void {
  m.spin(p, [[-.603, .232, coral], [-.32, .503, coral], [.063, .572, rift],
    [.328, .481, coral], [.546, .249, rift], [.611, .113, coral]], 11, .06);
  const turns = [-.01, -.33, -.19, -.36, .18, .12, .401, .13, -.26];
  const gaps = [.03, .14, .26, .17, .112, .15, .084, .31, .04];
  const dims = (j: number, u: number, reach: number) => {
    const a = turns[j] + gaps[j] + u * (TAU - 2 * gaps[j]);
    const b = (j / 8 - .5) * Math.PI;
    const n = unit(Math.cos(b) * Math.sin(a), Math.sin(b), -Math.cos(b) * Math.cos(a));
    const r = reach * (.989 + .046 * Math.cos(b) * Math.sin(5 * a + 3.3 * b));
    const point: P = [p[0] + n[0] * r, p[1] + n[1] * r * 1.12, p[2] + n[2] * r];
    return { point, n };
  };
  m.grid(16, 8, "crystal", (i, j) => {
    const { point, n } = dims(j, i / 16, .677);
    return { p: point, n, shade: .81 + .26 * m.noise(i * 13 + j), ink: j % 3 ? obsidian : basalt };
  });
  for (const side of [0, 1]) {
    m.grid(2, 8, "crystal", (i, j) => {
      const { point, n } = dims(j, side, [.49, .624, .677][i]);
      return { p: point, n, shade: 1.01, ink: [coral, rift, violet][i] };
    });
  }
}

/** 远看是从裂口剥落的暗月。只保留斑驳的断轨和细铜刻线，缺口间露出悬石。 */
export function eclipse(m: Form): void {
  dais(m);
  const hub: P = [.016, 1.802, .028];
  m.spin([0, .266, 0], [[0, .393, basalt], [.209, .307, shadow], [.304, .321, obsidian],
    [.41, .239, basalt], [.74, .186, shadow], [.91, .327, basalt]], 7, .104);
  for (const s of [-1, 1]) {
    m.sweep([[.14 * s, .422, -.022], [.588 * s, .73, -.128], [.827 * s, 1.08, -.105],
      [.961 * s, 1.491, -.075], [.973 * s, 1.88, -.051]],
    [.183, .157, .132, .083, .013], basalt, 6);
    m.shard([.557 * s, .721, -.13], [.886 * s, 1.262, -.194], .065, coral, 4);
  }
  heart(m, hub);
  const tilt = .819 + .088 * m.edition;
  for (const [a, span, count] of [[-.49, 1.023, 5], [.726, 1.83, 11], [2.61, 1.348, 7], [4.53, .535, 3]]) {
    m.arc(hub, 1.084, .084, .107, tilt, a, span, count, seal);
    m.arc(hub, 1.149, .019, .124, tilt, a + .014, span * .94, count, bronze);
  }
  const mark = (a: number, r: number, h: number): P => [
    hub[0] + Math.cos(a) * r, hub[1] + Math.sin(a) * r * Math.cos(tilt) + h * Math.sin(tilt),
    hub[2] + Math.sin(a) * r * Math.sin(tilt) - h * Math.cos(tilt),
  ];
  for (const a of [-.341, .134, .883, 1.312, 1.73, 2.126, 3.046, 3.675, 4.681]) {
    m.panel(bronze, [mark(a, .96, .127), mark(a - .046, 1.078, .127),
      mark(a, 1.142, .127), mark(a + .037, 1.078, .127)], [.63, .83, 1.07, .91], [0, .85, -.526]);
  }
  for (const a of [.63, 2.563, 4.163, 4.398, 5.406]) {
    m.shard(mark(a, .981, .041), mark(a + .157, 1.343, .176), .121, a > 3 ? obsidian : violet);
  }
  const crown = m.edition ? .624 : -.68;
  m.arc(hub, .928, .046, .046, -.07, .583, 2.442, 12, basalt);
  m.shard([crown * .81, 2.464, -.073], [crown * 1.28, 3.091, -.066], .114, obsidian);
  m.shard([crown * .82, 2.468, -.119], [crown * 1.174, 2.858, -.177], .073, coral, 4);
}

/** 化石化的肋骨从岩心斜着探出，侧面留骨节冷色阴面，前方残留一块风化的骨面。 */
export function ribCage(m: Form): void {
  dais(m);
  m.spin([0, 0, .067], [
    [.271, .317, obsidian], [.603, .361, basalt], [1.392, .49, basalt, .079],
    [1.816, .451, shadow, .119], [1.967, .372, basalt, .137], [2.373, .266, obsidian, .21],
    [2.843, .046, basalt, .381],
  ], 7, .183, .73, .26);
  for (const side of [-1, 1]) {
    for (let j = 0; j < 3; j++) {
      const x = side * (.793 + .104 * j), z = .354 * j - .416, y = .5 + .084 * j;
      const broken = (side < 0 && j === m.edition) || (side > 0 && j === 0 && m.edition === 1);
      const arc: P[] = [[.176 * side, y, z * .61], [x * .716, y + .187, z], [x, y + .462, z + .018],
        [x * 1.104, y + .904, z + .048], [x, y + 1.317 + .16 * j, z + .078],
        [x * .743, y + 1.538 + .168 * j, z + .117]];
      const width = [.176, .147, .128, .147, .109, .019];
      const ink = j === 1 ? ash : bone;
      m.sweep(broken ? arc.slice(0, 4) : arc, width, ink, 7);
      m.strut(arc[1], [arc[1][0] * 1.106, y + .257, z], .158, .144, seal, 5);
      if (broken) m.shard(arc[3], [x * 1.19, y + 1.087, z + .11], .082, bone, 4);
    }
  }
  const jaw: P = [.038, 1.207, -.312];
  m.spin(jaw, [[-.373, .112, ash], [-.251, .184, bone], [-.066, .32, bone], [.119, .376, ash],
    [.291, .343, bone], [.379, .176, bone]], 8, .085, .794);
  for (const sign of [-1, 1]) {
    const x = jaw[0] + sign * .156;
    m.shard([x - .037 * sign, 1.102, -.569], [x + .071 * sign, 1.321, -.554], .09, iron, 4);
    m.shard([x, 1.161, -.636], [x + .041 * sign, 1.25, -.62], .024, coral, 4);
    m.shard([x, 1.106, -.46], [x - .039 * sign, .742, -.57], .077, bone, 4);
    m.sweep([[x, 1.427, -.394], [x + sign * .221, 1.568, -.341], [x + .319 * sign, 1.799, -.257],
      [x + sign * .276, 1.988, -.224]], [.127, .109, .068, .014], bone, 6);
  }
  m.shard([.122, 1.632, -.249], [.258, 2.429, -.293], .159, seal, 4);
  m.shard([.113, 1.799, -.39], [.222, 2.256, -.413], .084, rift, 4);
  m.shard([.314, .129, -.073], [.569, .674, -.399], .117, violet, 4);
}
