import { describe, expect, it } from "vitest";
import { NullEngine, Scene, Texture, VertexBuffer } from "@babylonjs/core";
import { crownAt, groundShade, shapeRidge } from "../src/game/ridgeModel";
import { createDetailMaterial, TerrainDetails } from "../src/game/terrainDetails";
import { PropScatter, inSpawnClearance } from "../src/game/propScatter";
import { WorldTerrainView } from "../src/game/worldScene";
import { intactProp, propThemeFor } from "../src/game/propBiomes";
import type { ForestMaterials } from "../src/game/forestMaterials";
import type { WorldRuntime } from "@spellweft/world-runtime";

describe("R44 岩壁与地表", () => {
  it("大件按真实出生点避让，远离锚点的世界原点不受影响", () => {
    const spawn = { x: 15.5, z: 15.5 };
    expect(inSpawnClearance(spawn, 15.5, 17, 1)).toBe(true);
    expect(inSpawnClearance(spawn, 15.5, 19, 1)).toBe(false);
    expect(inSpawnClearance(spawn, 15.5, 19, 1.8)).toBe(true);
    expect(inSpawnClearance(spawn, 0, 0, 1.8)).toBe(false);
  });

  it("粗墙与微块共边按同一条直线切分，包含负坐标", () => {
    for (const [x, z, dx, dz] of [[-7, 8, 1, 0], [7, -5, 0, 1], [-5, -1, 0, 1]]) {
      const a = crownAt(x, z, 1.05);
      const b = crownAt(x + dx, z + dz, 1.05);
      for (const t of [0.25, 0.5, 0.75]) {
        const p = crownAt(x + dx * t, z + dz * t, 1.05);
        p.forEach((n, i) => expect(n).toBeCloseTo(a[i] * (1 - t) + b[i] * t, 9));
      }
    }
  });

  it("侧壁上沿与顶面严丝合缝，地脚固定，新增折面不会采到相邻图块", () => {
    const top = [0, 1.05, 0, 1, 1.05, 0];
    const sides = {
      positions: [0, 0, 0, 1, 0, 0, 1, 1.05, 0, 0, 1.05, 0],
      uvs: [0.2, 0.06, 0.4, 0.06, 0.4, 0.86, 0.2, 0.86],
      indices: [0, 2, 1, 0, 3, 2], colors: Array(16).fill(1),
    };
    shapeRidge(top, sides, 1.05);
    expect(sides.positions.slice(0, 6)).toEqual([0, 0, 0, 1, 0, 0]);
    expect(sides.positions.slice(12)).toEqual(top);
    expect(top[1]).not.toEqual(top[4]);
    expect(sides.positions[7]).toBeLessThan(top[4]);
    expect(sides.indices).toHaveLength(12);
    expect(Math.max(...sides.indices)).toBe(5);
    expect(sides.colors).toHaveLength(24);
    expect(sides.uvs).toHaveLength(12);
    for (let i = 1; i < 12; i += 2) {
      expect(sides.uvs[i]).toBeGreaterThanOrEqual(0.06);
      expect(sides.uvs[i]).toBeLessThanOrEqual(0.86);
    }
  });

  it("墙根遮蔽向外衰减，跨区块共边不因局部坐标变化而不同", () => {
    const left = (x: number, z: number) => x === 31 && z === 5;
    const right = (x: number, z: number) => x === -1 && z === 5;
    expect(groundShade(32, 5, left)).toEqual(groundShade(0, 5, right));
    const atFoot = groundShade(0, 5.5, right);
    const near = groundShade(0.5, 5.5, right);
    const far = groundShade(2, 5.5, right);
    expect(atFoot).toBeGreaterThan(0.5);
    expect(atFoot).toBeGreaterThan(near);
    expect(near).toBeGreaterThan(far);
    expect(far).toBe(0);
  });

  it("破损树冠替代素材必须在本群系白名单内", () => {
    const forest = propThemeFor("forest");
    expect(intactProp("env.tree_arcane_01", forest)).toBe("env.tree_canopy_01");
    for (const id of ["forest", "mine", "ruins"]) {
      const theme = propThemeFor(id);
      for (const key of Object.keys(theme.props)) {
        expect(Object.keys(theme.props)).toContain(intactProp(key, theme));
      }
    }
  });
});

/** 用两个不在世界原点的区块逼出局部坐标误用。仅模拟世界读取接口，网格走真实渲染路径。 */
function fixture(scene: Scene, hasWall = true): [WorldRuntime, ForestMaterials] {
  const wall = (x: number, z: number) => hasWall && x < 76 && z > 66 && z < 79 ? 1 : 0;
  const runtime = {
    world: { chunkSizeTiles: 16, regions: [{ biomeId: "forest", chunkBounds: {
      minChunkX: 4, minChunkZ: 4, maxChunkX: 5, maxChunkZ: 5,
    } }] },
    colorOf: () => "#778877",
    worldToCell: (x: number, z: number) => ({ cellX: Math.floor(x + 64), cellZ: Math.floor(z + 64) }),
    cellToWorldX: (x: number) => x + 0.5 - 64,
    cellToWorldZ: (z: number) => z + 0.5 - 64,
    materials: { keyOf: () => "rock" },
    grid: {
      getChunk: (cx: number, cz: number) => ({
        size: 16, revision: 1, getMaterial: (x: number, z: number) => wall(cx * 16 + x, cz * 16 + z),
      }),
      getCellAtCell: (x: number, z: number) => ({ material: wall(x, z) }),
      isMicroRefinedAtCell: () => false, micro: { forEachBlock: () => {} },
      drainDirtyChunks: () => [], drainDirtyMicroBlocks: () => [],
    },
  } as unknown as WorldRuntime;
  const materials = {
    texture: () => undefined, maskTexture: new Texture(null, scene),
    maskUv: () => ({ u0: 0, v0: 0, u1: 1, v1: 1 }),
    propsUrl: "null-engine-test.png", propsCell: 256, propsBottomMargin: 10,
    propById: () => ({ cell: 1, contentH: 128 }),
  } as unknown as ForestMaterials;
  return [runtime, materials];
}

