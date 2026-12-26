import { NullEngine, Scene, StandardMaterial, Texture, VertexBuffer } from "@babylonjs/core";
import { DEFAULT_MATERIAL_IDS, MemoryChunkStore, WorldGrid } from "@spellweft/world-core";
import type { WorldRuntime } from "@spellweft/world-runtime";
import { describe, expect, it, vi } from "vitest";
import { surfaceFor } from "../src/game/biomeSurface";
import { crestUv, sculptCliff } from "../src/game/biomes/escarpment";
import { BiomeMaterials } from "../src/game/biomes/materials";
import { paintTile } from "../src/game/biomes/paint";
import { trailFragments } from "../src/game/biomes/traces";
import type { ForestMaterials } from "../src/game/forestMaterials";
import { crownAt, RIDGE_HEIGHT, type Facets } from "../src/game/ridgeModel";
import { decorateWallBuffers } from "../src/game/wallVariation";
import { WorldTerrainView } from "../src/game/worldScene";

const regions = ["mine", "ruins", "fungal", "ice", "abyss", "frontier"] as const;
const rock = DEFAULT_MATERIAL_IDS.dirt;
const blank = (): Facets => ({ positions: [], colors: [], indices: [], uvs: [] });

function wall(f: Facets, x: number, z: number, a: number, b: number): void {
  const k = f.positions.length / 3;
  f.positions.push(x, 0, z, a, 0, b, a, RIDGE_HEIGHT, b, x, RIDGE_HEIGHT, z);
  f.uvs.push(0, 0.06, 0.4, 0.06, 0.4, 0.86, 0, 0.86);
  for (let i = 0; i < 4; i++) f.colors.push(1, 1, 1, 1);
  f.indices.push(k, k + 2, k + 1, k, k + 3, k + 2);
}

function bounded(f: Facets): void {
  const n = f.positions.length / 3;
  expect(n).toBeLessThan(65536);
  expect(f.uvs.length).toBe(n * 2);
  expect(f.colors.length).toBe(n * 4);
  expect(f.positions.every(Number.isFinite) && f.colors.every(Number.isFinite) && f.uvs.every(Number.isFinite)).toBe(true);
  expect(f.indices.length % 3).toBe(0);
  expect(f.indices.every(i => Number.isInteger(i) && i >= 0 && i < n)).toBe(true);
}

function playfield(
  left: string, right: string, test: (grid: WorldGrid, view: WorldTerrainView, scene: Scene) => void,
  axis: "x" | "z" = "x", diagonal = "",
): void {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  const grid = new WorldGrid({ chunkSize: 16, chunkStore: new MemoryChunkStore() });
  const maskTexture = new Texture(null, scene);
  const library = {
    texture: () => undefined, maskTexture,
    maskUv: () => ({ u0: 0, v0: 0, u1: 1, v1: 1 }),
  } as unknown as ForestMaterials;
  const runtime = {
    grid, materials: grid.materials, colorOf: () => "#838583",
    cellToWorldX: (x: number) => x + 16.5, cellToWorldZ: (z: number) => z + 16.5,
    world: { chunkSizeTiles: 16, regions: [left, right, diagonal].flatMap((biomeId, index) => {
      const x = index === 2 ? -1 : axis === "x" ? index - 1 : 0;
      const z = index === 2 ? -1 : axis === "z" ? index - 1 : 0;
      return biomeId ? [{ biomeId, chunkBounds: { minChunkX: x, maxChunkX: x, minChunkZ: z, maxChunkZ: z } }] : [];
    }) },
    isInsideWorld: (x: number, z: number) => x >= -1 && z >= -1 && x <= 0 && z <= 0,
    isResident: (x: number, z: number) => !!grid.getChunk(x, z),
  } as unknown as WorldRuntime;
  const view = new WorldTerrainView(scene, runtime);
  try {
    view.setForestMaterials(library);
    test(grid, view, scene);
  } finally {
    vi.unstubAllGlobals();
    view.dispose();
    maskTexture.dispose();
    scene.dispose();
    engine.dispose();
  }
}

