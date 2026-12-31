import { FreeCamera, NullEngine, Scene, Vector3, type Mesh } from "@babylonjs/core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { VfxEvent, VfxProjectileState } from "../src/vfx/types";
import { VfxManager } from "../src/vfx/VfxManager";
import { Shape } from "../src/vfx/weave/InkBatch";

let engine: NullEngine, scene: Scene, vfx: VfxManager;
const shot = (element = "ice", y = .7, id = 1): VfxProjectileState => ({
  id, element, spellId: "spell.test", owner: "player", alive: true, homing: false, age: .1,
  position: { x: 4, y, z: -8 }, velocity: { x: 0, y: 0, z: -20 }, radius: .31,
});
const hit = (enemyId: number): VfxEvent => ({
  type: "projectile-hit", source: "direct", damage: 21, enemyId, projectileId: 1,
  spellId: "spell.icicle", element: "ice", position: { x: 4, y: .7, z: -9 },
});
beforeEach(() => {
  engine = new NullEngine();
  scene = new Scene(engine);
  new FreeCamera("eye", new Vector3(0, 12, -12), scene).setTarget(Vector3.Zero());
  vfx = new VfxManager(scene);
});
afterEach(() => { vfx.dispose(); engine.dispose(); });

function frame() {
  const mesh = scene.getMeshByName("vfx.weave") as Mesh;
  const uv = mesh.getVerticesData("uv")!, pos = mesh.getVerticesData("position")!;
  const color = mesh.getVerticesData("color")!;
  return Array.from({length: mesh.subMeshes[0].indexCount/6}, (_, i) => {
    const j = i*12;
    return {
      i, shape: Math.floor(uv[j+2]), phase: uv[j+2] % 1, marker: Math.abs(uv[j]),
      x: (pos[j]+pos[j+9])/2, z: (pos[j+2]+pos[j+11])/2, y: pos[j+1],
      dx: pos[j+3]-pos[j], dz: pos[j+5]-pos[j+2], alpha: color[i*16+3],
      rgb: Array.from(color.slice(i*16,i*16+3)),
    };
  });
}
function flight(...shots: VfxProjectileState[]) {
  vfx.syncProjectiles(shots);
  vfx.update(.016);
  return frame().filter(m => m.shape >= Shape.EmberLight && m.shape <= Shape.AstralLight);
}

describe("R73 · 地面受光与短痕", () => {
  it("五系有独立笔触，金火花和雷弧保留专属色，改属性后不残留原色", () => {
    const colors = new Set<string>();
    for (const [i,e] of ["fire","ice","lightning","poison","arcane"].entries()) {
      const [light] = flight(shot(e));
      expect(light.shape).toBe(Shape.EmberLight+i);
      expect(light.marker).toBe(1);
      colors.add(light.rgb.join(","));
    }
    expect(colors.size).toBe(5);
    const spark = { ...shot("lightning"), spellId: "spell.spark_bolt" };
    const [gold] = flight(spark);
    const [arc] = flight({ ...spark, spellId: "spell.spark" });
    expect(gold.rgb[0]).toBeGreaterThan(gold.rgb[2]);
    expect(arc.rgb[2]).toBeGreaterThan(arc.rgb[0]);
    expect(flight({ ...spark, element: "poison" })[0].shape).toBe(Shape.VenomLight);
    expect(scene.meshes).toHaveLength(1);
    expect(scene.textures).toHaveLength(0);
  });

  it("贴地近弹集中，高弹扩散衰减，重击加强，主角足下与柔和档收光", () => {
    const low = shot("fire",.25);
    const [near] = flight(low);
    const [high] = flight(shot("fire",3));
    expect(near.x).toBeCloseTo(4);
    expect(near.z).toBeCloseTo(-8);
    expect(near.y).toBeCloseTo(.056);
    expect(near.dx).toBeCloseTo(0);
    expect(high.dz).toBeLessThan(near.dz);
    expect(high.alpha).toBeLessThan(near.alpha*.4);
    expect(high.phase).toBeGreaterThan(.95);
    expect(flight({ ...low, weave: { push: 3 } })[0].alpha).toBeGreaterThan(near.alpha);
    vfx.syncResonance({ at: low.position, tier: 1, yaw: 0, charge: 0, element: "fire", accent: "ice" },[]);
    expect(flight(low)[0].alpha).toBeLessThan(near.alpha*.25);
    vfx.syncResonance(null,[]);
    vfx.setFlair("soft");
    expect(flight(low)[0].alpha).toBeLessThan(near.alpha*.5);
  });

  it("同点只留最新一击的余迹，沿入射方向落在真实接触点，场边保持上层和准确直径", () => {
    flight(shot());
    vfx.consumeEvents([hit(11),hit(12)]);
    vfx.syncProjectiles([]);
    vfx.syncFields([{ id: 3, element: "fire", kind: "burn", age: .3, lifetime: 4, radius: 2.7,
      position: { x: 4, y: 0, z: -9 } }]);
    const marks = () => frame().filter(m => m.shape === Shape.FrostTrace);
    vfx.update(.016);
    expect(marks()).toHaveLength(0);
    vfx.update(.09);
    const fresh = marks();
    expect(fresh).toHaveLength(1);
    expect(fresh[0].z).toBeCloseTo(-9);
    expect(fresh[0].dz).toBeLessThan(0);
    const field = frame().find(m => m.marker >= 4)!;
    expect(field.i).toBeGreaterThan(fresh[0].i);
    expect(field.dx).toBeCloseTo(5.4);
    vfx.setPaused(true);
    vfx.update(.1);
    expect(marks()).toEqual(fresh);
    vfx.setPaused(false);
    vfx.update(.1);
    expect(marks()).toHaveLength(1);
    expect(marks()[0].alpha).toBeLessThan(fresh[0].alpha);
    for (let i=0; i<3; i++) vfx.update(.1);
    expect(marks()).toHaveLength(0);
  });

  it("齐射仍有地表响应，同点能量受限，零预算仅保留弹芯与事件信号", () => {
    const [single] = flight(shot());
    const volley = Array.from({length: 24}, (_,i) => shot("ice",.7,i+1));
    const lights = flight(...volley);
    expect(lights.length).toBeGreaterThan(0);
    expect(lights.reduce((sum,m) => sum+m.alpha,0)).toBeLessThan(single.alpha);
    expect(frame().filter(m => m.marker === 2)).toHaveLength(volley.length);
    expect(vfx.getStats().weave!.dropped).toBe(0);
    vfx.dispose();
    vfx = new VfxManager(scene, {budget:{particleBudget:0}});
    expect(flight(shot())).toHaveLength(0);
    vfx.consumeEvent(hit(7));
    vfx.update(.016);
    vfx.update(.1);
    expect(frame().some(m => m.shape >= Shape.EmberLight)).toBe(false);
    expect(frame().some(m => m.marker === 2)).toBe(true);
  });
});
