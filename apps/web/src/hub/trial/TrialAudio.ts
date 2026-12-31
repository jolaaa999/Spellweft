import type { CombatEvent } from "@spellweft/combat-core";
import { CombatAudioBinding } from "../../audio/combatAudio";
import type { GameAudioService } from "../../audio/GameAudioService";
import type { WardFrame } from "../../game/expedition/wards/types";
import type { GameAudioPhase } from "../../audio/types";

/** 试法庭从大厅或暂停面板进入。借用战斗音效，退出时还原进入前的衰减，音乐与音量由原服务管理。 */
export class TrialAudio {
  private readonly binding: CombatAudioBinding;
  private readonly previous: GameAudioPhase;
  private paused = false;
  private disposed = false;

  constructor(private readonly service: GameAudioService) {
    this.previous = service.getPhase();
    this.binding = new CombatAudioBinding(service);
    service.setPhase("playing");
    this.unlock();
  }

  unlock() {
    // 自动连射也要注册首个用户手势；浏览器尚未许可时由服务静默等待。
    if (!this.disposed) void this.service.unlock();
  }

  step(x: number, z: number, events: readonly CombatEvent[], reply=false) {
    if (this.paused || this.disposed) return;
    this.binding.setListener(x, z);
    this.binding.handleEvents(events);
    if (reply) this.service.playSfx("combat.near-miss");
  }

  wards(frame: WardFrame, advanced: boolean) {
    if (!this.disposed) this.binding.wards(frame, advanced && !this.paused);
  }

  pause(value: boolean) {
    if (this.disposed || value === this.paused) return;
    this.paused = value;
    this.service.setPhase(value ? "paused" : "playing");
  }

  reset() { this.binding.reset(); }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.binding.reset();
    this.service.stopAllTransient();
    this.service.setPhase(this.previous);
  }
}
