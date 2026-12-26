import type { Animate, Tool } from "../../visual/folio/sculpt";
import { brass, ease, eye, gold, metal, mix, sides, small, tau } from "../../visual/folio/creatures/carving";
import { hoop } from "./ornaments";

const hot = 0xff5924, iron = 0x3a3450, copper = 0xbc5731;

/** 沿着钻头锥面绕两条凸棱，旋转时能看见咬进矿层的螺纹。 */
function drill(t: Tool, head: number) {
  const spin = t.joint([0, .613, .662], head);
  t.use(spin).stem([[0, .613, .639, .218], [0, .613, .83, .214], [0, .613, 1.424, .011]],
    (_, v) => mix(iron, 0xb9b6b2, v), { ...metal, seg: 12 });
  for (let i = 0; i < 2; i++) {
    t.surface(5, 26, (u, v) => {
      const a = tau * (v * 1.49 + .5 * i), edge = Math.sin(u * Math.PI);
      const r = (.195 + .082 * edge) * (1 - .93 * v);
      return [Math.cos(a) * r, .613 + Math.sin(a) * r, .772 + .644 * v + .107 * (u - .5) * (1 - v)];
    }, (u, v) => mix(brass, 0xffecaa, .13 + v * .4 + .42 * Math.sin(Math.PI * u)), metal);
  }
  t.mark("muzzle", [0, .613, 1.433]);
  return spin;
}

/** 交替支撑的三脚架。前足张开钳口，尾足向后蹬地。 */
function leg(t: Tool, s: number, pair: number) {
  const z = pair * .47 - .076;
  const hip = t.joint([.431 * s, .485, z]);
  const hinge = t.joint([.791 * s, .557, z * 1.23], hip);
  t.use(hip).stem([[.292 * s, .512, z, .156], [.636 * s, .523, z * 1.16, .107],
    [.777 * s, .561, z * 1.23, .123]], iron, { ...metal, seg: 8 });
  t.oval([.781 * s, .549, z * 1.23], [.127, .142, .128], copper, { ...small, ...metal });
  t.use(hinge).stem([[.794 * s, .581, z * 1.23, .086], [.901 * s, .39, z * 1.34, .128],
    [.934 * s, .125, z * 1.43, .068], [.965 * s, .005, z * 1.44, .038]],
    (_, v) => mix(0x895068, 0x2e273c, v), { ...metal, seg: 7 });
  t.stem([[.862 * s, .478, z * 1.28, .131], [.9 * s, .39, z * 1.35, .143],
    [.913 * s, .356, z * 1.38, .135]], (_, v) => v === .5 ? gold : brass, metal);
  return { hip, hinge, pair, s };
}

