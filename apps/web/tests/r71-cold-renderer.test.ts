import { describe, expect, it, vi } from "vitest";
import { GameApp } from "../src/game/GameApp";

vi.mock("../src/audio/GameAudioService", () => ({ gameAudio: {} }));

describe("恢复阶段的法术管线", () => {
  it("读档未接管前不编译、也不因超时拆除渲染器，首个可用入场帧正常预热", () => {
    const vfx = { ready:vi.fn().mockReturnValue(true), dispose:vi.fn() };
    const game = Object.assign(Object.create(GameApp.prototype), { vfx, awaitingResume:true, disposed:false });
    expect(game.prepareMagic(false)).toBe(false);
    expect(game.prepareMagic(true)).toBe(false);
    expect(vfx.ready).not.toHaveBeenCalled();
    expect(vfx.dispose).not.toHaveBeenCalled();
    game.awaitingResume = false;
    expect(game.prepareMagic(false)).toBe(true);
    expect(vfx.ready).toHaveBeenCalledTimes(1);
    game.disposed = true;
    expect(game.prepareMagic(false)).toBe(false);
    expect(vfx.ready).toHaveBeenCalledTimes(1);
  });

  it("新冒险仍会预热，已进入的场景保留原有的超时降级路径", () => {
    const vfx = { ready:vi.fn().mockReturnValue(false), dispose:vi.fn() };
    const game = Object.assign(Object.create(GameApp.prototype), { vfx, awaitingResume:false, disposed:false });
    expect(game.prepareMagic(false)).toBe(false);
    expect(vfx.ready).toHaveBeenCalledTimes(1);
    expect(vfx.dispose).not.toHaveBeenCalled();
    expect(game.prepareMagic(true)).toBe(true);
    expect(vfx.dispose).toHaveBeenCalledTimes(1);
    expect(game.vfx).toBeNull();
  });
});
