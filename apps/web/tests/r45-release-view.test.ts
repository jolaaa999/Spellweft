import { afterEach, describe, expect, it, vi } from "vitest";
import { createSSRApp } from "vue";
import { renderToString } from "vue/server-renderer";
import TalentsView from "../src/hub/views/TalentsView.vue";
import SettingsView from "../src/hub/views/SettingsView.vue";
import { parentOf } from "../src/hub/state/navigation";

vi.mock("../src/hub/state/hubStore", async () => {
  const { createInitialProfile } = await import("../src/hub/data/content");
  const profile = createInitialProfile("旅人", null, "local");
  Object.assign(profile.meta.talents.ranks, {
    "talent.survival.hide": 1, "talent.explore.lightfoot": 2,
    "talent.explore.magnet": 1, "talent.magic.edge": 1,
  });
  return {
    hub: { profile, save: { state: "idle" } }, allocateTalent: vi.fn(), flash: vi.fn(),
    requestLogout: vi.fn(), updateSettings: vi.fn(),
  };
});

describe("大厅对外说明", () => {
  afterEach(() => { vi.unstubAllGlobals(); });
  it("从技能树返回角色，再返回大厅", () => {
    expect(parentOf("/characters/character.emberwright/skills")).toBe("/characters");
    expect(parentOf("/characters")).toBe("/menu");
  });
  it("如实显示复合倍率与尚未生效的天赋", async () => {
    const html = await renderToString(createSSRApp(TalentsView));
    for (const value of ["-4%", "+10.3%", "+1.5", "+6%"]) expect(html).toContain(value);
    expect(html.match(/封印中 · 已有等级保留/g)).toHaveLength(2);
    expect(html).not.toContain("TALENT_TREE");
  });
  it("操作表包括实际按键，移除开发用占位说明", async () => {
    vi.stubGlobal("document", { fullscreenElement: null });
    const html = await renderToString(createSSRApp(SettingsView));
    for (const key of ["H", "E", "Q", "G", "M", "Shift"]) expect(html).toContain(">" + key + "<");
    expect(html).not.toMatch(/尚未接入|save-core/);
  });
});
