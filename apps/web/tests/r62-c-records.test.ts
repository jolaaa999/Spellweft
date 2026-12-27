import { createSSRApp } from "vue";
import { renderToString } from "vue/server-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CHARACTERS, createInitialProfile, SPELL_VIEWS, type AdventureRecord, type HubProfile } from "../src/hub/data/content";
import { bookmarkJournal, creaturePages } from "../src/hub/data/codex";
import { blankSpell, blankWand, recordsOf, totalsOf } from "../src/hub/records";
import { medalTally, nextMedal, recordMedals } from "../src/hub/records/medals";
import { creatureEntries, groupWands, playTime, rankEntries, spellEntries, wandEntries, wandRecord } from "../src/hub/components/records/ledger";
import { openRecordPage, takeRecordPage } from "../src/hub/components/records/links";
import { readSpell } from "../src/hub/state/trySpell";
import JournalView from "../src/hub/views/JournalView.vue";
import GrimoireView from "../src/hub/views/GrimoireView.vue";
import RecordTable from "../src/hub/components/records/RecordTable.vue";

const state = vi.hoisted(() => ({ profile: null as HubProfile | null, save: { state: "idle" } }));
vi.mock("../src/hub/state/hubStore", () => ({ hub: state, setResearchTarget: vi.fn(), claimDaily: vi.fn() }));
vi.mock("../src/hub/state/navigation", async importOriginal => ({
  ...await importOriginal<typeof import("../src/hub/state/navigation")>(), navigateTo: vi.fn(),
}));

const initial = () => createInitialProfile("拾光", null, "local");
const journal = (mode: string) => renderToString(createSSRApp(JournalView, { mode }));
const grimoire = (mode: string) => renderToString(createSSRApp(GrimoireView, { mode }));

function sameTemplate(profile: HubProfile) {
  const collection = profile.wandCollection!.instances;
  const first = collection[0];
  const second = { ...first, instanceId: "wins.copy.0001" };
  collection.push(second);
  const career = recordsOf(profile);
  const add = (id: string, damage: number) => {
    career.wands[id] = { ...blankWand(id, first.templateId, "学徒法杖"), damage, bestRun: damage / 2, casts: 5 };
  };
  add(first.instanceId, 700);
  add(second.instanceId, 620);
  add(first.templateId, 8000);
  add("run.test:" + first.templateId, 400);
  profile.records = career;
  return { first, second, career };
}

