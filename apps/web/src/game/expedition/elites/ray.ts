import type { Animate, Tool } from "../../visual/folio/sculpt";
import { ease, eye, gold, jewel, lid, metal, mix, prism, sides, small, tau } from "../../visual/folio/creatures/carving";
import { seed } from "./ornaments";

const deep = 0x241e51, iris = 0x7941b4, lagoon = 0x54c8d9, pearl = 0xffe5ba;

/** 扁平鳐翼从背脊向两端弯掠，前缘肥厚，后缘收成弧。星纹沿同一曲面折到翼背。 */
function fin(t: Tool, s: number, body: number) {
  const joint = t.joint([.254 * s, .879, -.056], body);
  const surface = (u: number, v: number) => {
    const a = tau * u;
    const chord = .68 * (1 - v ** 1.6) * (1 - .55 * v);
    const z = Math.sin(a) * chord - .21 * v * v - .166 * Math.sin(v * Math.PI);
    const y = .884 + .236 * v + .124 * Math.sin(tau * v) + .263 * (1 - v) * Math.cos(a)
      + .155 * z + .16 * z * z;
    return [s * (.136 + 1.481 * v), y, z] as const;
  };
  t.use(joint).surface(26, 16, surface, (u, v) => {
    const a = tau * u;
    if (Math.cos(a) < -.43) return mix(0xad88da, deep, v);
    const mark = Math.hypot((v - .546) * 5, (Math.sin(a) - .08) * 1.6);
    if (mark < .76) return mark < .254 ? pearl : mark < .546 ? deep : lagoon;
    if (v > .918 || Math.abs(Math.sin(a)) > .92) return mix(lagoon, 0xb693f9, v);
    return mix(iris, deep, .251 + .566 * v + .178 * Math.sin(12 * v + 2 * a));
  }, { sharp: .19, glow: .117 });
  for (let i = 0; i < 4; i++) {
    t.oval(surface(4 / 26, (3 + 2 * i) / 16), [.034, .033, .041], i === 2 ? pearl : 0x8af3fa, { ...small, glow: .69 });
  }
  return joint;
}

function tail(t: Tool, parent: number) {
  const joints: number[] = [];
  const points = [[.814, -.414], [.719, -.899], [.845, -1.259], [1.096, -1.417], [1.543, -1.329], [1.868, -1.03]];
  for (let i = 0; i < points.length - 1; i++) {
    const [y, z] = points[i], [y2, z2] = points[i + 1];
    const r = [.184, .121, .078, .062, .049][i];
    const n = t.joint([0, y, z], joints[i - 1] ?? parent);
    joints.push(n);
    t.use(n).stem([[0, y, z, r], [0, (y + y2) / 2, (z + z2) / 2, r * .86], [0, y2, z2, r * .69]],
      (_, v) => mix(iris, deep, v), { seg: 9 });
    t.oval([0, y2, z2], [r * .762, r * .788, r * .761], i < 2 ? lagoon : gold,
      { ...small, ...metal, glow: .16 });
  }
  seed(t, [0, 1.938, -1.012], .175, 0x7c4ee7, 0xffdb94);
  for (const s of sides) {
    prism(t, [.033 * s, 1.847, -1.147], [.316 * s, .295, .251], .069, [deep, iris, pearl]);
  }
  return joints;
}

