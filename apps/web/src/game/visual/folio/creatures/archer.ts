import type { Animate, Pose, Tool, V } from "../sculpt";
import { bone, brass, ease, eye, fold, gold, jewel, mantle, metal, mix, sides, small } from "./carving";
import { cowl } from "./hood";
import { walkers } from "./stride";

const jade = 0x327462, pine = 0x163441, leather = 0x69362d, maple = 0xff8133;
const nock = .328, tip = .395, grip = .146, height = .68;
const shoulder: V = [.176, height, 0];

function skull(t: Tool) {
  cowl(t, 1.073, jade, 0x73a477, pine);
  t.lathe([[.876, .114, .092, 0, .159, 0xa87553], [.923, .188, .139, 0, .154, 0xf0b878],
    [.973, .263, .183, 0, .141, bone], [1.067, .295, .207, 0, .121, 0xfde5bd],
    [1.164, .282, .195, 0, .102, 0xffefd4], [1.263, .225, .146, 0, .084, bone],
    [1.328, .109, .098, 0, .047, 0xd39b65]], bone, { seg: 14, sharp: .27 });
  for (let i = -1; i <= 1; i++) {
    const x = .082 * i, z = .268 - .021 * i * i;
    t.lathe([[.834 + i * i * .016, .032, .044, x, z, 0xc58762], [.863, .041, .05, x, z],
      [.943, .042, .045, x, z]], bone, { seg: 6 });
  }
  for (const s of sides) {
    const socket: V = [s * .136, 1.042, .302];
    t.oval(socket, [.108, .088, .039], 0x27172a, { seg: 10, rows: 6, rotation: [-.22, s * .34, s * .33] });
    fold(t, [[.024 * s, 1.063, .341, 0, .014, 0], [.081 * s, 1.101, .338, 0, .037, -.013],
      [.209 * s, 1.166, .245, 0, .036, -.022], [.256 * s, 1.129, .202, 0, .009, -.004]],
      [0, .005, .032], u => u === .5 ? 0xfff1d3 : 0xd2a072);
    // Paired inlaid leaves on the bone forehead.
    jewel(t, [s * .088, 1.184, .278], .019, .046, .011, 0xd99850, 0,
      { ...metal, rotation: [-.42, .21 * s, -.59 * s], pivot: [s * .088, 1.184, .278] });
  }
  fold(t, [[0, .928, .307, .044, 0, 0], [0, .943, .323, .044, 0, 0],
    [0, .988, .336, .008, 0, 0]], [0, 0, .003], 0x432033);
  jewel(t, [0, 1.216, .28], .033, .072, .023, 0xd29d61, 0, { rotation: [-.55, 0, 0], pivot: [0, 1.216, .28] });

  // Burnt orange maple brooch tucked into the hood, with a turned-up central blade.
  for (let i = -1; i <= 1; i++) {
    const x = -.235, y = 1.335, z = .105;
    const dx = -.175 + .091 * i, dy = .016 + .123 * i, dz = -.045 + .03 * i;
    fold(t, [[x, y, z, 0, .005, .004], [x + dx * .49, y + dy * .46, z + dz * .5, -.23 * dy, .043, .054],
      [x + dx * .75, y + dy * .69, z + dz * .7, -.31 * dy, .056, .047],
      [x + dx, y + dy, z + dz, .002, .002, .002]], [0, .02, .038], u => u === .5 ? gold : maple);
  }
}

function quiver(t: Tool) {
  t.stem([[.011, .384, -.213, .084], [-.063, .474, -.258, .11], [-.314, .762, -.293, .117]],
    leather, { seg: 8 });
  t.stem([[-.272, .715, -.287, .119], [-.309, .75, -.293, .123], [-.327, .77, -.296, .12]],
    (_, v) => v === .5 ? gold : brass, { ...metal, seg: 8 });
  for (let i = -1; i <= 1; i++) {
    const x = -.459 + .053 * i, y = .942 + .028 * i, z = -.327 + .066 * i;
    t.stem([[-.262 + .041 * i, .69, z, .017], [x, y, z, .012]], 0x9d603f, { seg: 5 });
    fold(t, [[x + .094, y - .121, z, 0, 0, .006], [x + .053, y - .053, z, .032, .027, .018],
      [x - .006, y + .003, z, .031, .018, .023]], [0, .006, -.01],
      (_, v) => v < .5 ? 0xb97854 : bone);
  }
}

