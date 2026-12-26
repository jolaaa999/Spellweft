import type { Animate, Tool } from "../../visual/folio/sculpt";
import { brass, ease, eye, gold, jewel, lid, metal, mix, sides, small, tau } from "../../visual/folio/creatures/carving";
import { hoop, seed } from "./ornaments";

const bronze = 0xb96534, patina = 0x437e73, ink = 0x33253f, wine = 0x982947;

/** 上半身是一口真正开口的钟。内壁、唇圈与钟舌能从低角度看见。 */
function casting(t: Tool) {
  const levels = [
    [.609, .767, 0x6d3329], [.661, .803, gold], [.741, .746, bronze], [.791, .646, brass],
    [.89, .58, patina], [1.174, .486, 0x5b9380], [1.386, .421, bronze], [1.437, .42, gold],
    [1.531, .313, brass], [1.564, .036, bronze],
  ];
  for (const inset of [0, .067]) {
    t.surface(36, levels.length - 1, (u, v) => {
      const [y, r] = levels[Math.round(v * (levels.length - 1))];
      const w = Math.max(0, r - inset) * (1 - .019 * Math.cos(tau * u * 12));
      return [w * Math.sin(tau * u), y - v * inset, w * Math.cos(tau * u)];
    }, (u, v) => {
      if (inset) return mix(0x76462f, ink, .32 + v);
      return mix(levels[Math.round(v * (levels.length - 1))][2], 0xffdfa0, .089 * (1 + Math.sin(tau * u * 12)));
    }, { ...metal, sharp: .38 });
  }
  t.surface(36, 1, (u, v) => {
    const w = (.767 - .067 * v) * (1 - .019 * Math.cos(tau * u * 12));
    return [w * Math.sin(tau * u), .609, w * Math.cos(tau * u)];
  }, brass, metal);
  for (let i = 0; i < 12; i++) {
    const a = tau * i / 12;
    const socket = [.548 * Math.sin(a), 1, .548 * Math.cos(a)] as const;
    jewel(t, socket, .051, .114, .029, gold, 0, { ...metal, pivot: socket, rotation: [-.296, a, 0] });
    t.stem([[.714 * Math.sin(a), .684, .714 * Math.cos(a), .043],
      [.767 * Math.sin(a), .684, .767 * Math.cos(a), .043]], 0x9b5332, metal);
  }
}

function hammer(t: Tool, hand: number) {
  const x = .877, z = .406;
  t.use(hand).stem([[x, .648, z, .056], [x, 1.591, z, .068]], 0x632842, metal);
  for (const y of [.68, .843, 1.153, 1.322]) t.stem([[x, y, z, .073], [x, y + .052, z, .075]], gold, metal);
  t.stem([[x, 1.52, .064, .226], [x, 1.52, .159, .24], [x, 1.52, .263, .179],
    [x, 1.52, .531, .191], [x, 1.52, .697, .246], [x, 1.52, .744, .221]],
    (_, v) => v === 0 || v === 1 ? gold : v < .28 || v > .74 ? bronze : patina, { ...metal, seg: 8 });
  jewel(t, [x, 1.52, .743], .151, .161, .035, brass, 6);
  jewel(t, [x, 1.52, .779], .068, .068, .027, 0xffdf8b, 4, { glow: .36 });
}

