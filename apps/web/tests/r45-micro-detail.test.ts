import { NullEngine, Scene, Texture, VertexBuffer } from "@babylonjs/core";
import { DEFAULT_MATERIAL_IDS, MemoryChunkStore, WorldGrid } from "@spellweft/world-core";
import type { WorldRuntime } from "@spellweft/world-runtime";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ForestMaterials } from "../src/game/forestMaterials";
import { hasOldTree } from "../src/game/forestGrowth";
import { PropScatter } from "../src/game/propScatter";
import { WorldTerrainView } from "../src/game/worldScene";

let grid: WorldGrid;
let scene: Scene;
let props: PropScatter;
let view: WorldTerrainView;
let library: ForestMaterials;

// 负区块 + 32 格的世界偏移，区分微单元、整格与表现层三个坐标系。
beforeEach(() => {
  scene = new Scene(new NullEngine());
  grid = new WorldGrid({ chunkSize: 32, chunkStore: new MemoryChunkStore() });
  grid.ensureChunk(-1, 0, 0, DEFAULT_MATERIAL_IDS.dirt);
  const runtime = {
    grid, materials: grid.materials, colorOf: () => "#838583",
    cellToWorldX: (x: number) => x + 32.5, cellToWorldZ: (z: number) => z + 0.5,
    world: { chunkSizeTiles: 32, regions: [{ biomeId: "forest", chunkBounds: {
      minChunkX: -1, maxChunkX: -1, minChunkZ: 0, maxChunkZ: 0,
    } }] },
    knownChunks: () => [{ chunkX: -1, chunkZ: 0 }],
    isResident: () => !!grid.getChunk(-1, 0),
  } as unknown as WorldRuntime;
  library = {
    texture: () => undefined, maskTexture: new Texture(null, scene),
    maskUv: () => ({ u0: 0, v0: 0, u1: 1, v1: 1 }),
    propsUrl: "null-engine-test.png", propsCell: 256, propsBottomMargin: 10,
    propById: () => ({ cell: 1, contentH: 128 }),
  } as unknown as ForestMaterials;
  props = new PropScatter(scene, runtime, null, library);
  view = new WorldTerrainView(scene, runtime);
  view.setHooks({ onChunkRebuilt: (x, z) => props.syncChunk(x, z) });
  view.setForestMaterials(library);
  view.sync();
});

afterEach(() => {
  props.dispose();
  view.dispose();
  scene.getEngine().dispose();
});

function refine(): void {
  for (const x of [-32, -16]) {
    for (const z of [0, 16]) expect(grid.refineMicroAtCell(x, z)).toBe(true);
  }
  view.sync();
  expect(view.stats.microMeshes).toBe(4);
}

function vertices(prefix: string): number {
  return scene.meshes.filter(m => m.name.startsWith(prefix)).reduce((n, m) => n + m.getTotalVertices(), 0);
}

const leaves = "terrain.understory.";
const shadow = "terrain.propShade.";

