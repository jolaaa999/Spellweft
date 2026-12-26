import { afterEach, describe, expect, it, vi } from "vitest";
import { FreeCamera, NullEngine, Scene, Vector3 } from "@babylonjs/core";
import {
  MAX_SURFACE_CELLS, surfaceKey, type SurfaceCell, type SurfaceKind,
} from "@spellweft/combat-core";
import { SurfaceView } from "../src/game/visual/surfaces/SurfaceView";

const types = ["water", "oil", "resin", "venom", "blaze", "fume", "steam", "current", "rime", "crystal"] as const;
let engine: NullEngine;
function pool(kind: SurfaceKind) {
  const cells = new Map<string, SurfaceCell>();
  for (let i = 0; i < MAX_SURFACE_CELLS; i++) {
    const x = i % 16 - 8, z = Math.floor(i / 16) - 8;
    cells.set(surfaceKey(x, z), Object.freeze({
      id: i + 1, x, z, volume: 3, power: 1, spellId: "pool", kind, bornAt: 0, expiresAt: 4,
    }));
  }
  return cells;
}
function rig() {
  engine = new NullEngine();
  const scene = new Scene(engine);
  const camera = new FreeCamera("eye", new Vector3(0, 8, -7), scene);
  camera.setTarget(Vector3.Zero());
  scene.activeCamera = camera;
  const upload = vi.spyOn(engine, "updateDynamicVertexBuffer");
  return { scene, upload, view: new SurfaceView(scene) };
}
afterEach(() => { vi.restoreAllMocks(); engine.dispose(); });

describe("林地反应在渲染侧只有地表和粒子两张网格", () => {
  it.each(types)("%s 满格只读、步进有限、暂停不上传、恢复可重绘", kind => {
    const { scene, upload, view } = rig();
    const cells = pool(kind);
    const before = Array.from(cells);
    view.update(new Map(), 0, 1);
    expect(scene.meshes).toHaveLength(0);
    view.update(cells, .23, 1);
    expect(scene.meshes.map(m => m.name)).toEqual(["vfx.surface.basin", "vfx.surface.sparks"]);
    const high = view.quads;
    expect(high).toBeGreaterThan(0);
    expect(high).toBeLessThanOrEqual(MAX_SURFACE_CELLS * 5);
    expect(scene.meshes[0].subMeshes[0].indexCount).toBe(17 * 17 * 6);
    expect(scene.meshes[1].subMeshes[0].indexCount).toBe(high * 6);
    expect(upload).toHaveBeenCalledTimes(2);
    const copy = () => upload.mock.calls.slice(-2).map(args => {
      const prefix = (args[1] as Float32Array).slice(0, Number(args[3]) / 4);
      expect(prefix.length).toBeGreaterThan(0);
      expect(prefix.every(Number.isFinite)).toBe(true);
      return prefix;
    });
    const frame = copy();
    view.update(cells, .23, 1);
    expect(upload).toHaveBeenCalledTimes(2);
    view.update(cells, .23, 0);
    expect(view.quads).toBeLessThan(high);
    view.update(cells, .37, 1);
    view.update(new Map(), .41, 1);
    expect(scene.meshes.every(mesh => !mesh.isVisible && !mesh.subMeshes[0].indexCount)).toBe(true);
    view.update(cells, .23, 1);
    const repeat = copy();
    expect(repeat.every((arr, i) => arr.length === frame[i].length && arr.every((x, j) => x === frame[i][j]))).toBe(true);
    expect(Array.from(cells)).toEqual(before);
    view.dispose();
    expect(scene.meshes).toHaveLength(0);
    expect(scene.materials.some(m => m.name.startsWith("vfx.surface"))).toBe(false);
  });

  it("分散格子不越过最坏情况的顶点缓冲区", () => {
    const { scene, view } = rig();
    const all = new Map<string, SurfaceCell>();
    for (const c of pool("blaze").values()) {
      const x = c.x * 2;
      all.set(surfaceKey(x, c.z * 2), { ...c, x, z: c.z * 2, kind: types[c.id % types.length] });
    }
    view.update(all, .25, 1);
    expect(scene.meshes[0].subMeshes[0].indexCount).toBe(4 * MAX_SURFACE_CELLS * 6);
    for (const mesh of scene.meshes) expect(mesh.subMeshes[0].indexCount).toBeLessThanOrEqual(mesh.getTotalIndices());
    view.dispose();
  });
});
