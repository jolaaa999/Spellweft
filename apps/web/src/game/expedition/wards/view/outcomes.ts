import { Shape } from "../../../../vfx/weave/InkBatch";
import { clearance, FULL, IVORY, MINT, type Paint } from "./brush";

/** 结算时间完全来自该阶段自己的计时，不在表现层另存敌人或排延迟任务。 */
export function drawOutcome(p: Paint) {
  const { cue, ink, elapsed, tone, player, rich, motion } = p;
  const { x, z } = cue.center;
  const f = 1 - elapsed;
  if (f <= .005) return;
  const t = motion ? elapsed : .13;
  const r = cue.radius + .25;
  if (cue.phase === "healed" && cue.healed > 0) {
    // 向内收拢的叶片和升起的青玉十字，只在确实恢复生命时出现。
    for (let side = -1; side <= 1; side += 2) {
      const u = x + side * (r + .22 * (1 - t)), y = .49 + t * .86;
      const a = clearance(player, u, z) * (1 - elapsed * elapsed);
      const h = ink.upY * .176, s = ink.upZ * .176;
      ink.line(u - .159, y, z, u + .159, y, z, .061, .061, MINT, a);
      ink.line(u, y - h, z - s, u, y + h, z + s, .061, .061, MINT, a);
      if (rich) {
        ink.stamp(Shape.Glow, u, y, z, .41, .42, 0, MINT, .29 * a);
        ink.stamp(Shape.Petal, u + side * .306 * (1 - t), y - .332, z, .26, .084, side * .72, tone, .77 * a);
      }
    }
    return;
  }

  const broken = cue.phase === "broken";
  const n = rich ? 9 : 5;
  for (let i = 0; i < n; i++) {
    const a = cue.kind === "carapace" ? cue.yaw + ((i + .5) * 2 / n - 1) * cue.halfAngle : FULL * i / n;
    const dx = Math.sin(a), dz = Math.cos(a);
    const fall = Math.min(1, t * 1.71 + (i % 3) * .057);
    const radius = r + (broken ? (.24 + (i % 3) * .13) * (2 - fall) * fall : -.12 * t);
    const u = x + dx * radius, v = z + dz * radius;
    const light = f * clearance(player, u, v);
    if (broken) {
      const y = .143 + .27 * (1 - fall) + 1.25 * fall * (1 - fall);
      ink.stamp(Shape.Crystal, u, y, v, .177 * f + .04, .073, a + 4 * fall, tone, .83 * light);
      if (rich && fall < .9) {
        ink.line(u - dx * .22, y - .083, v - dz * .22, u, y, v, .006, .066, tone, .08 * light, IVORY, .77 * light);
      }
    } else {
      ink.stamp(Shape.Pearl, u, .32 + .18 * t, v, .069, .082, 0, tone, .48 * light);
    }
  }
}
