import type { Scene } from "@babylonjs/core";
import { InkBatch } from "../../../../vfx/weave/InkBatch";
import type { WardFrame } from "../types";
import { drawAnchor } from "./anchors";
import { fraction, TONES, type Paint } from "./brush";
import { drawOutcome } from "./outcomes";
import { drawShield } from "./shields";

// 投影层按首领和距离排序。高档最密的枝灯与钟纹各 122 片（66+56、74+48），
// 冰羽 72 片，甲壳 64 片。四只保留同一个动态顶点缓冲。
const LIMIT = 4;
const CAPACITY = LIMIT * 128;

export class WardView {
  private ink?: InkBatch;
  private disposed = false;
  private readonly motion = typeof window === "undefined" ||
    !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

  constructor(private readonly scene: Scene) {}

  update(frame: WardFrame, dt: number, quality: number): void {
    if (this.disposed) return;
    if (!frame.cues.length) {
      this.reset();
      return;
    }
    // 暂停首帧也要能从已有投影恢复图形，之后静止时不再上传。
    if (this.ink?.quads && !(dt > 0)) return;
    const ink = this.ink ??= new InkBatch(this.scene, CAPACITY, "scenery.wards");
    const count = Math.min(LIMIT, frame.cues.length);
    const rich = quality >= .5 && count <= 2;
    ink.begin();
    for (let i = 0; i < count; i++) {
      const cue = frame.cues[i];
      const paint: Paint = {
        ink, cue, player: frame.player, tone: TONES[cue.kind], rich, motion: this.motion,
        time: this.motion ? frame.time : 0,
        elapsed: cue.duration > 0 ? fraction(1 - cue.remaining / cue.duration) : 1,
      };
      if (cue.phase === "windup" || cue.phase === "active") {
        drawAnchor(paint);
        drawShield(paint);
      } else {
        drawOutcome(paint);
      }
    }
    ink.flush();
  }

  reset(): void {
    if (!this.ink?.quads) return;
    this.ink.begin();
    this.ink.flush();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.ink?.dispose();
    this.ink = undefined;
  }
}
