import type { GuardCue, WardFrame } from "../game/expedition/wards/types";

export type WardSoundId = "ward.active" | "ward.broken" | "ward.healed";
type Change = { id: WardSoundId; position: GuardCue["center"]; priority: number };

/**
 * 只消费这次绘制之间实际发生的阶段切换。载入第一帧、切出、倒带、
 * 远处首领重新入镜、等候浏览器授权和静音期间都不能囤积音效。
 */
export class WardSoundTracker {
  private lastTime?: number;
  private readonly recent = new Map<number, string>();

  reset(): void {
    this.lastTime = undefined;
    this.recent.clear();
  }

  advance(frame: WardFrame, active: boolean): Change | undefined {
    const last = this.lastTime;
    this.lastTime = frame.time;
    if (!frame.cues.length) {
      this.recent.clear();
      return;
    }
    if (last !== undefined && frame.time < last) this.recent.clear();
    const moving = active && last !== undefined && frame.time > last && frame.time - last < .4;
    let choice: Change | undefined;
    for (const cue of frame.cues) {
      const { phase, enemyId } = cue;
      const since = frame.time - (cue.duration - cue.remaining);
      const token = phase + "/" + Math.round(since * 60);
      if (this.recent.get(enemyId) === token) continue;
      this.recent.set(enemyId, token);
      if (!moving || since < last - .0001) continue;
      if (phase !== "active" && phase !== "healed" && phase !== "broken") continue;
      if (phase === "healed" && !cue.healed) continue;
      // 同一帧优先听到成功打断，其次是回血，最后才是护盾展开。
      const priority = (phase === "broken" ? 4 : phase === "healed" ? 2 : 0) + Number(cue.boss);
      if (!choice || priority > choice.priority) {
        choice = { id: `ward.${phase}`, position: cue.center, priority };
      }
    }
    for (const id of this.recent.keys()) {
      if (!frame.cues.some(cue => cue.enemyId === id)) this.recent.delete(id);
    }
    return choice;
  }
}
