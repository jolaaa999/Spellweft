import { Mesh, NullEngine, Scene, VertexBuffer } from "@babylonjs/core";
import type { TerrainService } from "@spellweft/combat-core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { TrialWall } from "../src/hub/trial/TrialWall";

let scene: Scene;
let wall: TrialWall;
let rock: Mesh;
let shade: Mesh;

const filled: Pick<TerrainService, "solidityAt"> = { solidityAt: () => "solid" };
const sync = (terrain = filled) => wall.sync("wall", terrain, 0, -3, 3);

beforeEach(() => {
  scene = new Scene(new NullEngine());
  wall = new TrialWall(scene);
  rock = scene.getMeshByName("court.rock") as Mesh;
  shade = scene.getMeshByName("court.rock.foot") as Mesh;
});
afterEach(() => {
  wall.dispose();
  scene.getEngine().dispose();
});

/** 验证网格投影实际覆盖微格中心。只统计实体三角形，垂直面投影为线，应跳过。 */
function covered(x: number, z: number): boolean {
  const xyz = rock.getVerticesData(VertexBuffer.PositionKind)!;
  const indices = rock.getIndices()!;
  const edge = (a: number, b: number) =>
    (x - xyz[a]) * (xyz[b + 2] - xyz[a + 2]) - (z - xyz[a + 2]) * (xyz[b] - xyz[a]);
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i] * 3, b = indices[i + 1] * 3, c = indices[i + 2] * 3;
    const ab = edge(a, b), bc = edge(b, c), ca = edge(c, a);
    if (Math.abs(ab + bc + ca) < 1e-8) continue;
    if (Math.min(ab, bc, ca) >= -1e-8 || Math.max(ab, bc, ca) <= 1e-8) return true;
  }
  return false;
}

describe("R47 试法庭遗迹岩壁", () => {
  it("同步只读 4×24 个微块中心，未变化不替换缓冲，移位必须重建", () => {
    const seen = new Set<string>();
    let calls = 0;
    sync({ solidityAt(x, z) {
      calls++;
      seen.add(x + "," + z);
      return "solid";
    } });
    expect(calls).toBe(96);
    for (let i = 0; i < 4; i++) for (let j = 0; j < 24; j++) {
      expect(seen.has((i + 0.5) / 4 + "," + ((j + 0.5) / 4 - 3))).toBe(true);
    }
    const vb = rock.getVertexBuffer(VertexBuffer.PositionKind);
    const shadowVb = shade.getVertexBuffer(VertexBuffer.PositionKind);
    sync();
    expect(rock.getVertexBuffer(VertexBuffer.PositionKind) === vb).toBe(true);
    expect(shade.getVertexBuffer(VertexBuffer.PositionKind) === shadowVb).toBe(true);
    wall.sync("wall", filled, 12, 1, 7);
    expect(covered(0.125, 0.125)).toBe(false);
    expect(covered(12.125, 1.125)).toBe(true);
    expect(covered(12.875, 6.875)).toBe(true);
  });

  it("孔洞不留顶面或跨洞宝石，远端石纹与宝石仍在，重置可还原", () => {
    const countGems = () => {
      const xyz = rock.getVerticesData(VertexBuffer.PositionKind)!;
      let n = 0;
      for (let i = 0; i < xyz.length; i += 3) {
        if (Math.abs(xyz[i] - 0.454) < 1e-5 && xyz[i + 1] > 0.97) n++;
      }
      return n;
    };
    sync();
    expect(countGems()).toBe(6);
    const before = Array.from(rock.getVerticesData(VertexBuffer.PositionKind)!);
    sync({ solidityAt: (x, z) => x === 0.375 && z === -2.875 ? "empty" : "solid" });
    expect(countGems()).toBe(5);
    expect(covered(0.375, -2.875)).toBe(false);
    expect(covered(0.625, -2.875)).toBe(true);
    sync({ solidityAt: (_, z) => Math.abs(z) < 1 ? "empty" : "solid" });
    expect(countGems()).toBe(4);
    for (let i = 0; i < 4; i++) for (let j = 0; j < 24; j++) {
      const z = (j + 0.5) / 4 - 3;
      expect(covered((i + 0.5) / 4, z)).toBe(Math.abs(z) >= 1);
    }
    sync();
    expect(Array.from(rock.getVerticesData(VertexBuffer.PositionKind)!)).toEqual(before);
  });

  it("孤立小格仍有四侧崩边和柔影，未知格无实体，影子随缺口缩小", () => {
    sync({ solidityAt: (x, z) => x === 0.625 && z === 1.375 ? "solid" : "unloaded" });
    expect(covered(0.625, 1.375)).toBe(true);
    expect(covered(0.375, 1.375)).toBe(false);
    expect(rock.getTotalIndices()).toBeGreaterThan(6 * 4);
    expect(shade.hasVertexAlpha).toBe(true);
    expect(shade.getBoundingInfo().boundingBox.minimum.z).toBeGreaterThan(0.5);
    const alpha = Array.from(shade.getVerticesData(VertexBuffer.ColorKind)!).filter((_, i) => i % 4 === 3);
    expect(Math.min(...alpha)).toBe(0);
    expect(Math.max(...alpha)).toBeGreaterThan(0.5);
    expect(alpha.some(v => v > 0 && v < 0.5)).toBe(true);
    for (const mesh of [rock, shade]) {
      const n = mesh.getTotalVertices();
      expect(mesh.isPickable).toBe(false);
      expect(mesh.getIndices()!.every(i => Number.isInteger(i) && i >= 0 && i < n)).toBe(true);
      expect(mesh.getVerticesData(VertexBuffer.PositionKind)!.every(Number.isFinite)).toBe(true);
      expect(mesh.getVerticesData(VertexBuffer.UVKind)!.every(v => v >= 0 && v <= 1)).toBe(true);
    }
  });

  it("换阵、整段炸空和恢复始终只保留两个网格，释放后重复调用不重建", () => {
    for (let i = 0; i < 4; i++) {
      sync();
      expect(rock.isEnabled() && shade.isEnabled()).toBe(true);
      wall.sync("ring", { solidityAt: () => { throw Error("换阵后仍在读墙"); } }, 0, -3, 3);
      expect(rock.isEnabled() || shade.isEnabled()).toBe(false);
      sync();
      expect(rock.isEnabled() && shade.isEnabled()).toBe(true);
      sync({ solidityAt: () => "empty" });
      expect(rock.isEnabled() || shade.isEnabled()).toBe(false);
      expect(scene.meshes).toHaveLength(2);
    }
    wall.dispose();
    wall.dispose();
    sync();
    expect(scene.meshes).toHaveLength(0);
    expect(scene.materials.filter(m => m.name.startsWith("court.slate"))).toHaveLength(0);
  });
});
