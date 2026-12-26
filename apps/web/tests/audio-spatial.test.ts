import { describe, expect, it } from "vitest";
import { distanceGain } from "../src/audio/spatial";

/**
 * 距离衰减的边界：这类曲线很容易在"刚好等于 ref"和"远到听不见"两头出错，
 * 而游戏里玩家感知最明显的就是这两头。
 */
const spec = { ref: 10, rolloff: 1.6, floor: 0.25 };

describe("2.5D 距离衰减", () => {
  it("监听者位置与参考半径内不衰减", () => {
    expect(distanceGain(0, spec)).toBe(1);
    expect(distanceGain(10, spec)).toBe(1);
  });

  it("参考半径外按反比例衰减", () => {
    const atTwenty = distanceGain(20, spec);
    expect(atTwenty).toBeGreaterThan(0.3);
    expect(atTwenty).toBeLessThan(0.45);
  });

  it("远处的衰减有下限，不会完全静音", () => {
    expect(distanceGain(200, spec)).toBeCloseTo(spec.floor, 5);
    expect(distanceGain(5000, spec)).toBe(spec.floor);
  });

  it("衰减单调不增（距离越远不会反而更响）", () => {
    let previous = Number.POSITIVE_INFINITY;
    for (let distance = 0; distance <= 300; distance += 1) {
      const gain = distanceGain(distance, spec);
      expect(gain).toBeLessThanOrEqual(previous + 1e-9);
      expect(gain).toBeGreaterThanOrEqual(spec.floor - 1e-9);
      previous = gain;
    }
  });

  it("非法距离不会让声音消失（NaN 视为听者位置）", () => {
    expect(distanceGain(Number.NaN, spec)).toBe(1);
    expect(distanceGain(Number.POSITIVE_INFINITY, spec)).toBe(spec.floor);
  });
});
