import type { Animate, Tool, V } from "../sculpt";
import { bone, ease, lid, mix, sides, small, tau } from "./carving";

// The broad base is a single folded skirt of jelly, with five unequal contact lobes.
const rind: readonly (readonly [height: number, radius: number])[] = [
  [.002, 0], [.006, .278], [.041, .403], [.105, .455], [.188, .464], [.298, .459],
  [.419, .428], [.535, .359], [.614, .28], [.675, .176], [.706, .077], [.714, 0],
];
function gel(a: number, row: number, raised = 0): V {
  const n = Math.min(rind.length - 2, Math.floor(row)), f = row - n;
  const rr = rind[n][1] * (1 - f) + rind[n + 1][1] * f;
  const y = rind[n][0] * (1 - f) + rind[n + 1][0] * f;
  const r = rr * (1 + (.059 * Math.cos(a * 5 + .41) + .028 * Math.sin(3 * a)) * (1 - ease(row / 6))) + raised;
  return [Math.sin(a) * r, y, Math.cos(a) * r * .969 - .042 * (y / .717) ** 3];
}

function sprig(t: Tool, s: number) {
  const base: V = [-.008, .665, -.03];
  const rise = s < 0 ? .24 : .33;
  // Scalloped oak lobes taper around a real, arched central vein.
  const leaf = (v: number): V => [base[0] + .378 * s * v,
    base[1] + rise * v + .064 * Math.sin(v * Math.PI), base[2] - (.184 - .055 * s) * v * v];
  t.surface(6, 14, (u, v) => {
    const [x, y, z] = leaf(v), w = 2 * u - 1;
    const span = .151 * (.025 + Math.sin(Math.PI * v) ** .61) * (1 - .235 * Math.cos(7 * Math.PI * v));
    return [x + span * w * .32, y - span * (.47 * w * s + .29 * Math.abs(w)), z + span * w];
  }, (u, v) => mix(u > .5 ? 0x39843b : 0x5b9f33, 0xe2f459, .64 * v + .2 * (1 - Math.abs(2 * u - 1))));
  t.stem([0, .28, .59, .88].map(k => [...leaf(k), .014 - .01 * k] as const), 0xc8df43, { seg: 5 });
}

