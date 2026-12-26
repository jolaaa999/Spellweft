import type { Animate, Tool } from "../../visual/folio/sculpt";
import { ease, eye, gold, jewel, lid, metal, mix, prism, sides, small } from "../../visual/folio/creatures/carving";
import { plume } from "./ornaments";

const navy = 0x203354, frost = 0xeafaff, sky = 0x559cd3;
const ice = [0x2751aa, 0x59d6ff, 0xe9ffff] as const;

function quills(t: Tool, s: number, breast: number) {
  const shoulder = t.joint([.302 * s, 1.261, -.089], breast);
  t.use(shoulder).oval([.448 * s, 1.024, -.136], [.232, .424, .31], (_, v) => mix(navy, frost, v),
    { rotation: [.191, 0, .38 * s] });
  for (let i = 0; i < 6; i++) {
    const reach = .647 + i * .084, y = .267 + .104 * i;
    plume(t, [.417 * s, 1.221, -.101], [reach * s, y, -.535 + i * .097], .113,
      i % 2 ? 0x345791 : navy, i % 2 ? sky : frost);
    prism(t, [s * (.511 + i * .05), .831 + i * .061, -.165 + i * .057],
      [s * (.14 + .033 * i), y - .814 - i * .061, -.292 + .041 * i], .055, ice);
  }
  for (let i = 0; i < 4; i++) {
    plume(t, [.348 * s, 1.287, .047], [s * (.586 + .128 * i), .624 + i * .146, .11], .119, sky, frost, .079);
  }
  return shoulder;
}

function spear(t: Tool, parent: number) {
  const x = .707, z = .533;
  const arm = t.joint([x, 1.053, z], parent);
  t.use(arm).stem([[x, .256, z, .027], [x, .512, z, .046], [x, 1.438, z, .037], [x, 1.727, z, .048]],
    navy, { seg: 8, metal: .46 });
  for (const y of [.371, .935, 1.224, 1.543]) {
    t.stem([[x, y, z, .051], [x, y + .032, z, .061], [x, y + .059, z, .052]], gold, metal);
  }
  t.oval([x, 1.071, z], [.099, .124, .099], navy, small);
  prism(t, [x, 1.566, z], [0, .952, 0], .151, ice);
  for (const s of sides) prism(t, [x, 1.617, z], [.229 * s, .436, .017], .076, ice);
  jewel(t, [x, 1.75, z + .126], .081, .132, .056, gold, 4);
  t.mark("muzzle", [x, 2.528, z]);
  return arm;
}

