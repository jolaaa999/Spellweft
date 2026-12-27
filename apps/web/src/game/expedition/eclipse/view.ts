import type { Scene } from "@babylonjs/core";
import type { CombatState } from "@spellweft/combat-core";
import { InkBatch } from "../../../vfx/weave/InkBatch";
import { aftermath, drawBar, drawFan, drawSeal, type Paint } from "./paint";
import { project } from "./patterns";
import { AFTER, chained, pattern, windup, type EclipseState, type Pulse } from "./state";

/** 叠钟两道内外边与菌盖五簇是最密集的两种阵形。只在有预警时延迟分配一个批次。 */
export class EclipseView {
  private ink?: InkBatch;
  private disposed = false;
  private last?: Pulse;
  private remaining = 0;
  private readonly motion = typeof window === "undefined" ||
    !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

  constructor(private readonly scene: Scene) {}

  update(record: EclipseState | undefined, s: CombatState, dt: number, quality: number): void {
    if (this.disposed) return;
    const p = record?.pulse;
    if (!record || !p || !s.player.alive || s.run.phase === "victory" || s.run.phase === "gameover") {
      this.reset();
      return;
    }
    if (!(dt > 0) && p === this.last && p.remaining === this.remaining) return;
    this.last = p;
    this.remaining = p.remaining;
    const ink = this.ink ??= new InkBatch(this.scene, 512, "scenery.eclipse");
    const duration = p.phase === "warning" ? windup(record.cycle, p) : AFTER;
    const paint: Paint = { ink, pulse: p, player: s.player.position, rich: quality >= .5,
      motion: this.motion, t: Math.max(0, Math.min(1, 1 - p.remaining / duration)) };
    const { parts, seal } = project(p, p.turn, pattern(record.cycle, p));
    ink.begin();
    if (p.phase === "warning") {
      for (const part of parts) {
        if (part.kind === "bar") drawBar(paint, part);
        else drawFan(paint, part);
      }
      if (p.beat === 1 && chained(record.cycle, p.tier)) drawSeal(paint, seal);
    } else aftermath(paint, seal, parts);
    ink.flush();
  }

  reset(): void {
    this.last = undefined;
    if (!this.ink?.quads) return;
    this.ink.begin();
    this.ink.flush();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.last = undefined;
    this.ink?.dispose();
    this.ink = undefined;
  }
}