function bow(t: Tool) {
  t.stem([[.174, height, .013, .065], [.226, .58, .169, .064], [.193, .61, .303, .044],
    [grip, .665, .482, .039]], bone, { seg: 6 });
  t.stem([[.198, .607, .288, .068], [.16, .652, .412, .058]], leather, { seg: 7 });
  for (const s of sides) {
    const y = height;
    t.stem([[grip, y, .477, .033], [grip, y + .133 * s, .483, .039], [grip, y + .211 * s, .529, .037],
      [grip, y + .313 * s, .492, .029], [grip, y + .408 * s, tip, .019], [grip, y + .444 * s, .421, .008]],
      (u, v) => v === 1 ? gold : mix(0x75332a, 0xd3853e, .53 + .44 * Math.cos(u * Math.PI * 2)), { seg: 8 });
    t.stem([[grip, y + .083 * s, .478, .043], [grip, y + .13 * s, .483, .047], [grip, y + .15 * s, .491, .04]],
      (_, v) => v === .5 ? gold : brass, { ...metal, seg: 7 });
    t.oval([grip, y + .408 * s, tip], [.03, .036, .026], gold, { ...small, ...metal });
  }
  t.oval([grip, height - .02, .452], [.067, .077, .057], bone, { seg: 8, rows: 5 });
  for (let i = -1; i <= 1; i++) {
    t.stem([[grip + .039, .656 + .03 * i, .468, .018], [grip + .015, .654 + .03 * i, .517, .017],
      [grip - .027, .653 + .03 * i, .513, .015]], bone, { seg: 5 });
  }
  t.mark("muzzle", [grip - .03, height + .036, .577]);
}

function drawHand(t: Tool, spine: number) {
  // Both segments are authored on +Z. Their shared elbow follows the string, including during recoil.
  const upper = t.joint([0, 0, 0], spine);
  t.use(upper).stem([[0, 0, 0, .071], [0, 0, .098, .051], [0, 0, .218, .048]], bone, { seg: 6 });
  const lower = t.joint([0, 0, 0], spine);
  t.use(lower).stem([[0, 0, -.02, .049], [0, 0, .055, .044], [0, 0, .19, .034]],
    bone, { seg: 6 });
  t.stem([[0, 0, .069, .058], [0, 0, .146, .062], [0, 0, .166, .055]],
    (_, v) => v === 1 ? brass : leather, { seg: 7 });
  t.oval([0, 0, .214], [.053, .062, .048], bone, small);
  function link(p: Pose, id: number, x: number, y: number, z: number, dx: number, dy: number, dz: number) {
    p.set(id, [-Math.atan2(dy, Math.hypot(dx, dz)), Math.atan2(dx, dz), 0],
      [x, y, z], [1, 1, Math.hypot(dx, dy, dz) / .219]);
  }
  return (p: Pose, x: number, y: number, z: number) => {
    const sx = -.188, sy = .669, sz = .041;
    const dx = x - sx, dy = y - sy, dz = z - sz;
    const d = Math.hypot(dx, dy, dz);
    const bend = Math.sqrt(Math.max(.0001, .224 ** 2 - .25 * d * d));
    const ex = sx + dx * .5 - dz * bend * .89 / d;
    const ey = sy + dy * .5 - bend * .45;
    const ez = sz + dz * .5 + dx * bend * .89 / d;
    link(p, upper, sx, sy, sz, ex - sx, ey - sy, ez - sz);
    link(p, lower, ex, ey, ez, x - ex, y - ey, z - ez);
  };
}