describe("R44 区块实网格", () => {
  it("32×32 整片森林平台的叶冠共享顶点，索引有效且本样本可用 16 位索引", () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const material = createDetailMaterial(scene);
    const detail = new TerrainDetails();
    for (let z = 0; z < 32; z++) {
      for (let x = 0; x < 32; x++) detail.ridge(x + 0.5, z + 0.5, "forest", true);
    }
    const [canopy, shadow] = detail.build("0,0", material);
    const n = canopy.getTotalVertices();
    const indices = canopy.getIndices()!;
    expect(n).toBeGreaterThan(1000);
    expect(n).toBeLessThan(65536);
    expect(indices.length).toBeGreaterThan(n * 1.5);
    expect(indices.every((i) => Number.isInteger(i) && i >= 0 && i < n)).toBe(true);
    expect(canopy.getBoundingInfo().boundingBox.maximum.y).toBeGreaterThan(2.1);
    expect(shadow.hasVertexAlpha).toBe(true);
    scene.dispose();
    engine.dispose();
  });

  it("进场与换肤先画玩家脚下，远处排队且不突破每帧两区块", () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const [runtime, materials] = fixture(scene);
    const view = new WorldTerrainView(scene, runtime);
    const order: string[] = [];
    view.setHooks({ onChunkRebuilt: (x, z) => order.push([x, z].join(",")) });
    for (const [x, z] of [[4, 4], [5, 4], [4, 5], [5, 5]]) view.markChunk(x, z);
    // 测试地图以 64 格为偏移，玩家在 5,5 号区块靠左的位置。
    expect(view.sync({ x: 17.5, z: 25.5 })).toBe(2);
    expect(order).toEqual(["5,5", "4,5"]);
    expect(view.stats.pending).toBe(2);
    view.setForestMaterials(materials);
    order.length = 0;
    expect(view.sync({ x: 17.5, z: 25.5 })).toBe(2);
    expect(order).toEqual(["5,5", "4,5"]);
    expect(view.sync()).toBe(2);
    expect(new Set(order).size).toBe(4);
    expect(view.stats.pending).toBe(0);
    view.dispose();
    scene.dispose();
    engine.dispose();
  });

  it("非原点区块的墙根有泥土，细节覆盖在两块共边连续", () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const [runtime, materials] = fixture(scene);
    const view = new WorldTerrainView(scene, runtime);
    view.setForestMaterials(materials);
    view.markChunk(4, 4);
    view.markChunk(5, 4);
    view.sync();
    const alphaAt = (name: string, x: number, z: number) => {
      const mesh = scene.getMeshByName(name)!;
      const xyz = mesh.getVerticesData(VertexBuffer.PositionKind)!;
      const colors = mesh.getVerticesData(VertexBuffer.ColorKind)!;
      for (let i = 0; i < xyz.length; i += 3) {
        if (xyz[i] === x && xyz[i + 2] === z) return colors[4 * (i / 3) + 3];
      }
      return 0;
    };
    const nearWall = alphaAt("terrain.overlay.dirt.4,4", 13, 8);
    const left = alphaAt("terrain.overlay.litter.4,4", 16, 9);
    expect(left).toBeGreaterThan(0.19);
    expect(left).toEqual(alphaAt("terrain.overlay.litter.5,4", 16, 9));
    view.dispose();
    // 同一世界坐标对照有墙/无墙，排除地面自然泥斑让错误的坐标转换蒙混过关。
    const [plainRuntime, plainMaterials] = fixture(scene, false);
    const plain = new WorldTerrainView(scene, plainRuntime);
    plain.setForestMaterials(plainMaterials);
    plain.markChunk(4, 4);
    plain.sync();
    expect(nearWall).toBeGreaterThan(alphaAt("terrain.overlay.dirt.4,4", 13, 8) + 0.05);
    plain.dispose();
    expect(scene.meshes).toHaveLength(0);
    scene.dispose();
    engine.dispose();
  });

  it("岩顶有立体植被，装饰仅两批，重建与逐出不积累，候选统计只算一次", () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const [runtime, materials] = fixture(scene);
    const props = new PropScatter(scene, runtime, null, materials);
    props.syncChunk(4, 4);
    const oldMeshes = [...scene.meshes];
    const old = scene.getMeshByName("terrain.understory.4,4")!;
    const xyz = old.getVerticesData(VertexBuffer.PositionKind)!;
    expect(xyz.some((v, i) => i % 3 === 1 && v > 1.9)).toBe(true);
    expect(oldMeshes).toHaveLength(2);
    expect(props.count).toBeGreaterThan(0);
    const stats = props.debugStats();
    expect(stats.candidates).toBe(props.count + Number(stats.filtered) + Number(stats.missSlot));
    props.syncChunk(4, 4);
    expect(oldMeshes.every((m) => m.isDisposed())).toBe(true);
    expect(scene.meshes).toHaveLength(2);
    expect(scene.getMeshByName("terrain.understory.4,4")!.getVerticesData(VertexBuffer.PositionKind)).toEqual(xyz);
    props.releaseChunk(4, 4);
    expect(scene.meshes).toHaveLength(0);
    expect(props.count).toBe(0);
    props.dispose();
    scene.dispose();
    engine.dispose();
  });
});
