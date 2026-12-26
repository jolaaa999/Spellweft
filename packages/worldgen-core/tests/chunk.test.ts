import { describe, expect, it } from "vitest";
import { generateChunk, generateChunks, sampleTile, worldChunkRange } from "../src/index.ts";
import { makeWorld } from "./helpers.ts";

const COORDS = [
  { chunkX: 3, chunkZ: 3 },
  { chunkX: 4, chunkZ: 3 },
  { chunkX: 8, chunkZ: 7 },
  { chunkX: 2, chunkZ: 9 },
  { chunkX: 11, chunkZ: 11 },
];

describe("Chunk 生成", () => {
  it("Chunk 生成顺序不影响结果", () => {
    const world = makeWorld("chunk-order");
    const forward = generateChunks(world, COORDS);
    const backward = generateChunks(world, [...COORDS].reverse());
    const shuffled = generateChunks(world, [COORDS[2]!, COORDS[4]!, COORDS[0]!, COORDS[3]!, COORDS[1]!]);

    const byKey = (list: typeof forward) =>
      new Map(list.map((chunk) => [chunk.chunkX + "," + chunk.chunkZ, JSON.stringify(chunk)]));
    const reference = byKey(forward);
    for (const chunk of backward) {
      expect(byKey(backward).get(chunk.chunkX + "," + chunk.chunkZ)).toBe(reference.get(chunk.chunkX + "," + chunk.chunkZ));
    }
    for (const chunk of shuffled) {
      expect(byKey(shuffled).get(chunk.chunkX + "," + chunk.chunkZ)).toBe(reference.get(chunk.chunkX + "," + chunk.chunkZ));
    }
  });

  it("Chunk 内容与全局地形场严格一致（Chunk 只是场的窗口）", () => {
    const world = makeWorld("chunk-field");
    const chunk = generateChunk(world, 5, 5);
    let mismatches = 0;
    for (let z = 0; z < chunk.size; z += 1) {
      for (let x = 0; x < chunk.size; x += 1) {
        const index = z * chunk.size + x;
        if (chunk.pathMask[index] === 1) continue;
        const worldX = chunk.origin.x + x;
        const worldZ = chunk.origin.z + z;
        const insideScene = chunk.scenes.some(
          (scene) =>
            worldX >= scene.bounds.minX && worldX <= scene.bounds.maxX && worldZ >= scene.bounds.minZ && worldZ <= scene.bounds.maxZ,
        );
        if (insideScene) continue;
        const sample = sampleTile(world, worldX, worldZ);
        const def = chunk.palette[chunk.tiles[index]!]!;
        if (def.id !== sample.terrainId) mismatches += 1;
      }
    }
    expect(mismatches).toBe(0);
  });

  it("相邻 Chunk 边缘连续，不会出现非预期断裂", () => {
    const world = makeWorld("chunk-seam");
    const range = worldChunkRange(world);
    const solidOf = (chunk: ReturnType<typeof generateChunk>, x: number, z: number): boolean =>
      chunk.palette[chunk.tiles[z * chunk.size + x]!]!.kind === "solid";

    const pairs: { left: ReturnType<typeof generateChunk>; right: ReturnType<typeof generateChunk> }[] = [];
    for (let chunkZ = range.minChunkZ; chunkZ <= range.maxChunkZ; chunkZ += 4) {
      for (let chunkX = range.minChunkX; chunkX + 1 <= range.maxChunkX; chunkX += 5) {
        pairs.push({
          left: generateChunk(world, chunkX, chunkZ),
          right: generateChunk(world, chunkX + 1, chunkZ),
        });
      }
    }
    expect(pairs.length).toBeGreaterThan(5);

    let seamFlips = 0;
    let interiorFlips = 0;
    let samples = 0;
    for (const pair of pairs) {
      const size = pair.left.size;
      for (let z = 0; z < size; z += 1) {
        if (solidOf(pair.left, size - 1, z) !== solidOf(pair.right, 0, z)) seamFlips += 1;
        if (solidOf(pair.left, size - 3, z) !== solidOf(pair.left, size - 2, z)) interiorFlips += 1;
        samples += 1;
      }
    }
    const seamRate = seamFlips / samples;
    const interiorRate = interiorFlips / samples;
    // 若 chunk 各自独立随机生成，缝隙两侧没有相关性，翻转率会接近 0.5；
    // 连续场下缝隙与内部相邻列同量级。
    expect(seamRate).toBeLessThan(interiorRate * 2 + 0.08);
    expect(seamRate).toBeLessThan(0.35);
  });

  it("缝隙列上的地形与全局场逐格一致（断裂的结构性证明）", () => {
    const world = makeWorld("chunk-seam-exact");
    const range = worldChunkRange(world);
    for (let chunkX = range.minChunkX; chunkX < range.maxChunkX; chunkX += 3) {
      const left = generateChunk(world, chunkX, range.minChunkZ + 2);
      const right = generateChunk(world, chunkX + 1, range.minChunkZ + 2);
      for (let z = 0; z < left.size; z += 1) {
        const leftDef = left.palette[left.tiles[z * left.size + (left.size - 1)]!]!;
        const rightDef = right.palette[right.tiles[z * right.size + 0]!]!;
        const leftSample = sampleTile(world, left.origin.x + left.size - 1, left.origin.z + z);
        const rightSample = sampleTile(world, right.origin.x, right.origin.z + z);
        if (left.pathMask[z * left.size + (left.size - 1)] !== 1) expect(leftDef.id).toBe(leftSample.terrainId);
        if (right.pathMask[z * right.size + 0] !== 1) expect(rightDef.id).toBe(rightSample.terrainId);
      }
    }
  });

  it("Chunk 内部同时具备实体、开放空间与（存在时）洞穴特征", () => {
    const world = makeWorld("chunk-shape");
    let sawOpen = false;
    let sawSolid = false;
    for (const coordinate of COORDS) {
      const chunk = generateChunk(world, coordinate.chunkX, coordinate.chunkZ);
      if (chunk.stats.openTiles > 0) sawOpen = true;
      if (chunk.stats.solidTiles > 0) sawSolid = true;
      expect(chunk.stats.openRatio).toBeGreaterThan(0);
      expect(chunk.stats.openRatio).toBeLessThan(1);
    }
    expect(sawOpen && sawSolid).toBe(true);
  });

  it("越界 chunk 会明确报错，而不是静默产出坏数据", () => {
    const world = makeWorld("chunk-bounds");
    const range = worldChunkRange(world);
    expect(() => generateChunk(world, range.maxChunkX + 5, range.minChunkZ)).toThrowError(/超出世界范围/);
    expect(() => generateChunk(world, 0.5, 0)).toThrowError(/整数/);
  });

  it("同一区域内的连续 chunk 生态归属一致（内部不会出现生态跳动）", () => {
    const world = makeWorld("chunk-biome-stability");
    const region = world.regions.find((entry) => entry.role === "start")!;
    const chunkX = Math.floor(region.center.x / world.chunkSizeTiles);
    const chunkZ = Math.floor(region.center.z / world.chunkSizeTiles);
    const outer = generateChunk(world, chunkX, chunkZ);
    const inner = generateChunk(world, chunkX + 1, chunkZ);
    expect(inner.biomeId).toBe(outer.biomeId);
    expect(outer.blendBiomeIds.length).toBeLessThanOrEqual(1);
  });
});