/** NullEngine 没有 DOM。只代替笔刷，与真实材质、地形世界、网格和资源生命周期一起运行。 */
function brushCanvas(): void {
  const g = { scale() {}, beginPath() {}, lineTo() {}, closePath() {}, fill() {} };
  vi.stubGlobal("document", { createElement: () => ({
    width: 0, getContext() { return this.width === 1024 ? null : g; },
  }) });
}

describe("六域岩层和风化路迹", () => {
  it("遗迹墙冠保留世界相位，沿轴的砖缝不会在近景拉成锯齿", () => {
    const p: number[] = [], uv: number[] = [];
    for (let x = -32; x <= 32; x++) {
      p.push(x, 1.05, 4);
      uv.push(x / 8.5, 4 / 8.5);
    }
    decorateWallBuffers(p, [], uv, true, null);
    crestUv(p, uv, surfaceFor("ruins")!);
    const slopes: number[] = [];
    for (let i = 2; i < uv.length; i += 2) {
      expect(uv[i] - uv[i - 2]).toBeGreaterThan(0.11);
      expect(uv[i] - uv[i - 2]).toBeLessThan(0.17);
      slopes.push(Math.abs(uv[i + 1] - uv[i - 1]));
    }
    expect(Math.max(...slopes)).toBeGreaterThan(0.001);
    expect(Math.max(...slopes)).toBeLessThan(0.009);
  });

  it("相同地点有六种层高、六种断面，整格和微段的地脚、脊线、折面与贴图相同", () => {
    const profiles = new Set<string>(), offsets = new Set<string>();
    for (const id of regions) {
      const full = blank(), refined = blank();
      wall(full, -3, 5, -2, 5);
      for (let i = 0; i < 4; i++) wall(refined, -3 + i / 4, 5, -3 + (i + 1) / 4, 5);
      const style = surfaceFor(id)!;
      const top = [-3, 1, 5, -2, 1, 5];
      sculptCliff(top, full, style);
      sculptCliff([], refined, style, () => true);
      bounded(full);
      bounded(refined);
      expect(full.positions.slice(0, 3)).toEqual([-3, 0, 5]);
      expect(top).toEqual([...crownAt(-3, 5, 1.05), ...crownAt(-2, 5, 1.05)]);
      expect(full.uvs.every((v, i) => !(i % 2) || (v >= 0.06 && v <= 0.86))).toBe(true);
      const p = full.positions;
      const row = p.length / 5;
      expect(row / 3).toBeGreaterThanOrEqual(7);
      const [x, y, z] = crownAt(-2.5, 5, 1.05);
      const heights: number[] = [], lean: number[] = [];
      for (let j = 2 * row; j < 3 * row; j += 3) {
        if (p[j + 1] === y) {
          expect(p[j]).toBe(x);
          expect(z - p[j + 2]).toBeGreaterThan(0.01);
          expect(z - p[j + 2]).toBeLessThan(0.2);
          break;
        }
        heights.push(Math.round(10 * p[j + 1] / y));
        lean.push(Math.round(100 * ((z - 5) * p[j + 1] / y + 5 - p[j + 2])));
      }
      expect(heights.length).toBe(5);
      profiles.add(heights.join());
      offsets.add(lean.join());
      for (const values of ["positions", "colors", "uvs"] as const) {
        const w = full[values].length / 5;
        for (let i = 0; i < 4; i++) {
          expect(refined[values].slice(2 * w * i, 2 * w * (i + 1))).toEqual(full[values].slice(w * i, w * (i + 2)));
        }
      }
    }
    expect(profiles.size).toBe(6);
    expect(offsets.size).toBe(6);
  });

  it("微孔内拐角不沿两面各自伸出，岩唇只盖住留下的微面", () => {
    const f = blank();
    wall(f, 2, 3.25, 2.25, 3.25);
    wall(f, 2.25, 3.25, 2.25, 3.5);
    sculptCliff([], f, surfaceFor("fungal")!, () => false);
    const width = f.positions.length / 4;
    expect(f.positions.slice(width, width + 18)).toEqual(f.positions.slice(2 * width, 2 * width + 18));
    const tip = crownAt(2.25, 3.25, RIDGE_HEIGHT);
    const inner = f.positions.slice(width * 2 - 3, width * 2);
    expect(Math.hypot(tip[0] - inner[0], tip[2] - inner[2])).toBeLessThan(0.16);
  });

  it("全微块棋盘破坏保留 8192 条地脚与折面，侧壁仍可用 16 位索引", () => {
    const f = blank();
    for (let i = 0; i < 64; i++) for (let j = 0; j < 64; j++) {
      if ((i + j) % 2) continue;
      const x = i / 4, z = j / 4;
      wall(f, x, z, x + 0.25, z);
      wall(f, x + 0.25, z, x + 0.25, z + 0.25);
      wall(f, x + 0.25, z + 0.25, x, z + 0.25);
      wall(f, x, z + 0.25, x, z);
    }
    sculptCliff([], f, surfaceFor("ice")!, () => false);
    bounded(f);
    expect(f.positions.filter((h, i) => i % 3 === 1 && h === 0)).toHaveLength(8192 * 2);
    expect(f.indices.length).toBeGreaterThan(8192 * 6);
  });

  it.each(regions)("%s 路迹避开实心区、净空、地面反应，正面向上，往返坐标一致", (id) => {
    const data = blank(), second = blank();
    const blocked = (i: number, j: number) => i < 10 || j === 12;
    const clear = (x: number, z: number) => x > 7 || z < -9;
    for (const part of [data, second]) trailFragments(part, surfaceFor(id)!, -16, -16, 32, blocked, clear);
    expect(second).toEqual(data);
    bounded(data);
    const p = data.positions;
    expect(p.length / 3).toBeGreaterThan(90);
    expect(p.length / 3).toBeLessThan(4200);
    let outside = 0, reversed = 0;
    for (let k = 0; k < p.length; k += 3) {
      const x = p[k], z = p[k + 2];
      if (blocked(Math.floor(x) + 16, Math.floor(z) + 16) || clear(x, z) ||
        p[k + 1] < 0.028 || p[k + 1] > 0.036 || x >= 16 || z >= 16 || x < -16 || z < -16) outside++;
    }
    for (let k = 0; k < data.indices.length; k += 3) {
      const [a, b, c] = data.indices.slice(k, k + 3).map(v => 3 * v);
      if ((p[b + 2] - p[a + 2]) * (p[c] - p[a]) <= (p[b] - p[a]) * (p[c + 2] - p[a + 2])) reversed++;
    }
    expect(outside).toBe(0);
    expect(reversed).toBe(0);
  });
});

