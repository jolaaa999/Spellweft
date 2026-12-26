import type { Animate, Tool } from "../../visual/folio/sculpt";
import { bone, brass, ease, eye, gold, jewel, lid, metal, mix, sides, small } from "../../visual/folio/creatures/carving";
import { plume, seed } from "./ornaments";

const spruce = 0x1e5047, bark = 0x74382a, moss = 0x5c9a42, lime = 0xe2eb75;

/** 两侧主枝向后环抱，前叉托着灯笼。两根新芽随鹿首转动。 */
function antler(t: Tool, s: number, head: number) {
  const fork = t.joint([.157 * s, 1.864, .611], head);
  t.use(fork).stem([[.138 * s, 1.79, .636, .115], [.257 * s, 2, .522, .105],
    [.6 * s, 2.139, .316, .098], [.861 * s, 2.362, .298, .067],
    [.934 * s, 2.609, .382, .034], [.864 * s, 2.734, .447, .003]],
    (_, v) => mix(bark, 0xffd47d, .19 + v), { seg: 8, sharp: .45 });
  t.stem([[.324 * s, 2.022, .516, .084], [.372 * s, 2.276, .625, .065],
    [.307 * s, 2.463, .779, .039], [.164 * s, 2.49, .826, .005]],
    (_, v) => mix(0xae6231, bone, v), { seg: 7 });
  t.stem([[.593 * s, 2.126, .325, .069], [.609 * s, 2.437, .203, .057],
    [.521 * s, 2.639, .137, .005]], (_, v) => mix(0xa3662b, gold, v), { seg: 7 });
  t.stem([[.774 * s, 2.293, .31, .056], [1.016 * s, 2.307, .206, .042],
    [1.146 * s, 2.477, .2, .002]], (_, v) => mix(brass, bone, v), { seg: 7 });
  plume(t, [.92 * s, 2.56, .388], [1.167 * s, 2.76, .476], .072, moss, lime);
  plume(t, [.59 * s, 2.32, .26], [.42 * s, 2.48, .152], .078, spruce, lime);
  t.oval([.22 * s, 1.956, .562], [.126, .045, .141], gold, { ...small, ...metal, rotation: [0, 0, -.43 * s] });
  return fork;
}

