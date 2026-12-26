import { Shape } from "../../../../vfx/weave/InkBatch";
import type { GuardPoint } from "../types";
import { arc, clearance, fraction, FULL, GOLD, IVORY, MINT, type Paint } from "./brush";

const OUT = 0xf568cb;
const GROUND = .116;

/** 暖金向内、紫红向外。尖端始终在判定边界内，入圈时不遮住脚下。 */
function arrows(p: Paint, at: GuardPoint, radius: number, exit: boolean) {
  const { ink, time, player, rich } = p;
  const n = exit && rich ? 8 : 4;
  const stroke = exit ? OUT : GOLD;
  const tip = exit ? 0xffc2ed : IVORY;
  const sign = exit ? 1 : -1;
  const stride = Math.min(.46, radius * .18);
  const head = radius - (exit ? .14 : stride + .13) + sign * .075 * Math.sin(time * 4.4);
  const tail = head - stride * sign;
  for (let i = 0; i < n; i++) {
    const angle = FULL * i / n;
    const dx = Math.sin(angle), dz = Math.cos(angle);
    const x = at.x + head * dx, z = at.z + head * dz;
    const light = clearance(player, x, z);
    for (let side = -1; side <= 1; side += 2) {
      const across = side * stride * .76;
      ink.line(at.x + tail * dx + across * dz, GROUND, at.z + tail * dz - across * dx,
        x, GROUND, z, .035, .092, stroke, light * .59, tip, light * .92);
    }
    if (rich) {
      const a = angle + Math.PI / n;
      ink.stamp(Shape.Crystal, at.x + Math.sin(a) * radius * .903, GROUND,
        at.z + Math.cos(a) * radius * .903, .105, .052, -a, stroke, .77, true);
    }
  }
}

/** 站入点保留一枚可辨认的群系印记。玩家站到中心后仅保留外围读数。 */
function emblem(p: Paint, at: GuardPoint) {
  const { ink, cue, tone, player, time } = p;
  const { x, z } = at;
  const light = clearance(player, x, z);
  if (light < .4) return;
  const y = GROUND + .01;
  if (cue.kind === "roots") {
    for (let i = -1; i <= 1; i++) {
      ink.stamp(Shape.Petal, x + i * .235, y, z - Math.abs(i) * .13, .319, .136,
        Math.PI / 2 - i * .85, i ? tone : IVORY, light * .77, true);
    }
  } else if (cue.kind === "bell") {
    // 钟口、钟肩和钟舌。
    arc(ink, at, .28, y, -1.48, 2.96, 7, .063, GOLD, .82 * light);
    for (let side = -1; side <= 1; side += 2) {
      ink.line(x + side * .28, y, z + .03, x + side * .383, y, z - .22, .054, .074, GOLD, light * .81);
    }
    ink.line(x - .39, y, z - .22, x + .39, y, z - .22, .054, .054, IVORY, .8 * light);
    ink.stamp(Shape.Pearl, x, y, z - .35, .119, .119, 0, IVORY, light * .83, true);
  } else if (cue.kind === "spores") {
    ink.stamp(Shape.Crescent, x, y, z, .39, .39, -.62, tone, .73 * light, true);
    ink.stamp(Shape.Pearl, x + .126, y, z + .152, .152, .152, 0, IVORY, light * .84, true);
  } else if (cue.kind === "tide") {
    ink.stamp(Shape.Vortex, x, y, z, .77, .77, -.45 * time, OUT, .57 * light, true);
  }
}

/** 连线只画在端点的空隙里。光珠沿线从锚点汇入首领，预备阶段用虚线。 */
function tether(p: Paint, at: GuardPoint, radius: number) {
  const { ink, cue, tone, rich, time, player } = p;
  const dx = cue.center.x - at.x, dz = cue.center.z - at.z;
  const distance = Math.hypot(dx, dz);
  // 首领可能贴到圈边。缩短重叠处的连线，不反向绘制或穿入本体。
  const span = distance - cue.radius - .14;
  if (span < .36) return;
  const start = Math.min(radius, .62 * span);
  const length = span - start;
  const ux = dx / distance, uz = dz / distance;
  const x0 = at.x + start * ux, z0 = at.z + start * uz;
  const curve = Math.min(.38, length * .09) * (cue.enemyId % 2 ? -1 : 1);
  const n = rich ? 12 : 6;
  const charging = cue.phase === "windup";
  let x = x0, y = GROUND, z = z0;
  for (let i = 1; i <= n; i++) {
    const u = i / n, bend = 4 * u * (1 - u);
    const bx = x0 + ux * length * u + uz * bend * curve;
    const bz = z0 + uz * length * u - ux * bend * curve;
    const by = GROUND + .21 * u + .17 * bend;
    if (!charging || i % 2 !== 0) {
      const alpha = (charging ? .32 : .48) * clearance(player, (x + bx) / 2, (z + bz) / 2);
      ink.line(x, y, z, bx, by, bz, .029, .047, tone, alpha, tone, alpha);
    }
    x = bx;
    y = by;
    z = bz;
  }
  if (charging) return;
  const count = rich ? 3 : 1;
  for (let i = 0; i < count; i++) {
    const u = (.54 + time * .8 + i / count) % 1, bend = 4 * u * (1 - u);
    const x = x0 + ux * length * u + uz * bend * curve;
    const z = z0 + uz * length * u - ux * bend * curve;
    const y = GROUND + .21 * u + .17 * bend;
    const light = clearance(player, x, z) * (.5 + .5 * bend);
    ink.stamp(Shape.Pearl, x, y, z, .095, .095, 0, tone, .86 * light);
    if (rich) ink.line(x - ux * .28, y, z - uz * .28, x, y, z, .006, .057, tone, .06, IVORY, .57 * light);
  }
}

export function drawAnchor(p: Paint) {
  const { cue, ink, rich } = p;
  const { anchor, anchorRadius: radius } = cue;
  if (!anchor || !(radius > 0)) return;
  const exit = cue.kind === "tide";
  // 最外侧不随读秒或干扰进度收缩，施法者脚底中心与圈边的关系才是走位依据。
  ink.stamp(Shape.Circle, anchor.x, GROUND, anchor.z, radius, radius, 0, exit ? OUT : GOLD, .88, true);
  arrows(p, anchor, radius, exit);
  emblem(p, anchor);
  const filled = fraction(cue.interference);
  if (filled > 0) {
    arc(ink, anchor, radius * .84, GROUND + .01, 0, FULL * filled,
      Math.ceil((rich ? 32 : 20) * filled), .072, MINT, .93);
  }
  tether(p, anchor, radius);
}
