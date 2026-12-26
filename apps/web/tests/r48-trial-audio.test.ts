import { describe, expect, it, vi } from "vitest";
import type { GameAudioService } from "../src/audio/GameAudioService";
import { TrialAudio } from "../src/hub/trial/TrialAudio";

describe("试法庭音效遵守原有玩家设置", () => {
  it.each(["menu", "playing", "paused"] as const)("从 %s 进入，无需额外射击，离场还原阶段", initial => {
    let phase: string = initial;
    const service = {
      getPhase: () => phase,
      setPhase: vi.fn((p: string) => { phase = p; }),
      unlock: vi.fn(async () => true),
      setListener: vi.fn(), playSfx: vi.fn(() => phase === "playing"), stopAllTransient: vi.fn(),
    };
    const audio = new TrialAudio(service as unknown as GameAudioService);
    expect(service.unlock).toHaveBeenCalledOnce();
    expect(phase).toBe("playing");
    const cue = { type: "surface-reaction", projectileId: 1, position: { x: 1, y: 0, z: 2 }, kind: "current" } as const;
    audio.step(2, 3, [cue]);
    expect(service.setListener).toHaveBeenCalledWith(2, 3);
    expect(service.playSfx).toHaveBeenCalledWith("surface.current", expect.anything());
    audio.pause(true);
    expect(phase).toBe("paused");
    audio.step(2, 3, [{ ...cue }]);
    expect(service.playSfx).toHaveBeenCalledOnce();
    audio.reset();
    expect(phase).toBe("paused");
    audio.pause(false);
    audio.step(4, 3, [{ ...cue }]);
    expect(service.playSfx).toHaveBeenCalledTimes(2);
    audio.dispose();
    expect(phase).toBe(initial);
    expect(service.stopAllTransient).toHaveBeenCalledOnce();
    audio.pause(false);
    audio.dispose();
    expect(phase).toBe(initial);
    expect(service.stopAllTransient).toHaveBeenCalledOnce();
  });
});
