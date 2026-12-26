import type { Animate, Tool, V } from "../sculpt";
import { ease, eye, fold, metal, mix, sides } from "./carving";

const shell = 0x473646, rust = 0xc34e2b, ember = 0xff9736;

/** Each wing case has a convex field, a recurved edge and a hot vein keyed to that surface. */
function wing(t: Tool, s: number) {
  const panel = (u: number, v: number): V => {
    const a = 1.46 * u, arch = Math.sin(v * Math.PI) ** .66;
    const scallop = .035 * Math.cos(3 * Math.PI * v) * u * u;
    const x = .012 + .496 * (.077 + .923 * arch) * Math.sin(a);
    const y = .393 + .069 * arch + (.133 + .305 * arch) * Math.cos(a) + scallop;
    return [s * x, y, -.705 + 1.083 * v + .141 * arch * (1 - u) - .085 * u * u];
  };
  t.surface(10, 12, panel, (u, v) => {
    const shade = .5 + .45 * Math.sin(v * 4 * Math.PI + u * 3);
    if (u === 0 || u === 1 || v === 0) return shell;
    const clay = mix(0xae3623, 0xe96630, shade);
    return mix(clay, 0xffba50, .23 * (1 - u));
  }, { sharp: .48, metal: .2 });
  t.surface(2, 12, (u, v) => {
    const [x, y, z] = panel(1, v);
    return [x + s * .021 * Math.sin(Math.PI * u), y - .09 * u, z + .012 * u];
  }, (_, v) => mix(0x271f35, 0x74536a, v), { sharp: .63 });
  t.surface(2, 14, (u, v) => {
    const cut = .707 + .076 * Math.sin(6 * v + 1.1) + .059 * Math.cos(23 * v);
    const [x, y, z] = panel(cut + .041 * (2 * u - 1), .09 + .87 * v);
    return [x + .008 * s, y + .007, z];
  }, u => u === .5 ? 0xffea74 : 0xf8791d, { glow: .42 });
  for (const k of [.235, .645]) {
    t.surface(1, 4, (u, v) => {
      const [x, y, z] = panel(.72 - .38 * v, k + .106 * v + .023 * Math.sin(v * 9) + .034 * u * (1 - v));
      return [x + s * .006, y + .009, z];
    }, ember, { glow: .33 });
  }
}

function legs(t: Tool) {
  const limbs = [];
  for (let pair = -1; pair <= 1; pair++) {
    for (const s of sides) {
      const z = .273 * pair - .041, d = .144 * pair;
      const x = .496 - .064 * Math.abs(pair);
      const hip = t.joint([s * .205, .357, z], 0);
      const knee = t.joint([s * x, .349, z + d], hip);
      t.use(hip).stem([[.19 * s, .361, z, .079], [.342 * s, .401, z + d * .35, .094],
        [(x - .047) * s, .371, z + d * .83, .072], [s * x, .347, z + d, .087]],
        (_, v) => mix(0x34283d, 0x70526a, v), { seg: 7, sharp: .69 });
      const end = (x + .148) * s;
      t.use(knee).stem([[s * x, .379, z + d, .065], [s * (x + .055), .312, z + 1.18 * d, .089],
        [s * (x + .09), .254, z + 1.31 * d, .069], [s * (x + .122), .167, z + 1.43 * d, .078]],
        (_, v) => v < .45 ? 0x46354a : v < .84 ? 0x735161 : 0x2a2333, { seg: 7, sharp: .7 });
      t.stem([[(x + .113) * s, .198, z + d * 1.43, .05], [(x + .143) * s, .144, z + d * 1.54, .061],
        [(x + .17) * s, .066, z + d * 1.66, .029], [end, .004, z + d * 1.74, .005]],
        (_, v) => mix(rust, 0x641e2d, v), { seg: 6, sharp: .67 });
      limbs.push({ hip, knee, s, pair });
    }
  }
  return limbs;
}