describe("终身战绩分项", () => {
  it("同名、同款、未收藏与旧档分别呈现，合并只用于展示，单局最高不相加", () => {
    const profile = initial();
    const { career, first, second } = sameTemplate(profile);
    const before = JSON.stringify(profile);
    const all = wandEntries(profile, career);
    expect(all).toHaveLength(profile.wandCollection!.instances.length + 2);
    expect(wandRecord(first, career)?.damage).toBe(700);
    expect(wandRecord(second, career)?.damage).toBe(620);
    expect(rankEntries(all, "收藏 01", "damage", false).map(row => row.id)).toEqual([first.instanceId]);
    expect(rankEntries(all, "学徒", "damage", true, false).map(row => row.stats.damage)).toEqual([400, 620, 700, 8000]);
    expect(rankEntries(all, "未收藏", "casts", true)).toHaveLength(1);
    expect(groupWands(all).find(row => row.id === first.templateId)?.stats).toMatchObject({
      damage: 9720, casts: 20, bestRun: 4000,
    });
    expect(recordMedals(profile, career).find(item => item.id === "wand")).toMatchObject({
      value: 700, earned: 0, subject: first.instanceId,
    });
    expect(JSON.stringify(profile)).toBe(before);
    delete career.wands[first.instanceId];
    expect(wandRecord(first, career)).toBeUndefined();
    expect(wandEntries(profile, career).find(row => row.id === first.instanceId)?.stats.damage).toBe(0);
  });

  it("按获得、进阶和使用分别排序，修正与多重即使无伤害也可检索", () => {
    const profile = initial();
    const career = recordsOf(profile);
    career.spells["spell.icicle"] = { ...blankSpell("spell.icicle"), obtained: 3, evolutions: 2, casts: 18 };
    career.spells["spell.double"] = { ...blankSpell("spell.double"), obtained: 1, casts: 50 };
    career.spells["spell.sharpen"] = { ...blankSpell("spell.sharpen"), casts: 11 };
    career.spells["spell.retired"] = { ...blankSpell("spell.retired"), casts: 9999 };
    const all = spellEntries(profile, career);
    expect(all).toHaveLength(SPELL_VIEWS.length);
    expect(rankEntries(all, "冰锥", "evolutions", true)[0]?.stats.evolutions).toBe(2);
    expect(rankEntries(all, "多重施法", "casts", true)[0]?.id).toBe("spell.double");
    expect(rankEntries(all, "修正器", "casts", true)[0]?.id).toBe("spell.sharpen");
    expect(rankEntries(all, "", "casts", true).map(row => row.stats.casts)).toEqual([50, 18, 11]);
    expect(rankEntries(all, "", "obtained", true)[0].id).toBe("spell.icicle");
    expect(recordMedals(profile, career).find(item => item.id === "spell")).toMatchObject({
      subject: "spell.double", earned: 1,
    });
  });

  it("旧击杀总量不反推物种或解锁剪影，目击未击败的生灵仍有相遇局数", () => {
    const profile = initial();
    profile.stats.totalKills = 12345;
    profile.bestiary = {
      "enemy.slime": { journeys: 3, kills: 52 },
      "enemy.archer": { journeys: 1, kills: 0 },
      "enemy.guardian": { journeys: 0, kills: 1000 },
    };
    const rows = creatureEntries(profile);
    const guardian = creaturePages(profile).find(row => row.id === "enemy.guardian")!;
    expect(rankEntries(rows, "", "kills", true).map(row => row.stats.kills)).toEqual([52, 0]);
    expect(rankEntries(rows, guardian.name, "kills", false)).toHaveLength(0);
    expect(rankEntries(rows, guardian.trace, "kills", false)[0]?.name).toBe(guardian.trace);
    const medals = recordMedals(profile, recordsOf(profile));
    expect(medals.find(item => item.id === "species")?.value).toBe(52);
    expect(medals.find(item => item.id === "kills")?.value).toBe(12345);
  });

  it("每阶只在达到门槛时计入，满阶后无下一目标，跨日时长不归零", () => {
    const profile = initial();
    const career = recordsOf(profile);
    const list = () => recordMedals(profile, career);
    expect(medalTally(list())).toEqual({ earned: 0, total: 36 });
    career.seconds = 299.99;
    expect(nextMedal(list())).toMatchObject({ id: "time", earned: 0, target: 300 });
    career.seconds = 300;
    expect(list().find(item => item.id === "time")).toMatchObject({ earned: 1, target: 3600 });
    expect(playTime(90061.9)).toBe("25小时 1分 1秒");
    profile.bestiary = { "enemy.slime": { journeys: 32, kills: 5000 } };
    profile.stats.totalKills = 100000;
    Object.assign(career, { seconds: 180000, criticals: 10000, obtained: 250, evolutions: 200, xp: 100000 });
    career.wands["wins.one"] = { ...blankWand("wins.one", "wand.apprentice", "学徒法杖"), damage: 1000000 };
    career.spells["spell.spark"] = { ...blankSpell("spell.spark"), casts: 10000 };
    expect(medalTally(list())).toEqual({ earned: 36, total: 36 });
    expect(nextMedal(list())).toBeUndefined();
    expect(profile.achievements).toEqual({});
  });
});

