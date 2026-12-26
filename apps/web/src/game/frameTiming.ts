import type { RunPhase } from "@spellweft/combat-core";

/** 性能面板保留真实长帧。只限制单帧可用于模拟追赶的秒数。 */
export function frameTiming(measuredMs: number) {
  const frameMs = Number.isFinite(measuredMs) && measuredMs > 0 ? measuredMs : 1000 / 60;
  return { frameMs, delta: Math.min(0.25, frameMs / 1000) };
}

export function visualTime(phase: RunPhase, frozen: boolean, delta: number): number {
  return phase === "paused" || phase === "levelup" || frozen ? 0 : delta;
}

/** 弹窗停留时保留上一帧。窗口变化立即重绘，偶尔补画迟到的纹理。 */
export class FrameCadence {
  private next = 0;

  invalidate(): void { this.next = 0; }

  draw(hold: boolean, now: number): boolean {
    if (!hold) {
      this.invalidate();
      return true;
    }
    if (now < this.next) return false;
    this.next = now + 2000;
    return true;
  }
}