export function ray(t: Tool): Animate {
  const body = t.joint([0, .867, 0]);
  t.use(body).oval([0, .875, .013], [.512, .356, .879], (_, v) => mix(0x9c7ad4, deep, v),
    { seg: 16, rows: 10, rotation: [-.058, 0, 0] });
  t.oval([0, .796, .384], [.558, .265, .537], (_, v) => mix(0xf0acf1, deep, v), { seg: 14, rows: 8 });
  const fins = sides.map(s => fin(t, s, body));
  const segments = tail(t, body);
  const head = t.joint([0, .925, .439], body);
  t.use(head).oval([0, .963, .573], [.529, .224, .354], (_, v) => mix(0x34214f, iris, v),
    { seg: 14, rows: 7 });
  t.stem([[-.323, .783, .742, .014], [-.164, .747, .872, .033], [0, .721, .908, .03],
    [.164, .747, .872, .033], [.323, .783, .742, .014]], lagoon, { seg: 6, glow: .41 });
  for (let j = 0; j < 4; j++) {
    const z = .351 - .197 * j;
    prism(t, [0, 1.126, z], [.009, .401 - .042 * j, -.216], .115 - .015 * j, [deep, lagoon, pearl]);
  }
  const eyes = t.joint([0, 1.041, .844], head);
  t.use(eyes);
  for (const s of sides) {
    t.oval([.273 * s, 1.007, .847], [.129, .102, .058], deep, { rotation: [-.126, .423 * s, .275 * s] });
    eye(t, [.265 * s, 1.018, .904], .079, .067, .284 * s, 0x32f4fe);
  }
  const disc = t.joint([0, 1.099, .756], head);
  t.use(disc);
  jewel(t, [0, 1.13, .838], .134, .197, .095, gold, 4);
  jewel(t, [0, 1.133, .908], .061, .093, .043, 0x71e7ff, 0, { glow: .68 });
  t.mark("muzzle", [0, 1.122, .969]);
  const horns = sides.map(s => {
    const n = t.joint([.393 * s, .869, .658], head);
    t.use(n).stem([[.392 * s, .851, .601, .139], [.552 * s, .791, .781, .145],
      [.617 * s, .777, 1.029, .112], [.534 * s, .821, 1.224, .068], [.416 * s, .951, 1.326, .006]],
      (_, v) => mix(deep, lagoon, v * v), { seg: 9 });
    t.stem([[.598 * s, .781, .929, .139], [.617 * s, .777, 1.015, .119]], gold, metal);
    return n;
  });
  return (p, m) => {
    const load = ease(m.windup), strike = m.attack, fall = ease(m.fall);
    const tide = m.attackKind === "aoe" ? load : 0;
    const dive = m.attackKind === "rush" || !m.attackKind ? load : 0;
    const beat = Math.sin(m.time * 4.27), yaw = .119 * Math.sin(m.time * 2.47);
    const tilt = Math.sin(m.steer) * m.move, lit = m.unfurl ?? Number(m.phase === 2);
    p.set(0, [0, 0, 0], [0, (.098 * beat + .079 + .206 * load) * (1 - fall), 0], [1, 1 - .77 * fall, 1]);
    p.set(body, [-.139 + .079 * beat + .258 * m.dash + .176 * tide - .224 * dive, yaw * (1 - load),
      -.274 * tilt + .149 * m.hurt], [0, 0, -.137 * load + .104 * strike]);
    p.set(head, [.078 * beat + .176 * dive - .122 * m.hurt, -yaw * .71, .179 * tilt]);
    p.set(eyes, [0, 0, 0], [0, 0, 0], [1, lid(m.time, m.hurt, fall), 1]);
    p.set(disc, [-.196, 0, .244 * beat], [0, 0, 0], [1 + .41 * load, 1 + .52 * load, 1]);
    for (let i = 0; i < 2; i++) {
      const s = sides[i];
      p.set(fins[i], [.114 * dive, s * (.626 * m.dash + .212 * dive),
        s * (.257 * beat + .319 * load - .215 * strike + .115 * lit)]);
      p.set(horns[i], [-.324 * load + .341 * strike, s * (.178 * beat - .294 * load + .291 * strike), 0]);
    }
    for (let i = 0; i < segments.length; i++) {
      const wave = .094 * Math.sin(m.time * 4.59 - .714 * i);
      p.set(segments[i], [wave + .078 * tide + .038 * lit - .085 * strike - .067 * (m.gather ?? 0), wave - .119 * tilt, -.72 * wave]);
    }
  };
}
