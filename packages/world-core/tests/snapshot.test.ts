import { describe, expect, it } from "vitest";
import {
  DEFAULT_MATERIAL_IDS,
  WorldGrid,
  WORLD_FORMAT_VERSION,
  createWorldSnapshot,
  restoreChunk,
  restoreWorldSnapshot,
  serializeChunk,
  validateWorld,
  worldChecksum,
  type SerializedChunk,
  type WorldSnapshot,
} from "../src/index";
import { fillCellRegion, worldSignature } from "./helpers";

const ROCK = DEFAULT_MATERIAL_IDS.rock;
const DIRT = DEFAULT_MATERIAL_IDS.dirt;
const WOOD = DEFAULT_MATERIAL_IDS.wood;
const EMPTY = DEFAULT_MATERIAL_IDS.empty;

/** 构造一个多区块、带伤害的世界，供序列化测试共用。 */
function buildWorld(): WorldGrid {
  const grid = new WorldGrid();
  fillCellRegion(grid, 0, 0, 20, 20, ROCK);
  fillCellRegion(grid, 60, 60, 70, 70, DIRT); // 跨 x=64 / z=64 边界
  fillCellRegion(grid, -5, -5, 5, 5, WOOD); // 负坐标区块
  grid.damageCell(10.5, 10.5, 120); // 岩石累积伤害
  grid.damageCircle(64.5, 64.5, 4, 500);
  grid.setMaterial(3.5, 3.5, EMPTY); // 挖掉一个洞
  return grid;
}

describe("单区块序列化", () => {
  it("序列化 → 恢复到另一个世界 → 数据逐格一致", () => {
    const source = buildWorld();
    const data = serializeChunk(source, 0, 0);
    expect(data.formatVersion).toBe(WORLD_FORMAT_VERSION);
    expect(data.size).toBe(64);
    expect(data.material.length).toBe(64 * 64);
    expect(data.damage.length).toBe(64 * 64);

    const target = new WorldGrid();
    const chunk = restoreChunk(target, data);
    expect(chunk.chunkX).toBe(0);
    expect(chunk.chunkZ).toBe(0);
    expect(Array.from(chunk.material)).toEqual(Array.from(source.getChunk(0, 0)!.material));
    expect(Array.from(chunk.damage)).toEqual(Array.from(source.getChunk(0, 0)!.damage));
    expect(chunk.revision).toBe(data.revision);
  });

  it("序列化结果是拷贝：之后继续改世界不会污染已导出的数据", () => {
    const grid = buildWorld();
    const data = serializeChunk(grid, 0, 0);
    const before = Array.from(data.material);
    grid.damageCircle(10.5, 10.5, 5, 5000);
    expect(Array.from(data.material)).toEqual(before);
  });

  it("版本 / 尺寸 / 长度不匹配时抛错", () => {
    const grid = buildWorld();
    const data = serializeChunk(grid, 0, 0);
    const target = new WorldGrid();

    expect(() => restoreChunk(target, { ...data, formatVersion: 999 })).toThrow(/版本/);
    expect(() => restoreChunk(target, { ...data, size: 32 })).toThrow(/尺寸/);
    expect(() => restoreChunk(target, { ...data, material: new Uint16Array(10) })).toThrow(/长度/);

    const smallChunks = new WorldGrid({ chunkSize: 32 });
    expect(() => restoreChunk(smallChunks, data)).toThrow(/尺寸/);
  });

  it("导出不存在的区块抛错（不静默返回空区块）", () => {
    const grid = new WorldGrid();
    expect(() => serializeChunk(grid, 7, 7)).toThrow(/不存在/);
  });
});

