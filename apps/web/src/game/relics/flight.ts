import type { CombatState } from "@spellweft/combat-core";
import { Shape, type InkBatch } from "../../vfx/weave/InkBatch";
import { clearance } from "../expedition/wards/view/brush";
import { BRASS, LIGHT } from "./crest";
import type { Carrier } from "./state";

/** 弹身由通用法术层负责；这里沿真实速度附加短促的金属翼片与孢粉，不外推位置。 */
export function traceRelic(ink: InkBatch, s: CombatState, c: Carrier, tone: number) {
  if (c.last === null || s.time - c.last > 2.5 || s.projectiles.length > 120) return;
  const key = "relic." + c.id;
  const player = s.player.position;
  let marked = 0;
  for (const shot of s.projectiles) {
    if (!shot.alive || shot.owner !== "player" || shot.spellId !== key) continue;
    if (++marked > 12 || ink.quads > 66) break;
    const { x, y, z } = shot.position;
    if (Math.abs(x - player.x) > 19 || Math.abs(z - player.z) > 14) continue;
    const v = shot.velocity;
    const yaw = Math.atan2(v.z * ink.upZ + v.y * ink.upY, v.x);
    const light = clearance(player, x, z) * Math.min(1, Math.max(0, shot.lifetime - shot.age) * 8);
    const phase = shot.age * 12 + shot.id % 13;
    switch (c.id) {
      case "forest":
        ink.stamp(Shape.Petal, x, y, z, .22, .076, yaw + .27 * Math.sin(phase), tone, .72 * light);
        break;
      case "mine":
        if (shot.radius < .24) {
          ink.stamp(Shape.Crystal, x, y, z, .19, .087, yaw, BRASS, .78 * light);
          break;
        }
        // 三圈明暗相间的螺牙共用火钻轴线，碎裂后只保留细小铜屑。
        ink.stamp(Shape.Needle, x, y, z, .49, .28, yaw, BRASS, .88 * light);
        for (let i = 0; i < 3; i++) {
          const along = .09 + i * .15, tooth = phase * 2.25 - i * 1.17;
          const u = x - along * Math.cos(yaw), h = along * Math.sin(yaw);
          ink.stamp(Shape.Crystal, u, y - h * ink.upY, z - h * ink.upZ,
            .16 + .1 * Math.cos(tooth), .043, yaw + 1.15, i % 2 ? LIGHT : tone, .87 * light);
        }
        break;
      case "fungal": {
        const wing = .83 + .23 * Math.sin(phase);
        ink.stamp(Shape.Petal, x, y, z, .33, .14, yaw + wing, tone, .85 * light);
        ink.stamp(Shape.Petal, x, y, z, .33, .14, yaw - wing, tone, .85 * light);
        ink.stamp(Shape.Pearl, x, y, z, .15, .15, 0, LIGHT, .84 * light);
        break;
      }
      case "ice":
        ink.stamp(Shape.Needle, x, y, z, .35, .15, yaw, tone, .69 * light);
        ink.stamp(Shape.Petal, x, y, z, .23, .08, yaw - .67, LIGHT, .78 * light);
        break;
      case "ruins":
        ink.stamp(Shape.Bolt, x, y, z, .4, .28, yaw, BRASS, .87 * light);
        break;
      case "abyss":
        ink.stamp(Shape.Crescent, x, y, z, .19, .19, phase * .6, tone, .65 * light);
        ink.stamp(Shape.Star, x, y, z, .22, .28, phase * .55, LIGHT, .89 * light);
        break;
    }
  }
}
