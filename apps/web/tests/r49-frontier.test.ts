import { describe, expect, it } from "vitest";
import { WorldRuntime } from "@spellweft/world-runtime";
import { biomeOfChunk } from "../src/game/terrainArt";

describe("区域之间的边陲", () => {
  it("只在真实烘焙后的世界内部给过渡带分配美术", () => {
    const runtime = new WorldRuntime({ seedInput: "spellweft-20261027" });
    const regions = runtime.world.regions;
    expect(biomeOfChunk(regions, 12, 12, runtime)).toBe("forest");
    expect(biomeOfChunk(regions, 12, 16, runtime)).toBeUndefined();
    for (const cx of [12, 13, 14]) {
      const baked = runtime.ensureChunk(cx, 16);
      expect(baked?.regionId).toBeNull();
      expect(baked?.biomeId).toBe("frontier");
      expect(biomeOfChunk(regions, cx, 16, runtime)).toBe(baked!.biomeId);
    }
    expect(biomeOfChunk(regions, -1, 16, runtime)).toBeUndefined();
    expect(biomeOfChunk(regions, 12, 16)).toBeUndefined();
    expect(biomeOfChunk([], 12, 16, runtime)).toBeUndefined();
    expect(biomeOfChunk(regions, 12, 16, { isResident: () => false, isInsideWorld: () => true })).toBeUndefined();
  });
});
