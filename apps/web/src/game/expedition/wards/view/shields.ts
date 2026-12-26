import { Shape } from "../../../../vfx/weave/InkBatch";
import { arc, clearance, fraction, FULL, GOLD, IVORY, type Paint } from "./brush";

/** 环境强化用贴地双瓣表示。首领的星冠单独在上层，继承的护体也能辨认强化。 */
function inlay(p: Paint, x: number, z: number, a: number, light: number) {
  if (!p.cue.boosted) return;
  const dx = Math.sin(a), dz = Math.cos(a);
  for (let side = -1; side <= 1; side += 2) {
    p.ink.line(x + dx * .22 + side * dz * .112, .121, z + dz * .22 - side * dx * .112,
      x, .174, z, .016, .067, p.tone, light * .42, IVORY, light * .86);
  }
}

/** 甲壳按判定方向展开，一整片后背留空，耐久只改变高度和明暗。 */
function carapace(p: Paint, radius: number, energy: number) {
  const { ink, cue, rich, tone, player } = p;
  const { center, halfAngle, yaw } = cue;
  if (!(halfAngle > 0)) return;
  const count = rich ? 7 : 5;
  const halfPlate = halfAngle / count;
  const start = yaw - halfAngle;
  const charging = cue.phase === "windup";
  if (!charging) arc(ink, center, radius, .141, start, halfAngle * 2, count * 2, .068, tone, .77);

  for (let i = 0; i < count; i++) {
    const a = start + (2 * i + 1) * halfPlate;
    const dx = Math.sin(a), dz = Math.cos(a);
    const x = center.x + dx * radius, z = center.z + dz * radius;
    const central = i === (count - 1) / 2;
    const light = clearance(player, x, z) * (.46 + .54 * energy);
    if (charging) {
      const gap = halfPlate * .26;
      const from = i === 0 ? a - halfPlate : a - halfPlate + gap;
      const to = i === count - 1 ? a + halfPlate : a + halfPlate - gap;
      arc(ink, center, radius, .141, from, to - from, 2, .047, tone, .49);
    }
    inlay(p, x, z, a, light);
    const y = .22 + energy * (central ? .58 : .37);
    const u = x + dx * .097, v = z + dz * .097;

    for (let side = -1; side <= 1; side += 2) {
      const angle = a + side * halfPlate * .86;
      const bx = center.x + radius * Math.sin(angle), bz = center.z + radius * Math.cos(angle);
      ink.line(bx, .152, bz, bx, y * .76, bz, .025, .048, tone, light * .45, GOLD, light * .76);
      ink.line(bx, y * .76, bz, u, y, v, .048, .063, tone, light * .76, IVORY, light);
      if (rich && !charging) {
        ink.line(x, .16, z, bx, y * .76, bz, .031, .093, 0xc77e33, .21 * light, tone, .29 * light);
      }
    }
    ink.stamp(Shape.Crystal, u, y * .71, v, .062, central ? .18 : .1, 0,
      central ? IVORY : tone, light * .84);
    if (central && cue.boss) {
      ink.stamp(Shape.Star, u, y + .07, v, .135, .169, 0, GOLD, .85 * light);
    }
  }
}

