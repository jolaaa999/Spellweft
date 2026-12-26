import type { Animate, Tool, V } from "../sculpt";
import { brass, ease, eye, fold, gold, jewel, metal, mix, prism, sides, tau } from "./carving";
import { walkers } from "./stride";

const basalt = 0x463556, shale = 0x635184, violet = 0x9676c6;
const violetQuartz = [0x524aca, 0xa668fa, 0xffcafb] as const;
const blueQuartz = [0x235ab7, 0x8f95ff, 0xf4eaff] as const;

// Chamfered asymmetric boulders. Keep the knuckles blocky and the shoulders rounder.
function block(t: Tool, c: V, span: V, shade: number, rotation: V, n = 10, cut = .64) {
  const [x, y, z] = c;
  const profile = [[-.99, 0], [-.925, .702], [-.59, .954], [.312, 1],
    [.75, .86], [.964, .574], [.99, 0]];
  const bias = 7.12 * y + 1.24 * x + 4.1 * z;
  const facet = (v: number) => Math.sign(v) * Math.abs(v) ** cut;
  t.surface(n, profile.length - 1, (u, v) => {
    const [h, w] = profile[Math.round(v * (profile.length - 1))];
    const a = tau * u + .073 * Math.sin(bias + h * 2.9);
    const r = w * (.983 + .045 * Math.sin(a * 3 + bias) - .031 * Math.sin(a * 5 + h));
    return [x + r * span[0] * facet(Math.sin(a)), y + span[1] * (h + .061 * w * Math.cos(3 * a)),
      z + r * span[2] * facet(Math.cos(a))];
  }, (u, v) => {
    const stone = mix(shade, 0xe2caff, .176 * v + .069 * Math.cos(tau * u * 3 + bias));
    return mix(stone, 0x160f33, .36 * (1 - v) ** 2);
  }, { pivot: c, rotation, sharp: .87, metal: .085 });
}

/** Scalloped bronze mounting with a raised arris and a downturned point towards the front. */
function cuff(t: Tool, c: V, w: number, depth: number, h: number, rotation: V) {
  const [x, y, z] = c;
  t.surface(12, 4, (u, v) => {
    const a = tau * u, f = Math.cos(a), k = v === 0 || v === 1 ? .904 : 1;
    return [x + Math.sin(a) * w * k, y + h * (v - .5 - .59 * Math.max(0, f) ** 7), z + f * depth * k];
  }, (_, v) => v === .75 ? 0xffdf91 : v === .5 ? gold : brass, { pivot: c, rotation, ...metal });
}

function ridge(t: Tool) {
  block(t, [0, .814, -.032], [.441, .283, .395], basalt, [.119, -.057, .008], 12);
  block(t, [0, 1.147, -.047], [.638, .477, .516], shale, [.155, 0, -.019], 12, .79);
  block(t, [0, 1.322, -.16], [.604, .358, .431], 0x765a9b, [.128, .065, .008], 11);
  block(t, [0, .986, -.356], [.386, .296, .241], 0x54436e, [-.139, 0, -.007]);
  cuff(t, [0, .833, -.046], .459, .462, .098, [.015, 0, 0]);
  for (const s of sides) {
    block(t, [.318 * s, .962, .253], [.204, .205, .161], shale, [.25, .19 * s, .44 * s]);
    block(t, [.307 * s, 1.202, -.422], [.286, .249, .253], 0x695394, [-.31, .184 * s, -.33 * s]);
    fold(t, [[0, .753, .396, .024, 0, 0], [.24 * s, .894, .413, 0, .045, -.015],
      [.361 * s, .929, .396, 0, .038, -.012], [.445 * s, 1.052, .296, 0, .001, 0]],
      [0, .003, .034], u => u === .5 ? gold : brass, metal);
    fold(t, [[0, .831, -.529, .022, 0, 0], [.202 * s, .948, -.584, 0, .067, .006],
      [.325 * s, .971, -.515, 0, .064, -.028], [.436 * s, 1.106, -.437, 0, .007, 0]],
      [0, .009, -.043], u => u === .5 ? gold : brass, metal);

    const k = s > 0 ? 1 : .872;
    prism(t, [.143 * s, 1.374, -.137], [.398 * s, .708 * k, -.198], .238, violetQuartz);
    prism(t, [.316 * s, 1.246, -.278], [.408 * s, .586 * k, -.236], .201, blueQuartz);
    prism(t, [.23 * s, 1.238, -.433], [.222 * s, .524, -.266], .185, violetQuartz);
    prism(t, [.164 * s, 1.282, -.517], [.054 * s, .317 * k, -.222], .122, blueQuartz, 5);
    prism(t, [.196 * s, 1.486, .124], [.095 * s, .346 * k, .066], .142, blueQuartz);
    prism(t, [.399 * s, 1.386, .091], [.131 * s, .396, -.062], .126, violetQuartz, 5);
  }
  prism(t, [.005, 1.315, -.075], [-.119, .916, -.202], .267, violetQuartz);
  prism(t, [.026, 1.227, -.411], [.074, .723, -.324], .212, violetQuartz);
  jewel(t, [0, 1.029, -.595], .117, .147, -.048, gold);
  jewel(t, [0, 1.029, -.633], .08, .11, -.044, 0xba6cff, 0, { glow: .35, sharp: .85 });
}

