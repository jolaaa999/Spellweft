import { describe, expect, it } from "vitest";
import { NullEngine, Scene, VertexBuffer } from "@babylonjs/core";
import { createDetailMaterial, TerrainDetails } from "../src/game/terrainDetails";
import { allMaterialProps, intactProp, propThemeFor } from "../src/game/propBiomes";

const regions = ["mine", "ice", "abyss", "ruins", "fungal"] as const;
const fragments = new Set([
  "mine.ore_rock_01", "mine.crystal_violet_01", "ruin.runestone_01", "forest.fallen_roots_01",
  "forest.rocks_group_01", "forest.rocks_group_02", "env.tree_arcane_01", "env.rock_mossy_01",
]);

describe("可破坏地貌与区域小景", () => {
  it("矿脉、遗迹和旧图集损坏格不再直接落地，替代画面仍在原区域白名单内", () => {
    const slots = allMaterialProps();
    for (const biome of [...regions, "frontier", "forest"]) {
      const theme = propThemeFor(biome);
      expect(theme.atlas).toBe("material");
      const ids = [...Object.keys(theme.props), ...(theme.wallProps ?? []), ...(theme.rockProps ?? [])];
      expect(ids.length).toBeGreaterThan(0);
      for (const id of ids) {
        const actual = intactProp(id, theme);
        expect(fragments.has(actual), biome + "/" + actual).toBe(false);
        expect(theme.props[actual]).toBeDefined();
        expect(slots[actual]).toEqual(theme.props[actual]);
      }
    }
  });

  it.each(regions)("%s 的区域小景只有两批，固定坐标重建一致，空地上不会遮住主角", biome => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    try {
      const material = createDetailMaterial(scene);
      for (const ridge of [false, true]) {
        function batch() {
          const detail = new TerrainDetails();
          for (let z = -16; z < 16; z++) {
            for (let x = -16; x < 16; x++) {
              if (ridge) detail.ridge(x + 0.5, z + 0.5, biome, true);
              else detail.clearing(x + 0.5, z + 0.5, biome, false);
            }
          }
          const meshes = detail.build("r46", material);
          expect(meshes).toHaveLength(2);
          const solid = meshes[0];
          expect(solid.getTotalVertices()).toBeLessThan(65536);
          expect(solid.getIndices()!.every(i => i >= 0 && i < solid.getTotalVertices())).toBe(true);
          const positions = [...solid.getVerticesData(VertexBuffer.PositionKind)!];
          expect(positions.every(Number.isFinite)).toBe(true);
          const height = solid.getBoundingInfo().boundingBox.maximum.y;
          if (ridge) expect(height).toBeGreaterThan(1.53);
          else {
            expect(height).toBeGreaterThan(0.39);
            expect(height).toBeLessThan(1);
          }
          for (const mesh of meshes) mesh.dispose();
          return positions;
        }
        const before = batch();
        expect(batch()).toEqual(before);
      }
    } finally {
      scene.dispose();
      engine.dispose();
    }
  });
});
