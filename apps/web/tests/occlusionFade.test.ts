import { describe, expect, it } from "vitest";
import {
  approachAlpha,
  occludesSegment,
  OCCLUDED_ALPHA,
  segmentPointDistanceSq,
  shouldScanFrame,
} from "../src/game/occlusionFade.ts";

/**
 * 大型物件遮挡渐隐的判定口径。
 *
 * 关键约束：
 * - 只在物件真的夹在「相机 → 玩家」之间时才渐隐；玩家身后、相机背后、远处的物件都不动；
 * - 渐隐有过渡（插值），不会一帧从 1 跳到 0.28；
 * - 扫描要能分帧节流，不能每帧遍历全部物件。
 */

describe("segmentPointDistanceSq", () => {
  it("垂足落在段内时等于垂直距离", () => {
    expect(segmentPointDistanceSq(0, 0, 10, 0, 5, 3)).toBeCloseTo(9, 10);
  });

  it("垂足落在段外时退化为端点距离", () => {
    expect(segmentPointDistanceSq(0, 0, 10, 0, 13, 4)).toBeCloseTo(25, 10);
    expect(segmentPointDistanceSq(0, 0, 10, 0, -3, 4)).toBeCloseTo(25, 10);
  });

  it("线段退化成一个点时退化为点距", () => {
    expect(segmentPointDistanceSq(2, 2, 2, 2, 5, 6)).toBeCloseTo(25, 10);
  });
});

describe("occludesSegment：只在真正遮挡时为真", () => {
  const cam = { x: 0, z: -10 };
  const player = { x: 0, z: 10 };

  it("夹在相机与玩家之间的物件算遮挡", () => {
    expect(occludesSegment(cam.x, cam.z, player.x, player.z, 0, 0, 1)).toBe(true);
    expect(occludesSegment(cam.x, cam.z, player.x, player.z, 0.8, 5, 1)).toBe(true);
  });

  it("偏离视线的物件不算遮挡", () => {
    expect(occludesSegment(cam.x, cam.z, player.x, player.z, 6, 0, 1)).toBe(false);
  });

  it("玩家身后（视线延长线上）的物件不算遮挡", () => {
    expect(occludesSegment(cam.x, cam.z, player.x, player.z, 0, 14, 1)).toBe(false);
  });

  it("相机背后的物件不算遮挡", () => {
    expect(occludesSegment(cam.x, cam.z, player.x, player.z, 0, -14, 1)).toBe(false);
  });

  it("玩家脚边的物件不算遮挡（避免自家脚下的树被淡掉）", () => {
    expect(occludesSegment(cam.x, cam.z, player.x, player.z, 0, 9.5, 2)).toBe(false);
  });

  it("半径为 0 或相机与玩家重合时不判定遮挡", () => {
    expect(occludesSegment(cam.x, cam.z, player.x, player.z, 0, 0, 0)).toBe(false);
    expect(occludesSegment(1, 1, 1, 1, 1, 1, 5)).toBe(false);
  });

  it("半径越大越容易判定为遮挡（物件越大越挡视线）", () => {
    const px = 1.6;
    expect(occludesSegment(cam.x, cam.z, player.x, player.z, px, 0, 1.0)).toBe(false);
    expect(occludesSegment(cam.x, cam.z, player.x, player.z, px, 0, 2.0)).toBe(true);
  });
});

describe("approachAlpha：渐隐/回弹是过渡而不是突变", () => {
  it("朝目标收敛且不越过目标", () => {
    let a = 1;
    const seen: number[] = [];
    for (let i = 0; i < 60; i += 1) {
      a = approachAlpha(a, OCCLUDED_ALPHA, 1 / 60);
      seen.push(a);
      expect(a).toBeLessThanOrEqual(1);
      expect(a).toBeGreaterThanOrEqual(OCCLUDED_ALPHA - 1e-9);
    }
    expect(seen[0]).toBeLessThan(1); // 第一帧就开始变化
    expect(seen[0]).toBeGreaterThan(0.5); // 但绝不是一帧到位
    expect(a).toBeCloseTo(OCCLUDED_ALPHA, 2);
  });

  it("0.2 秒内完成大部分过渡（响应够快）", () => {
    let a = 1;
    for (let i = 0; i < 12; i += 1) a = approachAlpha(a, OCCLUDED_ALPHA, 1 / 60);
    expect(a).toBeLessThan(0.5);
  });

  it("回弹同样平滑收敛回 1", () => {
    let a = OCCLUDED_ALPHA;
    for (let i = 0; i < 90; i += 1) a = approachAlpha(a, 1, 1 / 60);
    expect(a).toBe(1);
  });

  it("dt 为 0 时保持不动（暂停不该继续渐变）", () => {
    expect(approachAlpha(0.7, 1, 0)).toBe(0.7);
  });
});

describe("shouldScanFrame：遮挡判定必须节流", () => {
  it("每 N 帧只有一帧做扫描", () => {
    const hits = [];
    for (let f = 0; f < 30; f += 1) if (shouldScanFrame(f, 5)) hits.push(f);
    expect(hits.length).toBe(6);
    expect(hits).toEqual([0, 5, 10, 15, 20, 25]);
  });

  it("N<=1 时退化为每帧扫描（便于关闭节流）", () => {
    expect(shouldScanFrame(3, 1)).toBe(true);
    expect(shouldScanFrame(3, 0)).toBe(true);
  });
});
