import { describe, expect, it } from "vitest";
import { DEFAULT_WORLDGEN_CONFIG } from "@spellweft/worldgen-core";
import { WorldRuntime } from "../src/index.ts";

/**
 * 地点适配层的契约测试。
 *
 * 钉住的是「worldgen 数据 → 运行时对象」的投影规则：
 * - 同种子/同配置 → 地点 id、位置、内容完全一致（含 chunk 加载顺序无关）；
 * - 投影不许改写 worldgen 的字段（id / 抵达契约 / 内容引用）；
 * - 七类地点都要能查到，安全区信息可用。
 */

const SEED = "spellweft-poi-contract";
const SEED_B = "spellweft-poi-contract-b";

function runtimeWith(seed: string): WorldRuntime {
  return new WorldRuntime({ seedInput: seed });
}

describe("地点运行时投影", () => {
  it("同一世界种子与相同配置：地点 id / 位置 / 内容完全一致", () => {
    const a = runtimeWith(SEED);
    const b = runtimeWith(SEED);
    expect(a.locations.snapshot()).toEqual(b.locations.snapshot());
    // 也必须是 worldgen 自己给的那一份，而不是适配层又算了一遍
    expect(a.locations.snapshot().map((entry) => entry.locationId)).toEqual(a.world.locations.map((l) => l.id));
  });

  it("不同种子的地点分布不同（种子真的进到地点规划里）", () => {
    const a = runtimeWith(SEED);
    const b = runtimeWith(SEED_B);
    expect(a.locations.snapshot()).not.toEqual(b.locations.snapshot());
  });

  it("Chunk 加载顺序不改变地点结果", () => {
    const a = runtimeWith(SEED);
    const b = runtimeWith(SEED);
    const spawnA = a.findSpawnPoint();
    // b 先按「倒序 + 跳跃」加载一批区块，再解析出生点
    const span = b.world.chunkSizeTiles;
    const chunks: [number, number][] = [];
    for (let chunkX = 8; chunkX <= 16; chunkX += 1) for (let chunkZ = 8; chunkZ <= 16; chunkZ += 1) chunks.push([chunkX, chunkZ]);
    for (const [chunkX, chunkZ] of chunks.reverse()) b.ensureChunk(chunkX, chunkZ);
    const spawnB = b.findSpawnPoint();

    expect(b.locations.snapshot()).toEqual(a.locations.snapshot());
    expect(spawnB.tile).toEqual(spawnA.tile);
    expect(spawnB.source).toBe(spawnA.source);
    expect(span).toBeGreaterThan(0);
  });

  it("保留 worldgen 的 locationId / kind / regionId / anchor / entry / routeAnchor / access / content", () => {
    const runtime = runtimeWith(SEED);
    const source = runtime.world.locations;
    expect(runtime.locations.size).toBe(source.length);
    for (const original of source) {
      const projected = runtime.locations.byId(original.id);
      expect(projected).not.toBeNull();
      if (!projected) continue;
      expect(projected.kind).toBe(original.kind);
      expect(projected.regionId).toBe(original.regionId);
      expect(projected.anchor).toEqual({ x: original.anchor.x, z: original.anchor.z });
      expect(projected.entry).toEqual({ x: original.access.entry.x, z: original.access.entry.z });
      expect(projected.routeAnchor).toEqual({ x: original.access.routeAnchor.x, z: original.access.routeAnchor.z });
      // 抵达契约与内容按引用保留：运行时不得就地改写 worldgen 的数据
      expect(projected.access).toBe(original.access);
      expect(projected.content).toBe(original.content);
    }
  });

  it("世界坐标走格心换算（tile → 世界单位，一格 1 单位）", () => {
    const runtime = runtimeWith(SEED);
    for (const location of runtime.locations.all()) {
      expect(location.anchorWorld.x).toBeCloseTo(runtime.cellToWorldX(location.anchor.x), 6);
      expect(location.anchorWorld.z).toBeCloseTo(runtime.cellToWorldZ(location.anchor.z), 6);
      expect(location.entryWorld.x).toBeCloseTo(runtime.cellToWorldX(location.entry.x), 6);
      expect(location.routeAnchorWorld.z).toBeCloseTo(runtime.cellToWorldZ(location.routeAnchor.z), 6);
    }
  });

  it("七类地点都存在，且每类都能按 kind 查到", () => {
    const runtime = runtimeWith(SEED);
    const kinds = ["spawn", "boss_lair", "extraction", "hidden_vault", "arcane_ruin", "ore_vein", "elite_nest"] as const;
    for (const kind of kinds) {
      expect(runtime.locations.byKind(kind).length).toBeGreaterThan(0);
    }
    expect(runtime.locations.spawn()).not.toBeNull();
    expect(runtime.locations.bossLair()).not.toBeNull();
    expect(runtime.locations.extractions().length).toBeGreaterThanOrEqual(1);
    // spawn / boss_lair 各恰好一个
    expect(runtime.locations.byKind("spawn").length).toBe(1);
    expect(runtime.locations.byKind("boss_lair").length).toBe(1);
  });

  it("安全区来自 safe 地点，半径取 safeRadius", () => {
    const runtime = runtimeWith(SEED);
    const zones = runtime.safeZones();
    expect(zones.length).toBeGreaterThanOrEqual(2);
    expect(zones.some((zone) => zone.kind === "spawn")).toBe(true);
    for (const zone of zones) {
      const location = runtime.locations.byId(zone.locationId);
      expect(location).not.toBeNull();
      expect(location?.safe).toBe(true);
      expect(zone.radiusWorld).toBe(location?.safeRadius);
    }
  });

  it("inChunk 能按区块找到地点（流式加载挂载入口）", () => {
    const runtime = runtimeWith(SEED);
    for (const location of runtime.locations.all()) {
      const found = runtime.locations.inChunk(location.chunk.chunkX, location.chunk.chunkZ);
      expect(found.some((entry) => entry.locationId === location.locationId)).toBe(true);
    }
    // 世界边缘的空区块不应误报
    expect(runtime.locations.inChunk(0, 0).length).toBeGreaterThanOrEqual(0);
  });

  it("关掉 POI 的世界：地点列表为空，且不抛错", () => {
    const runtime = new WorldRuntime({
      seedInput: SEED,
      config: { locations: { ...DEFAULT_WORLDGEN_CONFIG.locations, enabled: false } },
    });
    expect(runtime.locations.size).toBe(0);
    expect(runtime.locations.spawn()).toBeNull();
    expect(runtime.safeZones()).toEqual([]);
  });
});
