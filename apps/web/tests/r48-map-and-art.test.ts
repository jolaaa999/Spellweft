import { describe, expect, it, vi } from "vitest";
import { renderToString } from "vue/server-renderer";
import { h } from "vue";
import { GameApp } from "../src/game/GameApp";
import { ExplorationLedger } from "../src/game/explorationRuntime";
import { hud } from "../src/ui/hud";
import WorkshopArt from "../src/hub/components/WorkshopArt.vue";
import { ATELIER_ITEMS, ATLAS_SIZE } from "../src/hub/components/atelier";
import { createRig } from "./support";

vi.mock("../src/audio/GameAudioService", () => ({ gameAudio: {} }));

describe("工坊图集与地图反馈", () => {
  it("横长容器也只有一个方形裁切窗口，魔典与相邻吊瓶不会串图", async () => {
    expect(ATELIER_ITEMS).toHaveLength(16);
    expect(new Set(ATELIER_ITEMS).size).toBe(16);
    const size = ATLAS_SIZE / 4;
    for (const [index, item] of ATELIER_ITEMS.entries()) {
      const svg = await renderToString(h(WorkshopArt, { item, style: "width:180px;height:100px" }));
      expect(svg).toContain("atelier-atlas.png");
      expect(svg).toContain('overflow="hidden"');
      expect(svg).toContain('viewBox="' + [index % 4 * size, Math.floor(index / 4) * size, size, size].join(" ") + '"');
      expect(svg.match(/<svg /g)).toHaveLength(2);
    }
  });

  it("只有已知且 ID 一致的地点可补全追踪名称，优先保留已有目标标题", () => {
    const original = hud.map.pois;
    const id = "loc.extraction.region-0.0";
    const game = GameApp.prototype as unknown as { objectiveTitle(id: string): string };
    const ask = (objectives: { id: string; title: string }[] = []) =>
      game.objectiveTitle.call({ objectives }, "obj." + id);
    try {
      hud.map.pois = [{ id, label: "撤离信标", known: false }] as typeof original;
      expect(ask()).toBe("目标");
      hud.map.pois = [{ id: id + ".1", label: "宝库", known: true }] as typeof original;
      expect(ask()).toBe("目标");
      hud.map.pois = [{ id, label: "撤离信标", known: true }] as typeof original;
      expect(ask()).toBe("撤离信标");
      expect(ask([{ id: "obj." + id, title: "归途" }])).toBe("归途");
    } finally { hud.map.pois = original; }
  });

  it("同一地点再次追踪实际取消，不泄露未发现目标", () => {
    const { world } = createRig().target;
    const progress = world.createLocationProgress();
    const ledger = new ExplorationLedger(world.world, progress, world.locations, { toTile: (x, z) => ({ x, z }) });
    const location = world.locations.all()[0]!;
    const id = location.locationId;
    const target = {
      explore: ledger, saveTarget: { explore: ledger },
      syncExplorationHud: vi.fn(), objectiveTitle: () => location.displayName,
    };
    const api = GameApp.prototype as unknown as { toggleTrack(objectiveId: string, locationId: string): void };
    const click = () => api.toggleTrack.call(target, "obj." + id, id);
    const before = hud.toast;
    try {
      click();
      expect(ledger.trackedId).toBeNull();
      expect(hud.toast).not.toContain(location.displayName);
      expect(progress.discover(id)).toBe(true);
      click();
      expect(ledger.trackedId).toBe("obj." + id);
      click();
      expect(hud.toast).toBe("已取消追踪");
      expect(ledger.trackedId).toBeNull();
    } finally { hud.toast = before; }
  });
});
