import { createSSRApp, reactive } from "vue";
import { renderToString } from "vue/server-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { completeResearch } from "../src/hub/adapters/progressionAdapter";
import {
  createInitialProfile, RESEARCH_PROJECTS, researchProject, SPELL_VIEWS, type ResearchProject,
} from "../src/hub/data/content";
import { researchCollection, researchPath } from "../src/hub/components/workshop/researchPath";
import WorkshopCatalogue from "../src/hub/components/workshop/WorkshopCatalogue.vue";
import ResearchBookmark from "../src/hub/components/workshop/ResearchBookmark.vue";
import SpellIndex from "../src/hub/components/codex/SpellIndex.vue";

const actions = vi.hoisted(() => ({ setResearchTarget: vi.fn(), researchProject: vi.fn() }));
vi.mock("../src/hub/state/hubStore", () => actions);

const profileForTest = () => createInitialProfile("工坊", null, "local");
const project = (id: string, requires: string[], ore: number): ResearchProject => ({
  ...researchProject("spell.spitter")!, id, requires, cost: { resources: { ore }, researchPoints: 1 },
});

describe("研习目标与前置路线", () => {
  it("目录中每个未完成目标都有完整顺序，中途不会越过前置或重复列出", () => {
    const profile = profileForTest();
    for (const goal of RESEARCH_PROJECTS) {
      const completed = new Set(profile.research.completed);
      if (completed.has(goal.id)) continue;
      const path = researchPath(profile, goal.id)!;
      expect(path.steps.at(-1)?.project.id).toBe(goal.id);
      for (const step of path.steps) {
        expect(completed.has(step.project.id)).toBe(false);
        expect(step.project.requires.every(id => completed.has(id))).toBe(true);
        completed.add(step.project.id);
      }
    }
  });

  it("旧档、失效目标、已完成目标与断裂或成环的路线不显示错误预算", () => {
    const profile = profileForTest();
    const original = JSON.stringify(profile);
    expect(researchPath(profile)).toBeNull();
    expect(researchPath(profile, "removed")).toBeNull();
    expect(researchPath(profile, profile.research.completed[0])).toBeNull();
    const a = project("a", ["b"], 1);
    expect(researchPath(profile, "a", [a])).toBeNull();
    expect(researchPath(profile, "a", [a, project("b", ["a"], 2)])).toBeNull();
    expect(JSON.stringify(profile)).toBe(original);
  });

  it("共用前置只计一次，先合并全部未完成项目的费用，再抵扣一次储备", () => {
    const profile = profileForTest();
    profile.meta.resources.wallet.ore = 8;
    profile.meta.library.researchPoints = 3;
    const projects = [
      project("a", [], 6), project("b", ["a"], 3), project("c", ["a"], 4),
      project("d", ["b", "c"], 5), project("unrelated", [], 1),
    ];
    const original = JSON.stringify([profile, projects]);
    const path = researchPath(profile, "d", projects)!;
    expect(path.steps.map(step => step.project.id)).toEqual(["a", "b", "c", "d"]);
    expect(path.costs).toMatchObject([
      { id: "ore", have: 8, need: 18, missing: 10 },
      { id: "research-points", have: 3, need: 4, missing: 1 },
    ]);
    expect(JSON.stringify([profile, projects])).toBe(original);
    profile.research.completed.push("a", "b");
    const remaining = researchPath(profile, "d", projects)!;
    expect(remaining.steps.map(step => step.project.id)).toEqual(["c", "d"]);
    expect(remaining.costs).toMatchObject([{ need: 9, missing: 1 }, { need: 2, missing: 0 }]);
  });

  it("并列前置优先定位买得起的一项，材料都不够时仍可查看最近的前置", () => {
    const profile = profileForTest();
    profile.meta.resources.wallet.ore = 2;
    const projects = [project("a", [], 5), project("b", [], 1), project("c", ["a", "b"], 1)];
    expect(researchPath(profile, "c", projects)!.next.project.id).toBe("b");
    profile.meta.resources.wallet.ore = 0;
    const path = researchPath(profile, "c", projects)!;
    expect(path.next).toMatchObject({ project: { id: "a" }, prereqMet: true, affordable: false });
  });

  it("真实三段研究逐项扣费，完成前置保留目标，完成目标才解除", () => {
    let profile = profileForTest();
    profile.meta.resources.wallet = { ore: 999, "mana-crystal": 999, "special-crystal": 999 };
    profile.meta.library.researchPoints = 999;
    const chain = ["spell.spitter", "spell.bolt", "spell.heavy"].map(id => researchProject(id)!);
    profile.research.target = chain[2].id;
    expect(completeResearch(profile, chain[2].id).ok).toBe(false);
    for (const [index, step] of chain.entries()) {
      const path = researchPath(profile)!;
      expect(path.steps.map(row => row.project.id)).toEqual(chain.slice(index).map(row => row.id));
      expect(path.next.affordable).toBe(true);
      const before = profile.meta.library.researchPoints;
      profile = completeResearch(profile, step.id).profile!;
      expect(profile.meta.library.researchPoints).toBe(before - step.cost.researchPoints);
      expect(profile.meta.library.unlocked).toContain(step.spellId);
    }
    expect(profile.research.target).toBeUndefined();
    expect(researchPath(profile)).toBeNull();
  });
});

