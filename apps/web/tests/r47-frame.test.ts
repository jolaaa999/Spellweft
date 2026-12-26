import { describe, expect, it } from "vitest";
import { FrameCadence, frameTiming, visualTime } from "../src/game/frameTiming";

describe("画面暂停与帧间隔", () => {
  it("统计使用实际耗时，模拟仍保留 250ms 上限", () => {
    expect(frameTiming(1250)).toEqual({ frameMs: 1250, delta: 0.25 });
    expect(frameTiming(25)).toEqual({ frameMs: 25, delta: 0.025 });
    for (const value of [NaN, 0, -1, Infinity]) expect(frameTiming(value).delta).toBeCloseTo(1/60);
  });

  it("预警只按战斗时钟推进，胜负后的终场镜头仍能播放", () => {
    for (const phase of ["paused", "levelup"] as const) expect(visualTime(phase, false, .018)).toBe(0);
    expect(visualTime("playing", true, .024)).toBe(0);
    expect(visualTime("playing", false, .024)).toBe(.024);
    for (const phase of ["gameover", "victory"] as const) expect(visualTime(phase, false, .016)).toBe(.016);
  });

  it("暂停首帧可见，四秒内最多补画两次，重设尺寸与恢复立即更新", () => {
    const cadence = new FrameCadence();
    expect(cadence.draw(false, 0)).toBe(true);
    expect(cadence.draw(true, 1)).toBe(true);
    expect(cadence.draw(true, 2)).toBe(false);
    let rendered = 0;
    for (let i = 1; i <= 240; i++) if (cadence.draw(true, 1 + 1000*i/60)) rendered++;
    expect(rendered).toBe(2);
    cadence.invalidate();
    expect(cadence.draw(true, 4100)).toBe(true);
    expect(cadence.draw(true, 4150)).toBe(false);
    expect(cadence.draw(false, 4151)).toBe(true);
    expect(cadence.draw(false, 4152)).toBe(true);
    expect(cadence.draw(true, 4153)).toBe(true);
  });
});
