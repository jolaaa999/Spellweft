import { expect, it, vi } from "vitest";
import { createSSRApp } from "vue";
import { renderToString } from "vue/server-renderer";
import SkillTree from "../src/hub/views/SkillTreeView.vue";

vi.mock("../src/hub/state/hubStore", async () => {
  const { createInitialProfile } = await import("../src/hub/data/content");
  const profile = createInitialProfile("织者", null, "local");
  Object.assign(profile.meta.characters[profile.selectedCharacterId], {
    level: 10, spentPoints: 3, unlocked: ["skill.ember.focus", "skill.ember.twin"],
  });
  return { hub: { profile, save: { state: "idle" } }, unlockSkill: vi.fn() };
});

it("双流已学且点数充足时，速燃也显示为互斥锁定", async () => {
  const html = await renderToString(createSSRApp(SkillTree));
  const buttons = html.match(/<button\b[^>]*class="[^"]*tree-node[^"]*"[^>]*>.*?<\/button>/gs) ?? [];
  expect(buttons).toHaveLength(9);
  expect(buttons.find(button => button.includes(">速燃 "))).toMatch(/class="[^"]*\blocked\b/);
  expect(buttons.find(button => button.includes(">扩散 "))).toMatch(/class="[^"]*\bavailable\b/);
});