export function archer(t: Tool): Animate {
  const step = walkers(t);
  const spine = t.joint([0, .41, 0], 0);
  t.use(spine).lathe([[.329, .225, .182, 0, -.012, 0x633125], [.384, .22, .16, 0, -.015, 0x974a2f],
    [.501, .185, .142, 0, 0, 0x75312b], [.633, .207, .144, 0, 0, 0x483035],
    [.697, .228, .141, 0, 0, 0x8a4832], [.755, .15, .12]], leather, { seg: 10 });
  t.lathe([[.452, .202, .161], [.501, .202, .157], [.523, .2, .158]], 0x472630, { seg: 9 });
  jewel(t, [0, .482, .164], .064, .056, .028, gold);
  t.lathe([[.648, .14, .187, -.029, .046, 0x913621], [.714, .267, .213, 0, .015, 0xf36c28],
    [.772, .296, .213, 0, .013, 0xa73d28], [.824, .26, .201, 0, .016, 0xf58332]],
    maple, { seg: 12 });
  const cape = t.joint([0, .726, -.104], spine);
  t.use(cape);
  mantle(t, .737, .46, .365, jade, 0x75a056, 5);
  fold(t, [[-.078, .778, -.157, .062, 0, -.006], [.034, .566, -.338, .071, 0, 0],
    [.009, .39, -.504, .056, 0, 0], [-.041, .343, -.523, .003, 0, 0]], [0, .006, -.019], maple);
  t.use(spine);
  quiver(t);
  const head = t.joint([0, .79, .01], spine);
  t.use(head);
  skull(t);
  const eyes = t.joint([0, 1.05, .338], head);
  t.use(eyes);
  for (const s of sides) eye(t, [s * .124, 1.039, .345], .03, .036, 0, 0xff6b08);
  const arm = t.joint(shoulder, spine);
  t.use(arm);
  bow(t);
  const line = t.joint([grip, height, tip], arm);
  t.use(line);
  for (const s of sides) t.stem([[grip, height + .408 * s, tip, .006],
    [grip - .039, height + .033, nock, .006]], 0xe7c58a, { seg: 4 });
  const arrow = t.joint([grip - .039, height + .033, nock], arm);
  const ax = grip - .039, ay = height + .033;
  t.use(arrow).stem([[ax, ay, nock, .012], [ax, ay, .796, .012]], 0xe8b569, { seg: 5 });
  t.stem([[ax, ay, .777, .037], [ax, ay, .812, .044], [ax, ay, .881, .002]], bone, { ...metal, seg: 4 });
  const hand = drawHand(t, spine);

  return (p, m) => {
    const fall = ease(m.fall), release = m.attack, pull = ease(m.windup);
    const aim = Math.max(pull, ease(release * 1.83));
    const run = m.move * (1 - fall), stride = run * Math.cos(m.stride);
    const sway = .028 * run * Math.sin(m.stride), breath = Math.sin(m.time * 3.71);
    const lift = .009 * breath - .039 * stride ** 2 - .043 * pull - .053 * m.hurt - .104 * fall;
    const lean = .023 * run - .022 * pull - .051 * m.hurt;
    const turn = -.247 * aim + .115 * stride;
    p.set(0, [.12 * fall, -.17 * fall, 1.49 * fall], [.344 * fall, .362 * fall ** 1.7, 0]);
    step(p, m, sway, lift, lean);
    p.set(spine, [.112 * run - .17 * m.hurt - .09 * release, turn, -.087 * pull], [sway, lift, lean]);
    p.set(cape, [.074 * breath + .46 * run + .32 * release, .21 * stride, .09 * stride]);
    p.set(head, [-.304 - .076 * run + .086 * pull - .31 * m.hurt + .38 * fall,
      -.88 * turn + .087 * Math.sin(m.time * 1.8) * (1 - aim), .094 * pull + .057 * stride]);
    p.set(eyes, [0, 0, 0], [0, 0, 0], [1, 1 - .87 * fall - .12 * m.hurt, 1]);

    const pitch = .307 * (1 - aim) + .136 * stride - .072 * aim + .29 * m.hurt;
    const yaw = .167 * (1 - aim) - turn + .035 * release;
    const draw = .137 * pull;
    p.set(arm, [pitch, yaw, 0]);
    p.set(line, [0, 0, 0], [0, 0, 0], [1, 1, 1 + draw / (tip - nock)]);
    const size = .003 + .997 * ease(m.windup * 5);
    p.set(arrow, [0, 0, 0], [0, 0, -draw], [size, size, size]);
    const cp = Math.cos(pitch), sp = Math.sin(pitch), cy = Math.cos(yaw), sy = Math.sin(yaw);
    const z = .033 * sp + (nock - draw) * cp;
    hand(p, shoulder[0] + (ax - shoulder[0]) * cy + z * sy, height + .033 * cp - (nock - draw) * sp,
      z * cy - (ax - shoulder[0]) * sy);
  };
}
