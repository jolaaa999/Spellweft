import { describe, expect, it, vi } from "vitest";
import { createSSRApp } from "vue";
import { renderToString } from "vue/server-renderer";
import { SIGILS, TIERS, type VoyageResult } from "../src/game/expedition/ascent";
import { CHARACTERS, createInitialProfile, type AdventureRecord } from "../src/hub/data/content";
import { campaignOf } from "../src/hub/growth/campaign";
import { challengeGoal, honours } from "../src/hub/components/ascent/atlas";
import { readableVoyage, voyageReport } from "../src/hub/components/ascent/voyage";
import JourneyArchive from "../src/hub/components/codex/JourneyArchive.vue";
import { hub } from "../src/hub/state/hubStore";
import { hud } from "../src/ui/hud";
import ResultOverlay from "../src/ui/ResultOverlay.vue";

vi.mock("../src/hub/state/hubStore", () => ({
  hub: { session: { finalized: true }, closing: false, closeError: "", lastSettlement: null },
}));

const wallet = { ore: 0, "mana-crystal": 0, "special-crystal": 0 };
const victory: VoyageResult = {
  tier: 1, oath: "risk", sigil: SIGILS[0].id,
  seals: 3, trials: 1, opened: 3, risks: 2, route: ["forest", "mine", "ice"],
  firstClear: true, unlocked: 2, newBest: true, oathMet: true,
  study: [{ label: "回执条目", points: 7 }, { label: "险中取宝", points: 1 }],
};

describe("星蚀战绩与旧档", () => {
  it("普通胜场不推算角色战绩和最快时间，历史为空也能显示", async () => {
    const profile = createInitialProfile("流星", null, "local");
    profile.stats.victories = 12;
    const before = JSON.stringify(profile);
    const html = await renderToString(createSSRApp(JourneyArchive, { profile, mode: "achievements" }));
    expect(html).toContain("12 胜");
    expect(html).toContain("已获得星印 · " + SIGILS[0].name);
    expect(html.match(/暂无记录/g)).toHaveLength(CHARACTERS.length);
    expect(html).not.toContain("最快");
    expect(html).not.toContain("已点亮");
    expect(JSON.stringify(profile)).toBe(before);
  });

  it("完成六阶后依次推荐未达誓约、未通关织者，最终可回看战绩", async () => {
    const profile = createInitialProfile("落星", null, "local");
    profile.stats.victories = 9;
    const book = profile.campaign = campaignOf(profile);
    book.highest = 6;
    book.clears = [1, 1, 1, 1, 1, 1, 3];
    book.bestSeconds[6] = 310;
    book.oaths = { haste: 1, runes: 0, risk: 2 };
    expect(challengeGoal(profile)).toMatchObject({ id: "ascent.oath", progress: 2 });
    book.oaths.runes = 1;
    expect(challengeGoal(profile)).toMatchObject({ id: "ascent.hero", progress: 0 });
    for (const hero of CHARACTERS) book.heroes[hero.id] = [0, 0, 0, 0, 0, 0, 1];
    expect(honours(campaignOf(profile)).map(item => item.progress)).toEqual([6, 3, CHARACTERS.length]);
    expect(challengeGoal(profile)).toMatchObject({ link: "/journal/achievements" });
    const html = await renderToString(createSSRApp(JourneyArchive, { profile, mode: "achievements" }));
    expect(html.match(/已点亮/g)).toHaveLength(3);
    expect(html).toContain("3 胜 · 最快 05:10");
    expect(html).toContain(SIGILS[6].name);
    expect(html).not.toContain("暂无记录");
  });

  it("丢失字段和旧档都能看原材料记录，完整回执显示真实路线", async () => {
    const profile = createInitialProfile("彗星", null, "local");
    const base: AdventureRecord = {
      characterId: CHARACTERS[0].id, characterName: CHARACTERS[0].name,
      runId: "old", startedAt: 1, endedAt: 2, survivedSeconds: 299, kills: 601, level: 21,
      outcome: "victory", bossDefeated: true, granted: { ...wallet, ore: 37 }, lost: wallet, researchPoints: 8, note: "",
    };
    const malformed = { ...victory, route: null } as unknown as VoyageResult;
    profile.history = [base, { ...base, runId: "partial", voyage: malformed }, { ...base, runId: "full", voyage: victory }];
    expect(readableVoyage(malformed)).toBeUndefined();
    expect(readableVoyage({ ...victory, study: new Array(1) })).toBeUndefined();
    expect(readableVoyage({ ...victory, tier: 75 } as unknown as VoyageResult)).toBeUndefined();
    const html = await renderToString(createSSRApp(JourneyArchive, { profile, mode: "history" }));
    expect(html.match(/×37/g)).toHaveLength(3);
    expect(html.match(/远征明细/g)).toHaveLength(1);
    expect(html).toContain("低语森林　›　深凿矿脉　›　霜寂冰域");
    expect(html).toContain("险中取宝 · 已履约");
    expect(html).toContain("回执条目 +7");
    expect(html).toContain("首次通关");
  });
});

describe("战果正文和结算凭据", () => {
  it("只按回执显示研究点与解锁结果，新增内容不引入页脚以外的按钮", async () => {
    const old = { phase: hud.phase, journey: hud.journey, elapsedSeconds: hud.elapsedSeconds };
    const previous = hub.lastSettlement;
    try {
      Object.assign(hud, { phase: "victory", journey: null, elapsedSeconds: 372 });
      hub.lastSettlement = {
        voyage: victory, outcome: "victory", grants: wallet, lost: wallet, researchPoints: 8, kills: 1888,
        survivedSeconds: 372, accountLevelGained: 0, characterLevelGained: 0,
      };
      const html = await renderToString(createSSRApp(ResultOverlay));
      expect(html).toContain("星蚀 I · 通关");
      expect(html).toContain("刷新本阶纪录");
      expect(html).toContain("获得星印「" + SIGILS[1].name + "」");
      expect(html).toContain("开放 " + TIERS[2].name);
      expect(html).toContain("险中取宝 · 已履约");
      expect(html).toContain("研究点明细");
      expect(html).toContain("回执条目");
      expect(html).toContain("+7");
      expect(html).toContain("+8");
      expect(html).not.toContain("击败敌群");
      const body = html.slice(html.indexOf('class="result-body"'), html.indexOf('class="footer"'));
      expect(body).toContain("研究点明细");
      expect(body).not.toContain("<button");
      expect(html.match(/<button/g)).toHaveLength(2);
    } finally {
      Object.assign(hud, old);
      hub.lastSettlement = previous;
    }
  });

  it("失败不亮首通奖章，通关漏掉一次冒险开箱标出未履约与实际进度", () => {
    const loss = voyageReport(victory, false, 327);
    expect(loss.rewards).toBe("");
    expect(loss.notes).not.toContain("首次通关");
    expect(loss.pledge).toContain("未履约");
    const short = voyageReport({ ...victory, risks: 1, oathMet: false }, true, 330);
    expect(short.pledge).toContain("未履约");
    expect(short.missed).toBe("冒险开箱 1/2");
  });
});
