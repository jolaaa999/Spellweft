import type { Animate, Tool } from "../sculpt";
import { brass, ease, eye, fold, gold, jewel, lid, mantle, metal, mix, sides, tau } from "./carving";
import { cowl } from "./hood";

const plum = 0x8b409d, dark = 0x28203d, orchid = 0xff40b4;
const silver = 0xc3d3ef, steel = 0x536693;
const groove = .601, stringZ = .414;

function plume(t: Tool, s: number) {
  // Blue flight feathers spring from a bronze socket. They rake aft even from the side.
  for (let i = 0; i < 3; i++) {
    const dx = .026 * i, dz = -.033 * i;
    fold(t, [[.234 * s, 1.194, .19, .019, 0, .006],
      [(.342 + dx) * s, 1.251 - .018 * i, .124 + dz, .077 * s, -.019, -.043],
      [(.366 + dx) * s, 1.351 - .031 * i, .061 + dz, .069 * s, 0, -.047],
      [(.316 + .048 * i) * s, 1.473 - .043 * i, -.049 + dz, .003, 0, .002]],
      [s * .016, .018, .053], (u, v) => mix(u === .5 ? 0x648ac2 : 0x525284, 0xb9f3ff, v * v),
      { sharp: .44, metal: .26 });
  }
  fold(t, [[.208 * s, 1.144, .222, .007, 0, 0], [.282 * s, 1.249, .227, .077, 0, -.04],
    [.309 * s, 1.308, .194, .004, .003, 0]], [0, .012, .033], u => u === .5 ? gold : brass, metal);
}

function spectre(t: Tool) {
  t.surface(16, 9, (u, v) => {
    const a = tau * u + 1.7 * v, r = (.007 + .245 * v ** .82) * (1 + .096 * Math.cos(5 * a + 4 * v));
    return [r * Math.sin(a) + .111 * Math.sin(5 * v - .7) * (1 - v),
      .033 + .633 * v, r * Math.cos(a) * .87 - .22 * (1 - v) ** 2];
  }, (u, v) => mix(0xdb62ff, dark, ease(v * 1.53) + .11 * Math.sin(tau * u * 5)), { glow: .15 });
  for (const s of sides) {
    fold(t, [[.168 * s, .499, 0, .052, .023, .061], [.176 * s, .332, -.128, .079, .021, .019],
      [.159 * s, .178, -.154, .032, .027, .02], [.206 * s, .099, -.209, .001, 0, .004]],
      [0, 0, .029], (u, v) => mix(u === .5 ? plum : 0x4f275b, 0xe974ff, v ** 2));
  }
}

function crossbow(t: Tool) {
  t.stem([[0, .587, .21, .034], [0, .586, .404, .05], [0, .572, .563, .073],
    [0, .574, .653, .058], [0, .572, .737, .009]], (_, v) => v === .5 ? 0xe99950 : 0x854331,
    { seg: 7, ...metal });
  for (const s of sides) {
    // A pair of hooks sweeps back from the stock. The inlay follows the metal spine.
    fold(t, [[0, .575, .704, 0, .008, .023], [.107 * s, .566, .598, 0, .086, .079],
      [.209 * s, .597, .557, 0, .057, .07], [.367 * s, .604, .586, 0, .064, .068],
      [.506 * s, .63, .539, 0, .072, .041], [.566 * s, .657, .449, .047, .028, 0],
      [.548 * s, .701, .339, .026, .024, 0], [.47 * s, .738, .286, .003, 0, 0]],
      [0, .011, .047], (u, v) => u === .5 ? 0xeeb155 : mix(0x87412b, 0xffdb78, v), metal);
    t.stem([[.036 * s, .645, .672, .012], [.158 * s, .641, .576, .018], [.238 * s, .653, .601, .012],
      [.371 * s, .662, .643, .017], [.501 * s, .666, .591, .013], [.575 * s, .682, .478, .006]],
      gold, { seg: 5, ...metal });
    t.stem([[.242 * s, .647, .019, .089], [.301 * s, .562, .172, .075],
      [.268 * s, .568, .313, .057], [.236 * s, .576, .421, .056]],
      (_, v) => mix(0x53527c, silver, v), { seg: 8, sharp: .73, metal: .35 });
    t.stem([[.275 * s, .563, .216, .085], [.261 * s, .57, .27, .081], [.245 * s, .568, .315, .076]],
      (_, v) => v === 1 ? steel : silver, { ...metal, seg: 8 });
    t.stem([[.234 * s, .581, .367, .068], [.216 * s, .593, .451, .058],
      [.198 * s, .613, .524, .052]], 0x6e699b, { seg: 7 });
    for (let i = 0; i < 3; i++) {
      const x = (.169 + .041 * i) * s;
      t.stem([[x, .633, .412, .022], [x - .005 * s, .644, .474, .022], [x, .615, .519, .014]],
        silver, { seg: 5, ...metal });
    }
    t.stem([[.346 * s, groove, .58, .012], [.223 * s, groove, .475, .016],
      [.189 * s, groove, .336, .011]], brass, { seg: 5 });
  }
  jewel(t, [0, .604, .722], .094, .117, .057, gold);
  jewel(t, [0, .611, .759], .061, .092, .055, orchid, 0, { glow: .72, sharp: .59 });
  t.mark("muzzle", [0, .626, .811]);
}

