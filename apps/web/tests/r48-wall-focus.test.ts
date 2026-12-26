import { afterEach, describe, expect, it, vi } from "vitest";
import { MaterialDefines, Matrix, NullEngine, Scene, StandardMaterial, Vector3, Viewport } from "@babylonjs/core";
import { CameraRig } from "../src/game/cameraRig";
import { CharacterAnimLibrary } from "../src/game/visual/assets/characterAnimAssets";
import { CharacterVisuals } from "../src/game/visual/characters/characterVisuals";
import { poseSize } from "../src/game/visual/assets/woodlandActors";
import base from "../public/assets/art/characters/anim/character-anim.json";
import { PRACTICE_WAND, SpellTrial } from "../src/hub/trial/trial";
import { attachCanopyLight, attachWallFade } from "../src/game/forestSprays";

describe("林地前景与地面着色器", () => {
  afterEach(() => vi.unstubAllGlobals());
  it.each(["tilted","third-person"])("%s 岩壁保持袍脚的过渡余量，避免林下石块露底", mode => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const rig = new CameraRig(scene);
    if (mode === "third-person") rig.toggle();
    const origin = { x: 20.5, y: 1.174, z: 14.5 };
    rig.update(origin);
    const wall = new StandardMaterial("wall", scene);
    try {
      vi.stubGlobal("document", {});
      attachWallFade(wall);
      const eye = scene.activeCamera!;
      const up = eye.getViewMatrix().m;
      const set = vi.fn();
      const plugin = wall.pluginManager!.getPlugin("ForestWind")!;
      plugin.bindForSubMesh({ updateFloat4: set } as never, scene, engine, null as never);
      const [key, x, y, z] = set.mock.calls[0]!;
      expect(key).toBe("woodlandFocus");
      const ray = new Vector3(origin.x, .075 + .95 * up[5], origin.z + .95 * up[9]);
      const focus = new Vector3(x, y, z);
      expect(Vector3.Distance(ray, eye.position) - Vector3.Distance(focus, eye.position)).toBeCloseTo(1.7, 4);
      expect(Vector3.Distance(ray.subtract(eye.position).normalize(), focus.subtract(eye.position).normalize()))
        .toBeLessThan(1e-5);
    } finally { vi.unstubAllGlobals(); engine.dispose(); }
  });
  it.each([false, true])("材质编译签名互斥，不依赖墙体与地表创建顺序 %s", wallFirst => {
    const engine = new NullEngine();
    try {
      const scene = new Scene(engine);
      const ground = new StandardMaterial("ground", scene);
      const wall = new StandardMaterial("wall", scene);
      vi.stubGlobal("window", { matchMedia: () => ({ matches: false }) });
      vi.stubGlobal("document", {});
      if (wallFirst) attachWallFade(wall);
      attachCanopyLight(ground);
      if (!wallFirst) attachWallFade(wall);
      const signature = (material: StandardMaterial) => {
        const plugin = material.pluginManager!.getPlugin("ForestWind")!;
        const values = {};
        plugin.collectDefines(values);
        const defines = new MaterialDefines(values);
        defines.rebuild();
        return defines.toString();
      };
      expect(signature(wall)).not.toBe(signature(ground));
      expect(wall.pluginManager!.getPlugin("ForestWind")!.getCustomCode("fragment")?.CUSTOM_FRAGMENT_UPDATE_ALPHA)
        .toContain("discard");
    } finally {
      vi.unstubAllGlobals();
      engine.dispose();
    }
  });
});

describe("岩壁附近的玩家显示深度", () => {
  afterEach(() => vi.unstubAllGlobals());
  it.each(["tilted", "third-person"])("%s 不遮躯干，四角投影、脚底、阴影与角色坐标不偏移", async mode => {
    const engine = new NullEngine({ renderWidth: 1280, renderHeight: 760, textureSize: 128, deterministicLockstep: false, lockstepMaxSteps: 4 });
    const scene = new Scene(engine);
    const rig = new CameraRig(scene);
    if (mode === "third-person") rig.toggle();
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => structuredClone(base) })));
    const visuals = new CharacterVisuals(scene, (await CharacterAnimLibrary.load())!);
    const { state } = new SpellTrial("rank", PRACTICE_WAND, ["spell.bolt"]);
    const vp = new Viewport(0, 0, 1280, 760);
    try {
      for (const side of [false, true]) {
        state.player.yaw = side ? -Math.PI / 2 : 0;
        state.player.position.x = side ? 20.5 : 17.5;
        state.player.position.z = 14.5;
        if (side) visuals.notifySkillCast("Q");
        visuals.update(state, 0.1);
        const anchor = visuals.getPlayerPosition();
        const shadow = visuals.getShadowAnchors();
        const logic = { ...state.player.position };
        rig.update(anchor);
        const eye = scene.activeCamera!;
        const transform = eye.getViewMatrix(true).multiply(eye.getProjectionMatrix(true));
        const up = eye.getViewMatrix().m;
        const project = (v: Vector3) => Vector3.Project(v, Matrix.IdentityReadOnly, transform, vp);
        const current = scene.spriteManagers!.flatMap(m => m.sprites)
          .find(s => s.isVisible && s.manager.name.startsWith("sm.anim.wizard"))!;
        const page = side ? "action" : "wizard";
        const frame = poseSize(page, current.cellIndex, base.characters.wizard.height);
        const bounce = side ? 0.1 : 0;
        const corners = (center: Vector3, width: number, height: number) =>
          [-0.5, 0.5].flatMap(x => [-0.5, 0.5].map(y => project(new Vector3(
            center.x + x * width, center.y + y * height * up[5], center.z + y * height * up[9],
          ))));
        const lift = frame.height / 2 - frame.sole + bounce;
        const real = new Vector3(anchor.x, 0.075 + up[5] * lift, anchor.z + up[9] * lift);
        const expected = corners(real, frame.width, frame.height);
        for (let repeat = 0; repeat < 12; repeat++) visuals.alignPlayerToCamera();
        const actual = corners(current.position, current.width, current.height);
        expect(Vector3.Distance(real, eye.position) - Vector3.Distance(current.position, eye.position))
          .toBeGreaterThanOrEqual(1.9);
        for (const [i, corner] of actual.entries()) {
          expect(corner.x).toBeCloseTo(expected[i].x, 3);
          expect(corner.y).toBeCloseTo(expected[i].y, 3);
          expect(corner.z).toBeLessThan(expected[i].z);
        }
        expect(visuals.getPlayerPosition()).toEqual(anchor);
        expect(visuals.getShadowAnchors()).toEqual(shadow);
        expect(state.player.position).toEqual(logic);
      }
    } finally { visuals.dispose(); engine.dispose(); }
  });
});
