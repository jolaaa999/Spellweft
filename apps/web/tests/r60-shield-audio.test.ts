import { afterEach, describe, expect, it, vi } from "vitest";
import { CombatAudioBinding } from "../src/audio/combatAudio";
import type { GameAudioService } from "../src/audio/GameAudioService";
import type { GuardCue, WardFrame } from "../src/game/expedition/wards/types";

const center = { x: 3, z: 4 };
function cue(enemyId: number, phase: GuardCue["phase"], age = .01): GuardCue {
  return { enemyId, phase, center, boss: enemyId === 1, name: "枝灯汲露", biome: "forest", kind: "roots",
    hint: "", radius: 1, yaw: 0, halfAngle: 0, anchorRadius: 1, anchor: null, interference: 0,
    duration: 2, remaining: 2 - age, shield: 10, maxShield: 10, healed: phase === "healed" ? 12 : 0,
    boosted: false };
}
function bind() {
  const playSfx = vi.fn(() => true);
  const binding = new CombatAudioBinding({ playSfx, setPhase() {} } as unknown as GameAudioService);
  const frame = (time: number, cues: WardFrame["cues"], draw = true) =>
    binding.wards({ time, player: { x: 0, z: 0 }, cues }, draw);
  return { binding, frame, playSfx };
}

afterEach(() => vi.unstubAllGlobals());
describe("敌方护盾只在切换时发声", () => {
  it("起盾、破盾和回血共用实际位置，重复渲染以及读档不重放", () => {
    const { binding, frame, playSfx } = bind();
    frame(0, []);
    frame(.1, [cue(1, "windup")]);
    frame(.2, [cue(1, "active")]);
    frame(.2, [cue(1, "active")]);
    frame(.3, [cue(1, "active", .11)]);
    frame(.4, [cue(1, "broken")]);
    frame(.5, [cue(2, "healed")]);
    binding.reset();
    frame(.5, [cue(2, "healed")]);
    frame(.6, [cue(2, "healed", .11)]);
    expect(playSfx.mock.calls).toEqual(["ward.active", "ward.broken", "ward.healed"].map(id => [id, { position: center }]));
  });
  it("暂停、隐藏、静音失败与进入视野都不要积压声音，同帧优先成功破盾", () => {
    const { binding, frame, playSfx } = bind();
    frame(3, []);
    binding.handlePhase("paused");
    frame(3.1, [cue(1, "active")]);
    binding.handlePhase("playing");
    frame(3.2, [cue(1, "active", .11)]);
    vi.stubGlobal("document", { hidden: true });
    frame(3.3, [cue(2, "healed")]);
    vi.stubGlobal("document", { hidden: false });
    frame(3.4, [cue(2, "healed", .11)]);
    frame(3.5, [cue(3, "active", 1.3)]);
    frame(4.5, [cue(1, "active")]);
    frame(4.6, [cue(4, "healed")], false);
    expect(playSfx).not.toHaveBeenCalled();
    playSfx.mockReturnValueOnce(false);
    frame(4.7, [cue(1, "active"), cue(2, "healed"), cue(3, "broken")]);
    frame(4.8, [cue(3, "broken", .11)]);
    expect(playSfx).toHaveBeenCalledOnce();
    expect(playSfx).toHaveBeenCalledWith("ward.broken", { position: center });
  });
});
