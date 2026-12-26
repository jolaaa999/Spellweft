import { describe, expect, it } from "vitest";
import { NullEngine, Scene, Vector3 } from "@babylonjs/core";
import type { ArtLibrary } from "../src/game/artAssets";
import { CharacterSprites } from "../src/game/characterSprites";
import { CameraRig } from "../src/game/cameraRig";
import { PRACTICE_WAND, SpellTrial } from "../src/hub/trial/trial";
import manifest from "../public/assets/art/manifest.json";

describe("静态后备的角色脚底和相机", () => {
  it.each(["tilted", "third-person"])("%s 静态角色也跨过遮挡层，重复对齐不改变视线和锚点", mode => {
    const engine = new NullEngine();
    try {
      const scene = new Scene(engine);
      const rig = new CameraRig(scene);
      if (mode === "third-person") rig.toggle();
      const atlas = { manifest, spriteAtlas: () => ({ url: "characters-atlas-padded.png", cell: 200 }) };
      const visuals = new CharacterSprites(scene, atlas as unknown as ArtLibrary);
      const { state } = new SpellTrial("rank", PRACTICE_WAND, ["spell.bolt"]);
      const actor = scene.spriteManagers![0]!.sprites[0]!;
      state.player.position = { x: 20.5, y: 0, z: 14.5 };
      const origin = { ...state.player.position };
      for (const moving of [false, true]) {
        state.player.velocity.x = moving ? 4 : 0;
        visuals.update(state, 0.1);
        const anchor = visuals.getPlayerPosition();
        const shadow = visuals.getShadowAnchors()[0]!;
        expect(shadow.x).toBe(origin.x);
        expect(shadow.z).toBe(origin.z);
        rig.update(anchor);
        const camera = scene.activeCamera!;
        const before = { width: actor.width, height: actor.height };
        const up = camera.getViewMatrix().m;
        const lift = actor.position.y - 0.02;
        const reference = new Vector3(origin.x, 0.075 + up[5] * lift, origin.z + up[9] * lift);
        const distance = Vector3.Distance(camera.position, reference);
        for (let i = 0; i < 12; i++) {
          visuals.alignPlayerToCamera();
          rig.update(visuals.getPlayerPosition());
        }
        const actual = Vector3.Distance(camera.position, actor.position);
        expect(distance - actual).toBeCloseTo(1.95, 4);
        expect(Vector3.Distance(actor.position.subtract(camera.position).normalize(),
          reference.subtract(camera.position).normalize())).toBeLessThan(1e-5);
        expect(actor.width / before.width).toBeCloseTo(actual / distance, 5);
        expect(actor.height / before.height).toBeCloseTo(actual / distance, 5);
        expect(state.player.position).toEqual(origin);
        expect(visuals.getPlayerPosition()).toEqual(anchor);
        expect(visuals.getShadowAnchors()[0]).toEqual(shadow);
      }
      visuals.reset();
      expect(visuals.getShadowAnchors()).toEqual([]);
      expect(visuals.getPlayerPosition()).toEqual({ x: 0, y: 1, z: 0 });
      visuals.dispose();
    } finally {
      engine.dispose();
    }
  });
});