export function bell(t: Tool): Animate {
  const robe = t.joint([0, 1.187, 0]);
  t.use(robe);
  casting(t);
  const clapper = t.joint([0, 1.294, 0], robe);
  t.use(clapper).stem([[0, 1.295, 0, .064], [0, .305, 0, .055]], brass, metal);
  seed(t, [0, .325, 0], .17, 0xbf472f, gold);
  const crown = t.joint([0, 1.57, -.115], robe);
  t.use(crown).oval([0, 1.791, .025], [.364, .414, .322], (_, v) => mix(ink, wine, v), { seg: 13 });
  t.oval([0, 1.749, .183], [.291, .271, .216], 0x271c34);
  t.lathe([[1.868, .361, .337, 0, .047, brass], [1.943, .398, .362, 0, .067, gold],
    [2.016, .343, .337, 0, .029, bronze], [2.116, .27, .217, 0, -.016, patina],
    [2.321, .083, .085, 0, -.083, gold]], bronze, { ...metal, seg: 12 });
  jewel(t, [0, 1.94, .416], .131, .199, .068, gold, 4);
  jewel(t, [0, 1.934, .468], .054, .102, .025, 0xda3953, 0, { glow: .29 });
  const eyes = t.joint([0, 1.724, .37], crown);
  t.use(eyes);
  for (const s of sides) eye(t, [.121 * s, 1.721, .384], .047, .079, .26 * s, 0xff9f33);
  t.mark("muzzle", [0, 1.742, .441]);
  const dial = t.joint([0, 1.887, -.284], crown);
  t.use(dial);
  hoop(t, [0, 1.887, -.284], .696, .696, .037, gold);
  hoop(t, [0, 1.887, -.284], .621, .621, .021, brass);
  for (let i = 0; i < 12; i++) {
    const a = i * tau / 12;
    const c = [.659 * Math.sin(a), 1.887 + .659 * Math.cos(a), -.284] as const;
    jewel(t, c, .058, i % 3 ? .083 : .162, .046, i % 3 ? bronze : gold, 0,
      { ...metal, rotation: [0, 0, -a], pivot: c });
  }
  const arms = sides.map(s => {
    const sleeve = t.joint([.302 * s, 1.384, -.026], robe);
    t.use(sleeve).stem([[.257 * s, 1.434, -.061, .12], [.527 * s, 1.323, .052, .162],
      [.698 * s, 1.103, .231, .201], [.804 * s, 1.024, .334, .214]],
      (_, v) => mix(wine, ink, v), { seg: 9 });
    t.stem([[.724 * s, 1.085, .267, .214], [.792 * s, 1.032, .324, .22]], gold, metal);
    const hand = t.joint([.877 * s, 1.005, .406], sleeve);
    t.use(hand).oval([.877 * s, 1.005, .406], [.145, .154, .124], ink, { ...small, ...metal });
    if (s > 0) hammer(t, hand);
    else {
      for (let i = 0; i < 3; i++) hoop(t, [-.891, .922 - i * .124, .439], .053, .094, .015, gold);
      seed(t, [-.891, .452, .439], .128, wine, 0xffb145);
    }
    const stole = t.joint([.349 * s, 1.38, -.198], robe);
    t.use(stole).surface(6, 11, (u, v) => {
      const edge = 2 * u - 1;
      return [s * (.378 + v * .427 + .124 * edge), 1.444 - v * 1.336 + .132 * Math.abs(edge) * v ** 5,
        -.311 - .296 * v - .241 * Math.sin(v * Math.PI) + .052 * edge ** 2];
    }, (u, v) => u === 0 || u === 1 || v > .84 && v < .99 ? gold : wine);
    return { s, sleeve, hand, stole };
  });
  return (p, m) => {
    const fall = ease(m.fall), load = ease(m.windup), strike = m.attack;
    const chime = m.attackKind !== "melee", spray = m.attackKind === "barrage" ? load : 0;
    const sway = Math.sin(m.time * 2.82), flare = (m.unfurl ?? Number(m.phase === 2)) - .64 * (m.gather ?? 0);
    p.set(0, [0, 0, 0], [0, (.156 + .079 * sway + .189 * load) * (1 - fall), 0], [1, 1 - .71 * fall, 1]);
    p.set(robe, [.114 * m.move + .121 * strike - .131 * m.hurt, chime ? .077 * sway : -.491 * load + .607 * strike,
      .031 * sway + .121 * m.hurt], [0, -.104 * strike, 0]);
    p.set(clapper, [.119 * sway + .421 * m.move, 0, -.143 * sway + (chime ? .43 * load - .568 * strike : 0)]);
    p.set(crown, [-.114 + .134 * load, -.118 * sway, .078 * strike + .315 * fall]);
    p.set(eyes, [0, 0, 0], [0, 0, 0], [1, lid(m.time, m.hurt, fall), 1]);
    p.set(dial, [.064 * sway, 0, -.31 * m.time - load * .644], [0, 0, 0], [1 + .154 * flare, 1 + .154 * flare, 1]);
    for (const { s, sleeve, hand, stole } of arms) {
      p.set(sleeve, [-.131 * sway - .176 * load, s * (.127 * sway + .226 * spray), s * (.11 * sway + .92 * load - .271 * strike)]);
      p.set(hand, [s > 0 ? -.547 * load + .884 * strike : .217 * sway, 0, -s * (.646 * load - .293 * strike)]);
      p.set(stole, [.129 * sway + .38 * m.move + .297 * spray, 0, s * (.167 * load + .041 * sway)]);
    }
  };
}