describe("ISSUE-20261219-020 微块接管森林岩顶", () => {
  it("只切换四块精度时，冠层、草丛与接触阴影顶点数保持不变", () => {
    const before = [vertices(leaves), vertices(shadow)];
    expect(before[0]).toBeGreaterThan(1000);
    expect(before[1]).toBeGreaterThan(0);
    refine();
    expect([vertices(leaves), vertices(shadow)]).toEqual(before);
  });

  it("跨四微块的圆形爆炸只改变坑沿，远处四片树冠逐顶点一致", () => {
    const crowns = () => {
      const parts: string[][] = [[], [], [], []];
      for (const mesh of scene.meshes) {
        if (!mesh.name.startsWith(leaves)) continue;
        const p = mesh.getVerticesData(VertexBuffer.PositionKind)!;
        for (let i = 0; i < p.length; i += 3) {
          const x = p[i], y = p[i + 1], z = p[i + 2];
          if (y <= 1.9 || Math.hypot(x - 16, z - 16) < 7) continue;
          const quadrant = (x >= 16 ? 1 : 0) + (z >= 16 ? 2 : 0);
          parts[quadrant].push([x, y, z].join(","));
        }
      }
      return parts.map(part => part.sort());
    };
    const before = crowns();
    expect(before.every(part => part.length > 0)).toBe(true);
    const blast = grid.damageMicroCircle(-16, 16, 1.6, 999);
    expect(blast.blocksRefined).toBe(4);
    expect(blast.microCellsRemoved).toBeGreaterThan(0);
    view.sync();
    expect(view.stats.microMeshes).toBe(4);
    expect(crowns().every((part, i) => part.join("|") === before[i].join("|"))).toBe(true);
  });

  it("完好岩顶沿用原格的角点色，保留边缘苔斑", () => {
    const colors = scene.getMeshByName("terrain.blocktop.-1,0")!.getVerticesData(VertexBuffer.ColorKind)!;
    const at = (x: number, z: number) => Array.from(colors.slice((z * 32 + x) * 16, (z * 32 + x + 1) * 16));
    const rim = at(0, 0), inner = at(9, 4);
    refine();
    const micro = scene.getMeshByName("terrain.micro.top.-2,0")!.getVerticesData(VertexBuffer.ColorKind)!;
    expect(Array.from(micro.slice(0, 16))).toEqual(rim);
    expect(Array.from(micro.slice(73 * 16, 74 * 16))).toEqual(inner);
  });

  it("挖掉一枚微单元就摘掉该格树和投影，远块不重建，二次爆破不叠加", () => {
    refine();
    const tree = scene.getMeshByName(leaves + "micro.-2,0")!;
    const far = scene.getMeshByName(leaves + "micro.-1,1")!;
    expect(far).toBeTruthy();
    expect(tree).toBeTruthy();
    const xyz = tree.getVerticesData(VertexBuffer.PositionKind)!;
    // 树皮颜色不代表树的身份。选内部完整格中的真实树位，再确认其上存在立体树冠。
    const cells = Array.from({length: 14 * 14}, (_, n) => ({ x: 1 + n % 14, z: 1 + Math.floor(n / 14) }));
    const site = cells.find(c => hasOldTree(c.x + .5, c.z + .5));
    expect(site).toBeDefined();
    const x = site!.x - 32, z = site!.z;
    const crown = Array.from({ length: tree.getTotalVertices() }, (_, n) => n * 3).filter(k =>
      Math.hypot(xyz[k] - site!.x - .5, xyz[k + 2] - site!.z - .5) < 1.4 && xyz[k + 1] > 2);
    expect(crown.length).toBeGreaterThan(20);
    const before = [vertices(leaves), vertices(shadow)];
    for (const offset of [0.125, 0.375, 0.625]) {
      expect(grid.damageMicroCell(x + offset, z + 0.125, 999).removed).toBe(true);
      expect(grid.getCellAtCell(x, z).solid).toBe(true);
      view.sync();
      expect(tree.isDisposed()).toBe(true);
      expect(far.isDisposed()).toBe(false);
      expect(vertices(leaves)).toBeLessThan(before[0] - 100);
      expect(vertices(shadow)).toBe(before[1] - 9);
      expect(view.stats.microMeshes).toBe(4);
    }
  });

  it("逐出取消队列，恢复无新微块脏标记也能重建，换肤和全量重建不留旧网格", () => {
    refine();
    const before = scene.meshes.length;
    const count = vertices(leaves);
    view.markMicroBlock(-2, 0);
    grid.evictChunk(-1, 0);
    props.releaseChunk(-1, 0);
    view.releaseChunk(-1, 0);
    expect(view.stats.microPending).toBe(0);
    expect(view.stats.microMeshes).toBe(0);
    expect(scene.meshes).toHaveLength(0);
    view.sync();
    expect(scene.meshes).toHaveLength(0);
    grid.ensureChunk(-1, 0);
    view.sync();
    expect(vertices(leaves)).toBe(count);
    for (const reset of [() => view.rebuildAll(), () => view.setForestMaterials(library)]) {
      const old = [...scene.meshes];
      reset();
      view.sync();
      expect(old.every(m => m.isDisposed())).toBe(true);
      expect(vertices(leaves)).toBe(count);
      expect(scene.meshes).toHaveLength(before);
    }
    props.dispose();
    view.dispose();
    expect(scene.meshes).toHaveLength(0);
    expect(scene.materials.filter(m => m.name.startsWith("mat.terrain.detail"))).toHaveLength(0);
  });
});
