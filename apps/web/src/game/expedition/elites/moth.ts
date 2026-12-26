import type { Animate, Tool } from "../../visual/folio/sculpt";
import { ease, eye, gold, jewel, lid, metal, mix, sides, small, tau } from "../../visual/folio/creatures/carving";
import { plume, seed } from "./ornaments";

const plum = 0x542961, rose = 0xf06398, ivory = 0xffebbc, honey = 0xffbb5a;

/** 从肩部向远端展开鳞翅，前后面合拢成带厚度的波浪边。眼斑与翅脉都画在翅面上。 */
function wing(t: Tool, s: number, upper: boolean, chest: number) {
  const pivot = t.joint([.196 * s, 1.124, -.115], chest);
  const length = upper ? 1.376 : 1.105;
  const y = upper ? 1.117 : 1.182, z = upper ? -.118 : -.286;
  t.use(pivot).surface(28, 22, (u, v) => {
    const a = tau * u, bend = Math.sin(Math.PI * v);
    const w = Math.sin(a) * Math.pow(bend, .586) * (.26 + .33 * v);
    const hem = .057 * Math.sin(v * 5 * Math.PI) * w;
    return [s * (.122 + length * v - w * .174),
      y + (upper ? 1.111 * v - .235 * bend : -.293 * v + .061 * bend) + w + hem,
      z - v * v * .266 + .24 * bend + .112 * bend * Math.cos(a) + .127 * w];
  }, (u, v) => {
    const cross = Math.sin(tau * u), edge = Math.abs(cross);
    const r = Math.hypot((v - .714) * 4, (cross - .02) * 1.07);
    if (r < .62) return r < .23 ? ivory : r < .438 ? plum : honey;
    if (edge > .92 || v > .94) return mix(plum, 0x9c4f99, v);
    if (edge > .77 && Math.cos(v * 8 * Math.PI) > -.31) return ivory;
    const vein = .066 * Math.cos(17 * cross + v * 3);
    return mix(upper ? 0xa53572 : plum, upper ? 0xff9e6f : rose, v + vein + .156 * edge);
  }, { sharp: .119, glow: .087 });
  return pivot;
}

