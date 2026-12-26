import { Mesh, NullEngine, Scene, VertexBuffer } from "@babylonjs/core";
import { DEFAULT_MATERIAL_IDS, MemoryChunkStore, WorldGrid } from "@spellweft/world-core";
import type { WorldRuntime } from "@spellweft/world-runtime";
import { describe, expect, it } from "vitest";
import { ForestShadow, trailAt } from "../src/game/forestFloor";
import { hasOldTree } from "../src/game/forestGrowth";
import { besidePillar, openSides } from "../src/game/forestLantern";
import { crownAt, RIDGE_HEIGHT } from "../src/game/ridgeModel";
import { createDetailMaterial, TerrainDetails } from "../src/game/terrainDetails";
import { WorldTerrainView } from "../src/game/worldScene";

describe("R47 森林立体地物", () => {
  it("跨过零点和区块线仍保留树距，林隙与树丛均存在", () => {
    const stand: [number, number][] = [];
    for (let z = -32; z < 32; z++) for (let x = -32; x < 32; x++) {
      if (hasOldTree(x + 0.5, z + 0.5)) stand.push([x, z]);
    }
    expect(stand.length).toBeGreaterThan(100);
    expect(stand.length).toBeLessThan(240);
    for (const [x, z] of stand) {
      expect(stand.some(([u, v]) => (x !== u || z !== v) && (x - u) ** 2 + (z - v) ** 2 <= 5)).toBe(false);
    }
  });

  it("针叶、阔叶、岩纹和花丛复用同一批次，图集坐标与索引有效", () => {
    const engine = new NullEngine();
    try {
      const scene = new Scene(engine);
      const batch = new TerrainDetails();
      for (let i = -16; i < 16; i++) for (let j = -16; j < 16; j++) {
        const x = i + 0.5, z = j + 0.5;
        if (i < 0) batch.ridge(x, z, "forest", true);
        else batch.clearing(x, z, "forest", i === 0);
      }
      const meshes = batch.build("sample", createDetailMaterial(scene));
      expect(meshes).toHaveLength(2);
      for (const mesh of meshes) {
        const n = mesh.getTotalVertices();
        expect(n).toBeLessThan(65536);
        expect(mesh.isPickable).toBe(false);
        expect(mesh.cullingStrategy).toBe(Mesh.CULLINGSTRATEGY_STANDARD);
        expect(mesh.getIndices()!.every(i => Number.isInteger(i) && i >= 0 && i < n)).toBe(true);
        expect(mesh.getVerticesData(VertexBuffer.PositionKind)!.every(Number.isFinite)).toBe(true);
        const uv = mesh.getVerticesData(VertexBuffer.UVKind)!;
        expect(uv.length).toBe(n * 2);
        expect(uv.every(p => p > 0 && p < 1)).toBe(true);
      }
      const sheets = new Set<number>();
      const uv = meshes[0].getVerticesData(VertexBuffer.UVKind)!;
      for (let j = 0; j < uv.length; j += 2) sheets.add(Math.floor(uv[j] * 4) + Math.floor(uv[j + 1] * 4) * 4);
      for (const id of [0, 1, 5, 6, 7, 8, 9, 10, 11, 14, 15]) expect(sheets.has(id)).toBe(true);
      for (const mesh of meshes) mesh.dispose();
      expect(scene.meshes).toHaveLength(0);
    } finally {
      engine.dispose();
    }
  });

  it("微格与粗格岩顶共边共线，光斑影场跨边界连续且随支撑消失", () => {
    const left = new ForestShadow(32, -32, 0, () => true, () => true);
    const right = new ForestShadow(32, 0, 0, () => true, () => true);
    const broken = new ForestShadow(32, 0, 0, () => true, () => false);
    let dark = 0;
    for (let j = 0; j <= 64; j++) {
      const z = j / 2;
      expect(left.at(32, z)).toEqual(right.at(0, z));
      dark += right.at(0, z);
      expect(broken.at(0, z)).toBe(0);
    }
    expect(dark).toBeGreaterThan(0);
    for (let x = -19; x <= 16; x++) {
      const a = crownAt(x, -3, RIDGE_HEIGHT, true), b = crownAt(x + 1, -3, RIDGE_HEIGHT, true);
      const p = crownAt(x + 0.25, -3, RIDGE_HEIGHT, true);
      for (let i = 0; i < 3; i++) expect(p[i]).toBeCloseTo(0.75 * a[i] + 0.25 * b[i], 10);
    }
  });

  it("野径留出深浅过渡与连续草地，不会铺满整个视野", () => {
    let dirt = 0, grass = 0;
    for (let i = -32; i < 32; i++) for (let j = -32; j < 32; j++) {
      const k = trailAt(i, j);
      dirt += Number(k > 0.73);
      grass += Number(k < 0.02);
    }
    expect(dirt).toBeGreaterThan(150);
    expect(grass).toBeGreaterThan(2000);
    expect(dirt + grass).toBeLessThan(3900);
  });

  it("只有四邻皆空才让出灯台石基，连墙的边沿允许碎石", () => {
    const alone = (x: number, z: number) => x === -1 && z === 0;
    const ridge = (x: number, z: number) => alone(x, z) || x === -1 && z === -1;
    expect(openSides(-1, 0, alone)).toBe(true);
    expect(openSides(-1, 0, ridge)).toBe(false);
    expect(besidePillar(0, 0, alone)).toBe(true);
    expect(besidePillar(0, 0, ridge)).toBe(false);
    expect(besidePillar(1, 0, alone)).toBe(false);
  });

  it("微块晶灯与粗格同形，仅破坏一枚微单元即移除灯座和阴影", () => {
    const engine = new NullEngine();
    try {
      const scene = new Scene(engine);
      const grid = new WorldGrid({ chunkSize: 32, chunkStore: new MemoryChunkStore() });
      grid.setMaterial(8.5, 8.5, DEFAULT_MATERIAL_IDS.dirt);
      const runtime = {
        grid, materials: grid.materials, colorOf: () => "#838583",
        cellToWorldX: (x: number) => x + 0.5, cellToWorldZ: (z: number) => z + 0.5,
        world: { chunkSizeTiles: 32, regions: [{ biomeId: "forest", chunkBounds: {
          minChunkX: 0, maxChunkX: 0, minChunkZ: 0, maxChunkZ: 0,
        } }] },
        knownChunks: () => [{ chunkX: 0, chunkZ: 0 }], isResident: () => true,
      } as unknown as WorldRuntime;
      const view = new WorldTerrainView(scene, runtime);
      const coarse = new TerrainDetails();
      coarse.ridgeAt(8.5, 8.5, "forest", 8, 8, () => false);
      const [lamp] = coarse.build("coarse", createDetailMaterial(scene));
      const key = "terrain.understory.micro.0,0";
      expect(lamp.getTotalVertices()).toBeGreaterThan(100);
      expect(lamp.getBoundingInfo().boundingBox.maximum.y).toBeGreaterThan(1.5);
      expect(grid.refineMicroAtCell(8, 8)).toBe(true);
      view.sync();
      const micro = scene.getMeshByName(key)!;
      expect(micro.getVerticesData(VertexBuffer.PositionKind)).toEqual(lamp.getVerticesData(VertexBuffer.PositionKind));
      expect(grid.damageMicroCell(8.125, 8.125, 999).removed).toBe(true);
      view.sync();
      expect(grid.getCellAtCell(8, 8).solid).toBe(true);
      expect(micro.isDisposed()).toBe(true);
      expect(scene.getMeshByName(key)).toBeNull();
      expect(scene.getMeshByName("terrain.propShade.micro.0,0")).toBeNull();
      view.dispose();
    } finally {
      engine.dispose();
    }
  });
});
