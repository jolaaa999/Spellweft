import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FreeCamera, NullEngine, Scene, Vector3 } from "@babylonjs/core";
import { createCombatState } from "@spellweft/combat-core";
import { newEclipse, tickEclipse } from "../src/game/expedition/eclipse";
import { EclipseView } from "../src/game/expedition/eclipse/view";
import type { ExpeditionBiome } from "../src/game/expedition/types";
import { InkBatch, Shape } from "../src/vfx/weave/InkBatch";
import { FIXED_DT, makeWeapon } from "./support";

let engine: NullEngine;
let scene: Scene;
let view: EclipseView;

beforeEach(() => {
  engine = new NullEngine();
  scene = new Scene(engine);
  const camera = new FreeCamera("camera", new Vector3(0, 20, -14), scene);
  camera.setTarget(Vector3.Zero());
  scene.activeCamera = camera;
  view = new EclipseView(scene);
});
afterEach(() => {
  vi.restoreAllMocks();
  view.dispose();
  scene.dispose();
  engine.dispose();
});

function forecast(biome: ExpeditionBiome, cycle: number) {
  const s = createCombatState({ weapon: makeWeapon(["spell.spark_bolt"]), arenaHalfSize: 40 });
  const r = newEclipse();
  r.cycle = cycle;
  r.delay = 0;
  s.player.velocity.x = 1;
  tickEclipse(r, s, { tier: 6, rank: 1, biome, encounter: false, boss: false, enabled: true }, FIXED_DT);
  return { s, r };
}

describe("星蚀地面木刻", () => {
  it("普通局零分配，暂停从快照首绘后不再上传，跨域和结局撤下，销毁后不复活", () => {
    const { s, r } = forecast("ice", 0);
    view.update(undefined, s, 0, 1);
    expect(scene.meshes).toHaveLength(0);
    const upload = vi.spyOn(engine, "updateDynamicVertexBuffer");
    view.update(r, s, 0, 1);
    const mesh = scene.getMeshByName("scenery.eclipse")!;
    expect(mesh.isVisible).toBe(true);
    expect(mesh.isPickable).toBe(false);
    expect(upload).toHaveBeenCalled();
    upload.mockClear();
    view.update(r, s, 0, 1);
    expect(upload).not.toHaveBeenCalled();
    view.update(newEclipse(), s, 0, 1);
    expect(mesh.isVisible).toBe(false);
    expect(mesh.subMeshes[0].indexCount).toBe(0);
    view.update(r, s, 0, 1);
    expect(scene.meshes[0]).toBe(mesh);
    s.run.phase = "victory";
    view.update(r, s, FIXED_DT, 1);
    expect(mesh.isVisible).toBe(false);
    view.dispose();
    s.run.phase = "playing";
    view.update(r, s, FIXED_DT, 1);
    expect(scene.meshes).toHaveLength(0);
  });

  it("六域两式共用单网格，高低画质都留青印和完整几何，最密阵势也未触顶", () => {
    const stamps = vi.spyOn(InkBatch.prototype, "stamp");
    const signatures = new Set<string>();
    for (const biome of ["forest", "mine", "fungal", "ice", "ruins", "abyss"] as const) {
      for (const cycle of [0, 1]) {
        const { r, s } = forecast(biome, cycle);
        r.pulse!.remaining *= .4;
        const before = structuredClone(r);
        stamps.mockClear();
        view.update(r, s, FIXED_DT, 1);
        if (cycle === 0) signatures.add(stamps.mock.calls.map(a => a[0]).join(","));
        const high = scene.meshes[0].subMeshes[0].indexCount;
        expect(high).toBeLessThan(512 * 6);
        const rune = stamps.mock.calls.find(a => a[0] === Shape.Circle)!;
        expect([rune[4], rune[5], rune[9]]).toEqual([.73, .73, true]);
        stamps.mockClear();
        view.update(r, s, FIXED_DT, .3);
        const low = scene.meshes[0].subMeshes[0].indexCount;
        expect(low).toBeGreaterThan(0);
        expect(low).toBeLessThan(high);
        expect(stamps.mock.calls.find(a => a[0] === Shape.Circle)).toEqual(rune);
        expect(stamps.mock.calls.every(a => a[9] === true)).toBe(true);
        expect(scene.meshes).toHaveLength(1);
        expect(r).toEqual(before);
      }
    }
    expect(signatures.size).toBe(6);
  });

  it("双钟的四条实线半径从第一帧到最后一帧固定，结算后不残留警戒弧", () => {
    const { r, s } = forecast("ruins", 1);
    const lines = vi.spyOn(InkBatch.prototype, "line");
    for (const q of [.3, 1]) {
      lines.mockClear();
      view.update(r, s, FIXED_DT, q);
      const rings = lines.mock.calls.map(([x, , z]) => Math.hypot(x - 2.2, z).toFixed(2));
      expect([...new Set(rings)].sort()).toEqual(["1.37", "2.87", "4.42", "5.45"]);
      r.pulse!.remaining = FIXED_DT;
    }
    r.pulse!.phase = "hit";
    r.pulse!.remaining = .5;
    lines.mockClear();
    view.update(r, s, FIXED_DT, .3);
    expect(lines).not.toHaveBeenCalled();
  });

  it("矿轨侧线与落点同宽，青印在两条轨道间", () => {
    const { r, s } = forecast("mine", 0);
    const stamps = vi.spyOn(InkBatch.prototype, "stamp");
    view.update(r, s, FIXED_DT, .3);
    const edges = stamps.mock.calls.filter(a => a[0] === Shape.Thread && Math.abs(a[4] - 6.6) < 1e-7);
    expect(edges.map(a => a[3])).toEqual(expect.arrayContaining([-.69, .69]));
    const rune = stamps.mock.calls.find(a => a[0] === Shape.Circle)!;
    expect([rune[1], rune[3]]).toEqual([0, 1.7]);
  });
});