describe("世界快照", () => {
  it("快照 → 重建 → 校验和与逐格数据完全一致", () => {
    const source = buildWorld();
    const snapshot = createWorldSnapshot(source);
    const restored = restoreWorldSnapshot(snapshot);

    expect(snapshot.chunks.length).toBe(source.chunkCount);
    expect(restored.chunkCount).toBe(source.chunkCount);
    expect(worldChecksum(restored)).toBe(worldChecksum(source));
    expect(worldChecksum(restored)).toBe(snapshot.checksum);
    expect(worldSignature(restored)).toBe(worldSignature(source));
    // 采样点的查询结果也必须一致
    for (const point of [0.5, 3.5, 10.5, 20.5, 63.5, 64.5, 70.5, -5.5, -0.5]) {
      expect(restored.isSolid(point, point)).toBe(source.isSolid(point, point));
      expect(restored.getCell(point, point).material).toBe(source.getCell(point, point).material);
    }
    // 射线的结果同样一致
    const rayA = source.castTerrainRay({ x: 0.5, z: 0.5 }, { x: 1, z: 1 }, 200);
    const rayB = restored.castTerrainRay({ x: 0.5, z: 0.5 }, { x: 1, z: 1 }, 200);
    expect(JSON.stringify(rayB)).toBe(JSON.stringify(rayA));
  });

  it("快照里的区块按 layer / x / z 升序排列", () => {
    const snapshot = createWorldSnapshot(buildWorld());
    const keys = snapshot.chunks.map((chunk) => `${chunk.layer}:${chunk.chunkX}:${chunk.chunkZ}`);
    const sorted = [...keys].sort((a, b) => {
      const [la = 0, xa = 0, za = 0] = a.split(":").map(Number);
      const [lb = 0, xb = 0, zb = 0] = b.split(":").map(Number);
      if (la !== lb) return la - lb;
      if (xa !== xb) return xa - xb;
      return za - zb;
    });
    expect(keys).toEqual(sorted);
  });

  it("快照携带布局与修改计数，恢复后不丢失", () => {
    const source = buildWorld();
    const snapshot = createWorldSnapshot(source);
    expect(snapshot.layout).toEqual({ chunkSize: 64, cellSize: 1, layerCount: 1 });
    expect(snapshot.worldRevision).toBe(source.worldRevision);
    const restored = restoreWorldSnapshot(snapshot);
    expect(restored.worldRevision).toBe(source.worldRevision);
    expect(restored.layout).toEqual(source.layout);
  });

  it("恢复后的世界可以继续被破坏，且行为与源世界一致", () => {
    const source = buildWorld();
    const restored = restoreWorldSnapshot(createWorldSnapshot(source));

    const a = source.damageCircle(10.5, 10.5, 5, 800);
    const b = restored.damageCircle(10.5, 10.5, 5, 800);
    expect(b).toEqual(a);
    expect(worldSignature(restored)).toBe(worldSignature(source));
  });

  it("快照版本不匹配时拒绝恢复", () => {
    const snapshot: WorldSnapshot = { ...createWorldSnapshot(new WorldGrid()), formatVersion: 999 };
    expect(() => restoreWorldSnapshot(snapshot)).toThrow(/版本/);
  });

  it("空世界也能正确往返", () => {
    const empty = new WorldGrid();
    const snapshot = createWorldSnapshot(empty);
    expect(snapshot.chunks).toEqual([]);
    const restored = restoreWorldSnapshot(snapshot);
    expect(restored.chunkCount).toBe(0);
    expect(worldChecksum(restored)).toBe(worldChecksum(empty));
  });
});

describe("数据校验", () => {
  it("健康世界通过校验", () => {
    const report = validateWorld(buildWorld());
    expect(report.valid).toBe(true);
    expect(report.issues).toEqual([]);
    expect(report.chunksChecked).toBeGreaterThan(0);
    expect(report.cellsChecked).toBe(report.chunksChecked * 64 * 64);
  });

  it("能检出未注册物质", () => {
    const snapshot = createWorldSnapshot(buildWorld());
    const corrupted = corruptSnapshot(snapshot, (chunk, index) => {
      chunk.material[index] = 9999;
    });
    const report = validateWorld(restoreWorldSnapshot(corrupted, { verifyChecksum: false }));
    expect(report.valid).toBe(false);
    expect(report.issues.some((issue) => issue.code === "unknown-material")).toBe(true);
  });

  it("能检出空气格上的残留伤害", () => {
    const snapshot = createWorldSnapshot(buildWorld());
    const corrupted = corruptSnapshot(snapshot, (chunk, index) => {
      chunk.material[index] = EMPTY;
      chunk.damage[index] = 5;
    });
    const report = validateWorld(restoreWorldSnapshot(corrupted, { verifyChecksum: false }));
    expect(report.valid).toBe(false);
    expect(report.issues.some((issue) => issue.code === "damage-on-empty")).toBe(true);
  });

  it("能检出「伤害已超过耐久却没被摧毁」的不变量破坏", () => {
    const snapshot = createWorldSnapshot(buildWorld());
    const corrupted = corruptSnapshot(snapshot, (chunk, index) => {
      chunk.material[index] = ROCK; // 耐久 300
      chunk.damage[index] = 300; // 应该已经被摧毁
    });
    const report = validateWorld(restoreWorldSnapshot(corrupted, { verifyChecksum: false }));
    expect(report.valid).toBe(false);
    expect(report.issues.some((issue) => issue.code === "damage-exceeds-durability")).toBe(true);
  });
});

/** 篡改快照里的第一个区块，用于构造损坏存档。 */
function corruptSnapshot(
  snapshot: WorldSnapshot,
  mutate: (chunk: SerializedChunk, index: number) => void,
): WorldSnapshot {
  const chunks = snapshot.chunks.map((chunk, chunkIndex) => {
    if (chunkIndex !== 0) return chunk;
    const material = chunk.material.slice();
    const damage = chunk.damage.slice();
    mutate({ ...chunk, material, damage }, 0);
    return { ...chunk, material, damage };
  });
  return { ...snapshot, chunks };
}
