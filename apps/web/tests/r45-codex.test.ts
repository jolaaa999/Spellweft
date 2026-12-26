import { createSSRApp } from "vue";
import { renderToString } from "vue/server-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ENEMY_ROSTER, SPELLS } from "@spellweft/game-data";
import { createInitialProfile, STARTING_WAND, type HubProfile } from "../src/hub/data/content";
import { journalQuests, lessons, patterns, readPattern, regions } from "../src/hub/data/codex";
import Grimoire from "../src/hub/views/GrimoireView.vue";
import Journal from "../src/hub/views/JournalView.vue";

const state = vi.hoisted(() => ({ profile: null as HubProfile | null, save: { state: "idle" } }));
vi.mock("../src/hub/state/hubStore", () => ({ hub: state }));

describe("图鉴与日志", () => {
  beforeEach(() => { state.profile = createInitialProfile("书页", null, "local"); });

  it("推荐的四个组合都能出手，区分连续、同时、修正和命中载荷，不写档", () => {
    const profile = state.profile!;
    const before = JSON.stringify(profile);
    const [basic, double, boosted, payload] = patterns.map(pattern => readPattern(profile, pattern));
    expect(basic.wand.id).toBe(STARTING_WAND.id);
    expect(basic.preview.casts).toHaveLength(3);
    expect(basic.missing).toEqual([]);
    expect(double.missing).toContain(SPELLS["spell.double"].name);
    expect(double.preview.casts[0].projectiles.map(p => p.spellId)).toEqual(["spell.icicle", "spell.spark"]);
    expect(boosted.preview.casts[0].projectiles[0].modifiers.map(m => m.spellId)).toContain("spell.sharpen");
    expect(payload.preview.casts[0].projectiles[0].trigger?.projectiles[0].spellId).toBe("spell.icicle");
    expect(JSON.stringify(profile)).toBe(before);
  });

  it("七个群系采用实际怪物名称及生命，不把守卫当作普通敌人", () => {
    const enemies = Object.values(ENEMY_ROSTER).filter(enemy => !enemy.isBoss);
    expect(regions).toHaveLength(7);
    for (const region of regions) {
      expect(region.enemies.length).toBeGreaterThan(0);
      for (const entry of region.enemies) {
        expect(enemies.find(e => e.name === entry.name)?.maxHp).toBe(entry.hp);
        expect(entry.tip).toBeTruthy();
      }
    }
  });

  it("法杖列表只展示收藏实例，获得与移出反映在图鉴上", async () => {
    const render = () => renderToString(createSSRApp(Grimoire, { mode: "wands" }));
    const html = await render();
    expect(html).toContain("学徒法杖");
    expect(html).toContain("常驻法杖");
    expect(html).not.toMatch(/测试法杖|验收法杖|调试|sandbox/);
    const collection = state.profile!.wandCollection!;
    collection.instances = collection.instances.filter(item => item.templateId !== "wand.chantry");
    expect(await render()).not.toContain("常驻法杖");
  });

  it("仓库目标跟随真实扩建进度，入门第一局可直接前往准备", () => {
    const profile = state.profile!;
    const get = (id: string) => journalQuests(profile).find(q => q.id === id)!;
    expect(get("quest.adventure").link).toBe("/adventure/prepare");
    expect(get("quest.stash").title).toContain("扩建");
    expect(get("quest.stash").progress).toBe(0);
    profile.facilityUpgrades = 1;
    expect(get("quest.stash").progress).toBe(1);
    expect(JSON.stringify(lessons)).toContain("击败遗迹守卫才能获胜");
  });

  it.each(["index", "spells", "modifiers", "triggers", "wands"])("图鉴 %s 可读，未暴露内测说明", async mode => {
    const html = await renderToString(createSSRApp(Grimoire, { mode }));
    expect(html).toContain("法术图鉴");
    expect(html).not.toMatch(/game-data|SPELLS|WANDS|测试法杖|验收法杖/);
    if (mode === "index") expect(html).toContain("施法预览");
    if (mode === "triggers") expect(html).toContain("先研究 喷吐弹");
  });

  it.each(["index", "quests", "achievements", "history", "exploration"])("日志 %s 可读且支持新档", async mode => {
    const html = await renderToString(createSSRApp(Journal, { mode }));
    expect(html).toContain("冒险日志");
    expect(html).not.toMatch(/胜利撤离|测试法杖|未结算|game-data/);
    if (mode === "history") expect(html).toContain("故事还未开始");
    if (mode === "index") expect(html).toContain("星灵伙伴");
    if (mode === "exploration") expect(html).toContain("苔团史莱姆");
  });
});