describe("工坊与图鉴", () => {
  beforeEach(() => {
    actions.setResearchTarget.mockClear();
    actions.researchProject.mockClear();
  });

  it("书签按档案状态设置、改换和取消，只提交项目 ID，不触发购买", async () => {
    const first = researchProject("spell.trigger")!;
    const second = researchProject("spell.heavy")!;
    const props = reactive<{ target?: string; project: ResearchProject }>({ project: first });
    const bookmark = ResearchBookmark as unknown as { setup(props: object, context: object): { toggle(): void } };
    await renderToString(createSSRApp({ setup() {
      const control = bookmark.setup(props, { expose() {} });
      control.toggle();
      props.target = first.id;
      props.project = second;
      control.toggle();
      props.target = second.id;
      control.toggle();
      return () => null;
    } }));
    expect(actions.setResearchTarget.mock.calls).toEqual([[first.id], [second.id], [null]]);
    expect(actions.researchProject).not.toHaveBeenCalled();
  });

  it("各阶收藏只统计现有法术，集齐后没有待研究示例", () => {
    const profile = profileForTest();
    const known = new Set([...profile.meta.library.unlocked, "spell.retired"]);
    const collection = researchCollection(known);
    expect(collection.owned).toBe(profile.meta.library.unlocked.length);
    expect(collection.total).toBe(SPELL_VIEWS.length);
    expect(collection.tiers.reduce((n, tier) => n + tier.total, 0)).toBe(collection.total);
    for (const tier of collection.tiers) {
      if (tier.example) expect(known.has(tier.example.spellId)).toBe(false);
    }
    const full = researchCollection(new Set(RESEARCH_PROJECTS.map(item => item.spellId)));
    expect(full.tiers.every(tier => tier.owned === tier.total && !tier.example)).toBe(true);
  });

  it("同一目标在研究台和图鉴显示一致，起点和储备缺口可查，浏览不写档", async () => {
    const profile = profileForTest();
    const goal = researchProject("spell.trigger")!;
    const first = researchProject("spell.spitter")!;
    profile.research.target = goal.id;
    profile.meta.library.researchPoints = 0;
    const original = JSON.stringify(profile);
    const research = await renderToString(createSSRApp(WorkshopCatalogue, { profile, mode: "research" }));
    const book = await renderToString(createSSRApp(SpellIndex, { profile, mode: "triggers", title: "触发" }));
    expect(research).toContain("研习目标 · " + goal.name);
    expect(research).toContain("下一项 · " + first.name);
    expect(research).toContain("还差 " + (first.cost.researchPoints + goal.cost.researchPoints) + " 研究点");
    expect(research).toContain("研究点来源");
    expect(research).toContain("查看路线");
    expect(research).toContain("换为目标 · " + first.name);
    expect(research).toContain("取消目标 · " + goal.name);
    expect(book).toContain("取消目标 · " + goal.name);
    expect(book).toContain("含前置共 2 项");
    expect(book).toContain("免费试射");
    expect(book).toContain("前往研究台");
    expect(actions.setResearchTarget).not.toHaveBeenCalled();
    expect(actions.researchProject).not.toHaveBeenCalled();
    expect(JSON.stringify(profile)).toBe(original);
  });
});