export function owl(t: Tool): Animate {
  const chest = t.joint([0, 1.043, 0]);
  t.use(chest).oval([0, .969, -.031], [.474, .654, .478], (_, v) => mix(navy, sky, v),
    { seg: 14, rows: 9, rotation: [.16, 0, 0] });
  t.oval([0, .957, .196], [.382, .521, .312], (_, v) => mix(0x84acd2, frost, v), { rows: 7 });
  for (const s of sides) {
    for (let i = 0; i < 3; i++) {
      plume(t, [.139 * s, 1.153 - .13 * i, .479], [.044 * s, 1.034 - .132 * i, .48 - .02 * i], .038, navy, sky);
      plume(t, [.117 * s, .779, -.269], [s * (.136 + .121 * i), .223 + .049 * i, -.787], .119, navy, frost);
    }
    t.stem([[.253 * s, 1.065, .218, .095], [.441 * s, 1.043, .326, .104],
      [.708 * s, 1.057, .533, .066]], navy);
    if (s < 0) {
      t.oval([-.697, 1.063, .527], [.105, .106, .079], navy, small);
      prism(t, [-.682, 1.074, .573], [-.072, .318, .114], .107, ice);
    }
  }
  const wings = sides.map(s => quills(t, s, chest));
  const shaft = spear(t, chest);
  const feet = sides.map(s => {
    const ankle = t.joint([.197 * s, .534, .021], chest);
    t.use(ankle).oval([.197 * s, .462, .04], [.158, .182, .15], frost);
    t.stem([[.197 * s, .397, .043, .072], [.212 * s, .268, .109, .054]], gold, metal);
    for (let i = -1; i <= 1; i++) {
      const x = .212 * s + i * .073;
      t.stem([[.212 * s, .261, .117, .056], [x, .214, .227, .043], [x, .124, .272, .004]], navy, { seg: 6 });
    }
    return ankle;
  });
  const head = t.joint([0, 1.348, .067], chest);
  t.use(head).oval([0, 1.629, .083], [.539, .491, .446], (_, v) => mix(0x35517d, frost, v),
    { seg: 16, rows: 10 });
  for (const s of sides) {
    t.oval([.211 * s, 1.584, .373], [.263, .292, .164], frost, { rotation: [-.041, s * .339, -.322 * s] });
    t.oval([.206 * s, 1.651, .447], [.197, .182, .142], navy, { rotation: [-.116, s * .315, .14 * s] });
    plume(t, [.033 * s, 1.742, .541], [.623 * s, 2.064, .266], .103, sky, frost, .087);
    plume(t, [.238 * s, 1.935, .114], [.483 * s, 2.321, -.154], .119, navy, 0xcde8fc);
    prism(t, [.276 * s, 1.928, .135], [.324 * s, .258, -.236], .076, ice);
    plume(t, [.127 * s, 1.327, .428], [.508 * s, 1.439, .162], .077, sky, frost);
  }
  t.stem([[0, 1.646, .459, .077], [0, 1.55, .579, .09], [0, 1.428, .636, .009]],
    (_, v) => mix(gold, 0x944b23, v), { ...metal, seg: 6 });
  jewel(t, [0, 1.937, .422], .113, .174, .067, gold, 4);
  const eyes = t.joint([0, 1.631, .569], head);
  t.use(eyes);
  for (const s of sides) eye(t, [.184 * s, 1.637, .581], .091, .112, .375 * s, 0xffb21d);
  return (p, m) => {
    const load = ease(m.windup), fire = m.attack, fall = ease(m.fall);
    const aim = !m.attackKind || m.attackKind === "shoot";
    const dive = m.attackKind === "rush" ? load : 0;
    const fan = m.attackKind === "barrage" ? load : 0;
    const beat = Math.sin(5.2 * m.time), seek = Math.cos(1.87 * m.time);
    const yaw = .21 * seek * (1 - load) * (1 - m.dash);
    p.set(0, [0, 0, 0], [0, (.125 + .084 * beat + .233 * dive) * (1 - fall), 0], [1, 1 - .62 * fall, 1]);
    p.set(chest, [.153 * m.move + .771 * m.dash - .148 * load - .227 * m.hurt,
      aim ? -.184 * load : 0, -.194 * Math.sin(m.steer) * m.move], [0, 0, -.096 * load + .084 * fire]);
    p.set(head, [-.168 - .39 * m.dash + .119 * load + .324 * fall, yaw + (aim ? .184 * load : 0), .061 * seek]);
    p.set(eyes, [0, 0, 0], [0, 0, 0], [1, lid(m.time + .244, m.hurt, fall), 1]);
    p.set(shaft, [aim ? 1.18 * load + 1.453 * fire : -.31 * fan + 1.07 * m.dash, -.29 * load, -.17 - .094 * beat],
      [0, .029 * beat, aim ? .17 * fire : 0]);
    for (let i = 0; i < 2; i++) {
      const s = sides[i];
      const spread = .117 * beat + .16 * m.move + .236 * (m.unfurl ?? Number(m.phase === 2)) - .164 * (m.gather ?? 0);
      p.set(wings[i], [-.25 * m.dash, .414 * s * m.dash, s * (spread + .99 * fan + .61 * dive - .216 * m.dash)]);
      p.set(feet[i], [.22 * beat + .65 * m.move - .993 * m.dash, 0, .193 * s * dive]);
    }
  };
}
