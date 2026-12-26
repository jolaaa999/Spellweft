import { NullEngine, Scene, Texture, VertexBuffer } from "@babylonjs/core";
import { DEFAULT_MATERIAL_IDS, MemoryChunkStore, WorldGrid } from "@spellweft/world-core";
import type { WorldRuntime } from "@spellweft/world-runtime";
import { describe, expect, it } from "vitest";
import type { ForestMaterials } from "../src/game/forestMaterials";
import { WorldTerrainView } from "../src/game/worldScene";

// 直接查实际侧壁的底边，不依赖渲染相机、三角化顺序或地形摘要。
function footCoverage(scene: Scene, x: number, z: number, axis: "x" | "z"): number {
  let matches = 0;
  for (const mesh of scene.meshes) {
    if (!/^terrain\.(blockside|micro\.side)\./.test(mesh.name)) continue;
    const p = mesh.getVerticesData(VertexBuffer.PositionKind)!;
    const indices = mesh.getIndices()!;
    const a = axis === "x" ? 0 : 2, b = 2 - a;
    const fixed = axis === "x" ? x : z, along = axis === "x" ? z : x;
    for (let i = 0; i < indices.length; i += 3) {
      for (let j = 0; j < 3; j++) {
        const u = indices[i + j] * 3;
        const v = indices[i + (j + 1) % 3] * 3;
        if (p[u + 1] !== 0 || p[v + 1] !== 0 || p[u + a] !== fixed || p[v + a] !== fixed) continue;
        if (Math.min(p[u + b], p[v + b]) < along && Math.max(p[u + b], p[v + b]) > along) matches++;
      }
    }
  }
  return matches;
}

function fixture(test: (grid: WorldGrid, scene: Scene, view: WorldTerrainView) => void): void {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  const grid = new WorldGrid({ chunkSize: 32, chunkStore: new MemoryChunkStore() });
  const runtime = {
    grid, materials: grid.materials, colorOf: () => "#777777",
    cellToWorldX: (x: number) => x + 0.5, cellToWorldZ: (z: number) => z + 0.5,
    world: { chunkSizeTiles: 32, regions: [{ biomeId: "forest", chunkBounds: {
      minChunkX: -1, maxChunkX: 1, minChunkZ: -1, maxChunkZ: 1,
    } }] },
    isResident: (x: number, z: number) => !!grid.getChunk(x, z),
  } as unknown as WorldRuntime;
  const maskTexture = new Texture(null, scene);
  const library = {
    texture: () => undefined, maskTexture,
    maskUv: () => ({ u0: 0, v0: 0, u1: 1, v1: 1 }),
  } as unknown as ForestMaterials;
  const view = new WorldTerrainView(scene, runtime);
  view.setForestMaterials(library);
  try {
    test(grid, scene, view);
  } finally {
    view.dispose();
    maskTexture.dispose();
    scene.dispose();
    engine.dispose();
  }
}

describe("R48 断崖在整格与细化微块之间的接缝", () => {
  for (const axis of ["x", "z"] as const) {
    for (const boundary of [16, 0]) {
      for (const refined of [false, true]) {
        it(`${axis}=${boundary} 另一侧为${refined ? "微块" : "整格"}，单侧爆破后只露出挖开的那一段`, () => {
          fixture((grid, scene, view) => {
            const pair = (normal: number, offset: number): [number, number] =>
              axis === "x" ? [boundary + normal, 8 + offset] : [8 + offset, boundary + normal];
            for (const x of [-0.5, 0.5]) grid.setMaterial(...pair(x, 0.5), DEFAULT_MATERIAL_IDS.dirt);
            if (refined) expect(grid.refineMicroAtCell(...pair(0, 0))).toBe(true);
            view.sync();
            const coverage = (offset: number) => footCoverage(scene, ...pair(0, offset), axis);
            expect(coverage(0.125)).toBe(0);
            for (const dz of [0.125, 0.375]) {
              expect(grid.damageMicroCell(...pair(-0.125, dz), 999).removed).toBe(true);
              view.sync();
              expect(grid.getCellAtCell(...pair(-1, 0)).solid).toBe(true);
              expect(coverage(dz)).toBe(1);
              expect(coverage(0.875)).toBe(0);
            }
          });
        });
      }
    }
  }
  for (const refined of [false, true]) {
    it(`负区块先建，后驻留并反向开挖，逐出时对侧${refined ? "微块" : "粗格"}闭合，重载恢复`, () => {
      fixture((grid, scene, view) => {
        const hit = (t: number) => footCoverage(scene, 0, -3 + t, "x");
        grid.setMaterial(-0.5, -2.5, DEFAULT_MATERIAL_IDS.dirt);
        if (refined) expect(grid.refineMicroAtCell(-1, -3)).toBe(true);
        view.sync();
        expect(hit(0.875)).toBe(1); // 尚未驻留的邻区不参与建面
        grid.setMaterial(0.5, -2.5, DEFAULT_MATERIAL_IDS.dirt);
        view.sync();
        expect(hit(0.875)).toBe(0);
        expect(grid.damageMicroCell(0.125, -2.125, 999).removed).toBe(true);
        view.sync();
        expect(hit(0.875)).toBe(1);
        expect(hit(0.375)).toBe(0);
        const orderedSnapshot = scene.meshes.map(m => m.name).sort();
        grid.evictChunk(0, -1);
        view.releaseChunk(0, -1);
        view.sync();
        expect(grid.micro.blockAt(0, -1)).toBeTruthy();
        expect(hit(0.875)).toBe(1);
        expect(hit(0.375)).toBe(1); // 存留的微块数据不能藏掉已露出的那面墙
        grid.ensureChunk(0, -1);
        view.sync();
        expect(hit(0.875)).toBe(1);
        expect(hit(0.375)).toBe(0);
        expect(scene.meshes.map(m => m.name).sort()).toEqual(orderedSnapshot);
        for (let k = 0; k < 4; k++) grid.damageMicroCell(0.125, -3 + (k + 0.5) / 4, 999);
        view.sync();
        // 整条边被挖掉，但相邻格深处仍为实心。
        expect(grid.getCellAtCell(0, -3).solid).toBe(true);
        for (let k = 0; k < 4; k++) expect(hit((k + 0.5) / 4)).toBe(1);
      });
    });
  }
  it("同帧逐出东西邻区，两个不同微块都必须闭合", () => {
    fixture((grid, scene, view) => {
      for (const x of [-0.5, 0.5, 31.5, 32.5]) grid.setMaterial(x, 7.5, DEFAULT_MATERIAL_IDS.dirt);
      for (const x of [0, 31]) expect(grid.refineMicroAtCell(x, 7)).toBe(true);
      for (let i = 0; i < 3; i++) view.sync();
      const exposure = () => [0, 32].map(x => footCoverage(scene, x, 7.125, "x"));
      expect(exposure()).toEqual([0, 0]);
      for (const x of [-1, 1]) {
        grid.evictChunk(x, 0);
        view.releaseChunk(x, 0);
      }
      view.sync();
      expect(exposure()).toEqual([1, 1]);
      expect(view.stats.microPending).toBe(0);
    });
  });
});
