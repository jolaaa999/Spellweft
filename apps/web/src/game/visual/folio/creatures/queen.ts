import type { Animate, Tool, V } from "../sculpt";
import { cap } from "./cap";
import { brass, ease, eye, gold, jewel, lid, metal, mix, sides, small, tau } from "./carving";

const rose = 0xff62c3, lilac = 0xe4a3f3, silk = 0xffdacd;
const heart = 0x452252, amethyst = 0x8441bb;

/** Cupped petals with fluted centre, an outward turn at the hem and one side curled under. */
function petal(t: Tool, angle: number, width: number, top: number, length: number,
  root: number, end: number, arc: number, twist: number, base: number, tip: number, offset = 0) {
  t.surface(6, 7, (u, v) => {
    const k = Math.sin(v * Math.PI), s = u * 2 - 1;
    const a = angle + s * width * (.024 + .976 * k ** .67) + twist * v;
    const r = root + v * (end - root) + k * (arc + .038 * (1 - Math.abs(s)) - .018 * s * s);
    return [r * Math.sin(a), top - length * v + k * (.021 * s + .037 * s * s), offset + r * Math.cos(a)];
  }, (u, v) => {
    const edge = Math.abs(2 * u - 1);
    const dye = mix(base, tip, .087 + .33 * (1 - edge) + .54 * v * v);
    return v === 1 ? mix(dye, silk, .41) : mix(dye, heart, edge * .211);
  }, { sharp: .208 });
}

function gown(t: Tool, upper: boolean) {
  const n = upper ? 7 : 8;
  for (let i = 0; i < n; i++) {
    const a = tau * (i + (upper ? .07 : .49)) / n;
    const wave = Math.sin(2.44 * i + .53);
    if (upper) {
      petal(t, a, .518, .806, .491 + .066 * wave, .122, .572 + .041 * wave,
        .059, -.159, 0x612884, 0xf5a9fa);
    } else {
      petal(t, a, .471, .667, .553 + .067 * wave, .208, .219 + .077 * wave,
        .151, .244, 0x3e236a, 0xb46ee6);
    }
  }
}

function locks(t: Tool) {
  // Pearl-white bangs leave a V-shaped opening above the eyes.
  for (const s of sides) {
    petal(t, .269 * s, .455, 1.617, .256, .253, .391, .073, .431 * s, 0xba78be, silk, .047);
    petal(t, .957 * s, .481, 1.563, .291, .264, .467, .114, .33 * s, 0x9764bf, lilac, .051);
    petal(t, 1.511 * s, .53, 1.505, .403, .273, .416, .079, .325 * s, 0x8f5cad, silk, .019);
  }
  for (let i = -2; i < 3; i++) {
    petal(t, Math.PI + i * .512, .357, 1.556, .416 - .019 * i * i, .286, .338, .11,
      .146, 0x784198, lilac, .038);
  }
}

function diadem(t: Tool) {
  const x = .13, y = 1.944, z = -.122;
  // A hollow crown with a contrasting lining, five spires and sockets for the small jewels.
  t.lathe([[y - .033, .164, .164, x, z, 0x8c4227], [y, .206, .206, x, z, gold],
    [y + .029, .212, .212, x, z, 0xffdf87], [y + .054, .196, .196, x, z, brass]],
    gold, { ...metal, seg: 20 });
  for (const inside of [false, true]) {
    t.surface(40, 4, (u, v) => {
      const a = tau * u, tip = (.5 + .5 * Math.cos(5 * a)) ** 2;
      const r = .191 + v * (.037 + .055 * tip) - (inside ? .023 : 0);
      return [x + r * Math.sin(a), y + .034 + (.095 + .132 * tip) * v, z + r * Math.cos(a)];
    }, (_, v) => inside ? 0xa34f32 : v === 1 ? 0xffeda6 : mix(0xb8612c, gold, .31 + v), metal);
  }
  t.surface(40, 1, (u, v) => {
    const a = tau * u, tip = (.5 + .5 * Math.cos(5 * a)) ** 2;
    const r = .228 + .055 * tip - .023 * v;
    return [x + r * Math.sin(a), y + .129 + .132 * tip, z + r * Math.cos(a)];
  }, 0xffeba0, metal);
  for (let i = 0; i < 5; i++) {
    const a = tau * i / 5;
    t.oval([x + .277 * Math.sin(a), y + .263, z + .277 * Math.cos(a)], [.039, .041, .039],
      0xffc762, { ...small, ...metal });
    const c: V = [x + .229 * Math.sin(a), y + .094, z + .229 * Math.cos(a)];
    jewel(t, c, .048, .059, .034, i === 0 ? rose : 0x8956dc, 0,
      { ...metal, pivot: c, rotation: [-.168, a, 0], glow: .12 });
  }
}

