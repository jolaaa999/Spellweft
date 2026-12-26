import { describe, expect, it } from "vitest";
import type { ExpeditionBiome, ExpeditionPoint, ExpeditionSite } from "../src/game/expedition/types";
import {
  interactMechanism, MECHANISM_REACH, mechanismView, newMechanism, restoreMechanism, stepMechanism, trialPlan,
  type MechanismSignal, type MechanismState,
} from "../src/game/expedition/mechanisms";

function siteFor(kind: "trial" | "cache", biome: ExpeditionBiome = "forest"): ExpeditionSite {
  return { id: kind + "." + biome, kind, biome, rank: 1, name: "试场", x: 20.5, z: -11.5 };
}

function advance(site: ExpeditionSite, state: MechanismState, player: ExpeditionPoint, ticks = 1) {
  const signals: MechanismSignal[] = [];
  for (let i = 0; i < ticks; i++) signals.push(...stepMechanism(site, state, player, 1 / 60));
  return signals;
}

function reload(site: ExpeditionSite, state: MechanismState): MechanismState {
  const copy = restoreMechanism(site, JSON.parse(JSON.stringify(state)));
  expect(copy).toEqual(state);
  expect(copy).not.toBe(state);
  expect(mechanismView(site, copy)).toEqual(mechanismView(site, state));
  return copy;
}

// 通过投影选盘。验收脚本独立给出路线、驻足步数和引爆时刻，不读取实现的规则表。
const cases = [
  ["forest", "123", 0, 0, 132, 3.5],
  ["mine", "123", 2, 36, 120, 4],
  ["fungal", "1232", 0, 0, 114, 3.8],
  ["ice", "12321", 0, 0, 108, 4.2],
  ["ruins", "1231", 4, 48, 102, 4],
  ["abyss", "123132", 3, 30, 90, 4.5],
] as const;

for (const [biome, route, stop, hold, fuse, radius] of cases) {
  describe("远征机关 · " + biome, () => {
    it("按亮盘走完全程，驻足可续，慢走不重置，终点只发一次奖", () => {
      const site = siteFor("trial", biome);
      const plan = trialPlan(site);
      expect(plan).toHaveLength(3);
      expect(new Set(plan.map(p => p.x + "," + p.z)).size).toBe(3);
      for (const p of plan) expect(Math.hypot(p.x - site.x, p.z - site.z)).toBeLessThanOrEqual(3.61);
      let state = newMechanism(site);
      expect(advance(site, state, plan[2])).toEqual([]);
      expect(mechanismView(site, state).status).toBe("ready");
      interactMechanism(site, state, site, "use");
      for (let i = 0; i < route.length; i++) {
        const next = mechanismView(site, state).pads!.filter(p => p.state === "next");
        expect(next).toMatchObject([{ ...plan[Number(route[i]) - 1], order: Number(route[i]), radius: 1 }]);
        if (i + 1 === stop) {
          expect(advance(site, state, next[0], hold - 1)).toEqual([]);
          state = reload(site, state);
        }
        const signals = advance(site, state, next[0]);
        const last = i + 1 === route.length;
        expect(signals).toMatchObject([last ? { type: "reward", reward: "trial" } : { type: "notice" }]);
        expect(mechanismView(site, state).progress).toBeCloseTo((i + 1) / route.length);
        state = reload(site, state);
        expect(advance(site, state, next[0], 180)).toEqual([]);
        expect(advance(site, state, site, 1800)).toEqual([]);
      }
      expect(mechanismView(site, state).status).toBe("cleared");
      expect(interactMechanism(site, state, site, "use")).toEqual([]);
    });

    it("同一份最后一帧存档，脚底压线受罚，迈出圈外免罚，两种结果都只发一次大礼", () => {
      const site = siteFor("cache", biome);
      const state = newMechanism(site);
      interactMechanism(site, state, site, "use");
      interactMechanism(site, state, site, "risk");
      const outside = { x: site.x + radius + 0.01, z: site.z };
      expect(interactMechanism(site, state, site, "safe")).toEqual([]);
      expect(stepMechanism(site, state, site, 0)).toEqual([]);
      expect(mechanismView(site, state).hazard).toEqual({
        x: site.x, z: site.z, radius, remaining: fuse / 60, duration: fuse / 60,
      });
      expect(advance(site, state, outside, fuse - 1)).toEqual([]);
      expect(mechanismView(site, state).hazard?.remaining).toBe(1 / 60);
      const hit = reload(site, state);
      const escaped = reload(site, state);
      expect(advance(site, hit, { x: site.x + radius, z: site.z })).toMatchObject([
        { type: "penalty", reason: "blast" }, { type: "reward", reward: "risk" },
      ]);
      expect(advance(site, escaped, outside)).toMatchObject([{ type: "reward", reward: "risk" }]);
      for (const done of [hit, escaped]) {
        const restored = reload(site, done);
        expect(mechanismView(site, restored).status).toBe("cleared");
        expect(mechanismView(site, restored).hazard).toBeUndefined();
        expect(advance(site, restored, site, fuse)).toEqual([]);
        expect(interactMechanism(site, restored, site, "use")).toEqual([]);
      }
    });
  });
}