function helm(t: Tool) {
  block(t, [0, 1.198, .442], [.354, .335, .27], basalt, [.067, 0, 0], 13, .719);
  block(t, [0, 1.015, .596], [.235, .128, .147], 0x614e78, [.145, 0, 0], 10, .55);
  block(t, [0, 1.392, .424], [.384, .193, .267], 0x715796, [-.185, 0, 0], 12);
  for (const s of sides) {
    block(t, [.224 * s, 1.139, .59], [.119, .102, .106], 0x796491, [.09, .29 * s, .523 * s], 8);
    block(t, [.198 * s, 1.283, .608], [.205, .076, .134], 0x76609a, [-.29, .435 * s, .49 * s], 8);
    block(t, [.145 * s, 1.179, .679], [.143, .087, .047], 0x261a39, [-.136, .16 * s, .39 * s], 9);
    fold(t, [[.038 * s, 1.214, .748, 0, .015, 0], [.216 * s, 1.349, .695, 0, .05, -.013],
      [.294 * s, 1.308, .637, 0, .05, -.022], [.387 * s, 1.404, .437, 0, .004, -.002]],
      [0, 0, .046], u => u === .5 ? gold : brass, metal);
    fold(t, [[.053 * s, 1.031, .716, 0, .016, 0], [.129 * s, 1.064, .742, 0, .014, 0],
      [.184 * s, 1.109, .686, 0, .001, 0]], [0, 0, .022], 0x331b3a);
  }
  jewel(t, [0, 1.415, .685], .24, .254, .13, gold);
  jewel(t, [0, 1.416, .755], .169, .184, .093, 0x5b3b83);
  jewel(t, [0, 1.418, .79], .132, .142, .104, 0xab61fa, 0, { glow: .26, sharp: .94 });
  jewel(t, [0, 1.424, .885], .049, .059, .016, 0xfedbff, 4, { glow: .73 });
}

function stoneArm(t: Tool, s: number, spine: number) {
  const shoulder = t.joint([s * .538, 1.247, .008], spine);
  t.use(shoulder);
  block(t, [s * .682, 1.06, .052], [.207, .314, .213], basalt, [-.257, .091 * s, .347 * s]);
  block(t, [s * .6, 1.307, -.007], [.308, .259, .34], violet, [.076, -.177 * s, -.271 * s], 11);
  cuff(t, [s * .602, 1.235, .006], .306, .351, .081, [.129, 0, -.28 * s]);
  block(t, [s * .719, 1.314, .158], [.18, .15, .182], 0x8776ae, [-.139, .029, -.261 * s]);
  prism(t, [s * .576, 1.305, -.075], [s * .309, .434, -.077], .175, violetQuartz);
  prism(t, [s * .56, 1.306, .108], [s * .168, .272, .163], .105, blueQuartz, 5);
  prism(t, [s * .672, 1.302, -.101], [s * .186, .256, -.197], .152, blueQuartz);

  const elbow = t.joint([s * .738, .88, .162], shoulder);
  t.use(elbow);
  block(t, [s * .751, .861, .157], [.19, .172, .188], basalt, [.295, .015, .061 * s]);
  block(t, [s * .78, .659, .264], [.235, .278, .26], shale, [-.367, .09 * s, .132 * s], 11);
  block(t, [s * .81, .624, .343], [.262, .236, .281], violet, [-.367, .095 * s, .082 * s], 12);
  cuff(t, [s * .792, .475, .342], .274, .304, .108, [-.331, .046 * s, .081 * s]);
  prism(t, [s * .852, .631, .382], [s * .276, .406, .188], .151, violetQuartz);
  prism(t, [s * .853, .591, .393], [s * .115, .292, .245], .11, blueQuartz);
  prism(t, [s * .905, .614, .278], [s * .227, .213, .016], .114, violetQuartz, 5);
  jewel(t, [s * .822, .538, .608], .046, .058, .016, gold);

  const wrist = t.joint([s * .772, .455, .349], elbow);
  t.use(wrist);
  block(t, [s * .761, .339, .374], [.235, .178, .225], basalt, [.012, 0, -.05 * s], 10, .513);
  for (let i = -1; i <= 1; i++) {
    const x = s * (.758 + .149 * i), h = .246 + .025 * Math.abs(i);
    block(t, [x, h, .508 - .036 * i * i], [.084, .149, .129], i === 0 ? 0x8c74b2 : 0x776295,
      [-.11, .124 * s * i, .057 * s * i], 8, .431);
    block(t, [x, h - .068, .368], [.078, .075, .078], 0x503e73, [.025, .024, 0], 7, .5);
  }
  block(t, [s * .553, .32, .377], [.106, .109, .119], 0x7869a3, [-.32, .127 * s, -.327 * s], 8, .612);
  return { s, shoulder, elbow, wrist };
}