function satellite(t: Tool, s: number) {
  // Smaller caps budding off the sides, tucked behind the crown.
  const x = s * .546, y = 1.838 - .035 * s, z = -.335;
  t.stem([[x - .135 * s, y - .218, z + .091, .082], [x, y + .009, z, .059]], lilac, { seg: 8 });
  t.lathe([[y - .066, .068, .073, x, z, 0xab6ebc], [y - .019, .211, .181, x, z, lilac],
    [y + .018, .219, .189, x, z, 0x7544a2], [y + .069, .19, .159, x, z, 0xb657e4],
    [y + .123, .139, .116, x, z, 0xd77cf6], [y + .155, .051, .044, x, z, 0xc864ff]],
    amethyst, { seg: 12, pivot: [x, y, z], rotation: [-.303, .16 * s, -.525 * s] });
}

function pendulum(t: Tool, s: number) {
  const x = .705 * s, z = .174;
  t.stem([[x, 1.594, z, .027], [x, 1.441, z, .013], [x, 1.241, z, .009], [x, 1.135, z, .017]],
    0xeeafe7, { seg: 6, glow: .24 });
  t.lathe([[.909, .012, .012, x, z, 0xc5ffff], [.927, .063, .063, x, z, 0x71f9ff],
    [.977, .089, .089, x, z, 0x53c5fa], [1.033, .078, .078, x, z, 0x588aec],
    [1.131, .026, .026, x, z, 0x967af3], [1.189, .012, .012, x, z, 0xeedcff]],
    0x72d9fc, { seg: 11, sharp: .096, glow: .48 });
  t.oval([x - .034, 1.027, z + .067], [.019, .032, .012], 0xefedff,
    { ...small, rotation: [-.37, -.413, .12], glow: .65 });
  t.lathe([[1.109, .037, .037, x, z], [1.142, .029, .029, x, z],
    [1.157, .039, .039, x, z]], gold, { ...metal, seg: 8 });
}

function sleeve(t: Tool, s: number, chest: number) {
  const shoulder = t.joint([.22 * s, .906, .015], chest);
  t.use(shoulder).stem([[.182 * s, .911, .008, .087], [.304 * s, .866, .064, .091],
    [.433 * s, .757, .116, .058]], 0x60287a, { seg: 8 });
  for (let i = -1; i <= 1; i++) {
    petal(t, s * (1.272 + .247 * i), .27, .972 - .034 * Math.abs(i),
      .198 + .061 * i, .229, .478, .046, .031, amethyst, lilac);
  }
  const elbow = t.joint([.428 * s, .762, .112], shoulder);
  t.use(elbow).stem([[.403 * s, .769, .105, .061], [.508 * s, .716, .159, .063],
    [.598 * s, .688, .194, .047]], (_, v) => mix(0x542566, heart, v), { seg: 8 });
  t.stem([[.531 * s, .706, .165, .065], [.562 * s, .698, .175, .06], [.572 * s, .695, .184, .064]],
    (_, v) => v === .5 ? gold : brass, { ...metal, seg: 8 });
  t.oval([s * .615, .679, .219], [.075, .042, .064], 0x532559,
    { seg: 8, rows: 4, rotation: [-.351, -.42 * s, -.114 * s] });
  for (let i = -1; i <= 1; i++) {
    const x = (.655 + i * .014) * s;
    t.stem([[x, .675 + .008 * i, .221 - i * .029, .019],
      [x + .039 * s, .663 + .018 * i, .258 - i * .03, .014],
      [x + .071 * s, .675 + .029 * i, .29 - i * .042, .007]], 0x662869, { seg: 5 });
  }
  t.stem([[.599 * s, .678, .25, .021], [.621 * s, .703, .305, .011]], 0x75386c, { seg: 6 });
  return { s, shoulder, elbow };
}