export function moth(t: Tool): Animate {
  const chest = t.joint([0, 1.073, 0]);
  t.use(chest).oval([0, 1.021, .031], [.316, .427, .316], (_, v) => mix(0x411e57, rose, v));
  const wings = sides.map(s => ({ s, upper: wing(t, s, true, chest), lower: wing(t, s, false, chest) }));
  const tail = t.joint([0, .861, -.076], chest);
  t.use(tail).lathe([[.294, .066, .074, 0, -.422, honey], [.376, .148, .127, 0, -.365, 0xff8658],
    [.476, .173, .174, 0, -.308, honey], [.533, .186, .176, 0, -.254, plum],
    [.674, .232, .209, 0, -.205, rose], [.766, .219, .163, 0, -.132, plum],
    [.86, .181, .19, 0, -.067]], plum, { seg: 12, glow: .23 });
  seed(t, [0, .354, -.446], .141, 0xff7328, 0xffea86);
  for (const s of sides) {
    plume(t, [.127 * s, .866, .139], [.539 * s, .43, .124], .129, plum, rose);
    t.stem([[.096 * s, .87, .223, .044], [.214 * s, .793, .279, .034], [.275 * s, .651, .33, .014]],
      0x662d5e, { seg: 6 });
  }
  const head = t.joint([0, 1.266, .051], chest);
  t.use(head).oval([0, 1.452, .12], [.366, .331, .339], (_, v) => mix(0x34173f, 0x92365c, v),
    { seg: 14, rows: 9 });
  for (let i = 0; i < 13; i++) {
    const a = i * tau / 13, c = Math.cos(a), s = Math.sin(a);
    t.oval([s * .338, 1.221 - .064 * c, .04 + c * .294], [.111, .163, .133],
      (_, v) => mix(0xe89570, ivory, v), { ...small, rotation: [-.516 * c, a, .352 * s] });
  }
  jewel(t, [0, 1.636, .412], .077, .137, .043, gold, 4);
  const eyes = t.joint([0, 1.474, .404], head);
  t.use(eyes);
  for (const s of sides) {
    t.oval([s * .166, 1.451, .406], [.103, .142, .062], 0x38163c, { rotation: [-.157, .328 * s, .21 * s] });
    eye(t, [.163 * s, 1.459, .46], .067, .105, s * .127, 0x7effe3);
  }
  const antennae = sides.map(s => {
    const n = t.joint([.114 * s, 1.668, .153], head);
    t.use(n).stem([[.111 * s, 1.658, .132, .059], [.218 * s, 1.956, .2, .034], [.364 * s, 2.082, .216, .034],
      [.52 * s, 2.049, .208, .021], [.533 * s, 1.941, .204, .024]], (_, v) => mix(plum, gold, v), { ...metal, seg: 7 });
    seed(t, [.529 * s, 1.893, .209], .066, 0xff6b49, ivory);
    for (let i = 0; i < 3; i++) {
      const x = (.148 + .053 * i) * s, y = 1.76 + .093 * i;
      plume(t, [x, y, .175], [x - .086 * s, y + .175, .173], .031, rose, honey);
    }
    return n;
  });
  const lamp = t.joint([0, 1.091, .317], chest);
  t.use(lamp).stem([[0, 1.218, .271, .024], [0, 1.035, .411, .021]], gold, metal);
  seed(t, [0, .925, .429], .133, 0xf96635, ivory);
  t.mark("muzzle", [0, .918, .555]);
  return (p, m) => {
    const hover = Math.sin(m.time * 3.64), beat = Math.sin(m.time * 7.16);
    const load = ease(m.windup), fire = m.attack, fall = ease(m.fall), lit = m.unfurl ?? Number(m.phase === 2);
    const dart = m.attackKind === "bolt" ? load : 0, burst = m.attackKind === "aoe" ? load : 0;
    const lean = Math.sin(m.steer) * m.move;
    p.set(0, [0, 0, 0], [0, (.194 + .092 * hover + .188 * burst) * (1 - fall), 0], [1, 1 - .64 * fall, 1]);
    p.set(chest, [.184 * Math.cos(m.steer) * m.move + .179 * fire - .221 * burst - .159 * m.hurt,
      .091 * hover, -.16 * lean + .159 * m.hurt], [0, -.049 * fall, -.069 * load]);
    for (const { s, upper, lower } of wings) {
      const fold = .352 + beat * .311 * (1 - load) + .112 * m.move + .77 * dart - .311 * load + .649 * fire + .59 * fall + .329 * (m.gather ?? 0);
      p.set(upper, [-.138 * burst, s * fold, s * (.102 * beat + .141 * load - .247 * fire - .317 * fall)]);
      p.set(lower, [-.161 * m.move, s * (.316 + .22 * hover + .416 * dart + .117 * lit),
        s * (-.296 - .081 * beat - .26 * burst + .176 * fire)]);
    }
    p.set(tail, [.152 * hover + .392 * m.move - .469 * burst, .198 * hover, -.21 * lean]);
    p.set(head, [-.189 + .081 * beat + .165 * load, -.113 * hover, .132 * lean]);
    p.set(eyes, [0, 0, 0], [0, 0, 0], [1, lid(m.time, m.hurt, fall), 1]);
    for (let i = 0; i < 2; i++) {
      p.set(antennae[i], [.164 * hover + .143 * load, 0, sides[i] * (.126 * beat + .175 * dart - .2 * lit)]);
    }
    const size = 1 + .49 * load + .177 * lit;
    p.set(lamp, [.167 * beat - .489 * fire, 0, .126 * hover], [0, 0, 0], [size, size, size]);
  };
}
