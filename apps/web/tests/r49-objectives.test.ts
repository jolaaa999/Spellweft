import { beforeEach, describe, expect, it, vi } from "vitest";
import { createSSRApp } from "vue";
import { renderToString } from "vue/server-renderer";
import { objectivesForWorld, WorldRuntime } from "@spellweft/world-runtime";
import { GameApp } from "../src/game/GameApp";
import { ExplorationLedger } from "../src/game/explorationRuntime";
import { createHudState, hud, type HudMapState, type HudObjective } from "../src/ui/hud";
import Hud from "../src/ui/Hud.vue";
import { createRig } from "./support";

vi.mock("../src/audio/GameAudioService", () => ({ gameAudio: {} }));
vi.mock("../src/hub/state/hubStore", () => ({ hub: { lastSettlement: null } }));

beforeEach(() => { Object.assign(hud, createHudState(), { phase: "playing" }); });
function targets() {
  const { world } = createRig().target;
  const progress = world.createLocationProgress();
  const ledger = new ExplorationLedger(world.world, progress, world.locations, { toTile: (x, z) => ({ x, z }) });
  const objectives = objectivesForWorld(world.world);
  const pair = objectives.filter(o => o.kind === "survey" &&
    objectives.some(q => q.id !== o.id && q.title === o.title && q.regionId === o.regionId));
  expect(pair.length).toBeGreaterThanOrEqual(2);
  const first = pair[0]!;
  const second = pair.find(q => q.id !== first.id && q.title === first.title && q.regionId === first.regionId)!;
  const position = { x: 0, z: 0 };
  const api = GameApp.prototype as unknown as {
    buildMapState(): HudMapState;
    describeObjective(o: typeof first): HudObjective;
  };
  const game = { world, locationProgress: progress, explore: ledger, objectives, combat: { player: { position } } };
  const describe = (o: typeof first) => api.describeObjective.call(game, o);
  const map = () => hud.map = api.buildMapState.call(game);
  return { first, second, progress, ledger, position, describe, map, objectives };
}

describe("同区目标显示", () => {
  it("荒野边界沿用常驻世界，地图及时显示群系而不伪造区域或足迹", () => {
    const world = new WorldRuntime({ seedInput: "spellweft-20261027" });
    const progress = world.createLocationProgress();
    const explore = new ExplorationLedger(world.world, progress, world.locations, { toTile: (x, z) => ({ x, z }) });
    const position = { x: 26.5, z: 110.5 };
    world.ensureAround(position.x, position.z, 1);
    expect(explore.region).toBeNull();
    const game = Object.assign(Object.create(GameApp.prototype), {
      world, locationProgress: progress, explore, objectives: objectivesForWorld(world.world),
      combat: { player: { position } },
    });
    game.syncExplorationHud();
    expect(hud.regionLabel).toBe("荒野边界");
    expect(hud.biomeLabel).toBe("frontier");
    expect(hud.map.currentBiome).toBe("frontier");
    expect(hud.map.currentRegionId).toBeNull();
    expect(hud.visitedRegions).toBe(0);
    expect(hud.objectives).toHaveLength(0);
  });

  it("同名目标只按已知点消歧，按距离逆序或单独追踪不换名", () => {
    const { first, second, progress, ledger, position, describe, map } = targets();
    const names = () => {
      const pois = map().pois;
      return [first, second].map(o => pois.find(p => p.id === o.locationId)?.label);
    };
    progress.discover(first.locationId);
    const one = names();
    expect(one[1]).toBeUndefined();
    expect(one[0]).not.toMatch(/[①②]/);
    expect(describe(second)).toMatchObject({ title: second.title, state: "unknown", distance: null, regionLabel: null });
    progress.discover(second.locationId);
    const both = names();
    expect(new Set(both).size).toBe(2);
    expect(both.join(" ")).toMatch(/①/);
    expect(both.join(" ")).toMatch(/②/);
    expect(describe(first).title).toContain(both[0]);
    expect(describe(second).title).toContain(both[1]);
    expect(describe(second).distance).toBeNull();
    position.x = 500;
    position.z = -500;
    ledger.track(second.id, second.locationId);
    expect(names()).toEqual(both);
    expect(describe(second).distance).toBeGreaterThan(0);
    expect(describe(first).distance).toBeNull();
  });

  it("真实列表每行只显示一次动作与地点，开启宝库不再显示调查", async () => {
    const { progress, describe, map, objectives } = targets();
    const chosen = ["采集", "调查", "开启", "清剿"].map(s => objectives.find(o => o.title.startsWith(s))!);
    for (const o of chosen) progress.discover(o.locationId);
    map();
    hud.objectives = chosen.map(describe);
    const html = await renderToString(createSSRApp(Hud));
    const rows = [...html.matchAll(/class="objective-item[^"]*"[^>]*>([\s\S]+?)<\/div>/g)].map(m => m[1].replace(/<[^>]*>|\s/g, ""));
    expect(rows).toHaveLength(4);
    for (const [i, o] of chosen.entries()) {
      const label = hud.map.pois.find(p => p.id === o.locationId)!.label;
      expect(rows[i]).toBe((o.title.slice(0, 2) + label).replace(/\s/g, ""));
    }
  });
});
