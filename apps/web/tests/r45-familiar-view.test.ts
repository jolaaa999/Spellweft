import { NullEngine, Scene, VertexBuffer } from "@babylonjs/core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { FamiliarView } from "../src/game/familiarView";

const ids = ["dew", "ember", "gale", "astral"] as const;
const at = { x: 7, y: 0.4, z: -2 };
let scene: Scene;
const part = (name: string) => scene.getMeshByName("familiar." + name)!;
const anchor = () => scene.getTransformNodeByName("familiar.root")!;

beforeEach(() => { scene = new Scene(new NullEngine()); });
afterEach(() => { scene.getEngine().dispose(); });

describe("星灵场景视图", () => {
  it("四种轮廓与三级进阶保持固定网格和绘制预算", () => {
    const shapes = new Set<string>();
    for (const id of ids) {
      let previous = 0;
      for (const rank of [1, 2, 3]) {
        const view = new FamiliarView(scene, id, rank);
        view.update(at, 0);
        expect(scene.meshes).toHaveLength(9);
        expect(new Set(scene.meshes.map(m => m.material)).size).toBe(3);
        let triangles = 0;
        for (const mesh of scene.meshes) {
          expect(mesh.isPickable || mesh.checkCollisions).toBe(false);
          const pos = mesh.getVerticesData(VertexBuffer.PositionKind)!;
          const color = mesh.getVerticesData(VertexBuffer.ColorKind)!;
          expect(color.length).toBe(4 * pos.length / 3);
          expect(pos.every(Number.isFinite) && color.every(Number.isFinite)).toBe(true);
          expect(mesh.getIndices()!.every(i => i >= 0 && i < pos.length / 3)).toBe(true);
          triangles += mesh.getTotalIndices() / 3;
        }
        expect(triangles).toBeLessThan(6500);
        expect(part("orbit").getTotalVertices()).toBeGreaterThan(previous);
        previous = part("orbit").getTotalVertices();
        if (rank === 3) shapes.add(["face", "left", "tail"].map(n => part(n).getTotalVertices()).join("/"));
        view.dispose();
      }
    }
    expect(shapes.size).toBe(4);
  });

  it("首次恢复立即定位，急转避让，跨区传送后不拖尾", () => {
    const view = new FamiliarView(scene, "dew", 1);
    expect(anchor().isEnabled()).toBe(false);
    view.update(at, 0);
    const p = anchor().position;
    expect(p.x).toBeCloseTo(at.x - 1.67);
    view.update({ ...at, x: 4 }, 0.04);
    expect(p.x).toBeLessThanOrEqual(4 - 1.33);
    view.update({ x: -42, y: 6, z: 54 }, 0);
    expect(p.x).toBeCloseTo(-43.67, 1);
    expect(p.y).toBe(6);
    expect(p.z).toBeCloseTo(54.77, 1);
    const previous = p.clone();
    view.update({ ...at, z: NaN }, Infinity);
    expect(p.equals(previous)).toBe(true);
    view.dispose();
  });

  it.each(ids)("%s 眨眼与耳、翼、尾摆动相互独立", id => {
    const view = new FamiliarView(scene, id, 2);
    view.update(at, 0);
    const left = part("left"), tail = part("tail"), eyes = part("eyes");
    const start = left.rotation.z;
    for (let i = 0; i < 6; i++) view.update(at, 0.11);
    expect(left.rotation.z).not.toBeCloseTo(start, 4);
    expect(left.rotation.z * part("right").rotation.z).toBeLessThan(0);
    for (let i = 0; i < 2; i++) view.update(at, 0.11);
    expect(eyes.scaling.y).toBeLessThan(0.1);
    expect(Math.abs(tail.rotation.z)).toBeGreaterThan(0.05);
    view.update(at, 0.12);
    expect(eyes.scaling.y).toBe(1);
    view.dispose();
  });

  it("高频施法复用同一个波前，反馈逐渐消失", () => {
    const view = new FamiliarView(scene, "gale", 3);
    view.update(at, 0);
    const pulse = part("pulse");
    expect(pulse.isEnabled()).toBe(false);
    for (let i = 0; i < 100; i++) view.pulse();
    view.update(at, 0.1);
    expect(pulse.isEnabled()).toBe(true);
    const size = pulse.scaling.x;
    const visibility = pulse.visibility;
    view.update(at, 0.1);
    expect(pulse.scaling.x).toBeGreaterThan(size);
    expect(pulse.visibility).toBeLessThan(visibility);
    for (let i = 0; i < 4; i++) view.update(at, 0.1);
    expect(pulse.isEnabled()).toBe(false);
    expect(scene.meshes).toHaveLength(9);
    view.dispose();
  });

  it("反复进出场景清理所有星灵资源，不残留失效回调", () => {
    for (const id of ids) {
      const view = new FamiliarView(scene, id, 3);
      view.update(at, 0.1);
      view.dispose();
      view.pulse();
      view.update(at, 0.1);
      view.dispose();
      expect(scene.meshes).toHaveLength(0);
      expect(scene.transformNodes).toHaveLength(0);
      expect(scene.materials.filter(m => m.name.startsWith("familiar."))).toHaveLength(0);
    }
  });
});