describe("远征机关 · 输入与存档边界", () => {
  it("踩错后留在红盘或在红盘上读档只罚一次，走开便能重解", () => {
    const site = siteFor("trial");
    const state = newMechanism(site);
    const [first, second, third] = trialPlan(site);
    interactMechanism(site, state, site, "use");
    advance(site, state, first);
    advance(site, state, site);
    // 回踩第一盘恰好让它同时成为错误盘和下一目标，必须明确离盘再回来。
    expect(advance(site, state, first)).toMatchObject([{ type: "penalty", reason: "mistake" }]);
    expect(mechanismView(site, state).pads![0].state).toBe("wrong");
    expect(mechanismView(site, state).hint).toContain("走出");
    const restored = reload(site, state);
    expect(advance(site, restored, first, 300)).toEqual([]);
    expect(mechanismView(site, restored).progress).toBe(0);
    advance(site, restored, site);
    expect(mechanismView(site, restored).pads![0].state).toBe("next");
    expect(advance(site, restored, first)).toMatchObject([{ type: "notice" }]);
    expect(advance(site, restored, second)).toMatchObject([{ type: "notice" }]);
    expect(advance(site, restored, third)).toMatchObject([{ type: "reward", reward: "trial" }]);
  });

  it("站稳前离盘仅清本次驻足，仍然提示同一盘", () => {
    const site = siteFor("trial", "mine");
    const [first, second] = trialPlan(site);
    const state = newMechanism(site);
    interactMechanism(site, state, site, "use");
    advance(site, state, first);
    advance(site, state, second, 35);
    advance(site, state, site);
    expect(mechanismView(site, state).progress).toBe(1 / 3);
    expect(mechanismView(site, state).pads![1].state).toBe("next");
    expect(advance(site, state, second, 35)).toEqual([]);
    expect(advance(site, state, second)).toMatchObject([{ type: "notice" }]);
  });

  it("未查看、走远、过时的选择均不扣次数，重新靠近后稳领一次", () => {
    const site = siteFor("cache");
    const outside = { x: site.x, z: site.z + MECHANISM_REACH + 0.01 };
    const state = newMechanism(site);
    expect(interactMechanism(site, state, site, "risk")).toEqual([]);
    expect(interactMechanism(site, state, outside, "use")).toEqual([]);
    interactMechanism(site, state, site, "use");
    const restored = reload(site, state);
    expect(restored.choosing).toBe(true);
    expect(interactMechanism(site, restored, outside, "safe")).toEqual([]);
    expect(restored.choosing).toBe(false);
    interactMechanism(site, restored, site, "use");
    advance(site, restored, outside);
    expect(interactMechanism(site, restored, site, "safe")).toEqual([]);
    interactMechanism(site, restored, site, "use");
    expect(interactMechanism(site, restored, site, "safe")).toMatchObject([{ type: "reward", reward: "safe" }]);
    const done = reload(site, restored);
    expect(interactMechanism(site, done, site, "use")).toEqual([]);
    expect(interactMechanism(site, done, site, "risk")).toEqual([]);
    expect(advance(site, done, site, 300)).toEqual([]);
  });

  it("拒绝串站、不可达踏盘进度、伪造的倒时与领取锁冲突", () => {
    const trial = siteFor("trial", "mine"), cache = siteFor("cache");
    const active = { ...newMechanism(trial), started: true };
    for (const patch of [
      { id: "other" }, { biome: "ice" }, { kind: "cache" }, { step: 0.5 }, { step: 3 },
      { started: false, step: 1 }, { step: 2, pad: 3 }, { step: 1, pad: 2, held: 36 },
      { step: 1, pad: 1, held: 1 }, { done: true }, { pad: -1 }, { choosing: true },
    ]) expect(() => restoreMechanism(trial, { ...active, ...patch })).toThrow();
    for (const patch of [
      { choice: "safe" }, { done: true }, { choice: "risk" }, { choice: "risk", remaining: 133 },
      { choice: "risk", remaining: 1, choosing: true }, { choice: "risk", remaining: 1, done: true },
      { choice: "risk", remaining: NaN }, { choice: "safe", done: true, choosing: true }, { choice: "free" },
    ]) expect(() => restoreMechanism(cache, { ...newMechanism(cache), ...patch })).toThrow();
    expect(() => restoreMechanism(cache, null)).toThrow();
  });
});
