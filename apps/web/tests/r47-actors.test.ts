import { afterEach, describe, expect, it, vi } from "vitest";
import { FreeCamera, NullEngine, Scene, Vector3 } from "@babylonjs/core";
import { CharacterAnimLibrary } from "../src/game/visual/assets/characterAnimAssets";
import { CharacterVisuals } from "../src/game/visual/characters/characterVisuals";
import { packedSheet, poseSize } from "../src/game/visual/assets/woodlandActors";
import base from "../public/assets/art/characters/anim/character-anim.json";
import { PRACTICE_WAND, SpellTrial } from "../src/hub/trial/trial";

async function library() {
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => structuredClone(base) })));
  const loaded = await CharacterAnimLibrary.load();
  expect(loaded).not.toBeNull();
  return loaded!;
}

afterEach(() => vi.unstubAllGlobals());

describe("林地动作帧", () => {
  it("实际清单每个动作、朝向、帧都可见且均在图集内，主角特殊动作独立换页", async () => {
    const art = await library();
    for (const name of ["wizard", "slime", "mage", "skeleton"] as const) {
      expect(art.atlasUrl(name)).toContain("woodland-" + name);
      const actor = art.character(name)!;
      const covered = new Set<number>();
      for (const [action, clip] of Object.entries(actor.clips)) {
        for (const view of ["front", "back", "side"] as const) {
          const spec = clip.views[view];
          expect(spec.frames).toBe(clip.views.front.frames);
          for (let i = 0; i < spec.frames; i++) {
            const frame = art.cellIndex(name, action, view, i)!;
            expect(frame).toBeGreaterThanOrEqual(0);
            expect(frame).toBeLessThan(name === "wizard" ? 32 : 16);
            const sheet = frame >= 16 ? "action" : name;
            const id = frame % 16;
            const rect = JSON.parse(packedSheet(sheet)).frames["pose" + id].frame;
            const size = poseSize(sheet, id, actor.height);
            expect(size.height).toBeGreaterThan(0.45);
            expect(size.width / size.height).toBeCloseTo(rect.w / rect.h, 5);
            covered.add(frame);
          }
        }
      }
      expect(covered.size).toBe(name === "wizard" ? 32 : 16);
      expect(art.cellIndex(name, "idle", "front", -1)).toBe(0);
      expect(art.cellIndex(name, "hurt", "side", 0)).toBe(name === "wizard" ? 17 : 14);
    }
    expect(art.cellIndex("wizard", "death", "front", 999)).toBe(31);
    expect(art.cellIndex("mage", "attack", "side", 2)).toBe(13);
    expect(art.atlasUrl("wizard", true)).toContain("woodland-action");
    expect(art.cellIndex("missing", "move", "front", 0)).toBeNull();
  });

  it("换页不叠画、不扯动镜头，倒地到最后一帧，重开退回基础页，所有页面完整释放", async () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    new FreeCamera("court", new Vector3(0,24,-14), scene).setTarget(Vector3.Zero());
    const visuals = new CharacterVisuals(scene, await library());
    const { state } = new SpellTrial("rank", PRACTICE_WAND, ["spell.bolt"]);
    state.player.yaw = -Math.PI / 2;
    const visible = () => (scene.spriteManagers ?? []).filter(m => m.name.startsWith("sm.anim.wizard"))
      .flatMap(m => m.sprites.filter(s => s.isVisible));
    try {
      visuals.update(state, 0);
      const anchor = visuals.getPlayerPosition();
      expect(anchor.x).toBeCloseTo(-6.4);
      expect(visible()).toHaveLength(1);
      expect(visible()[0]).toMatchObject({ cellIndex: 4, cellRef: "pose4", invertU: true });
      visuals.notifySkillCast("Q");
      visuals.update(state, .1);
      expect(visible()).toHaveLength(1);
      expect(visible()[0]).toMatchObject({ cellIndex: 9, cellRef: "pose9" });
      expect(visuals.getPlayerPosition()).toEqual(anchor);
      state.player.alive = false;
      for (let i=0; i<8; i++) visuals.update(state, .1);
      expect(visuals.getDebugSnapshot()).toMatchObject({ player: "death", playerCell: 31 });
      expect(visible()).toHaveLength(1);
      expect(visible()[0]).toMatchObject({ cellIndex: 15, cellRef: "pose15" });
      expect(visuals.getPlayerPosition()).toEqual(anchor);
      visuals.reset();
      state.player.alive = true;
      visuals.update(state, .01);
      expect(visible()).toHaveLength(1);
      expect(visible()[0].cellIndex).toBe(4);
      expect(scene.spriteManagers).toHaveLength(5);
      visuals.dispose();
      expect(scene.spriteManagers).toHaveLength(0);
    } finally { engine.dispose(); }
  });
});
