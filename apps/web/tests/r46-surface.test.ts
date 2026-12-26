import { NullEngine, Scene, Texture, VertexBuffer } from "@babylonjs/core";
import { DEFAULT_MATERIAL_IDS, WorldGrid } from "@spellweft/world-core";
import type { WorldRuntime } from "@spellweft/world-runtime";
import { describe, expect, it } from "vitest";
import { SurfaceFloor, surfaceFor } from "../src/game/biomeSurface";
import type { ForestMaterials } from "../src/game/forestMaterials";
import { WorldTerrainView } from "../src/game/worldScene";

const ids = ["mine", "ruins", "fungal", "ice", "abyss", "frontier"];

function fixture(scene: Scene, biomeId: string) {
  const grid = new WorldGrid({ chunkSize: 16 });
  for (const x of [-1, 0]) grid.ensureChunk(x, 0, 0, DEFAULT_MATERIAL_IDS.dirt);
  const runtime = {
    grid, materials: grid.materials, colorOf: () => "#838583",
    cellToWorldX: (x: number) => x + 0.5, cellToWorldZ: (z: number) => z + 0.5,
    world: { chunkSizeTiles: 16, regions: [{ biomeId, chunkBounds: {
      minChunkX: -1, maxChunkX: 0, minChunkZ: 0, maxChunkZ: 0,
    } }] },
  } as unknown as WorldRuntime;
  const rock = new Texture(null, scene);
  const library = {
    texture: (key: string) => key === "groundRock" ? rock : undefined, maskTexture: new Texture(null, scene),
  } as unknown as ForestMaterials;
  const view = new WorldTerrainView(scene, runtime);
  view.setForestMaterials(library);
  view.sync();
  return { grid, view, rock };
}

describe("R46 连续岩面", () => {
  it.each(ids)("%s 地板跨负坐标区块接缝，岩顶粗细两层 UV / 色值一致", (id) => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const { grid, view, rock } = fixture(scene, id);
    try {
      const mesh = (key: string) => scene.getMeshByName("terrain." + key)!;
      const left = mesh("ground.-1,0"), right = mesh("ground.0,0");
      expect(left.material?.getActiveTextures()).toContain(rock);
      expect(scene.meshes).toHaveLength(6); // 每区只需地板、顶面、侧面。
      for (const [kind, n] of [[VertexBuffer.UVKind, 2], [VertexBuffer.ColorKind, 4]] as const) {
        const a = left.getVerticesData(kind)!, b = right.getVerticesData(kind)!;
        for (let z = 0; z <= 32; z++) {
          const offset = z * 33 * n;
          expect(a.slice(offset + 32 * n, offset + 33 * n)).toEqual(b.slice(offset, offset + n));
        }
      }
      expect(left.getTotalVertices()).toBeGreaterThan(33 * 33);
      expect(left.getTotalVertices()).toBeLessThan(10000);
      const normals = left.getVerticesData(VertexBuffer.NormalKind)!;
      expect(normals.every((v, i) => i % 3 !== 1 || v > 0.99)).toBe(true);
      const coarse = mesh("blocktop.-1,0");
      const uv = coarse.getVerticesData(VertexBuffer.UVKind)!;
      const colors = coarse.getVerticesData(VertexBuffer.ColorKind)!;
      expect(grid.refineMicroAtCell(-2, 1)).toBe(true);
      view.sync();
      const micro = mesh("micro.top.-1,0");
      expect(micro.getVerticesData(VertexBuffer.UVKind)).toEqual(uv);
      expect(micro.getVerticesData(VertexBuffer.ColorKind)).toEqual(colors);
      expect(grid.damageMicroCell(-1.5, 2.5, 999).removed).toBe(true);
      view.sync();
      expect(micro.isDisposed()).toBe(true);
      const damaged = mesh("micro.top.-1,0");
      expect(damaged.getTotalIndices()).toBeGreaterThan(16 * 16 * 6);
      const remaining = damaged.getVerticesData(VertexBuffer.ColorKind)!;
      // 受损格 (14,2) 的前两枚微四边形共边，色值也应连续，不能复刻 4×4 次原格渐变。
      const start = (2 * 16 + 14) * 16;
      expect(remaining.slice(start + 12, start + 16)).toEqual(remaining.slice(start + 16, start + 20));
      expect(right.isDisposed()).toBe(false);
      view.dispose();
      expect(scene.meshes).toHaveLength(0);
    } finally {
      engine.dispose();
    }
  });

  it("六种地表的亮度、色温和脉络分别可辨，森林及未知群系不接管", () => {
    expect(surfaceFor("forest")).toBeUndefined();
    expect(surfaceFor("unknown")).toBeUndefined();
    const average = (id: string) => {
      const floor = new SurfaceFloor(surfaceFor(id)!, 1024);
      const colors: number[] = [], uv: number[] = [];
      for (let z = 0; z < 32; z++) {
        for (let x = -16; x < 16; x++) floor.append(x, z, 0, colors, uv);
      }
      const sums = [0, 0, 0];
      for (let i = 0; i < colors.length; i++) if (i % 4 < 3) sums[i % 4] += colors[i] / 1024;
      return sums;
    };
    const [mine, ruins, fungal, ice, abyss, frontier] = ids.map(average);
    expect(mine[0]).toBeLessThan(ruins[0]);
    expect(ruins[2]).toBeGreaterThan(ruins[1]);
    expect(fungal[1]).toBeGreaterThan(fungal[0] * 1.6);
    expect(ice[2]).toBeGreaterThan(ice[0] * 1.3);
    expect(ice[1]).toBeGreaterThan(1);
    expect(abyss[2]).toBeGreaterThan(abyss[1] * 1.6);
    expect(frontier[0]).toBeGreaterThan(frontier[2] * 1.6);
    expect(new Set(ids.map(id => surfaceFor(id)!.angle)).size).toBe(6);
  });
});
