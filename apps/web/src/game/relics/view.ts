import type { Scene } from "@babylonjs/core";
import type { CombatState } from "@spellweft/combat-core";
import { InkBatch } from "../../vfx/weave/InkBatch";
import { paint } from "./paint";
import { carriers, type Carrier } from "./state";

/** 一个可回收的动态网格，未佩戴时零分配。双花和回声同样遵守 128 片上限。 */
export class RelicView {
  private ink?: InkBatch;
  private last?: Carrier;
  private paintedAt = -1;
  private quality = -1;
  private count = -1;
  private disposed = false;
  private readonly motion = typeof window === "undefined" ||
    !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

  constructor(private readonly scene: Scene) {}

  update(s: CombatState, dt: number, quality: number): void {
    if (this.disposed) return;
    const c = carriers.get(s);
    if (!c || !s.player.alive || s.run.phase === "victory" || s.run.phase === "gameover") {
      this.reset();
      return;
    }
    // 读档时即使在暂停页也绘制一帧，之后不靠渲染时钟改变发光和蓄势。
    if (c === this.last && this.quality === quality && this.count === c.count &&
        (!(dt > 0) || this.paintedAt === s.time)) return;
    this.last = c;
    this.count = c.count;
    this.quality = quality;
    this.paintedAt = s.time;
    const ink = this.ink ??= new InkBatch(this.scene, 128, "scenery.relic");
    ink.begin();
    paint(ink, s, c, quality, this.motion);
    ink.flush();
  }

  reset(): void {
    this.last = undefined;
    if (this.disposed || !this.ink?.quads) return;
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