export function auger(t: Tool): Animate {
  const legs = sides.flatMap(s => [-1, 0, 1].map(i => leg(t, s, i)));
  const body = t.joint([0, .598, -.093]);
  t.use(body).oval([0, .618, -.143], [.701, .481, .739], (_, v) => mix(0x282235, iron, v),
    { seg: 14, rows: 8, sharp: .53 });
  t.oval([0, .833, -.209], [.538, .507, .578], (_, v) => mix(hot, 0xffce45, v), { glow: .54, seg: 14 });
  const panels = sides.map(s => {
    const pivot = t.joint([.524 * s, .655, -.158], body);
    t.use(pivot);
    // 甲片叠在发光内胆外，过载时向两侧抬起，露出中央热缝。
    for (let i = 0; i < 3; i++) {
      const z = .128 - i * .308, r = .402 - .033 * i;
      t.oval([s * r, .916 - .043 * i, z], [r, .486 - .033 * i, .407],
        (u, v) => mix(i === 1 ? 0x864138 : copper, 0xf5a157, v * v + .147 * Math.sin(tau * u)),
        { seg: 11, rows: 7, sharp: .62, metal: .5, rotation: [.254, 0, -.434 * s] });
      t.stem([[s * .039, 1.339 - .085 * i, z + .066, .035], [.375 * s, 1.385 - .083 * i, z + .091, .043],
        [s * (.712 - .052 * i), 1.136 - .065 * i, z + .062, .031],
        [s * (.795 - .054 * i), .893 - .048 * i, z + .054, .026]], gold, metal);
      t.oval([s * (.71 - .063 * i), 1.09 - .064 * i, z + .093], [.056, .063, .062], iron, { ...small, ...metal });
    }
    const x = s * .473;
    t.lathe([[1.12, .13, .13, x, -.373, iron], [1.34, .134, .134, x, -.437, iron],
      [1.495, .111, .111, x, -.478, 0x6b5062], [1.548, .148, .148, x, -.49, gold],
      [1.57, .126, .126, x, -.497, brass]], iron, { ...metal, seg: 9 });
    t.oval([x, 1.566, -.497], [.107, .015, .107], hot, { glow: .85, ...small });
    return pivot;
  });
  const head = t.joint([0, .62, .361], body);
  t.use(head).oval([0, .677, .527], [.54, .386, .328], iron, { sharp: .64, metal: .4, seg: 13 });
  hoop(t, [0, .613, .804], .256, .239, .044, brass);
  hoop(t, [0, .613, .818], .23, .219, .017, gold);
  for (const s of sides) {
    t.stem([[.036 * s, .932, .793, .066], [.317 * s, 1.044, .707, .092],
      [.562 * s, .902, .525, .041]], copper, metal);
    eye(t, [.303 * s, .838, .778], .122, .057, s * .39, 0xff560d);
  }
  const claws = sides.map(s => {
    const pivot = t.joint([.374 * s, .474, .629], head);
    t.use(pivot).stem([[.349 * s, .46, .556, .152], [.563 * s, .445, .807, .137],
      [.53 * s, .496, 1.052, .092], [.408 * s, .615, 1.202, .007]],
      (_, v) => mix(0x8d4938, 0xffc76f, v), { ...metal, seg: 7 });
    t.stem([[.548 * s, .475, .923, .071], [.413 * s, .509, 1.015, .007]], gold, metal);
    return pivot;
  });
  const spin = drill(t, head);
  return (p, m) => {
    const fall = ease(m.fall), load = ease(m.windup), run = m.dash, strike = m.attack;
    const open = m.attackKind === "barrage" ? load : 0;
    const bite = m.attackKind === "melee" ? load : 0;
    const flare = .24 * (m.unfurl ?? Number(m.phase === 2)) - .13 * (m.gather ?? 0);
    const step = Math.sin(2 * m.stride), pace = m.move * (1 - fall);
    const lift = .015 * Math.sin(m.time * 3.81) + .025 * pace * step ** 2 - .093 * load - .185 * fall;
    p.set(0, [0, 0, 0], [0, 0, 0], [1, 1 - .47 * fall, 1]);
    for (const { hip, hinge, s, pair } of legs) {
      const group = pair === 0 ? -s : s;
      const air = Math.max(0, group * step) * pace;
      const stride = group * Math.cos(2 * m.stride) * pace;
      p.set(hip, [0, -.39 * s * stride - .12 * pair * s * run, 0], [0, lift + .08 * air, 0]);
      p.set(hinge, [0, 0, s * (.415 * air + .348 * load + .247 * fall)]);
    }
    p.set(body, [.085 * run - .154 * m.hurt - .119 * open, .04 * step * pace, .053 * pace * step],
      [0, lift, .09 * strike - .065 * load]);
    p.set(head, [.073 * load - .081 * strike + .269 * fall, 0, 0], [0, 0, .134 * strike]);
    p.set(spin, [0, 0, 2.42 * m.time + 4 * Math.PI * load - Math.PI * strike + .38 * Math.sin(m.stride) * pace]);
    for (let i = 0; i < 2; i++) {
      const s = sides[i];
      p.set(panels[i], [.064 * Math.sin(m.time * 3.5), .083 * s * strike, -s * (flare + .49 * open + .21 * fall)]);
      p.set(claws[i], [-.153 * load, s * (.51 * bite - .184 * strike + .073 * run), .081 * s * load]);
    }
  };
}