export function chaser(t: Tool): Animate {
  const limbs = legs(t);
  const back = t.joint([0, .337, -.04], 0);
  t.use(back).lathe([[.167, .16, .291, 0, -.074], [.231, .32, .473, 0, -.061],
    [.344, .437, .605, 0, -.098], [.481, .452, .587, 0, -.09], [.632, .36, .438, 0, -.104],
    [.771, .248, .266, 0, -.089], [.833, .084, .087, 0, 0]], 0x3d2c3c, { seg: 13, sharp: .46 });
  // Three overlapping dorsal scutes close the silhouette below the split carapace.
  for (let i = 0; i < 3; i++) {
    const w = .184 - .04 * i, z = -.554 - .066 * i;
    t.lathe([[.214 + .023 * i, .47 * w, .031, 0, z - .026, 0x342232],
      [.31, w, .081, 0, z, 0x614053], [.391, w, .087, 0, z + .021, 0x8f5660],
      [.413, .82 * w, .071, 0, z + .04, 0x392c48]], shell, { seg: 8, sharp: .64 });
  }
  const wings = sides.map(s => {
    const n = t.joint([s * .056, .709, .185], back);
    t.use(n);
    wing(t, s);
    return n;
  });
  const mask = t.joint([0, .445, .274], back);
  t.use(mask).lathe([[.237, .074, .082, 0, .428, 0x331e33], [.306, .215, .146, 0, .448, 0x503745],
    [.418, .281, .207, 0, .446, 0x302032], [.543, .305, .222, 0, .411, 0x493953],
    [.641, .184, .194, 0, .367, 0x796179], [.746, .04, .042, 0, .308, 0x332536]],
    shell, { seg: 11, sharp: .73 });
  for (const s of sides) {
    fold(t, [[.007 * s, .43, .671, .01, 0, 0], [.123 * s, .559, .651, 0, .057, -.012],
      [.246 * s, .603, .526, 0, .071, -.032], [.321 * s, .696, .398, 0, .028, -.021],
      [.334 * s, .758, .332, 0, .003, 0]], [0, .007, .053],
      u => u === .5 ? 0xa17061 : 0x412e46, metal);
    eye(t, [s * .138, .46, .632], .097, .041, s * .48, 0xff7605, -.19);
    t.stem([[.063 * s, .353, .618, .012], [.135 * s, .34, .615, .032], [.243 * s, .426, .541, .017]],
      0x87513e, { seg: 5 });
  }
  fold(t, [[0, .384, .685, .008, 0, 0], [0, .514, .668, .057, 0, 0], [0, .656, .527, .129, 0, -.043],
    [0, .74, .304, .006, 0, 0]], [0, .041, .035], u => u === .5 ? 0xa97763 : 0x453248, metal);
  const fangs = sides.map(s => {
    const n = t.joint([.176 * s, .36, .536], mask);
    t.use(n).stem([[.177 * s, .363, .526, .066], [.218 * s, .323, .641, .086],
      [.215 * s, .274, .731, .068], [.154 * s, .217, .807, .043], [.06 * s, .184, .863, .005]],
      (_, v) => v < .22 ? 0x763536 : mix(0xf17c36, 0x9d362b, v), { seg: 8, sharp: .71, metal: .21 });
    t.stem([[.208 * s, .282, .721, .031], [.119 * s, .298, .729, .003]], ember, { seg: 5 });
    return n;
  });

  return (p, m) => {
    const fall = ease(m.fall), drive = Math.max(m.attack, m.dash);
    const pace = m.move * (1 - fall), pull = m.windup;
    const step = Math.sin(2 * m.stride), sweep = Math.cos(2 * m.stride);
    const lift = .012 * Math.sin(m.time * 4.38) + .019 * pace * step ** 2 - .085 * pull
      + .021 * m.hurt - .053 * drive - .15 * fall;
    p.set(0, [0, 0, 0], [0, 0, 0], [1 + .12 * fall, 1 - .42 * fall, 1]);
    for (const { hip, knee, s, pair } of limbs) {
      // Left front, left rear and right middle are always the same supporting tripod.
      const group = pair === 0 ? -s : s;
      const air = Math.max(0, -group * step) * pace;
      const up = .109 * air + .058 * m.hurt;
      const down = .345 + lift - up;
      const unfold = Math.acos(Math.min(1, down / .37546)) - .40525;
      const stride = group * sweep * (pair === 0 ? .456 : .525) * pace;
      p.set(hip, [0, -s * stride * Math.cos(m.steer) + .48 * pair * stride * Math.sin(m.steer)
        + s * pair * (.16 * pull - .22 * drive), 0], [0, lift, 0]);
      p.set(knee, [0, 0, s * unfold]);
    }
    p.set(back, [.091 * drive - .11 * m.hurt, .034 * sweep * pace, .052 * step * pace],
      [0, lift, -.072 * pull + .08 * drive - .053 * m.hurt]);
    for (let i = 0; i < 2; i++) {
      const flare = .03 * (1 + Math.sin(m.time * 3.4)) + .21 * pull + .23 * m.hurt + .32 * fall;
      p.set(wings[i], [.08 * pull, -sides[i] * flare, sides[i] * flare * .54]);
    }
    p.set(mask, [-.12 + .194 * pull - .27 * drive - .32 * m.hurt + .53 * fall, 0, 0], [0, 0, .095 * drive]);
    for (let i = 0; i < 2; i++) {
      p.set(fangs[i], [.061 * Math.sin(8 * m.time + i), sides[i] * (.52 * pull - .15 * drive + .32 * fall), 0]);
    }
  };
}