export function hexer(t: Tool): Animate {
  const chest = t.joint([0, .637, .007], 0);
  t.use(chest).lathe([[.422, .176, .139], [.531, .214, .177], [.653, .294, .191],
    [.774, .194, .161]], 0x542956, { seg: 10 });
  t.lathe([[.648, .228, .201, 0, 0, 0x44203e], [.714, .328, .247, 0, 0, plum],
    [.778, .233, .193, 0, 0, 0x602c64]], plum, { seg: 11 });
  jewel(t, [0, .688, .244], .077, .096, .036, gold);
  jewel(t, [0, .688, .275], .042, .058, .03, orchid, 0, { glow: .42 });
  const tail = t.joint([0, .608, 0], chest);
  t.use(tail);
  spectre(t);
  const cape = t.joint([0, .721, -.039], chest);
  t.use(cape);
  mantle(t, .771, .539, .466, plum, 0xc872ca, 6);
  mantle(t, .752, .296, .43, 0xaa5fb7, 0x783774, 4);
  jewel(t, [0, .596, -.373], .146, .15, -.055, gold, 4);
  const head = t.joint([0, .733, 0], chest);
  t.use(head);
  cowl(t, 1.013, plum, 0xc061b4, 0x281635);
  t.oval([0, .983, .08], [.29, .224, .205], 0x19132b, { seg: 12, rows: 6 });
  for (const s of sides) plume(t, s);
  const eyes = t.joint([0, .98, .301], head);
  t.use(eyes);
  for (const s of sides) eye(t, [.122 * s, .988, .297], .083, .031, s * .47, 0xff199e);
  const weapon = t.joint([0, .622, .019], chest);
  t.use(weapon);
  crossbow(t);
  const cable = t.joint([0, .658, stringZ], weapon);
  t.use(cable);
  for (const s of sides) {
    t.stem([[.561 * s, .674, stringZ, .007], [0, .658, .296, .007]], 0xd88de2, { seg: 4, glow: .28 });
  }
  const bolt = t.joint([0, .665, .293], weapon);
  t.use(bolt).stem([[0, .665, .283, .011], [0, .665, .675, .017],
    [0, .665, .713, .042], [0, .665, .799, .003]], orchid, { glow: .72, seg: 5 });

  return (p, m) => {
    const fall = ease(m.fall), pull = ease(m.windup), fire = m.attack;
    const drift = Math.sin(m.time * 3.81), pace = Math.sin(m.stride) * m.move;
    const curve = m.move * Math.sin(m.steer), forward = m.move * Math.cos(m.steer);
    p.set(0, [0, 0, 0], [0, (.094 + .046 * drift + .1 * pull) * (1 - fall), 0]);
    p.set(chest, [.145 * forward - .19 * m.hurt - .12 * fire, .062 * pace, .09 * curve],
      [0, -.412 * fall, -.064 * fire - .092 * m.hurt], [1, 1 - .49 * fall, 1]);
    p.set(tail, [.354 * forward - .163 * drift - .37 * pull, .24 * drift, .21 * drift - .315 * curve],
      [0, .077 * fall, 0], [1, 1 - .48 * fall, 1]);
    p.set(cape, [.4 * forward + .18 * pull + .068 * drift, .14 * pace, .089 * drift + .16 * curve]);
    p.set(head, [-.297 + .079 * pull - .164 * m.hurt + .75 * fall, -.094 * pace, -.08 * curve + .18 * m.hurt]);
    p.set(eyes, [0, 0, 0], [0, 0, 0], [1, lid(m.time + .7, m.hurt, fall) * (1 - .35 * pull), 1]);
    p.set(weapon, [.123 * drift - .305 * pull - .153 * fire + .67 * fall, -.089 * pace, -.065 * pace],
      [0, -.163 * fall, .042 * pull - .067 * fire]);
    p.set(cable, [0, 0, 0], [0, 0, 0], [1, 1, 1 + 1.14 * pull]);
    const load = .007 + .993 * ease(m.windup * 4.2);
    p.set(bolt, [0, 0, 0], [0, 0, -.136 * pull], [load, load, load]);
  };
}