/** 枝杈、月翅、霜羽、钟舌、潮纹分别贴着本体外沿，中央留给角色动作和受击。 */
function crest(p: Paint, x: number, z: number, angle: number, height: number, light: number) {
  const { ink, cue, rich, tone, time } = p;
  const dx = Math.sin(angle), dz = Math.cos(angle);
  const top = .145 + height;
  switch (cue.kind) {
    case "roots": {
      const u = x + dx * .114, v = z + dz * .114;
      ink.line(x, .145, z, u, top, v, .082, .03, 0x55a25c, .57 * light, tone, .85 * light);
      for (let side = -1; side <= 1; side += 2) {
        const bx = u + side * dz * .183, bz = v - side * dx * .183;
        ink.line(x, .145 + height * .34, z, bx, top + .07, bz, .041, .019, tone, .61 * light, IVORY, .84 * light);
        if (rich) ink.stamp(Shape.Petal, bx, top + .07, bz, .146, .062, side * .89, tone, .89 * light);
      }
      ink.stamp(Shape.Pearl, u, top + .025, v, .088, .114, 0, GOLD, .87 * light);
      break;
    }
    case "spores": {
      ink.stamp(Shape.Crescent, x, top, z, .235, .207, -.54 + .37 * dx, tone, .72 * light);
      const rise = .22 + .057 * Math.sin(time * 3 + angle);
      ink.stamp(Shape.Pearl, x + .079, top + .09, z, .114, .114, 0, IVORY, light);
      if (rich) {
        ink.stamp(Shape.Pearl, x - .14, top + rise, z, .066, .073, 0, tone, light * .77);
        ink.stamp(Shape.Petal, x + .26, top - .07, z, .18, .063, .84, 0xe886ec, light * .7);
      }
      break;
    }
    case "ice": {
      const lean = -.36 * dx;
      ink.stamp(Shape.Crystal, x, top, z, .134, height, lean, tone, .79 * light);
      ink.stamp(Shape.Crystal, x - .033, top + .033, z, .041, height * .83, lean, 0xe1ffff, .91 * light);
      if (rich) {
        for (let side = -1; side <= 1; side += 2) {
          ink.stamp(Shape.Crystal, x + side * .136, top - height * .31, z,
            .066, height * .58, lean - side * .55, tone, .69 * light);
        }
      }
      break;
    }
    case "bell": {
      for (let side = -1; side <= 1; side += 2) {
        const u = x + side * dz * .205, v = z - side * dx * .205;
        ink.line(u, .188, v, x, top + .113, z, .052, .027, tone, .77 * light, IVORY, light);
      }
      ink.stamp(Shape.Pearl, x + .049 * Math.sin(time * 5), top - .05, z, .084, .119, 0, IVORY, .95 * light);
      if (rich) ink.stamp(Shape.Clasp, x, top, z, .32, .144, 0, GOLD, .68 * light);
      break;
    }
    case "tide": {
      ink.stamp(Shape.Crescent, x, top, z, .31, .161, angle + .31, tone, .76 * light);
      ink.stamp(Shape.Star, x, top + .065, z, .124, .161, -.4 * angle, 0xefe0ff, .8 * light);
      if (rich) {
        ink.line(x + dz * .32, .155, z - dx * .32, x, top, z,
          .012, .11, 0x6979ff, .19 * light, tone, .59 * light);
      }
      break;
    }
  }
}

export function drawShield(p: Paint) {
  const { ink, cue, elapsed, tone, rich, player, time } = p;
  const windup = cue.phase === "windup";
  const integrity = cue.maxShield > 0 ? fraction(cue.shield / cue.maxShield) : 1;
  const energy = windup ? .26 + .54 * elapsed : .31 + .69 * integrity;
  const r = cue.radius + (cue.boss ? .39 : .27);
  if (cue.kind === "carapace") {
    carapace(p, r, energy);
    return;
  }
  const count = cue.kind === "ice" ? 6 : cue.kind === "spores" || cue.kind === "tide" ? 3 : 4;
  const step = FULL / count;
  const shift = cue.kind === "tide" ? time * .65 : Math.PI / count;
  for (let i = 0; i < count; i++) {
    const angle = shift + step * i;
    const x = cue.center.x + Math.sin(angle) * r, z = cue.center.z + Math.cos(angle) * r;
    const light = clearance(player, x, z) * (.46 + energy * .54);
    const height = (.24 + energy * .23) * (.91 + .09 * Math.sin(angle + time * 3));
    const span = step * (windup ? .25 + .48 * elapsed : .82);
    arc(ink, cue.center, r, .148, angle - span / 2, span, rich ? 5 : 3, .046, tone, light * .56);
    inlay(p, x, z, angle, light);
    crest(p, x, z, angle, height, light);
    if (cue.boss) {
      ink.stamp(Shape.Star, x, .32 + height, z, .12, .168, 0, GOLD, .64 * light);
    }
  }
}
