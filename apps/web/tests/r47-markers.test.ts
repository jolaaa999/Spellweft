import { describe, expect, it } from "vitest";
import { NullEngine, Scene, StandardMaterial, VertexBuffer } from "@babylonjs/core";
import type { WorldRuntime } from "@spellweft/world-runtime";
import { LocationMarkers } from "../src/game/locationMarkers";

function registry() {
  const kinds = ["spawn", "boss_lair", "extraction", "arcane_ruin", "hidden_vault", "ore_vein", "elite_nest"];
  const all = kinds.map((kind, i) => ({
    kind, locationId: "site" + i, chunk: { chunkX: i, chunkZ: 0 }, anchorWorld: { x: 32 * i, z: 5 },
  }));
  const resident = new Set(all.map(({ chunk }) => chunk.chunkX));
  const world = {
    locations: { all: () => all, size: all.length },
    isResident: (x: number) => resident.has(x),
  } as unknown as WorldRuntime;
  return { resident, world };
}

describe("林地标记", () => {
  it("七种印记分用两个图页的不同象限，地面与泥路绘制之后才叠加印记", () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const markers = new LocationMarkers(scene, registry().world);
    try {
      markers.sync();
      markers.sync();
      expect(markers.stats).toEqual({ built: 7, total: 7 });
      expect(scene.meshes).toHaveLength(7);
      const slices = new Set<string>();
      const textures = new Set();
      for (const mesh of scene.meshes) {
        expect(mesh.alphaIndex).toBe(0);
        expect(mesh.position.y).toBeCloseTo(.06);
        expect(mesh.isPickable).toBe(false);
        const material = mesh.material as StandardMaterial;
        expect(material.disableDepthWrite).toBe(true);
        expect(material.useAlphaFromDiffuseTexture).toBe(true);
        const texture = material.diffuseTexture!;
        expect(texture.name).toMatch(/forest-(waystones|treasures)\.png$/);
        textures.add(texture);
        const uv = Array.from(mesh.getVerticesData(VertexBuffer.UVKind)!);
        expect(uv).toHaveLength(8);
        expect(uv[2] - uv[0]).toBeCloseTo(.494, 4);
        expect(uv[1] - uv[5]).toBeCloseTo(.494, 4);
        slices.add(texture.name + "/" + uv[0] + "/" + uv[1]);
      }
      expect(textures.size).toBe(2);
      expect(slices.size).toBe(7);
      markers.dispose();
      expect(scene.meshes).toHaveLength(0);
      expect(scene.textures.filter(t => t.name.includes("forest-"))).toHaveLength(0);
    } finally {
      markers.dispose();
      engine.dispose();
    }
  });

  it("逐出移除标记，其他区块仍可共用图页，重新驻留或换局不累积", () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const { world, resident } = registry();
    const markers = new LocationMarkers(scene, world);
    try {
      markers.sync();
      expect(markers.nearest(0, 5, 2)?.label).toBe("出生区");
      resident.delete(0);
      expect(markers.releaseChunk(0, 0)).toBe(1);
      markers.sync();
      expect(markers.nearest(0, 5, 2)).toBeNull();
      expect(markers.nearest(32, 5, 2)?.label).toBe("Boss 巢穴");
      expect(markers.residentViolations()).toEqual([]);
      expect(scene.meshes).toHaveLength(6);
      resident.add(0);
      markers.sync();
      expect(scene.meshes).toHaveLength(7);
      markers.setWorld(registry().world);
      expect(scene.meshes).toHaveLength(0);
      markers.sync();
      expect(scene.meshes).toHaveLength(7);
      expect(scene.textures.filter(t => t.name.includes("forest-"))).toHaveLength(2);
    } finally {
      markers.dispose();
      engine.dispose();
    }
  });
});
