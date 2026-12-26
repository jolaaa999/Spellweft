import { beforeEach, describe, expect, it, vi } from "vitest";
import { createSSRApp } from "vue";
import { PLAYER_DEFAULTS } from "@spellweft/combat-core";
import { renderToString } from "vue/server-renderer";
import { spellGlyph } from "../src/game/spellGlyph";
import AdventurePrepareView from "../src/hub/views/AdventurePrepareView.vue";

const draft = vi.hoisted(() => ({
  needsIndex: false,
  instanceId: "wins.fixture.0001",
  templateId: "wand.apprentice",
  slots: ["spell.spark_bolt", "spell.spark", "spell.icicle", null, null] as (string | null)[],
  source: "start",
  acquiredAt: 1,
  updatedAt: 1,
}));

// Server-render the player controls without a browser or Babylon scene.
vi.mock("../src/hub/state/hubStore", async () => {
  const { createInitialProfile } = await import("../src/hub/data/content");
  return {
    hub: { profile: { ...createInitialProfile("织者", null, "local"), selectedWandInstanceId: draft.instanceId }, save: { state: "idle" } },
    listWandInstances: () => [draft],
    needsAdventureIndex: () => draft.needsIndex,
    retryAdventureIndex: vi.fn(),
    selectWandInstance: vi.fn(),
    saveWandLoadout: vi.fn(),
    requestStartAdventure: vi.fn(),
  };
});

describe("法杖工坊 · 开局可达性", () => {
  beforeEach(() => {
    draft.needsIndex = false;
    draft.templateId = "wand.apprentice";
    draft.slots = ["spell.spark_bolt", "spell.spark", "spell.icicle", null, null];
    draft.source = "start";
  });
  it("以实例呈现槽位、永久库、施法结果与可用的出发按钮", async () => {
    const html = await renderToString(createSSRApp(AdventurePrepareView));
    expect(html).toContain('data-instance="wins.fixture.0001"');
    expect(html).toContain("生命 " + PLAYER_DEFAULTS.maxHp);
    const icons = Array.from(html.matchAll(/<button[^>]*data-slot="\d+"[^>]*>([\s\S]*?)<\/button>/g),
      ([, body]) => /<img[^>]*src="([^"]+)"/.exec(body)?.[1]);
    const expected = ["spell.spark_bolt", "spell.spark", "spell.icicle"].map(spellGlyph);
    expect(new Set(icons.slice(0, 3)).size).toBe(3);
    expect(icons.slice(0, 3).every(uri => uri?.startsWith("data:image/svg+xml,"))).toBe(true);
    expect(icons).toEqual([...expected, undefined, undefined]);
    expect(html.match(/data-slot="/g)).toHaveLength(5);
    expect(html).toContain('data-spell="spell.icicle"');
    expect(html).not.toContain('data-spell="spell.trigger"');
    expect(html).toContain("施法预览");
    expect(html).toContain("伤害 ");
    expect(html).toMatch(/<button[^>]*class="gbtn primary"[^>]*>/);
    expect(html).toContain("进入遗迹");
  });

  it("常驻杖的三个槽位全空时，展示常驻与引导，禁用出发", async () => {
    draft.templateId = "wand.chantry";
    draft.slots = [null, null, null];
    draft.source = "loot";
    const html = await renderToString(createSSRApp(AdventurePrepareView));
    expect(html.match(/data-slot="/g)).toHaveLength(3);
    expect(html).toContain("胜利带出");
    expect(html).toContain("常驻 火花弹");
    expect(html).toContain("请先装入能发射投射物的法术");
    expect(html).toMatch(/<button[^>]*class="gbtn primary is-disabled"[^>]*disabled/);
  });

  it("已有合规装配但冒险列表不可读时，保留法杖与重读入口，不提供新开入口", async () => {
    draft.needsIndex = true;
    const html = await renderToString(createSSRApp(AdventurePrepareView));
    expect(html).toContain('data-instance="wins.fixture.0001"');
    expect(html).toContain("重新读取冒险");
    expect(html).not.toContain("进入遗迹");
  });
});