describe("日志与图鉴互查", () => {
  beforeEach(() => { state.profile = initial(); });

  it("新档总览、每日委托与旧成就同在，不增加任何档案字段", async () => {
    const before = JSON.stringify(state.profile);
    const summary = await journal("records");
    expect(summary).toContain("累计游玩时长");
    expect(summary).toContain("0秒");
    expect(summary).toContain("战绩总览");
    expect(summary).not.toContain("旧档只显示");
    const achievements = await journal("achievements");
    expect(achievements).toContain("星蚀荣誉");
    expect(achievements).toContain("遗迹清道夫");
    expect(achievements.match(/data-medal=/g)).toHaveLength(9);
    expect((await journal("daily")).match(/data-task=/g)).toHaveLength(3);
    expect(JSON.stringify(state.profile)).toBe(before);
  });

  it("旧档按实存秒数标明已记录，历史明细只显示有凭据的场次", async () => {
    const profile = state.profile!;
    const wallet = { ore: 0, "mana-crystal": 0, "special-crystal": 0 };
    const old: AdventureRecord = {
      runId: "first", characterId: CHARACTERS[0].id, characterName: CHARACTERS[0].name,
      startedAt: 1, endedAt: 9000000, survivedSeconds: 125, level: 5, kills: 81,
      outcome: "abandoned", bossDefeated: false, granted: wallet, lost: wallet, researchPoints: 0, note: "",
    };
    profile.history = [old, { ...old, runId: "second", battle: totalsOf({ damage: 107, evolutions: 2 }) }];
    const before = JSON.stringify(profile);
    const summary = await journal("records");
    expect(summary).toContain("已记录游玩时长");
    expect(summary).toContain("4分 10秒");
    expect(summary).toContain("新版起累计");
    const history = await journal("history");
    expect(history.match(/实际伤害 107/g)).toHaveLength(1);
    expect(history).not.toContain("实际伤害 0");
    expect(JSON.stringify(profile)).toBe(before);
  });

  it("同档案书签只消费一次，跳到同款第二把而不改变出战法杖", async () => {
    const profile = state.profile!;
    const { second } = sameTemplate(profile);
    const before = JSON.stringify(profile);
    openRecordPage(profile, { to: "wands", id: second.instanceId });
    expect(takeRecordPage(initial(), "wands")).toBeUndefined();
    const wand = await grimoire("wands");
    expect(wand).toContain("累计伤害620");
    expect(wand).not.toContain("累计伤害700");
    expect(takeRecordPage(profile, "wands")).toBeUndefined();
    openRecordPage(profile, { to: "records", page: "wands", id: second.instanceId });
    const table = await journal("records");
    expect(table).toContain("查看这把法杖");
    expect(table).toContain("旧档 · 仅知杖型");
    expect(table).toContain("按杖型合并");
    expect(JSON.stringify(profile)).toBe(before);
  });

  it("生灵名录和战绩只显示已目击的物种名称，两页沿用相同的累计击杀", async () => {
    const profile = state.profile!;
    profile.bestiary = { "enemy.slime": { journeys: 3, kills: 52 } };
    const guardian = creaturePages(profile).find(item => item.id === "enemy.guardian")!;
    const before = JSON.stringify(profile);
    openRecordPage(profile, { to: "records", page: "creatures", id: "enemy.slime" });
    const records = await journal("records");
    expect(records).toContain("苔团史莱姆");
    expect(records).toContain("累计击杀");
    expect(records).toContain(">52<");
    expect(records).not.toContain(guardian.name);
    bookmarkJournal(profile, "bestiary", "enemy.slime");
    const book = await journal("bestiary");
    expect(book).toContain("52 击杀");
    expect(book).toContain("查看击杀战绩");
    expect(book).not.toContain(guardian.name);
    expect(JSON.stringify(profile)).toBe(before);
  });

  it("末页法术按编号定位并展开，图鉴同时显示获得、进阶、使用次数", async () => {
    const profile = state.profile!;
    const career = profile.records = recordsOf(profile);
    const last = SPELL_VIEWS.at(-1)!;
    const table = await renderToString(createSSRApp(RecordTable, { profile, career, page: "spells", initialId: last.id }));
    expect(table).toContain(last.name);
    expect(table.match(/aria-expanded="true"/g)).toHaveLength(1);
    expect(table).toContain("查看法术图鉴");
    career.spells["spell.icicle"] = { ...blankSpell("spell.icicle"), obtained: 4, evolutions: 2, casts: 59 };
    readSpell("spell.icicle");
    const spell = await grimoire("spells");
    expect(spell).toContain("获得4 进阶2 使用次数59");
    expect(spell).toContain("免费试射");
  });
});