export function brute(t: Tool): Animate {
  const step = walkers(t, true);
  const spine = t.joint([0, .708, 0], 0);
  t.use(spine);
  ridge(t);
  const head = t.joint([0, 1.203, .277], spine);
  t.use(head);
  helm(t);
  const eyes = t.joint([0, 1.179, .739], head);
  t.use(eyes);
  for (const s of sides) eye(t, [.143 * s, 1.176, .737], .084, .041, s * .41, 0xa650ff);
  const arms = sides.map(s => stoneArm(t, s, spine));

  return (p, m) => {
    const fall = ease(m.fall), preload = ease(m.windup), rush = m.dash;
    const hit = ease(m.attack * 1.34) * (1 - rush);
    const stride = Math.cos(m.stride) * m.move * (1 - fall);
    const transfer = Math.sin(m.stride) * m.move * (1 - fall);
    const sway = .052 * transfer, breath = Math.sin(m.time * 2.8);
    const lift = .011 * breath - .049 * stride ** 2 - .047 * preload - .108 * hit - .086 * rush - .176 * fall;
    const lean = .038 * m.move - .068 * preload + .085 * hit + .067 * rush - .041 * m.hurt;
    const settle = .03 * Math.sin(m.attack * tau) * (1 - rush);
    p.set(0, [0, 0, 0], [0, 0, 0], [1, 1 - .31 * fall, 1]);
    step(p, m, sway, lift, lean);
    p.set(spine, [.048 * m.move - .194 * preload + .214 * hit + .295 * rush - .11 * m.hurt + .63 * fall + settle,
      -.091 * stride - .143 * preload + .053 * hit, .037 * transfer + .034 * m.hurt],
      [sway, lift, lean]);
    p.set(head, [-.352 - .061 * m.move + .224 * preload - .089 * rush - .126 * m.hurt + .547 * fall,
      .079 * stride + .137 * preload + .05 * Math.sin(m.time * 1.53), -.047 * transfer]);
    p.set(eyes, [0, 0, 0], [0, 0, 0], [1 + .206 * preload, (1 - .239 * preload) * (1 - .845 * fall), 1]);
    for (const { s, shoulder, elbow, wrist } of arms) {
      // The leading fist rises a little earlier. At impact the elbow yields and wrist rolls flat.
      const raise = ease(m.windup * 1.14 + .069 * (s - 1));
      const swing = s * stride * .246 * (1 - rush);
      p.set(shoulder, [-.062 + swing - 1.45 * raise - .477 * hit - .56 * rush - .14 * m.hurt - .47 * fall,
        -.147 * s * raise - .086 * s * hit, s * (.037 + .18 * raise + .148 * rush + .308 * fall)]);
      p.set(elbow, [-.068 - .475 * raise + .208 * hit - .434 * rush - Math.max(0, swing) * .47 + .081 * fall,
        -.126 * s * rush, .032 * s * breath]);
      p.set(wrist, [.078 - .33 * raise + .132 * hit - .51 * rush - .17 * swing, .045 * s, -.063 * s]);
    }
  };
}
