import { describe, expect, it, vi } from "vitest";
import { createSSRApp } from "vue";
import { renderToString } from "vue/server-renderer";
import { createInitialProfile } from "../src/hub/data/content";
import CharactersView from "../src/hub/views/CharactersView.vue";
import FamiliarCollection from "../src/hub/components/familiars/FamiliarCollection.vue";

vi.mock("../src/hub/state/hubStore", async () => {
  const { createInitialProfile } = await import("../src/hub/data/content");
  return {
    hub: { profile: createInitialProfile("旅人", null, "local"), save: { state: "idle" } },
    selectFamiliar: vi.fn(), selectCharacter: vi.fn(), flash: vi.fn(),
  };
});

describe("角色页星灵图鉴", () => {
  it("初始可见四张独立肖像，未同行，保留技能树入口", async () => {
    const html = await renderToString(createSSRApp(CharactersView));
    expect(html).toContain("打开技能树");
    expect(html).toContain("星灵伙伴");
    expect(html).toContain("携带出战");
    expect(html).toContain("未选星灵");
    for (const name of ["露团", "烬尾", "青翎", "星珑"]) expect(html).toContain(name);
    const gradients = Array.from(html.matchAll(/id="(spirit-[^"]+)fur"/g), (match) => match[1]);
    expect(new Set(gradients).size).toBe(5);
    expect(html.match(/，未解锁"/g)).toHaveLength(3);
  });

  it("已选择的星珑直接显示本阶段减伤和收回入口", async () => {
    const profile = { ...createInitialProfile("旅人", null, "local"), selectedFamiliarId: "astral" };
    profile.stats.victories = 3;
    const html = await renderToString(createSSRApp(FamiliarCollection, { profile }));
    expect(html).toContain("星珑，同行中");
    expect(html).toContain("受到伤害 −5%");
    expect(html).toContain("3 / 6");
    expect(html).toContain("休息");
  });
});
