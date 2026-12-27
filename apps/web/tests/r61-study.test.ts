import { describe, expect, it } from "vitest";
import {
  completeResearch, settleAdventure, type AdventureResultInput,
} from "../src/hub/adapters/progressionAdapter";
import {
  createInitialProfile, normalizeProfile, RESEARCH_PROJECTS, STARTER_PROJECT_IDS, type HubProfile,
} from "../src/hub/data/content";
import { campaignOf, choiceAllowed, hasSigil, unlockedTier } from "../src/hub/growth/campaign";
import { studyEntries, studyTotal } from "../src/hub/growth/study";
import { SIGILS, TIERS, type EclipseTier, type VoyageFacts } from "../src/game/expedition/ascent";
import { newSalvage, readSalvage, refineDrops } from "../src/game/expedition/salvage";
import { enemyDrops } from "../src/game/biomeContent";

const fresh = () => createInitialProfile("试织", null, "local");
const voyage = (tier: EclipseTier = 0): VoyageFacts => ({
  tier, oath: null, trials: 3, risks: 1, opened: 3, seals: 3, route: ["forest", "abyss", "mine"],
});

function result(id: string, facts = voyage()): AdventureResultInput {
  return {
    runId: id, outcome: "victory", survivedSeconds: 372, kills: 1891, level: 23,
    characterId: "character.emberwright", startedAt: 25000, unusedPotions: 0, voyage: facts,
    harvested: [
      { itemId: "item.ore", count: 58 }, { itemId: "item.mana-crystal", count: 30 },
      { itemId: "item.special-crystal", count: 7 },
    ],
  };
}