describe("实际区块交接", () => {
  it("邻格暴露数量不同，共用岩顶角点仍给出同一颜色", () => {
    playfield("ruins", "ruins", (grid, view, scene) => {
      for (const [x, z] of [[2, 2], [3, 2], [4, 2], [4, 3]]) grid.setMaterial(x + 0.5, z + 0.5, rock);
      view.sync();
      const colors = scene.getMeshByName("terrain.blocktop.0,0")!.getVerticesData(VertexBuffer.ColorKind)!;
      expect(colors.slice(12, 16)).toEqual(colors.slice(16, 20));
      expect(colors.slice(8, 12)).toEqual(colors.slice(20, 24));
    });
  });

  it.each(regions)("%s 所有地板顶点留在自己的区块内，不向相邻地板悬空伸出", (id) => {
    playfield(id, id, (grid, view, scene) => {
      grid.ensureChunk(-1, 0);
      grid.ensureChunk(0, 0);
      view.sync();
      for (const cx of [-1, 0]) {
        const ground = scene.getMeshByName("terrain.ground." + cx + ",0")!;
        const p = ground.getVerticesData(VertexBuffer.PositionKind)!;
        const x = cx * 16 + 16;
        expect(ground.getTotalVertices()).toBeGreaterThan(33 * 33);
        expect(p.every((v, k) => k % 3 === 0 ? v >= x && v <= x + 16 : k % 3 === 1 ? v > 0.019 && v < 0.036 : v >= 16 && v <= 32)).toBe(true);
        expect(ground.getVerticesData(VertexBuffer.NormalKind)!.every((v, i) => i % 3 !== 1 || v > 0.99)).toBe(true);
      }
    });
  });

  it.each(["x", "z"] as const)("森林与矿洞在 %s 轴补齐两个冠层之间的窄缝，单侧开挖只撤掉挖空的部分", axis => {
    playfield("forest", "mine", (grid, view, scene) => {
      const pair = (u: number, v: number): [number, number] => axis === "x" ? [u, v] : [v, u];
      for (const u of [-0.5, 0.5]) grid.setMaterial(...pair(u, 6.5), rock);
      view.sync();
      const check = (name: string, expected: number) => {
        const mesh = scene.getMeshByName("terrain." + name + ".0,0")!;
        const p = mesh.getVerticesData(VertexBuffer.PositionKind)!;
        const original = crownAt(...pair(16, 22), 1.05, true);
        const found = Array.from({ length: mesh.getTotalVertices() }, (_, k) => k * 3)
          .some(k => original.every((v, i) => Math.abs(p[k + i] - v) < 0.00001));
        expect(found).toBe(expected > 0);
        expect(mesh.getTotalIndices()).toBe(6 + 6 * expected);
      };
      check("blocktop", 4);
      expect(grid.refineMicroAtCell(...pair(0, 6))).toBe(true);
      view.sync();
      check("micro.top", 4);
      expect(grid.damageMicroCell(...pair(-0.125, 6.875), 999).removed).toBe(true);
      view.sync();
      check("micro.top", 3);
      const [cx, cz] = pair(-1, 0);
      grid.evictChunk(cx, cz);
      view.releaseChunk(cx, cz);
      view.sync();
      check("micro.top", 0);
    }, axis);
  });

  it("冰蓝与暗矿的地面在异色交界逐渐混合，远处保留各自的色温", () => {
    playfield("ice", "mine", (grid, view, scene) => {
      grid.ensureChunk(-1, 0);
      grid.ensureChunk(0, 0);
      view.sync();
      const green = (cx: number, i: number) => {
        const ground = scene.getMeshByName("terrain.ground." + cx + ",0")!;
        const values = ground.getVerticesData(VertexBuffer.ColorKind)!;
        let total = 0;
        for (let j = 8; j < 24; j++) total += values[(j * 33 + i) * 4 + 1] / 16;
        return total;
      };
      expect(Math.abs(green(-1, 32) - green(0, 0))).toBeLessThan(0.18);
      expect(green(-1, 12) - green(0, 12)).toBeGreaterThan(0.25);
    });
  });

  it("三种地貌交会时，来自两侧同一群系的顶点在拐角及边界都连续", () => {
    playfield("ruins", "ruins", (grid, view, scene) => {
      grid.ensureChunk(-1, 0);
      grid.ensureChunk(0, 0);
      view.sync();
      const read = (name: string) => scene.getMeshByName("terrain.ground." + name)!.getVerticesData(VertexBuffer.ColorKind)!;
      const left = read("-1,0"), right = read("0,0");
      for (let j = 0; j <= 32; j++) {
        const a = (j * 33 + 32) * 4, b = j * 33 * 4;
        expect(left.slice(a, a + 4)).toEqual(right.slice(b, b + 4));
      }
    }, "x", "ice");
  });
});

