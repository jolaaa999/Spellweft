import { describe, expect, it } from "vitest";
import type { HubProfile } from "../src/hub/data/content.ts";
import { createInitialProfile } from "../src/hub/data/content.ts";
import { settleAdventure } from "../src/hub/adapters/progressionAdapter.ts";

/**
 * 探索采集进入结算（World Exploration 0.1）。
 *
 * 只钉住一件事：探索拿到的材料必须走**同一条** haul → 同一套保留率，
 * 既不能被丢掉，也不能绕过保留率全额入账。
 * 这里不重复验证 progression-core 的保留率算法（那是它自己的单测）。
 */
function baseProfile(): HubProfile {
  return createInitialProfile("探索者", null, "local");
}

function walletOf(profile: HubProfile): Record<string, number> {
  return { ...profile.meta.resources.wallet };
}

describe("探索采集结算", () => {
  it("采集到的矿石/魔晶会按结算保留率进入局外仓库", () => {
    const profile = baseProfile();
    const before = walletOf(profile);
    const result = settleAdventure(profile, {
      runId: "run.explore.1",
      outcome: "victory",
      survivedSeconds: 120,
      kills: 0,
      level: 1,
      characterId: "character.arcane",
      startedAt: Date.now() - 120000,
      unusedPotions: 0,
      harvested: [
        { itemId: "item.ore", count: 4 },
        { itemId: "item.mana-crystal", count: 2 },
      ],
    });
    const after = walletOf(result.profile);
    // victory 保留率 {ore:1, mana-crystal:1, special-crystal:1}：全额带入
    expect((after["ore"] ?? 0) - (before["ore"] ?? 0)).toBe(4);
    expect((after["mana-crystal"] ?? 0) - (before["mana-crystal"] ?? 0)).toBe(2);
  });

  it("阵亡时采集材料按保留率折算，而不是全额或丢弃", () => {
    const profile = baseProfile();
    const before = walletOf(profile);
    const result = settleAdventure(profile, {
      runId: "run.explore.2",
      outcome: "gameover",
      survivedSeconds: 90,
      kills: 0,
      level: 1,
      characterId: "character.arcane",
      startedAt: Date.now() - 90000,
      unusedPotions: 0,
      harvested: [{ itemId: "item.ore", count: 4 }],
    });
    const after = walletOf(result.profile);
    // gameover 保留率 ore 0.5 → floor(4*0.5)=2
    expect((after["ore"] ?? 0) - (before["ore"] ?? 0)).toBe(2);
  });

  it("同一 runId 重复结算不会重复发放探索材料", () => {
    const input = {
      runId: "run.explore.3",
      outcome: "victory" as const,
      survivedSeconds: 100,
      kills: 0,
      level: 1,
      characterId: "character.arcane",
      startedAt: Date.now() - 100000,
      unusedPotions: 0,
      harvested: [{ itemId: "item.ore", count: 3 }],
    };
    const first = settleAdventure(baseProfile(), input);
    const firstWallet = walletOf(first.profile);
    const second = settleAdventure(first.profile, input);
    expect(walletOf(second.profile)).toEqual(firstWallet);
    expect(second.receipt).not.toBeNull();
  });
});