describe("从实战事件到永久研究", () => {
  it.each([[1779, 225, 134], [1891, 239, 141]])(
    "旧实战 %i 击杀的收益不能再一次解锁大半个永久库",
    (kills, previousResearch, previousUnlocked) => {
      const start = fresh();
      const first = settleAdventure(start, { ...result("real." + kills), kills });
      expect(first.researchPoints).toBe(10);
      expect(first.researchPoints * 10).toBeLessThan(previousResearch);
      expect(first.profile.meta.library.researchPoints).toBe(13);
      expect(first.record.voyage?.study).toEqual([
        { label: "击败敌群", points: 4 }, { label: "取得猎印", points: 3 },
        { label: "探索机关", points: 1 }, { label: "击败守卫", points: 2 },
      ]);
      let p = first.profile;
      for (const q of [...RESEARCH_PROJECTS].sort((a, b) => a.tier - b.tier)) {
        const spent = completeResearch(p, q.id);
        if (spent.ok) p = spent.profile!;
      }
      expect(p.meta.library.unlocked).toHaveLength(16);
      expect(p.meta.library.unlocked.length * 7).toBeLessThan(previousUnlocked);
      expect(p.meta.library.researchPoints).toBe(0);
      expect(start.meta.library.unlocked).toHaveLength(3);
    },
  );

  it("随时放弃不给研究点，空跑和重复刷怪不能持续增发，阵亡保留已完成的目标", () => {
    for (const [kills, points] of [[0, 0], [11, 0], [12, 1], [89, 1], [90, 2],
      [349, 2], [350, 3], [949, 3], [950, 4], [1_000_000, 4]]) {
      expect(studyTotal(studyEntries(kills, "gameover", undefined, false))).toBe(points);
    }
    const fallen = settleAdventure(fresh(), {
      ...result("loss", { ...voyage(), seals: 2, oath: "runes" }), outcome: "gameover",
    });
    expect(fallen.researchPoints).toBe(7);
    expect(fallen.record.voyage?.oathMet).toBe(false);
    expect(unlockedTier(fallen.profile)).toBe(0);
    const left = settleAdventure(fresh(), { ...result("forfeit"), outcome: "abandoned" });
    expect(left.researchPoints).toBe(0);
    expect(left.profile.stats.victories).toBe(0);
    expect(left.record.voyage?.study).toEqual([]);
    expect(settleAdventure(left.profile, result("forfeit")).researchPoints).toBe(0);
  });

  it("新远征无敌群材料时不能用击杀数生成兜底矿石，旧接口仍按原规则", () => {
    const now = { ...result("n"), harvested: [] };
    expect(settleAdventure(fresh(), now).record.granted.ore).toBe(0);
    expect(settleAdventure(fresh(), { ...now, voyage: undefined }).record.granted.ore).toBe(945);
  });

  it("目标在购买前置后保留，在购买最终法术时清除，重复研究不扣费", () => {
    const p = settleAdventure(fresh(), result("starter")).profile;
    p.research.target = "research.spell.heavy";
    const one = completeResearch(p, "research.spell.spitter").profile!;
    const two = completeResearch(one, "research.spell.bolt").profile!;
    const three = completeResearch(two, "research.spell.heavy").profile!;
    expect(two.research.target).toBe(p.research.target);
    expect(three.research.target).toBeUndefined();
    expect(three.meta.library.researchPoints).toBe(4);
    expect(three.meta.resources.wallet.ore).toBe(p.meta.resources.wallet.ore - 41);
    const before = structuredClone(three);
    expect(completeResearch(three, "research.spell.heavy").ok).toBe(false);
    expect(three).toEqual(before);
  });

  it("原有余额与解锁全保留，已在库里的项目不再收费，归一化可重复", () => {
    const p = fresh();
    p.meta.library.researchPoints = 242;
    p.meta.library.unlocked = ["spell.spark", "spell.fireball"];
    p.research = { completed: ["historical"], target: "research.spell.icicle" };
    const migrated = normalizeProfile(p);
    expect(migrated.research.completed).toEqual(expect.arrayContaining([
      "historical", "research.spell.fireball", ...STARTER_PROJECT_IDS,
    ]));
    expect(migrated.research.target).toBeUndefined();
    expect(migrated.meta.library.researchPoints).toBe(242);
    expect(migrated.meta.resources.wallet).toEqual(p.meta.resources.wallet);
    expect(normalizeProfile(migrated)).toBe(migrated);
    expect(completeResearch(migrated, "research.spell.icicle").ok).toBe(false);
    expect(completeResearch(migrated, "research.spell.fireball").ok).toBe(false);
  });

  it("整库可在连续远征中达成，前置项目不产生死结", () => {
    let p = fresh(), completed = 0;
    for (let wave = 1; wave <= 60; wave++) {
      p = settleAdventure(p, result("cycle" + wave, { ...voyage(unlockedTier(p)), oath: "runes" })).profile;
      for (const q of RESEARCH_PROJECTS) {
        const next = completeResearch(p, q.id);
        if (next.ok) p = next.profile!;
      }
      if (p.meta.library.unlocked.length === RESEARCH_PROJECTS.length) { completed = wave; break; }
    }
    expect(completed).toBeGreaterThan(25);
    expect(completed).toBeLessThanOrEqual(40);
    expect(new Set(p.meta.library.unlocked).size).toBe(160);
  });
});