export function queen(t: Tool): Animate {
  const chest = t.joint([0, .844, 0], 0);
  t.use(chest).lathe([[.091, .056, .068], [.287, .329, .332], [.433, .338, .342],
    [.597, .257, .27], [.735, .184, .174], [.837, .213, .193],
    [.929, .267, .21], [1.016, .155, .163], [1.13, .119, .124]],
    (_, v) => mix(heart, 0x662e76, v), { seg: 12 });
  t.mark("muzzle", [0, .917, .481]);
  for (const s of sides) {
    for (let j = 0; j < 2; j++) {
      petal(t, s * (.573 + j * 1.847), .707, 1.039, .203, .115, .307, .022, s * .275, amethyst, lilac);
    }
    const front = s > 0;
    jewel(t, [0, .897, .211 * s], .142, .143, .063 * s, gold, 5);
    jewel(t, [0, .767, .207 * s], .068, .14, .052 * s, gold);
    jewel(t, [0, .897, .267 * s], .055, .068, .028 * s, front ? rose : lilac, 0, { ...metal, glow: .24 });
  }
  const lower = t.joint([0, .63, 0], chest);
  t.use(lower);
  gown(t, false);
  const upper = t.joint([0, .78, 0], chest);
  t.use(upper);
  gown(t, true);
  const head = t.joint([0, 1.064, .032], chest);
  t.use(head).lathe([[1.019, .074, .067, 0, .06, 0x491b47], [1.097, .244, .223, 0, .061, 0x341739],
    [1.191, .356, .294, 0, .05, 0x281633], [1.317, .391, .331, 0, .035, 0x241638],
    [1.448, .326, .299, 0, .013, 0x2f1233], [1.553, .214, .167]],
    heart, { seg: 16 });
  locks(t);
  const eyes = t.joint([0, 1.253, .344], head);
  t.use(eyes);
  for (const s of sides) {
    eye(t, [s * .149, 1.247, .349], .049, .069, -.188 * s, 0xff3495);
    jewel(t, [s * .258, 1.203, .274], .024, .029, .013, rose, 4, { glow: .36 });
  }
  const hood = t.joint([0, 1.474, -.064], head);
  t.use(hood);
  cap(t, true);
  for (const s of sides) satellite(t, s);
  const crown = t.joint([.13, 1.944, -.122], hood);
  t.use(crown);
  diadem(t);
  const drops = sides.map(s => {
    const n = t.joint([s * .705, 1.544, .174], hood);
    t.use(n);
    pendulum(t, s);
    return n;
  });
  const arms = sides.map(s => sleeve(t, s, chest));

  return (p, m) => {
    const fall = ease(m.fall), pull = ease(m.windup), fire = m.attack;
    const bob = Math.sin(2.82 * m.time), lag = Math.sin(2.82 * m.time - .79);
    const side = Math.sin(m.steer) * m.move, forward = Math.cos(m.steer) * m.move;
    const yaw = .065 * Math.sin(m.time * 1.771);
    p.set(0, [0, 0, 0], [0, (.131 + .061 * bob + .116 * pull - .04 * fire) * (1 - fall), 0]);
    p.set(chest, [.149 * forward - .121 * pull + .107 * fire - .177 * m.hurt, yaw,
      -.096 * side + .075 * m.hurt], [0, -.575 * fall, -.088 * m.hurt - .073 * pull], [1, 1 - .63 * fall, 1]);
    p.set(lower, [.263 * forward + .071 * lag, .194 * lag + .37 * pull - .42 * fire, -.29 * side],
      [0, 0, 0], [1 + .19 * fire, 1 + .074 * lag, 1 + .19 * fire]);
    p.set(upper, [.174 * forward, -.154 * lag - .256 * pull + .291 * fire, -.18 * side],
      [0, 0, 0], [1 + .063 * lag + .239 * fire, 1 - .17 * pull, 1 + .063 * lag + .239 * fire]);
    p.set(head, [-.224 - .08 * forward + .147 * pull - .116 * m.hurt + .234 * fall, -.98 * yaw, .076 * side]);
    p.set(eyes, [0, 0, 0], [0, 0, 0], [1 + .193 * pull, lid(m.time + .45, m.hurt, fall) * (1 - .45 * pull), 1]);
    p.set(hood, [.046 * lag - .124 * fire + .076 * m.hurt, .054 * lag, -.089 * yaw + .079 * m.hurt]);
    p.set(crown, [.021 * lag, .139, -.176 + .064 * bob + .961 * fall], [.483 * fall, -.172 * fall, -.271 * fall]);
    for (let i = 0; i < 2; i++) {
      p.set(drops[i], [.131 + .261 * forward - .174 * pull + .217 * fire - .223 * m.hurt,
        0, -.263 * side + sides[i] * (.083 * lag + .179 * pull + .222 * fire)]);
    }
    for (const { s, shoulder, elbow } of arms) {
      p.set(shoulder, [-.047 * lag - .531 * pull - .156 * fire, -s * (.097 + .788 * pull + .138 * fire),
        s * (.079 * bob + .224 * pull + .687 * fire - .383 * fall)]);
      p.set(elbow, [-.176 * lag - .375 * pull - .102 * fire, -s * (.138 + .504 * pull + .154 * fire),
        s * (.034 * bob + .233 * pull + .162 * fire)]);
    }
  };
}