describe("六域笔触、材质与释放", () => {
  it("地面、岩顶和侧壁各有六种不同的笔触构图，不靠色调区分，画面覆盖且跨边续接", () => {
    for (const layer of ["ground", "crest", "wall"] as const) {
      const paths = new Set<string>();
      for (const id of regions) {
        let count = 0, weight = 0;
        const west = new Set<string>(), east = new Set<string>();
        paintTile(surfaceFor(id)!, layer, (_ink, alpha, polygon) => {
          const min = Math.min(...polygon.map(p => p[0]));
          const max = Math.max(...polygon.map(p => p[0]));
          if (count === 0) {
            expect(alpha).toBe(1);
            expect([min, max, Math.max(...polygon.map(p => p[1]))]).toEqual([0, 512, layer === "wall" ? 128 : 512]);
          }
          if (min < 0 && max > 0) west.add(polygon.map(([x, y]) => [x.toFixed(2), y.toFixed(2)].join()).join());
          if (min < 512 && max > 512) east.add(polygon.map(([x, y]) => [(x - 512).toFixed(2), y.toFixed(2)].join()).join());
          count++;
          weight += polygon.length;
        });
        expect(west.size).toBeGreaterThan(2);
        expect(west).toEqual(east);
        expect(count).toBeGreaterThan(230);
        expect(count).toBeLessThan(4000);
        paths.add([count, weight].join());
      }
      expect(paths.size).toBe(6);
    }
  });

  it("未访问不分配，全六域纹理和材质有上限，只有墙和岩顶使用墙体淡出", () => {
    const engine = new NullEngine(), scene = new Scene(engine);
    const skins = new BiomeMaterials();
    try {
      brushCanvas();
      expect([...skins.materials()]).toHaveLength(0);
      for (const id of regions) {
        const style = surfaceFor(id)!;
        const skin = skins.for(scene, style)!;
        expect(skins.for(scene, style)).toBe(skin);
        for (const [name, material] of Object.entries(skin)) {
          expect(!!material.pluginManager?.getPlugin("ForestWind")).toBe(name !== "ground");
          const { width, height } = material.diffuseTexture!.getSize();
          expect([width, height]).toEqual(name === "wall" ? [512, 128] : name === "crest" ? [256, 256] : [512, 512]);
        }
      }
      expect([...skins.materials()]).toHaveLength(18);
      expect(scene.textures.filter(t => t.name.startsWith("biome."))).toHaveLength(18);
      skins.dispose();
      expect(scene.materials.filter(m => m.name.startsWith("mat.biome."))).toHaveLength(0);
      expect(scene.textures.filter(t => t.name.startsWith("biome."))).toHaveLength(0);
    } finally {
      vi.unstubAllGlobals();
      skins.dispose();
      scene.dispose();
      engine.dispose();
    }
  });

  it("无地区记录的已载入过渡带启用边地。整块、细化和重建都沿用原材质，换肤完整释放", () => {
    playfield("mine", "", (grid, view, scene) => {
      grid.setMaterial(3.5, 4.5, rock);
      brushCanvas();
      view.sync();
      const mesh = (name: string) => {
        const id = "terrain." + name + ".0,0";
        const entry = scene.getMeshByName(id);
        expect(entry, id + " 必须独立合批").toBeTruthy();
        expect(entry!.material).toBeInstanceOf(StandardMaterial);
        return entry!;
      };
      const material = (name: string) => mesh(name).material as StandardMaterial;
      const ground = material("ground"), top = material("blocktop"), side = material("blockside");
      expect([ground.name, top.name, side.name]).toEqual(["mat.biome.frontier.ground", "mat.biome.frontier.crest", "mat.biome.frontier.wall"]);
      expect(mesh("ground").getVerticesData(VertexBuffer.PositionKind)!.some((v, i) => i % 3 === 1 && v > 0.028)).toBe(true);
      expect(mesh("blockside").getTotalVertices()).toBeGreaterThan(100);
      expect(grid.refineMicroAtCell(3, 4)).toBe(true);
      view.sync();
      expect(material("micro.top")).toBe(top);
      expect(material("micro.side")).toBe(side);
      expect(mesh("micro.side").getTotalVertices()).toBeGreaterThan(100);
      expect(material("ground")).toBe(ground);
      expect(view.stats.forestTexturedMeshes).toBe(1);
      view.setForestMaterials(null);
      expect(scene.materials.some(m => m.name.startsWith("mat.biome."))).toBe(false);
      expect(scene.textures.some(t => t.name.startsWith("biome."))).toBe(false);
    });
  });
});
