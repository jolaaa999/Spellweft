import { describe, expect, it } from "vitest";
import { FreeCamera, NullEngine, Scene, Vector3 } from "@babylonjs/core";
import { SPELLS } from "@spellweft/game-data";
import { STEP, SpellTrial, trialSetup } from "../src/hub/trial/trial";
import { SurfaceView } from "../src/game/visual/surfaces/SurfaceView";
import { VfxManager } from "../src/vfx/VfxManager";
import { toVfxEvents } from "../src/vfx/combatCompat";
import { inscription } from "../src/game/inscription";

describe("发行路径 · 从真实组杖到法术呈现", () => {
  it("全部织式在两档质量下首发、同帧触发、命中、撞墙与归零不依赖图片或纹理", () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    new FreeCamera("focus", new Vector3(0, 24, -14), scene).setTarget(Vector3.Zero());
    const surface = new SurfaceView(scene);
    let current: SpellTrial;
    const vfx = new VfxManager(scene, { solid: (x, z) => current.terrain.solidityAt(x, z) !== "empty" });
    let emitted = 0, impacts = 0, activations = 0, terrain = 0, fields = 0, beams = 0;
    const catalog = Object.keys(SPELLS);
    try {
      for (const quality of [1, .3]) {
        vfx.setQuality(quality);
        for (const id of catalog) {
          vfx.reset();
          surface.reset();
          const { wand, slots, mode } = trialSetup({ slots: [id] });
          current = new SpellTrial(mode, wand, slots);
          const state = current.state;
          const diagram = inscription("upgrade." + id);
          expect(JSON.stringify(diagram), id).not.toMatch(/NaN|Infinity|\.(?:png|jpg|webp)/);
          let vertices = 0;
          for (let i = 0; i < 52; i++) {
            const events = current.step({ x: 1, y: 0, z: 0 }, i === 0);
            const seed = state.run.rng, tick = state.run.tick;
            vfx.consumeEvents(toVfxEvents(events));
            for (const event of events) if (event.type === "weave-beam") beams++;
            vfx.syncFields(state.fields);
            vfx.syncProjectiles(state.projectiles);
            vfx.update(STEP);
            surface.update(state.surfaces, state.time, quality);
            if (seed !== state.run.rng || tick !== state.run.tick) throw new Error(id + " 视觉层改动战斗状态");
            const stats = vfx.getStats();
            vertices += stats.weave!.quads;
            if (stats.weave!.dropped || stats.kinetics!.active > 640 || stats.kinetics!.drawn > stats.kinetics!.active)
              throw new Error(id + " 失去预算约束");
          }
          const stats = vfx.getStats();
          expect(vertices, id).toBeGreaterThan(0);
          expect(stats.hitAtlas.manifestSource).toBe("off");
          expect(scene.textures.length + scene.particleSystems.length, id).toBe(0);
          expect(scene.materials.flatMap(material => material.getActiveTextures()), id).toHaveLength(0);
          const counts = stats.events!;
          emitted += stats.kinetics!.emitted;
          impacts += counts["projectile-hit"] ?? 0;
          activations += counts["trigger-activated"] ?? 0;
          terrain += counts["terrain-hit"] ?? 0;
          fields += stats.weave!.fields;
          vfx.setPaused(true);
          vfx.update(1);
          expect(vfx.getStats().kinetics).toEqual(stats.kinetics);
          vfx.setPaused(false);
        }
      }
      for (const count of [emitted, impacts, activations, terrain, fields, beams]) expect(count).toBeGreaterThan(0);
      console.log("R55", { cards: catalog.length, emitted, impacts, activations, terrain, fields, beams });
      // 同一个模拟步先产生光束再升级。暂停不提交顶点，复原后只能画一次。
      vfx.reset();
      vfx.setPaused(true);
      const beam = { type: "weave-beam", projectileId: 19, element: "poison",
        from: {x: 0, y: 1, z: 0}, position: {x: 4, y: 1, z: 0} } as const;
      vfx.consumeEvents(toVfxEvents([beam, { ...beam }]));
      vfx.emitBeam(beam.from, beam.position, "ice");
      vfx.update(.1);
      expect(vfx.getStats()).toMatchObject({ renderFrame: 0, dedupedEvents: 1, impacts: 1, weave: {quads: 0} });
      vfx.setPaused(false);
      vfx.update(STEP);
      expect(vfx.getStats().weave!.quads).toBeGreaterThan(0);
      expect(vfx.getStats().events?.["weave-beam"]).toBe(1);
      for (let i=0; i<20; i++) vfx.update(STEP);
      expect(vfx.getStats().impacts).toBe(0);
      vfx.reset();
      expect(vfx.getStats().kinetics).toEqual({ active: 0, drawn: 0, emitted: 0, bounces: 0 });
    } finally {
      surface.dispose();
      vfx.dispose();
      expect(scene.meshes).toHaveLength(0);
      engine.dispose();
    }
  }, 90_000);
});
