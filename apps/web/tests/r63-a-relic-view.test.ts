import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FreeCamera, NullEngine, Scene, Vector3 } from "@babylonjs/core";
import { createCombatState, vec3, type CombatEvent } from "@spellweft/combat-core";
import { afterRelicSkill, afterRelicStep, attachRelic, captureRelic, type RelicKey } from "../src/game/relics";
import { RELICS } from "../src/game/relics/catalog";
import { RelicView } from "../src/game/relics/view";
import { InkBatch } from "../src/vfx/weave/InkBatch";
import { FIXED_DT, makeWeapon } from "./support";

let engine: NullEngine;
let scene: Scene;
let view: RelicView;
beforeEach(() => {
  engine = new NullEngine();
  scene = new Scene(engine);
  const camera = new FreeCamera("camera", new Vector3(0, 20, -14), scene);
  camera.setTarget(Vector3.Zero());
  scene.activeCamera = camera;
  view = new RelicView(scene);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  view.dispose();
  scene.dispose();
  engine.dispose();
});

function rig() {
  return createCombatState({ weapon: makeWeapon(["spell.spark_bolt"]), arenaHalfSize: 40,
    run: { seed: 63, progressionEnabled: true }, critical: true });
}

/** 用固定的事件片段覆盖最密集的一帧，计数和触发本身另用真实战斗步验证。 */
function release(id: RelicKey) {
  const s = rig();
  attachRelic(s, { id, rank: 3 });
  const position = vec3(1, 0, 0);
  const event = (): CombatEvent => {
    switch (id) {
      case "forest": return { type: "player-dash", position };
      case "mine": return { type: "projectile-hit", position, source: "direct", damage: 10, critical: true,
        projectileId: 1, enemyId: 1, element: "arcane", spellId: "spell.spitter" };
      case "fungal": return { type: "xp-picked", amount: 8, position };
      case "abyss": return { type: "element-reaction", kind: "thermal-shock", position, element: "fire",
        damage: 20, radius: 0, enemyIds: [1] };
      case "ruins":
      case "ice": return { type: "cast", projectileCount: 3, manaCost: 1, mode: "manual", aimSource: "manual",
        element: "ice", position, targetId: null, ...(id === "ruins" && { drawnSlots: [0] }) };
    }
  };
  const count = id === "ruins" ? 9 : id === "fungal" ? 6 : 1;
  s.events.push(...Array.from({ length: count }, event));
  if (id === "ice") afterRelicSkill(s, "E", 0);
  else afterRelicStep(s, 0);
  return s;
}

describe("遗物浮印与释放动作", () => {
  it("未装配零分配，静止不重复上传，跨场重用一个网格，销毁后不复活", () => {
    const s = rig();
    view.update(s, FIXED_DT, 1);
    expect(scene.meshes).toHaveLength(0);
    const active = release("forest");
    const uploads = vi.spyOn(engine, "updateDynamicVertexBuffer");
    view.update(active, 0, 1);
    const mesh = scene.getMeshByName("scenery.relic")!;
    expect(mesh.isVisible).toBe(true);
    expect(mesh.isPickable).toBe(false);
    expect(uploads).toHaveBeenCalled();
    uploads.mockClear();
    view.update(active, 0, 1);
    expect(uploads).not.toHaveBeenCalled();
    view.reset();
    expect(mesh.subMeshes[0].indexCount).toBe(0);
    view.update(active, 0, 1);
    expect(scene.meshes[0]).toBe(mesh);
    active.run.phase = "victory";
    view.update(active, FIXED_DT, 1);
    expect(mesh.isVisible).toBe(false);
    view.dispose();
    view.update(release("ice"), FIXED_DT, 1);
    expect(scene.meshes).toHaveLength(0);
  });

  it("六种剪影和追加动作共用一批，满阶高低画质不截断，渲染不改战斗", () => {
    const marks = vi.spyOn(InkBatch.prototype, "stamp");
    const patterns = new Set<string>();
    for (const { id } of RELICS) {
      const s = release(id);
      expect(captureRelic(s)?.count).toBe(1);
      for (const t of [0, .16, .34, .5, .59, .91]) {
        s.time = t;
        afterRelicStep(s, s.events.length);
        const snap = captureRelic(s);
        const state = [s.nextProjectileId, s.fields.length, s.projectiles.length];
        marks.mockClear();
        view.update(s, FIXED_DT, 1);
        if (!t) patterns.add(marks.mock.calls.map(row => row[0]).join("/"));
        const high = scene.meshes[0].subMeshes[0].indexCount;
        expect(high).toBeLessThan(128 * 6);
        view.update(s, FIXED_DT, .3);
        const low = scene.meshes[0].subMeshes[0].indexCount;
        expect(low).toBeGreaterThan(0);
        expect(low).toBeLessThan(high);
        expect(scene.meshes).toHaveLength(1);
        expect(captureRelic(s)).toEqual(snap);
        expect([s.nextProjectileId, s.fields.length, s.projectiles.length]).toEqual(state);
      }
    }
    expect(patterns.size).toBe(6);
  });

  it("减少动态时保留浮印，静止施法者肩侧的印记不周期抖动", () => {
    view.dispose();
    vi.stubGlobal("window", Object.assign(new EventTarget(), { matchMedia: () => ({ matches: true }) }));
    view = new RelicView(scene);
    const s = rig();
    attachRelic(s, { id: "fungal", rank: 3 });
    const marks = vi.spyOn(InkBatch.prototype, "stamp");
    view.update(s, FIXED_DT, 1);
    const first = marks.mock.calls.slice();
    marks.mockClear();
    s.time += 1;
    view.update(s, FIXED_DT, 1);
    expect(first.length).toBeGreaterThan(2);
    expect(marks.mock.calls).toEqual(first);
  });
});