describe("星蚀首通、职业与誓约", () => {
  it("一阶一胜，首次解锁的是下一阶，星印只来自已通过的阶位", () => {
    let p = fresh();
    for (const { tier, bonus } of TIERS) {
      expect(unlockedTier(p)).toBe(tier);
      expect(hasSigil(p, SIGILS[tier].id)).toBe(false);
      expect(choiceAllowed(p, { ...voyage(tier), sigil: SIGILS[tier].id })).toBe(false);
      const input = result("depth" + tier, { ...voyage(tier), oath: "runes" });
      const first = settleAdventure(p, input);
      expect(first.researchPoints).toBe(11 + bonus);
      expect(first.record.voyage).toMatchObject({ tier, firstClear: true, newBest: true, oathMet: true });
      expect(first.record.voyage?.unlocked).toBe(tier < 6 ? tier + 1 : undefined);
      p = JSON.parse(JSON.stringify(first.profile)) as HubProfile;
      expect(hasSigil(p, SIGILS[tier].id)).toBe(true);
      const replay = settleAdventure(p, { ...input, kills: 1_000_000 });
      expect(replay.profile).toBe(p);
      expect(replay.researchPoints).toBe(0);
      expect(campaignOf(p).heroes[input.characterId][tier]).toBe(1);
    }
    expect(campaignOf(p)).toMatchObject({ highest: 6, oaths: { runes: 7 }, clears: [1,1,1,1,1,1,1] });
  });

  it("旧版普通通关不追认高级战绩，无效阶位与捏造的猎印被拒绝", () => {
    const old = fresh();
    old.stats.victories = 5;
    expect(unlockedTier(old)).toBe(1);
    expect(campaignOf(old).clears).toEqual([5,0,0,0,0,0,0]);
    expect(campaignOf(old).bestSeconds).toEqual([0,0,0,0,0,0,0]);
    expect(hasSigil(old, SIGILS[0].id)).toBe(true);
    expect(hasSigil(old, SIGILS[5].id)).toBe(false);
    const before = structuredClone(old);
    for (const patch of [{ tier: 2 }, { tier: -1 }, { tier: .5 }, { tier: 60 }, { oath: "cheat" },
      { sigil: "gift.potion.luck" }, { sigil: SIGILS[1].id }, { risks: 4 }, { seals: 2 },
      { route: ["forest", "forest", "ice"] }]) {
      expect(() => settleAdventure(old, result("invalid", { ...voyage(), ...patch } as VoyageFacts))).toThrow();
    }
    expect(old).toEqual(before);
  });

  it("誓约用最终记录结算，恰好到时仍可领取，最快记录只向前", () => {
    let p = fresh();
    for (const [i, seconds] of [390, 390.01, 380].entries()) {
      const next = settleAdventure(p, { ...result("clock"+i, { ...voyage(), oath: "haste" }),
        survivedSeconds: seconds, characterId: "character.frostbell" });
      expect(next.record.voyage?.oathMet).toBe(seconds <= 390);
      expect(next.record.voyage?.newBest).toBe(i !== 1);
      p = next.profile;
    }
    for (const risks of [1,2,3]) {
      const next = settleAdventure(p, result("risk"+risks, { ...voyage(), risks, oath: "risk" }));
      expect(next.researchPoints).toBe(risks > 1 ? 11 : 10);
      p = next.profile;
    }
    const data = campaignOf(p);
    expect(data.oaths).toEqual({haste: 2, risk: 2, runes: 0});
    expect(data.heroes["character.frostbell"][0]).toBe(3);
    expect(data.bestSeconds[0]).toBe(372);
  });

  it("超过五十条历史与存读后，早期猎印、首通成绩与去重凭据仍然有效", () => {
    const first = result("ever");
    let p = settleAdventure(fresh(), first).profile;
    p = settleAdventure(p, result("challenge", voyage(1))).profile;
    for (let i = 0; i < 55; i++) {
      p = settleAdventure(p, { ...result("failed" + i), outcome: "gameover" }).profile;
    }
    p = normalizeProfile(JSON.parse(JSON.stringify(p)));
    expect(p.history.some(row => row.runId === first.runId)).toBe(false);
    expect(unlockedTier(p)).toBe(2);
    expect(hasSigil(p, SIGILS[1].id)).toBe(true);
    expect(settleAdventure(p, first).profile).toBe(p);
    expect(p.stats.victories).toBe(2);
  });
});

describe("战利品精炼", () => {
  it("同域内矿屑按累计掉落产出，跨存档与长时间清怪无额外收益", () => {
    let book = newSalvage(), total = 0;
    for (let n = 0; n < 1200; n++) {
      for (const d of refineDrops(book, "enemy.chaser.elite", [{ id: "ore", count: 1 }])) total += d.count;
      if (n === 42) book = readSalvage(structuredClone(book));
    }
    expect(total).toBe(13);
    expect(() => readSalvage({ ...book, ore: -1 })).toThrow();
    expect(() => readSalvage({ ...book, ore: 661 })).toThrow();
    const next = newSalvage();
    expect(refineDrops(next, "enemy.chaser", [{ id: "ore", count: 1 }])).toHaveLength(1);
    const source = enemyDrops("enemy.crystal_brute", "mine", 92, 10);
    expect(refineDrops(next, "enemy.crystal_brute", source)).toBe(source);
    expect(refineDrops(undefined, "enemy.chaser", source)).toBe(source);
  });
});
