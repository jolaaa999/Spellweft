import type { Motion, Pose, Tool } from "../sculpt";
import { brass, gold, metal, sides } from "./carving";

type Step = (p: Pose, m: Motion, sway: number, lift: number, lean: number) => void;

function boot(t: Tool, x: number, knee: number) {
  t.lathe([[.105, .055, .055, x], [knee - .03, .063, .063, x], [knee + .023, .067, .072, x]],
    0x49313a, { seg: 7 });
  t.lathe([[.128, .067, .071, x], [.159, .073, .077, x], [.178, .084, .084, x], [.199, .076, .078, x]],
    (_, v) => v > .8 ? 0xe69954 : v > .4 ? 0x985033 : 0x6a3630, { seg: 8 });
}

/** Broad heel and upturned toe on the same, flat, sole. */
function sole(t: Tool, x: number) {
  t.lathe([
    [.002, .079, .126, x, .035, 0x3a2030], [.031, .092, .139, x, .04, 0x4a2428],
    [.041, .094, .142, x, .041, 0xe49a50], [.068, .092, .14, x, .043, 0x9c5031],
    [.1, .084, .122, x, .033, 0xb96034], [.127, .074, .092, x, .01, 0x743329],
    [.157, .066, .071, x, 0, 0x723c32],
  ], 0x9d5435, { seg: 8, sharp: .38 });
}

function greave(t: Tool, x: number) {
  t.lathe([[.138, .125, .133, x], [.23, .155, .164, x], [.34, .168, .159, x], [.46, .128, .14, x]],
    0x503e6e, { seg: 9, sharp: .73 });
  t.lathe([[.245, .169, .179, x, 0, 0x513b69], [.31, .182, .2, x, .02, 0x8870a8],
    [.44, .202, .218, x, .025, 0x9f85c7], [.483, .18, .17, x, .015, 0x735486]],
    0x8b6fb5, { seg: 8, sharp: .82 });
  t.lathe([[.27, .183, .203, x, .014, brass], [.294, .192, .207, x, .018, gold],
    [.31, .19, .207, x, .02, 0xe29041]], brass, { ...metal, seg: 8 });
}

function paw(t: Tool, x: number) {
  t.lathe([[.003, .194, .222, x, .035, 0x392e50], [.071, .214, .252, x, .051, 0x554470],
    [.166, .192, .205, x, .026, 0x7c69a1], [.243, .154, .155, x, -.006, 0x66557f]],
    0x655388, { seg: 9, sharp: .8 });
  for (let i = -1; i <= 1; i++) {
    const toe = x + i * .128, z = .252 - Math.abs(i) * .045;
    t.lathe([[.004, .051, .068, toe, z, 0x493d69], [.042, .07, .091, toe, z, 0x8467ad],
      [.126, .065, .085, toe, z - .016, 0xa182ba], [.173, .046, .058, toe, z - .088, 0x69517e]],
      0x766098, { seg: 6, sharp: .89 });
  }
}

/**
 * Start with straight legs. Splay in the lateral plane, solve two links in the sagittal plane,
 * then undo the compound angle in reverse at the ankle. The sole stays horizontal on support.
 * Upper body counter-rotation lives on a sibling pelvis joint, so aiming never drags the feet.
 */
export function walkers(t: Tool, heavy = false): Step {
  const hip = heavy ? .708 : .41, ankle = heavy ? .16 : .094;
  const thigh = heavy ? .338 : .193, shin = heavy ? .309 : .18;
  const knee = ankle + shin, top = knee + thigh;
  const legs = sides.map(s => {
    const x = s * (heavy ? .278 : .14);
    const roll = t.joint([x, top, 0], 0);
    const femur = t.joint([x, top, 0], roll);
    const calf = t.joint([x, knee, 0], femur);
    const pitch = t.joint([x, ankle, 0], calf);
    const foot = t.joint([x, ankle, 0], pitch);
    t.use(femur);
    if (heavy) {
      t.lathe([[knee - .095, .119, .144, x], [knee + .046, .181, .182, x],
        [top - .067, .205, .187, x], [top + .062, .162, .152, x]], 0x483869, { seg: 9, sharp: .72 });
    } else {
      t.lathe([[knee - .041, .052, .062, x], [knee + .012, .079, .08, x],
        [top - .028, .091, .092, x], [top + .026, .07, .072, x]], 0x463143, { seg: 7 });
    }
    t.use(calf);
    if (heavy) greave(t, x);
    else boot(t, x, knee);
    t.use(foot);
    if (heavy) paw(t, x);
    else sole(t, x);
    return { s, roll, femur, calf, pitch, foot };
  });

  return (p, m, sway, lift, lean) => {
    const walking = m.move * (1 - m.fall) * (1 - .76 * m.windup);
    const c = Math.cos(m.stride), r = Math.sin(m.stride);
    const right = Math.sin(m.steer), forward = Math.cos(m.steer);
    // During contact the foot must travel pi / (radians per metre). On the return stroke
    // round both ends of the swing, matching support velocity just before the next landing.
    const support = Math.asin(c) * 2 / Math.PI;
    const reach = walking * Math.PI / (2 * (heavy ? 4.65 : 7.4));
    for (const leg of legs) {
      const swing = Math.max(0, -r * leg.s);
      const path = swing > 0 ? c * (1 + swing * (.53 - .45 * swing)) : support;
      const step = path * leg.s * reach;
      const high = swing * swing * walking * (heavy ? .135 : .107);
      const side = Math.max(heavy ? -.066 : -.043, step * right * leg.s);
      const dx = side * leg.s - sway, dz = step * forward - lean;
      const down = hip + lift - ankle - high;
      const vertical = Math.hypot(dx, down);
      const lateral = Math.atan2(dx, down);
      const distance = Math.max(Math.abs(thigh - shin) + .0001, Math.min(thigh + shin - .0001, Math.hypot(vertical, dz)));
      const fold = Math.acos((distance * distance - thigh * thigh - shin * shin) / (2 * thigh * shin));
      const bend = -Math.atan2(dz, vertical) - Math.atan2(shin * Math.sin(fold), thigh + shin * Math.cos(fold));
      p.set(leg.roll, [0, 0, lateral], [sway, lift + hip - top, lean]);
      p.set(leg.femur, [bend, 0, 0]);
      p.set(leg.calf, [fold, 0, 0]);
      p.set(leg.pitch, [-bend - fold, 0, 0]);
      p.set(leg.foot, [0, 0, -lateral]);
    }
  };
}
