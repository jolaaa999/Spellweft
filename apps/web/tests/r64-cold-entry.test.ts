import { describe, expect, it, vi } from "vitest";
import { GameApp } from "../src/game/GameApp";
import { waitingForWorld } from "../src/game/passage/route";
import { hud } from "../src/ui/hud";

// 入口时序不依赖浏览器音频设备，Node 环境也不注册手势监听。
vi.mock("../src/audio/GameAudioService", () => ({ gameAudio: {} }));

describe("冷启动的场景所有权", () => {
  it("存档接管之前不绘制占位地形，清空操作且不跳过失败后的冻结", () => {
    const draw = vi.fn(), clearBuffer = vi.fn();
    const app = Object.assign(Object.create(GameApp.prototype), {
      awaitingResume: true, disposed: false, artLoading: false,
      firstFrameAt: performance.now() - 30_000, accumulator: .25,
      input: { clearBuffer }, renderWorld: draw,
    });
    app.frameWhenReady();
    app.frameWhenReady();
    expect(draw).not.toHaveBeenCalled();
    expect(app.accumulator).toBe(0);
    expect(clearBuffer).toHaveBeenCalledTimes(2);
    app.awaitingResume = false;
    app.frameWhenReady();
    expect(draw).toHaveBeenCalledTimes(1);
    app.disposed = true;
    app.frameWhenReady();
    expect(draw).toHaveBeenCalledTimes(1);
  });

  it("入场时等待材质，资源超时允许基础地形，读档超时仍不显示另一局", () => {
    const draw = vi.fn();
    const app = Object.assign(Object.create(GameApp.prototype), {
      awaitingResume: false, disposed: false, artLoading: true,
      firstFrameAt: performance.now(), input: { clearBuffer() {} }, renderWorld: draw,
    });
    const before = hud.entering;
    try {
      hud.entering = true;
      app.frameWhenReady();
      expect(draw).not.toHaveBeenCalled();
      app.firstFrameAt -= 6501;
      app.frameWhenReady();
      expect(draw).toHaveBeenCalledTimes(1);
      app.firstFrameAt = performance.now();
      hud.entering = false;
      app.frameWhenReady();
      expect(draw).toHaveBeenCalledTimes(2);
      expect(waitingForWorld(false, true, 6499)).toBe(true);
      expect(waitingForWorld(false, true, 6500)).toBe(false);
      expect(waitingForWorld(true, true, 6500)).toBe(true);
    } finally {
      hud.entering = before;
    }
  });
});
