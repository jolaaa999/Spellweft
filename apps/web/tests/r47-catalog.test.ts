import { describe, expect, it } from "vitest";
import { SPELLS } from "@spellweft/game-data";
import { completeResearch } from "../src/hub/adapters/progressionAdapter";
import {
  createInitialProfile, projectForSpell, RESEARCH_PROJECTS, SPELL_VIEWS, spellView,
} from "../src/hub/data/content";

describe("法术、研究与永久库", () => {
  it("每项法术有且仅有一个研究入口，所有分支均可从真实的三张起始卡到达", () => {
    let profile = createInitialProfile("风灯", null, "local");
    expect(SPELL_VIEWS.length).toBeGreaterThanOrEqual(160);
    expect(RESEARCH_PROJECTS).toHaveLength(Object.keys(SPELLS).length);
    expect(new Set(RESEARCH_PROJECTS.map(p => p.spellId))).toEqual(new Set(Object.keys(SPELLS)));
    const complete = new Set(profile.research.completed);
    profile.meta.library.researchPoints = 1000;
    profile.meta.resources.wallet = { ore: 10000, "mana-crystal": 10000, "special-crystal": 10000 };
    for (let i = 0; i < 6; i++) {
      for (const project of RESEARCH_PROJECTS) {
        if (complete.has(project.id) || !project.requires.every(p => complete.has(p))) continue;
        const result = completeResearch(profile, project.id);
        if (!result.ok || !result.profile) throw new Error(project.spellId);
        expect(result.profile.meta.library.unlocked).toContain(project.spellId);
        expect(result.profile.meta.library.researchPoints)
          .toEqual(profile.meta.library.researchPoints - project.cost.researchPoints);
        profile = result.profile;
        complete.add(project.id);
      }
    }
    expect(complete.size).toBe(RESEARCH_PROJECTS.length);
    expect(new Set(profile.meta.library.unlocked)).toEqual(new Set(Object.keys(SPELLS)));
  });

  it("第一次研究能直接试新卡，重复购买不会扣费，起始余额正确", () => {
    const profile = createInitialProfile("林芽", null, "local");
    const entry = projectForSpell("spell.glass_skip")!;
    expect(entry).toBeDefined();
    const result = completeResearch(profile, entry.id);
    if (!result.ok || !result.profile) throw new Error("入口不可用");
    expect(result.profile.meta.library.researchPoints).toBe(2);
    expect(result.profile.meta.resources.wallet.ore).toBe(profile.meta.resources.wallet.ore - 3);
    const before = JSON.stringify(result.profile);
    expect(completeResearch(result.profile, entry.id).ok).toBe(false);
    expect(JSON.stringify(result.profile)).toBe(before);
  });

  it("生效时机、回蓝和元素覆写文案随真实定义走", () => {
    expect(spellView("spell.fuse_braid")?.behavior.join(" ")).toMatch(/0\.35 秒/);
    expect(spellView("spell.last_coal")?.behavior.join(" ")).toContain("消散");
    expect(spellView("spell.moss_dye")?.element.id).toBe("poison");
    expect(spellView("spell.quiet_well")?.summary).toContain("12");
    for (const view of SPELL_VIEWS) {
      expect(view.summary).toBe(SPELLS[view.id].description);
      expect(view.behavior.join("")).not.toContain("+-");
    }
  });
});
