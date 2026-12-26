import { NullEngine, Scene, VertexBuffer } from "@babylonjs/core";
import type { WorldRuntime } from "@spellweft/world-runtime";
import { describe, expect, it } from "vitest";
import type { ForestMaterials } from "../src/game/forestMaterials";
import { locationRadius } from "../src/game/locationMarkers";
import { PropScatter } from "../src/game/propScatter";
import { shapeRidge, RIDGE_HEIGHT } from "../src/game/ridgeModel";
import { createDetailMaterial, TerrainDetails } from "../src/game/terrainDetails";
import { decorateWallBuffers } from "../src/game/wallVariation";

function edge(x: number, z: number, u: number, v: number) {
  const sides = {
    positions: [x, 0, z, u, 0, v, u, RIDGE_HEIGHT, v, x, RIDGE_HEIGHT, z],
    uvs: [0.5, 0.18, 0.5, 0.18, 0.5, 0.71, 0.5, 0.71],
    colors: [0.49, 0.48, 0.5, 1, 0.49, 0.48, 0.5, 1, 0.99, 0.96, 1.02, 1, 0.99, 0.96, 1.02, 1],
    indices: [0, 2, 1, 0, 3, 2],
  };
  decorateWallBuffers(sides.positions, sides.colors, sides.uvs, true, [0.06, 0.86]);
  shapeRidge([], sides, RIDGE_HEIGHT, undefined, true, true);
  const at = (i: number) => [
    ...sides.positions.slice(i * 3, i * 3 + 3),
    ...sides.uvs.slice(i * 2, i * 2 + 2),
    ...sides.colors.slice(i * 4, i * 4 + 3),
  ];
  return { left: [at(0), at(3), at(4)], right: [at(1), at(2), at(5)] };
}

describe("R47 墙面、树皮与地点净空", () => {
  it("崖脚、折面、苔边跨转角共用颜色与 UV，微块的边缘也落在粗格折线上", () => {
    for (let i = -33; i <= 33; i++) {
      const wall = edge(i, -32, i + 1, -32);
      const turn = edge(i + 1, -32, i + 1, -31);
      const micro = edge(i, -32, i + 0.25, -32);
      expect(wall.right).toEqual(turn.left);
      for (let j = 0; j < 3; j++) {
        const a = wall.left[j], b = wall.right[j], p = micro.right[j];
        for (let k = 0; k < 3; k++) expect(p[k]).toBeCloseTo(a[k] * 0.75 + b[k] * 0.25, 10);
        expect(a[3]).toBeGreaterThan(0);
        expect(a[3]).toBeLessThan(1);
        expect(a[4]).toBeGreaterThanOrEqual(0.06);
        expect(a[4]).toBeLessThanOrEqual(0.86);
        expect(Math.abs(a[3] - b[3])).toBeGreaterThan(0.1);
      }
    }
  });

  it("所有林木枝干在图集内沿树高展开，根与冠部的树皮纹理不同", () => {
    const engine = new NullEngine();
    try {
      const scene = new Scene(engine);
      const batch = new TerrainDetails();
      for (let i = -8; i < 8; i++) for (let j = -8; j < 8; j++) batch.ridge(i + 0.5, j + 0.5, "forest", true);
      const mesh = batch.build("trunks", createDetailMaterial(scene))[0];
      const uv = mesh.getVerticesData(VertexBuffer.UVKind)!;
      const bark = [];
      for (let i = 0; i < uv.length; i += 2) {
        if (uv[i] < 0.25 && uv[i + 1] > 0.25 && uv[i + 1] < 0.5) bark.push(uv[i + 1]);
      }
      expect(bark.length).toBeGreaterThan(500);
      expect(Math.max(...bark) - Math.min(...bark)).toBeGreaterThan(0.19);
      expect(new Set(bark).size).toBeGreaterThan(3);
    } finally {
      engine.dispose();
    }
  });

  it("保留法阵晶灯，阻止崖上伸出的枝藤继续覆盖祭坛", () => {
    const engine = new NullEngine();
    try {
      const scene = new Scene(engine);
      const material = createDetailMaterial(scene);
      const plain = new TerrainDetails(() => true);
      for (let i = 0; i < 12; i++) plain.ridgeAt(i + 0.5, 0.5, "forest", i, 0, (_, z) => z >= 0);
      expect(plain.build("rim", material)).toHaveLength(0);
      plain.ridgeAt(0.5, 0.5, "forest", 0, 0, () => false);
      const [lamp] = plain.build("stone", material);
      expect(lamp.getTotalVertices()).toBeGreaterThan(100);
    } finally {
      engine.dispose();
    }
  });

  it("相邻两块法阵跨区边的圆内无随机网格或图集道具，撤离半径独立于出生半径", () => {
    const engine = new NullEngine();
    try {
      const scene = new Scene(engine);
      const marks = [
        { kind: "spawn", anchorWorld: { x: -0.5, z: 7.5 } },
        { kind: "extraction", anchorWorld: { x: 0.5, z: 23.5 } },
      ] as const;
      const runtime = {
        locations: { all: () => marks, spawn: () => marks[0] },
        world: { chunkSizeTiles: 32, regions: [{ biomeId: "forest", chunkBounds: {
          minChunkX: -1, maxChunkX: 0, minChunkZ: 0, maxChunkZ: 0,
        } }] },
        grid: {
          getChunk: () => ({ size: 32, getMaterial: () => 0 }),
          getCellAtCell: () => ({ material: 0 }),
        },
        cellToWorldX: (x: number) => x + 0.5, cellToWorldZ: (z: number) => z + 0.5,
      } as unknown as WorldRuntime;
      const skin = {
        propsUrl: "sprites.png", propsCell: 256, propsBottomMargin: 10,
        propById: () => ({ cell: 1, contentH: 150 }),
      } as unknown as ForestMaterials;
      const props = new PropScatter(scene, runtime, null, skin);
      props.syncChunk(-1, 0);
      props.syncChunk(0, 0);
      expect(props.count).toBeGreaterThan(0);
      expect(scene.meshes).toHaveLength(4);
      const sprites = (scene.spriteManagers ?? []).flatMap(manager => manager.sprites);
      expect(sprites.length).toBe(props.count);
      for (const { kind, anchorWorld: p } of marks) {
        const distance = (x: number, z: number) => Math.hypot(x - p.x, z - p.z);
        const radius = locationRadius(kind);
        for (const mesh of scene.meshes) {
          const xyz = mesh.getVerticesData(VertexBuffer.PositionKind)!;
          let nearest = Infinity;
          for (let i = 0; i < xyz.length; i += 3) nearest = Math.min(nearest, distance(xyz[i], xyz[i + 2]));
          expect(nearest).toBeGreaterThan(radius);
          expect(nearest).toBeLessThan(radius + 6);
        }
        for (const sprite of sprites) {
          expect(distance(sprite.position.x, sprite.position.z)).toBeGreaterThan(radius);
        }
      }
      props.dispose();
      expect(scene.meshes).toHaveLength(0);
    } finally {
      engine.dispose();
    }
  });
});
