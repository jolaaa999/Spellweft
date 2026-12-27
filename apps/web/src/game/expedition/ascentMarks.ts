import type { CombatState } from "@spellweft/combat-core";
import type { Scene } from "@babylonjs/core";
import { InkBatch, Shape } from "../../vfx/weave/InkBatch";
import { scoutOf } from "./opposition";
import { arc, clearance, FULL } from "./wards/view/brush";
import { wardTier } from "./wards/director";

/** 不给斥候更换碰撞体或材质。足下断环、头上星镞，与第三阶段守卫的轨道共用一个绘制批次。 */
export class AscentMarks {
  private ink?: InkBatch;
  private readonly motion = typeof window === "undefined" ||
    !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

  constructor(private readonly scene: Scene) {}

  update(s: CombatState, dt: number) {
    if ((wardTier(s) ?? 0) < 2 || !s.player.alive || s.run.bossDefeated) return this.reset();
    if (this.ink?.quads && dt <= 0) return;
    const player = s.player.position;
    const t = this.motion ? s.time : 0;
    let seen = 0;
    for (const e of s.enemies) {
      const crown = e.isBoss && e.ai.phase === 3;
      if (!e.alive || (!crown && !scoutOf(e))) continue;
      const { x, z } = e.position;
      if (Math.abs(x - player.x) > 21 || Math.abs(z - player.z) > 17) continue;
      const ink = this.ink ??= new InkBatch(this.scene, 128, "scenery.ascent");
      if (!seen++) ink.begin();
      const tint = crown ? 0xff8377 : 0xdb8bff;
      const alpha = clearance(player, x, z);
      const d = e.radius + (crown ? .43 : .19);
      const sections = crown ? 5 : 3;
      const step = FULL / sections;
      const y = (crown ? 2.86 : 1.26) + e.radius * .67;
      const body = crown ? .2 : .128;
      for (let i = 0; i < sections; i++) {
        const a = i * step + t * (crown ? -.58 : .7);
        arc(ink, e.position, d, .095, a, step * .67, crown ? 8 : 5, .048, tint, alpha * .82);
        const u = x + Math.sin(a) * d, v = z + Math.cos(a) * d;
        ink.stamp(Shape.Crystal, u, .116, v, body, body * .54, a, 0xffdf8d, alpha);
        if (crown) {
          ink.stamp(Shape.Crystal, u, 1.1 + .25 * Math.sin(2*a), v, .25, .065, a, tint, .78 * alpha);
        }
      }
      ink.stamp(Shape.Star, x, y, z, body * 1.3, body * 1.65, 0, 0xffe5a5, alpha);
      ink.stamp(Shape.Glow, x, y, z, body * 2.7, body * 3, 0, tint, alpha * .54);
    }
    if (seen) this.ink!.flush();
    else this.reset();
  }

  reset() {
    if (this.ink?.quads) {
      this.ink.begin();
      this.ink.flush();
    }
  }

  dispose() {
    this.ink?.dispose();
    this.ink = undefined;
  }
}
