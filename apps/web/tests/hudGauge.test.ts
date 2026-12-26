import { describe, expect, it } from "vitest";
import { cooldownSweepBackground, cooldownSweepDegree, fillPercent } from "../src/ui/hudGauge";

// 这两组公式决定 HUD 是否"说真话"：填充宽度与冷却扫罩角度，必须有自动化回归
describe("fillPercent", () => {
  it("按 value/max 出百分比，不加最小宽度", () => {
    expect(fillPercent(114, 130)).toBeCloseTo(87.692, 3);
    expect(fillPercent(0, 130)).toBe(0);
    expect(fillPercent(130, 130)).toBe(100);
  });

  it("上限非法或非有限值一律 0，避免 NaN 让 CSSOM 丢掉 width", () => {
    expect(fillPercent(50, 0)).toBe(0);
    expect(fillPercent(50, -1)).toBe(0);
    expect(fillPercent(50, Number.NaN)).toBe(0);
    expect(fillPercent(Number.NaN, 100)).toBe(0);
    expect(fillPercent(Number.POSITIVE_INFINITY, 100)).toBe(0);
  });

  it("越界值夹到 0~100", () => {
    expect(fillPercent(-30, 100)).toBe(0);
    expect(fillPercent(180, 100)).toBe(100);
  });
});

describe("cooldownSweepDegree", () => {
  it("剩余冷却占比 × 360", () => {
    expect(cooldownSweepDegree(5, 5)).toBe(360);
    expect(cooldownSweepDegree(2.5, 5)).toBe(180);
    expect(cooldownSweepDegree(0, 5)).toBe(0);
  });

  it("readyIn 超过 cooldown 夹到 360，负数归零，冷却<=0 视作无冷却", () => {
    expect(cooldownSweepDegree(9, 5)).toBe(360);
    expect(cooldownSweepDegree(-1, 5)).toBe(0);
    expect(cooldownSweepDegree(3, 0)).toBe(0);
    expect(cooldownSweepDegree(3, -2)).toBe(0);
    expect(cooldownSweepDegree(Number.NaN, 5)).toBe(0);
  });

  it("生成的 conic-gradient 两个停靠点角度一致", () => {
    const css = cooldownSweepBackground(2.5, 5);
    expect(css).toContain("180deg");
    expect(css.indexOf("180deg")).not.toBe(css.lastIndexOf("180deg"));
  });
});
