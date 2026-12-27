import { createSSRApp } from "vue";
import { renderToString } from "vue/server-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  createInitialProfile, ITEM_CATALOG, RESEARCH_PROJECTS, SPELL_VIEWS, type HubProfile,
} from "../src/hub/data/content";
import { costEntries, researchRows, shortage } from "../src/hub/components/workshop/workshop";
import WorkshopView from "../src/hub/views/WorkshopView.vue";
import TalentsView from "../src/hub/views/TalentsView.vue";
import SkillTreeView from "../src/hub/views/SkillTreeView.vue";
import { slotTarget } from "../src/hub/components/wand/loadout";

const state = vi.hoisted(() => ({ profile: null as HubProfile | null, save: { state: "idle" } }));
vi.mock("../src/hub/state/hubStore", () => ({ hub: state }));
const render = (mode: string) => renderToString(createSSRApp(WorkshopView, { mode }));

// Vue SSR 可将动态 class 放在静态 class 之前。按令牌和语义元素核对。
function cards(html: string, tag: "article" | "button", ...classes: string[]) {
  const items = html.match(new RegExp("<" + tag + "\\b[^>]*>[\\s\\S]*?</" + tag + ">", "g")) ?? [];
  return items.filter(item => {
    const tokens = item.slice(0, item.indexOf(">")).match(/\sclass="([^"]+)"/)?.[1].split(/\s+/) ?? [];
    return classes.every(name => tokens.includes(name));
  });
}

describe("工坊分区与材料", () => {
  beforeEach(() => { state.profile = createInitialProfile("试织者", null, "local"); });

  it("研究项目按完成、前置、费用、可研究互斥分类，明细与实际缺口相符", () => {
    const profile = state.profile!;
    const read = (id: string) => researchRows(profile).find(({ project }) => project.spellId === id)!;
    expect(researchRows(profile)).toHaveLength(RESEARCH_PROJECTS.length);
    expect(read("spell.spark_bolt").state).toBe("done");
    expect(read("spell.trigger").state).toBe("locked");
    expect(read("spell.spitter").state).toBe("available");
    profile.meta.library.researchPoints = 0;
    const entry = read("spell.spitter");
    expect(entry.state).toBe("short");
    expect(shortage(entry.check)).toBe("研究点不足");
    const costs = costEntries(profile, entry.project);
    expect(costs.filter(cost => cost.have < cost.need).map(cost => cost.id)).toEqual(["research-points"]);
    profile.meta.resources.wallet.ore = 0;
    expect(shortage(read("spell.spitter").check)).toBe("材料与研究点不足");
    profile.meta.library.researchPoints = entry.project.cost.researchPoints;
    expect(shortage(read("spell.spitter").check)).toBe("材料不足");
    expect(read("spell.trigger").state).toBe("locked");
  });

  it("法术库声明可查阅全部，已解锁和未解锁都有原生入口", async () => {
    const html = await render("spells");
    expect(html).toContain("查阅全部织式");
    expect(html).toContain("只看已解锁");
    expect(html).toContain("永久已解锁");
    expect(html).toContain("通过研究解锁");
    expect(cards(html, "button", "spell-card")).toHaveLength(SPELL_VIEWS.length);
  });

  it("研究点不足时给出实际缺口，保留试射，禁止消费", async () => {
    state.profile!.meta.library.researchPoints = 0;
    const html = await render("research");
    const row = cards(html, "article", "research-card", "short").find(card => card.includes("研究点不足")) ?? "";
    expect(row).toContain("研究点不足");
    expect(row).toContain("试射");
    expect(row).toMatch(/<button\b[^>]*disabled[^>]*>[\s\S]*开始研究/);
  });

  it("同种物品多堆分别列出，并按格计数；没有库存时提供出发入口", async () => {
    const stash = state.profile!.meta.stash;
    const itemId = "item.heal-potion";
    stash.slots = [{ itemId, count: ITEM_CATALOG[itemId].maxStack }, { itemId, count: 1 }];
    const html = await render("storage");
    expect(html).toContain("已用 2/");
    expect(html.match(/class="list-row"/g)).toHaveLength(2);
    stash.slots = [];
    const empty = await render("storage");
    expect(empty).toContain("仓库是空的");
    expect(empty).toContain("准备出发");
  });

  it("首页与设施保留全套分区及编杖入口，不修改档案", async () => {
    const copy = JSON.stringify(state.profile);
    const home = await render("index");
    const sections = [["research","研究台"],["spells","永久法术库"],["relics","遗物工坊"],
      ["storage","仓库"],["facilities","设施"]];
    expect(cards(home,"button","workshop-card")).toHaveLength(sections.length);
    for (const [id,label] of sections) {
      const entries=cards(home,"button","workshop-card",id);
      expect(entries).toHaveLength(1);
      expect(entries[0]).toContain(label);
    }
    const html = await render("facilities");
    for (const label of ["前往研究台", "查看法术库", "扩建 +4 格", "前往装配"]) expect(html).toContain(label);
    expect(JSON.stringify(state.profile)).toBe(copy);
  });

  it("技能与天赋节点都将选中状态关联到可聚焦的详情页", async () => {
    const skills = await renderToString(createSSRApp(SkillTreeView));
    const talents = await renderToString(createSSRApp(TalentsView));
    expect(skills.match(/aria-controls="skill-details"/g)).toHaveLength(9);
    expect(talents.match(/aria-controls="talent-details"/g)).toHaveLength(10);
    for (const html of [skills, talents]) {
      expect(html).toContain('aria-pressed="true"');
      expect(html).toContain("返回节点");
      expect(html).toMatch(/<aside\b[^>]*tabindex="0"/);
    }
  });
});

it("法杖键盘不跨越边界、不会从空位搬走邻近法术", () => {
  const slots = ["a", null, "b"];
  expect(slotTarget(slots, 0, "ArrowLeft", true)).toBe(0);
  expect(slotTarget(slots, 2, "ArrowRight", true)).toBe(2);
  expect(slotTarget(slots, 1, "ArrowRight", true)).toBeUndefined();
  expect(slotTarget(slots, 1, "ArrowRight", false)).toBe(2);
  expect(slotTarget(slots, 2, "Home", true)).toBe(0);
  expect(slotTarget(slots, 0, "End", false)).toBe(2);
  expect(slotTarget(slots, 1, "Enter", false)).toBeUndefined();
  expect(slots).toEqual(["a", null, "b"]);
});
