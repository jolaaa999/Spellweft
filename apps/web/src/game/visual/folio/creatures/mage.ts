import type { Animate, Tool } from "../sculpt";
import { cap } from "./cap";
import { brass, ease, eye, gold, jewel, lid, mantle, metal, mix, prism, sides, small, tau } from "./carving";
import { walkers } from "./stride";

const robe = 0x714287, lining = 0x342243;

function tunic(t: Tool) {
  t.lathe([[.327, .22, .14], [.4, .218, .187], [.52, .183, .146],
    [.619, .207, .162], [.7, .215, .148], [.758, .11, .121]],
    (_, v) => mix(0x442347, 0x813865, v), { seg: 9 });
  t.lathe([[.459, .205, .178], [.526, .201, .167]], 0x733836, { seg: 8 });
  jewel(t, [0, .494, .184], .056, .045, .018, gold);
  for (const s of sides) {
    // Cutaway coat tails separate at the waist; the back continues into the loose mantle.
    t.surface(7, 4, (u, v) => {
      const a = (.081 + .208 * v + 1.97 * u) * s;
      const r = .2 + .114 * v * v + .022 * Math.cos(1.59 * tau * u);
      return [r * Math.sin(a), .662 - v * (.364 - .053 * u + .019 * Math.cos(tau * u)), .036 + .872 * r * Math.cos(a)];
    }, (u, v) => (u === 0 || v === 1) ? gold : mix(robe, lining, .22 - .27 * Math.cos(1.59 * tau * u)));
  }
  t.lathe([[.595, .201, .158, 0, .052, 0x583565], [.666, .311, .218, 0, .02, 0x84509b],
    [.702, .3, .21, 0, .022, 0x412449], [.766, .286, .2, 0, 0, 0x5c3265],
    [.788, .287, .206, 0, 0, 0xffb648]], robe, { seg: 11 });
  jewel(t, [0, .678, .251], .126, .117, .046, gold, 7);
  jewel(t, [0, .683, .297], .039, .05, .021, 0xffea91, 0, { ...metal, glow: .21 });
}

function arm(t: Tool, s: number) {
  t.stem([[.19 * s, .668, .004, .084], [.267 * s, .63, .051, .102],
    [.303 * s, .543, .133, .078], [.34 * s, .548, .204, .1], [.367 * s, .573, .25, .096]],
    (_, v) => v === 1 ? gold : v === .75 ? robe : 0x522a5e, { seg: 8 });
  const x = .376 * s;
  t.oval([x, .579, .288], [.068, .062, .083], 0xffb277, { seg: 8, rows: 4 });
  t.oval([x - .051 * s, .601, .302], [.031, .04, .033], 0xffce92, small);
  for (let i = -1; i <= 1; i++) {
    t.stem([[x + .032 * s, .578 + .027 * i, .303, .017], [x + .011 * s, .577 + .029 * i, .36, .019],
      [x - .027 * s, .581 + .027 * i, .351, .012]], 0xffcc8d, { seg: 5 });
  }
}

function staff(t: Tool) {
  t.stem([[.311, .391, .221, .017], [.352, .459, .283, .025], [.387, .598, .316, .028],
    [.413, .672, .342, .023], [.383, .731, .398, .026], [.418, .814, .424, .039]],
    (_, v) => mix(0x7c3c25, 0xc07c47, v), { seg: 7 });
  t.stem([[.382, .73, .397, .029], [.413, .814, .425, .043], [.472, .84, .459, .036]],
    (_, v) => v === 1 ? gold : brass, { seg: 7, ...metal });
  for (const s of sides) {
    t.stem([[.409, .792, .43, .026], [.459 + .077 * s, .836, .462, .024],
      [.469 + .085 * s, .893, .479, .008]], gold, { seg: 5, ...metal });
  }
  prism(t, [.407, .788, .421], [.147, .257, .145], .105, [0x4e1a8e, 0xcf42ff, 0xffd4ff]);
  t.mark("muzzle", [.554, 1.045, .566]);
}

export function mage(t: Tool): Animate {
  const step = walkers(t);
  const spine = t.joint([0, .41, 0], 0);
  t.use(spine);
  tunic(t);
  const cape = t.joint([0, .732, -.126], spine);
  t.use(cape);
  mantle(t, .737, .52, .417, robe, gold, 5);
  jewel(t, [0, .501, -.38], .076, .084, -.027, gold, 4);
  const head = t.joint([0, .747, 0], spine);
  t.use(head).lathe([[.722, .117, .112], [.792, .223, .187], [.913, .26, .233],
    [1.021, .247, .212], [1.126, .192, .157]], 0x201428, { seg: 12 });
  const eyes = t.joint([0, .921, .229], head);
  t.use(eyes);
  for (const s of sides) eye(t, [.113 * s, .921, .226], .04, .067, -.26 * s, 0xff9d09);
  const hat = t.joint([0, 1.094, -.038], head);
  t.use(hat);
  cap(t);
  const sleeves = sides.map(s => {
    const n = t.joint([.201 * s, .661, .015], spine);
    t.use(n);
    arm(t, s);
    if (s === 1) staff(t);
    return n;
  });

  return (p, m) => {
    const fall = ease(m.fall), pull = ease(m.windup), fire = m.attack;
    const run = m.move * (1 - fall), stride = Math.sin(m.stride) * run;
    const swing = Math.cos(m.stride) * run, breath = Math.sin(3.63 * m.time);
    const sway = .029 * stride, lift = .012 * breath - .043 * swing ** 2 - .053 * pull - .049 * m.hurt - .093 * fall;
    const lean = .022 * run - .045 * pull - .053 * m.hurt + .052 * fire;
    p.set(0, [1.24 * fall, .24 * fall, -.42 * fall], [-.08 * fall, .223 * fall ** 2, -.271 * fall]);
    step(p, m, sway, lift, lean);
    p.set(spine, [.11 * run - .12 * pull + .168 * fire - .18 * m.hurt, .164 * swing + .298 * pull - .21 * fire,
      -.057 * stride - .15 * pull], [sway, lift, lean]);
    p.set(cape, [.374 * run + .094 * breath - .12 * pull + .433 * fire, .13 * stride, -.115 * pull]);
    p.set(head, [-.176 - .124 * run + .109 * pull - .13 * fire - .245 * m.hurt,
      -.119 * swing - .252 * pull + .216 * fire, .093 * pull]);
    p.set(eyes, [0, 0, 0], [0, 0, 0], [1, lid(m.time + 1.2, m.hurt, m.fall) * (1 - .32 * pull), 1]);
    p.set(hat, [.064 * breath - .109 * swing + .16 * m.hurt, .051 * stride, -.073 * stride + .195 * fire]);
    p.set(sleeves[0], [-.183 * swing - .55 * pull - .23 * fire + .32 * m.hurt, -.19 * pull + .38 * fire, -.76 * pull]);
    p.set(sleeves[1], [.13 * swing + .037 * breath - .412 * pull + .458 * fire + .294 * m.hurt,
      .155 * pull - .224 * fire, .259 * pull - .12 * fire]);
  };
}
