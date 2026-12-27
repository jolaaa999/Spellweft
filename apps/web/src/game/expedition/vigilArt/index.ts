import type { Scene } from "@babylonjs/core";
import { InkBatch } from "../../../vfx/weave/InkBatch";
import { VIGIL_BEATS, type VigilFrame } from "../vigil/types";
import { paintCrown } from "./crown";
import { VigilFloor } from "./floor";

// 最终脉冲的峰值为 126 片花环、56 片冕尖和 72 片飞屑。
const CAPACITY = 272;

/** 两个批次按需分配。绘制只依赖正式快照和战斗时钟，冷继续时不重放过去的三拍。 */
export class VigilArt {
  private readonly preference = typeof window !== "undefined"
    ? window.matchMedia?.("(prefers-reduced-motion: reduce)") : undefined;
  private floor?: VigilFloor;
  private ink?: InkBatch;
  private disposed = false;
  private time = NaN;
  private quality = 0;
  private reduced = false;
  private danger = false;
  private readonly last: Partial<VigilFrame> = {};

  constructor(private readonly scene: Scene) {}

  update(frame: VigilFrame | undefined, time: number, quality: number): void {
    if (this.disposed) return;
    if (!frame || (frame.beats === VIGIL_BEATS && frame.flash <= 0)) {
      this.reset();
      return;
    }

    const reduced = !!this.preference?.matches;
    const t = reduced ? 0 : time;
    const { biome, x, z, radius, rank, beats, progress, flash, result, inside } = frame;
    const danger = frame.omens.length > 0;
    const charge = Math.min(1, (beats + progress) / VIGIL_BEATS);
    const opacity = beats === VIGIL_BEATS ? Math.min(1, flash * 1.65) : 1;
    const floor = this.floor ??= new VigilFloor(this.scene);
    floor.draw(frame, charge, opacity, reduced);

    // 危机的位置由地面批次单独核对。每次新投影和原地更新的帧都可复用同一套饰件。
    const last = this.last;
    if (this.time === t && this.quality === quality && this.reduced === reduced && this.danger === danger &&
        last.biome === biome && last.x === x && last.z === z && last.radius === radius && last.rank === rank &&
        last.beats === beats && last.progress === progress && last.flash === flash &&
        last.result === result && last.inside === inside) return;

    const ink = this.ink ??= new InkBatch(this.scene, CAPACITY, "scenery.vigil.crown");
    paintCrown({ ink, frame, quality, reduced, time: t, opacity });
    this.time = t;
    this.quality = quality;
    this.reduced = reduced;
    this.danger = danger;
    last.biome = biome;
    last.x = x;
    last.z = z;
    last.radius = radius;
    last.rank = rank;
    last.beats = beats;
    last.progress = progress;
    last.flash = flash;
    last.result = result;
    last.inside = inside;
  }

  reset(): void {
    if (this.disposed || !this.floor || Number.isNaN(this.time)) return;
    this.time = NaN;
    this.floor.reset();
    if (this.ink?.quads) {
      this.ink.begin();
      this.ink.flush();
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.floor?.dispose();
    this.ink?.dispose();
    this.floor = undefined;
    this.ink = undefined;
  }
}
