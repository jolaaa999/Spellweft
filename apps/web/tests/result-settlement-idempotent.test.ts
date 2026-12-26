import { describe, expect, it } from "vitest";
import type { HubProfile } from "../src/hub/data/content.ts";
import { createInitialProfile } from "../src/hub/data/content.ts";
import { settleAdventure } from "../src/hub/adapters/progressionAdapter.ts";

/**
 * 结算界面（Victory / Game Over）背后的业务契约。
 *
 * 结算界面现在允许玩家「再次踏入遗迹 / 重新挑战」直接开新局，
 * 于是同一次结算被重复渲染、重复点击的概率显著变高。这里钉住三件事：
 * 1) 同一 runId 重复结算不会重复发奖（研究点、账号等级只加一次）；
 * 2) 不同 runId 是两局，各自都要发奖（幂等不能变成「只发第一次」）；
 * 3) 阵亡只保留半数材料 —— 界面文案「阵亡只遗失半数材料」必须和真实规则一致。
 *
 * 不重复验证 progression-core 的保留率算法本身（那有它自己的单测）。
 */
function baseProfile(): HubProfile {
  return createInitialProfile("结算校验", null, "local");
}

function input(runId: string, outcome: "victory" | "gameover") {
  return {
    runId,
    outcome,
    survivedSeconds: 90,
    kills: 12,
    level: 3,
    characterId: "character.arcane",
    startedAt: Date.now() - 90000,
    unusedPotions: 0,
    harvested: [{ itemId: "item.ore", count: 4 }],
  };
}

describe("结算幂等（结算界面重复渲染/重复点击）", () => {
  it("同一 runId 第二次结算不再发研究点与账号等级", () => {
    const first = settleAdventure(baseProfile(), input("run.same.1", "victory"));
    expect(first.researchPoints).toBeGreaterThan(0);
    expect(first.accountLevelGained).toBeGreaterThan(0);

    const second = settleAdventure(first.profile, input("run.same.1", "victory"));
    expect(second.researchPoints).toBe(0);
    expect(second.accountLevelGained).toBe(0);
    expect(second.characterLevelGained).toBe(0);
    // 仓库余额不因重复结算而增加
    expect(second.profile.meta.resources.wallet["ore"]).toBe(first.profile.meta.resources.wallet["ore"]);
    // 冒险历史也不会多出一条
    expect(second.profile.history.length).toBe(first.profile.history.length);
  });

  it("不同 runId 是两局，第二次仍然正常发奖", () => {
    const first = settleAdventure(baseProfile(), input("run.a.1", "victory"));
    const second = settleAdventure(first.profile, input("run.b.2", "victory"));
    expect(second.researchPoints).toBeGreaterThan(0);
    expect(second.profile.history.length).toBe(first.profile.history.length + 1);
  });

  it("胜利按实际采集结算矿石，击杀只在无采集记录时折算", () => {
    const profile = baseProfile();
    const round = input("run.harvest", "victory");
    const first = settleAdventure(profile, round);
    expect(first.record.granted.ore).toBe(4);
    expect(first.record.granted["mana-crystal"]).toBe(2);
    expect(first.record.granted["special-crystal"]).toBe(1);
    const replay = settleAdventure(first.profile, { ...round, harvested: [] });
    expect(replay.profile.meta.resources.wallet).toEqual(first.profile.meta.resources.wallet);
    for (const harvested of [undefined, []]) {
      const legacy = settleAdventure(profile, { ...round, harvested });
      expect(legacy.record.granted.ore).toBe(6);
    }
    const crystalsOnly = settleAdventure(profile, {
      ...round,
      harvested: [{ itemId: "item.mana-crystal", count: 2 }],
    });
    expect(crystalsOnly.record.granted.ore ?? 0).toBe(0);
    expect(crystalsOnly.record.granted["mana-crystal"]).toBe(4);
  });

  it("阵亡只保留半数采集材料，其余计入遗失", () => {
    const result = settleAdventure(baseProfile(), input("run.die.1", "gameover"));
    // 采集账已有 4 个矿石，击杀 12 只用于研究点。死亡保留 2、遗失 2。
    expect(result.record.granted["ore"]).toBe(2);
    expect(result.record.lost["ore"]).toBe(2);
    // 结晶同理：等级 3 → 2 个，带回 1、遗失 1
    expect(result.record.granted["mana-crystal"]).toBe(1);
    expect(result.record.lost["mana-crystal"]).toBe(1);
  });
});
