import { describe, it, expect, vi } from "vitest";
import { equipWandFromStash, type CombatState, type WandInstance } from "@spellweft/combat-core";
import { generateWandLoot, WANDS } from "@spellweft/game-data";
import { createInitialProfile, grantRunWands, normalizeProfile } from "../src/hub/data/content";
import { freezeWandBoot, type WandRun } from "../src/hub/data/wandCollection";
import { settleAdventure } from "../src/hub/adapters/progressionAdapter";
import { createSpellWandProvider } from "../src/game/save/providers/spellWand";
import type { SaveTarget } from "../src/game/save/types";
import { GameApp } from "../src/game/GameApp";

vi.mock("../src/audio/GameAudioService", () => ({ gameAudio: {} }));
const runId = "run.guard.1";
const recipe = { seed: 183, locationId: "ruin-556", kind: "arcane_ruin", biome: "ruins", danger: 3 };
const loot = generateWandLoot(recipe);
const runWandId = runId + ":" + loot.id;

function equippedLoot() {
  const profile = createInitialProfile("探路者", null, "local");
  const start = freezeWandBoot(profile.wandCollection!.instances[0], WANDS["wand.apprentice"]);
  // 只隔离画布、声音、提示，拾取/换杖/变体/预设/汇总走生产方法。
  const app = Object.assign(Object.create(GameApp.prototype), {
    boot: {}, combat: { run: { phase: "paused", stats: null, seed: recipe.seed }, wandStash: [], projectiles: [] },
    wandRun: { runId, start, pickups: [] }, wandMeta: new Map(), wandVariantIndex: 0,
    notify: vi.fn(), syncHud() {}, showTip() {}, audio: { playSfx() {} },
    world: { locations: { byId: (id: string) => id === recipe.locationId ? recipe : undefined } },
    locationProgress: {
      isCleared: (id: string) => id === recipe.locationId,
      hasClaimed: () => false, claimReward: vi.fn(() => true),
    },
  }) as {
    combat: CombatState; wandRun: WandRun; wandOffer: unknown; wandVariantIndex: number;
    createWeapon(slots: typeof start.slots, id: string): CombatState["weapon"];
    makeWandInstance(entry: typeof loot): WandInstance;
    takeWandOffer(): void; cycleWand(): void; applyPreset(index: number): void;
    getRunSummary: GameApp["getRunSummary"];
  };
  app.combat.weapon = app.createWeapon(start.slots, start.templateId);
  app.wandOffer = { recipe, loot, locationId: recipe.locationId, instance: app.makeWandInstance(loot) };
  // 暂停时领取按钮不可用。回到游戏拾取，再暂停换杖。
  app.takeWandOffer();
  expect(app.wandRun.pickups).toHaveLength(0);
  app.combat.run.phase = "playing";
  app.takeWandOffer();
  expect(app.wandRun.pickups).toHaveLength(1);
  app.combat.run.phase = "paused";
  expect(equipWandFromStash(app.combat, runWandId).ok).toBe(true);
  app.combat.weapon.build.slots[0] = "spell.icicle";
  return { app, profile };
}

describe("法杖结算与重开快照防回归", () => {
  it("冒险日志与 HUD 对齐，超过五分钟时仍记录实际用时", () => {
    const { app } = equippedLoot();
    Object.assign(app.combat.run, { phase: "victory", elapsed: 419.7, stats: { survivedSeconds: 300 } });
    expect(app.getRunSummary().survivedSeconds).toBe(419.7);
  });

  it("手持拾取杖时 V 与数字预设都不能覆写奖励；换回原杖仍能正常切换", () => {
    const { app } = equippedLoot();
    const before = app.getRunSummary().wandRewards!;
    expect(before).toHaveLength(1);
    expect(before[0].slots[0]).toBe("spell.icicle");
    app.cycleWand();
    expect(app.getRunSummary().wandRewards).toEqual(before);
    app.applyPreset(0);
    expect(app.getRunSummary().wandRewards).toEqual(before);
    expect(equipWandFromStash(app.combat, "wand.apprentice").ok).toBe(true);
    app.cycleWand();
    expect(app.wandVariantIndex).toBe(1);
    expect(app.getRunSummary().wandRewards).toEqual(before);
  });

  it("损坏的领取记录不会阻断胜利结算，混合数组保留有效身份", () => {
    const { app, profile } = equippedLoot();
    const saved = profile.wandCollection!;
    Object.assign(saved, { grantedRunWandIds: {} });
    const won = settleAdventure(profile, {
      runId, outcome: "victory", kills: 2, level: 1, survivedSeconds: 3,
      characterId: profile.selectedCharacterId, startedAt: 1, unusedPotions: 0,
    });
    const updated = grantRunWands(won.profile, runId, app.getRunSummary().wandRewards!);
    expect(updated.wandCollection!.grantedRunWandIds).toEqual([runWandId]);
    Object.assign(saved, { grantedRunWandIds: [null, runWandId, 3, ""] });
    expect(normalizeProfile(profile).wandCollection!.grantedRunWandIds).toEqual([runWandId]);
  });

  it("恢复时分别拒绝容量不匹配、未知法术与全空的出发快照", async () => {
    const { app } = equippedLoot();
    const target = { combat: app.combat, wandRun: app.wandRun, scratch: {} } as SaveTarget;
    const provider = createSpellWandProvider(target);
    const data = await provider.capture({} as never);
    for (const fault of ["capacity", "invalid", "empty"]) {
      const broken = JSON.parse(JSON.stringify(data));
      const start = broken.wandRun.start;
      if (fault === "capacity") start.definition.capacity = 0;
      if (fault === "invalid") start.slots[0] = "spell.invalid";
      if (fault === "empty") start.slots.fill(null);
      expect(() => provider.restore!({ version: 1, data: broken } as never, { warnings: [] } as never)).toThrow(/快照/);
    }
    expect(target.scratch.wandRun).toBeUndefined();
  });
});