export function slime(t: Tool): Animate {
  const belly = t.joint([0, 0, 0], 0);
  t.use(belly);
  t.surface(26, 11, (u, v) => gel(tau * u, 11 * v), (u, v) => {
    const green = mix(0x78d23a, 0x22b278, .26 + .26 * Math.sin(tau * (u + v)) + .18 * (1 - Math.cos(tau * u)));
    if (v < .33) return mix(0xeff15c, green, ease((v - .08) / .26));
    return mix(green, 0x19784c, .36 * ease((v - .67) * 3));
  }, { sharp: .085, glow: .068 });
  for (let i = 0; i < 16; i++) {
    const a = tau * (i + .53) / 16, b = 3.4 + .72 * Math.sin(3.24 * i) + .64 * Math.cos(1.91 * i);
    const size = .55 + .45 * Math.cos(i * 2.34) ** 2;
    t.surface(7, 1, (u, v) => gel(a + .084 * size * v * Math.cos(tau * u),
      b + .45 * size * v * Math.sin(tau * u), .008), 0xe7f455, { glow: .15 });
  }
  t.oval([-.185, .597, .214], [.074, .032, .021], 0xf5ffa5,
    { ...small, rotation: [-.72, -.44, .51], glow: .29 });
  const arms = sides.map(s => {
    const n = t.joint([.366 * s, .22, .074], belly);
    t.use(n).lathe([[.046, .033, .045, .496 * s, .172], [.082, .105, .101, .49 * s, .154],
      [.146, .119, .124, .463 * s, .13], [.233, .094, .094, .402 * s, .095],
      [.275, .054, .057, .377 * s, .073]], (_, v) => mix(0xb5dd4a, 0x45bb5d, v), { seg: 10, sharp: .12 });
    return n;
  });

  const eyes = sides.map(s => {
    const c: V = [.173 * s, .482, .325];
    const n = t.joint(c, belly);
    const rotation: V = [-.5, s * .4, s * .07];
    t.use(n).oval(c, [.078, .101, .043], (_, v) => mix(0x204f40, 0x131528, ease(2 * v)),
      { seg: 11, rows: 7, rotation, sharp: .025 });
    t.oval([.176 * s - .01, .521, .347], [.026, .031, .019], 0xfff8c8, { ...small, rotation, glow: .52 });
    t.oval([.203 * s, .461, .373], [.01, .011, .009], 0xb2f16c, { seg: 5, rows: 3, glow: .31 });
    return n;
  });
  const mouth = t.joint([0, .342, .439], belly);
  t.use(mouth).surface(12, 4, (u, v) => {
    const a = 2 * u - 1;
    return [.132 * a, .344 + .027 * a * a - .084 * v * (1 - a * a), .454 - .025 * a * a - .015 * (1 - v)];
  }, (_, v) => v > .5 ? 0xd45748 : 0x461e31, { sharp: .1 });
  t.use(belly);
  for (const s of sides) {
    t.lathe([[.294, .004, .005, .069 * s, .457], [.323, .02, .016, .081 * s, .448],
      [.356, .032, .024, .084 * s, .432]], bone, { seg: 6 });
  }
  const stem = t.joint([0, .671, -.031], belly);
  t.use(stem);
  for (const s of sides) sprig(t, s);
  t.oval([.02, .722, .045], [.088, .079, .08],
    (_, v) => mix(0xd6471d, 0xffcd31, v), { seg: 10, rows: 6, sharp: .09 });
  t.oval([.009, .767, .105], [.022, .018, .012], 0xfff1a3, { ...small, glow: .28 });

  return (p, m) => {
    const alive = 1 - ease(m.fall);
    const takeoff = Math.sin(m.stride - .48);
    const jump = Math.max(0, takeoff) * m.move * alive;
    const land = Math.max(0, -takeoff) * m.move * alive;
    const tucker = Math.max(m.windup, land * .62);
    const bite = Math.max(m.attack, m.dash);
    const stretch = 1 + .039 * Math.sin(m.time * 4.1) + .15 * jump - .294 * tucker
      + .13 * m.attack - .15 * m.dash - .2 * m.hurt;
    const height = stretch * (.116 + .884 * alive);
    const width = (1 / Math.sqrt(stretch) + .35 * (1 - alive)) * (1 - .11 * m.dash);
    const hop = (.126 * jump + .074 * bite + .068 * m.hurt) * alive;
    p.set(0, [0, 0, 0], [0, hop, 0]);
    p.set(belly, [.115 * bite - .136 * m.hurt, 0, .047 * Math.sin(m.stride) * m.move],
      [0, .021 * (bite + m.hurt), .062 * (bite - tucker)], [width, height, width + .32 * m.dash]);
    for (let i = 0; i < 2; i++) {
      p.set(arms[i], [-.29 * jump, 0, sides[i] * (.21 * jump + .13 * tucker + .28 * m.hurt)]);
    }
    const open = lid(m.time, m.hurt, m.fall);
    for (let i = 0; i < 2; i++) {
      p.set(eyes[i], [0, 0, sides[i] * .6 * tucker], [0, 0, 0], [1, open * (1 - .25 * tucker), 1]);
    }
    p.set(mouth, [0, 0, 0], [0, 0, .008 * bite], [1 + .22 * bite, .42 + 1.06 * bite + .18 * jump, 1]);
    p.set(stem, [-.21 * jump + .27 * tucker - .61 * bite + .31 * m.hurt,
      .125 * Math.sin(m.time * 2.6), .058 * Math.sin(m.time * 5.24) + .13 * m.move * Math.cos(m.stride)]);
  };
}