export function stag(t: Tool): Animate {
  const torso = t.joint([0, 1, 0]);
  t.use(torso).oval([0, 1.065, -.092], [.444, .439, .757], (_, v) => mix(0xd8a16b, 0x6b3028, v),
    { seg: 14, rows: 9 });
  t.oval([0, 1.168, .332], [.422, .553, .437], spruce, { rotation: [.3, 0, 0] });
  t.stem([[0, 1.018, .399, .329], [0, 1.338, .444, .332], [0, 1.625, .594, .228]],
    (_, v) => mix(spruce, moss, v));
  for (const s of sides) {
    for (let i = 0; i < 5; i++) {
      const z = .53 - i * .19;
      plume(t, [.14 * s, 1.47 - i * .021, z], [s * (.418 + .041 * i), .943 + .043 * i, z - .343],
        .175, i % 2 ? spruce : 0x306b47, i % 2 ? moss : 0xbdcf53, -.042);
    }
    t.stem([[0, 1.036, .732, .036], [.374 * s, 1.192, .587, .034],
      [.46 * s, 1.289, .279, .029], [.242 * s, 1.391, -.07, .025]], gold, metal);
    for (let i = 0; i < 4; i++) {
      t.oval([.367 * s, 1.134 + .043 * (i % 2), -.3 - i * .075], [.033, .039, .046], bone, small);
    }
  }
  jewel(t, [0, 1.07, .76], .184, .214, .075, gold, 5);
  jewel(t, [0, 1.077, .814], .078, .109, .037, 0xff803a, 0, { glow: .55 });
  const tail = t.joint([0, 1.178, -.645], torso);
  t.use(tail).oval([0, 1.332, -.805], [.125, .268, .137], (_, v) => mix(bark, bone, v), { rotation: [-.74, 0, 0] });

  const head = t.joint([0, 1.533, .549], torso);
  t.use(head).lathe([[1.306, .099, .106, 0, .923, bone], [1.426, .214, .217, 0, .889, 0xf5bc7b],
    [1.574, .299, .28, 0, .737, 0xbe6631], [1.735, .319, .257, 0, .68, 0x925034],
    [1.871, .205, .208, 0, .628, 0x6e3727], [1.929, .076, .085, 0, .591]], bark, { seg: 14 });
  t.oval([0, 1.458, 1.094], [.104, .062, .066], 0x341d2b, { seg: 8 });
  for (const s of sides) {
    plume(t, [.207 * s, 1.723, .59], [.636 * s, 1.928, .47], .127, bark, 0xd99357);
    plume(t, [.224 * s, 1.748, .665], [.558 * s, 1.886, .572], .065, brass, bone);
    plume(t, [.027 * s, 1.683, .975], [.316 * s, 1.816, .801], .064, bone, gold);
  }
  const eyes = t.joint([0, 1.624, .932], head);
  t.use(eyes);
  for (const s of sides) eye(t, [.17 * s, 1.633, .937], .072, .043, s * .28, 0x88fc8a);
  const crown = sides.map(s => antler(t, s, head));
  const lantern = t.joint([0, 1.859, .782], head);
  t.use(lantern).stem([[0, 1.822, .798, .044], [0, 2.005, .854, .036], [0, 2.149, .768, .028]],
    gold, metal);
  seed(t, [0, 2.178, .778], .156, 0xff6c16, 0xffee7d);
  t.mark("muzzle", [0, 2.19, .934]);

  // 各腿以对角步态交替支撑。根据胸腹高度解膝弯，踝部反向旋转让着地的蹄底保持水平。
  const legs = sides.flatMap(s => sides.map(front => {
    const x = .252 * s, z = .404 * front - .067;
    const hip = t.joint([x, .99, z]);
    const knee = t.joint([x, .546, z], hip);
    const ankle = t.joint([x, .13, z], knee);
    t.use(hip).stem([[x, 1.122, z, .156], [x, .898, z, .18], [x, .71, z, .091], [x, .516, z, .065]],
      (_, v) => mix(0xb1683a, bark, v));
    t.use(knee).stem([[x, .59, z, .082], [x, .469, z, .073], [x, .174, z, .052], [x, .111, z, .061]],
      (_, v) => mix(bark, 0x332136, v));
    t.stem([[x, .248, z, .071], [x, .211, z, .068]], gold, metal);
    t.use(ankle).lathe([[0, .08, .108, x, z + .032, 0x311e2c], [.071, .089, .108, x, z + .02, 0x573543],
      [.158, .056, .061, x, z]], bark, { seg: 7, sharp: .53 });
    return { hip, knee, ankle, s, front };
  }));
  return (p, m) => {
    const fall = ease(m.fall), ready = ease(m.windup), running = Math.max(m.attack, m.dash);
    const low = m.attackKind === "rush" || !m.attackKind;
    const high = m.attackKind === "aoe", flare = m.unfurl ?? Number(m.phase === 2);
    const swing = Math.sin(m.stride), trot = m.move * (1 - fall);
    const bob = .021 * Math.sin(3.3 * m.time) + .034 * swing ** 2 * trot;
    const lift = -.059 + bob - .111 * ready + .044 * running - .294 * fall;
    p.set(0, [0, 0, 0], [0, 0, 0], [1, 1 - .51 * fall, 1]);
    p.set(torso, [low ? .19 * ready + .081 * running : -.143 * ready + .132 * running,
      .065 * trot * swing, -.15 * m.hurt], [0, lift, -.061 * m.hurt]);
    p.set(tail, [.079 * Math.sin(m.time * 5), .4 * Math.sin(m.time * 4), 0]);
    p.set(head, [(low ? .558 : high ? -.33 : .327) * ready + (low ? .483 : -.39) * running
      + .076 * swing * trot - .112 * m.hurt + .424 * fall + .232 * (m.gather ?? 0), .054 * Math.sin(m.time * 1.56), 0]);
    p.set(eyes, [0, 0, 0], [0, 0, 0], [1, lid(m.time, m.hurt, fall), 1]);
    p.set(lantern, [-.32 * ready, 0, .093 * Math.sin(m.time * 3.2)], [0, 0, 0],
      [1 + .26 * ready, 1 + .48 * ready + .23 * flare, 1 + .26 * ready]);
    for (let i = 0; i < 2; i++) {
      p.set(crown[i], [.1 * running, sides[i] * (.29 * ready + .097 * flare), sides[i] * (-.124 * flare + .167 * ready)]);
    }
    for (const { hip, knee, ankle, s, front } of legs) {
      const phase = s * front, air = Math.max(0, swing * phase) ** 2 * trot;
      const up = .153 * air + (front > 0 && !low ? .206 * ready : 0);
      const down = .86 + lift - up, reach = .216 * phase * Math.cos(m.stride) * trot;
      const fold = -front * Math.acos(Math.min(.9999, Math.max(-.9999,
        (down * down + reach * reach - .444 ** 2 - .416 ** 2) / (2 * .444 * .416))));
      const bend = -Math.atan2(reach, down) - Math.atan2(.416 * Math.sin(fold), .444 + .416 * Math.cos(fold));
      p.set(hip, [bend, 0, 0], [0, lift, 0]);
      p.set(knee, [fold, 0, 0]);
      p.set(ankle, [-bend - fold, 0, 0]);
    }
  };
}
