import { describe, expect, it } from "vitest";
import {
  DEFAULT_MATERIAL_IDS,
  MATERIAL_TABLE_VERSION,
  MaterialRegistry,
  WorldGrid,
  cellRangeForCircle,
  cellsToWorldUnits,
  checkMaterialTable,
  createMaterialTable,
  createWorldSnapshot,
  defineMaterial,
  explosionDamage,
  restoreWorldSnapshot,
  validateWorld,
  worldChecksum,
  worldUnitsToCells,
} from "../src/index";
import { fillCellRegion, fillWorldRect } from "./helpers";

const ROCK = DEFAULT_MATERIAL_IDS.rock;
const DIRT = DEFAULT_MATERIAL_IDS.dirt;
const WOOD = DEFAULT_MATERIAL_IDS.wood;

/**
 * 集成前契约测试：物质 Key/ID、事件分层、单位约定。
 * 这三件事一旦在适配层被「各写一套」，后面每个分支都会踩同一个坑。
 */

/** 同一批物质，但 ID 换了一套（模拟注册表重新编号后的新版本）。 */
function createRenumberedRegistry(): MaterialRegistry {
  return new MaterialRegistry([
    defineMaterial({ id: 0, key: "empty", name: "空气", solid: false }),
    defineMaterial({ id: 10, key: "rock", name: "岩石", durability: 300, resistance: 0.5 }),
    defineMaterial({ id: 20, key: "dirt", name: "泥土", durability: 80, resistance: 0 }),
    defineMaterial({ id: 30, key: "wood", name: "木头", durability: 160, resistance: 0.25 }),
  ]);
}

function buildSampleWorld(): WorldGrid {
  const grid = new WorldGrid();
  fillCellRegion(grid, 0, 0, 8, 8, ROCK);
  fillCellRegion(grid, 20, 20, 24, 24, DIRT);
  fillCellRegion(grid, -6, -6, -2, -2, WOOD);
  grid.damageCell(4.5, 4.5, 120);
  return grid;
}

describe("物质 Key / ID 契约", () => {
  it("id 与 key 可以双向解析，未知值返回 undefined", () => {
    const grid = new WorldGrid();
    const registry = grid.materials;

    expect(registry.keyOf(ROCK)).toBe("rock");
    expect(registry.requireKey(DIRT)).toBe("dirt");
    expect(registry.idOf("wood")).toBe(WOOD);
    expect(registry.keys()).toEqual(["empty", "rock", "dirt", "wood"]); // 按 id 升序
    expect(registry.keyOf(999)).toBeUndefined();
    expect(() => registry.requireKey(999)).toThrow();
  });

  it("物质表按 id 升序导出，并带格式版本", () => {
    const table = createMaterialTable(new WorldGrid().materials);
    expect(table.version).toBe(MATERIAL_TABLE_VERSION);
    expect(table.entries.map((entry) => entry.id)).toEqual([0, 1, 2, 3]);
    expect(table.entries.map((entry) => entry.key)).toEqual(["empty", "rock", "dirt", "wood"]);
  });

  it("同一注册表：物质表检查通过且重映射是恒等映射", () => {
    const registry = new WorldGrid().materials;
    const check = checkMaterialTable(createMaterialTable(registry), registry);
    expect(check.compatible).toBe(true);
    expect(check.identity).toBe(true);
    expect(check.missingKeys).toEqual([]);
    expect(check.conflicts).toEqual([]);
    expect(check.remap.get(ROCK)).toBe(ROCK);
  });

  it("注册表换编号后：检查能给出 by-key 重映射方案", () => {
    const source = new WorldGrid().materials;
    const target = createRenumberedRegistry();
    const check = checkMaterialTable(createMaterialTable(source), target);

    expect(check.compatible).toBe(true);
    expect(check.identity).toBe(false); // 编号变了
    expect(check.remap.get(ROCK)).toBe(10);
    expect(check.remap.get(DIRT)).toBe(20);
    expect(check.remap.get(WOOD)).toBe(30);
  });

  it("目标注册表缺 key 时检查会报缺失", () => {
    const source = new MaterialRegistry([
      defineMaterial({ id: 0, key: "empty", name: "空气", solid: false }),
      defineMaterial({ id: 1, key: "rock", name: "岩石" }),
      defineMaterial({ id: 2, key: "lava", name: "岩浆" }),
    ]);
    const check = checkMaterialTable(createMaterialTable(source), new WorldGrid().materials);
    expect(check.compatible).toBe(false);
    expect(check.missingKeys).toEqual(["lava"]);
  });
});

describe("版本化存档：按 key 重映射", () => {
  it("换一套 ID 的注册表也能正确加载旧存档（按 key 对齐，而不是按 id）", () => {
    const source = buildSampleWorld();
    const snapshot = createWorldSnapshot(source);
    const target = createRenumberedRegistry();

    const restored = restoreWorldSnapshot(snapshot, {
      materials: target,
      materialMapping: "by-key",
    });

    // 逐格比较 key 与伤害，而不是比较 id
    for (const [x, z] of [
      [1.5, 1.5],
      [4.5, 4.5],
      [21.5, 21.5],
      [-3.5, -3.5],
    ] as const) {
      const a = source.getCell(x, z);
      const b = restored.getCell(x, z);
      expect(target.keyOf(b.material)).toBe(source.materials.keyOf(a.material));
      expect(b.damage).toBe(a.damage);
      expect(b.status).toBe(a.status);
    }
    expect(validateWorld(restored).valid).toBe(true);
    // id 变了，校验和必然不同——说明校验和是按 id 算的，跨版本比较请比 key
    expect(worldChecksum(restored)).not.toBe(snapshot.checksum);
  });

  it("默认 verify 模式拒绝编号不一致的存档，并提示用 by-key", () => {
    const snapshot = createWorldSnapshot(buildSampleWorld());
    expect(() => restoreWorldSnapshot(snapshot, { materials: createRenumberedRegistry() })).toThrow(/by-key/);
  });

  it("by-key 模式下快照里出现表外的物质 ID 会报错", () => {
    const snapshot = createWorldSnapshot(buildSampleWorld());
    const corrupted = {
      ...snapshot,
      chunks: snapshot.chunks.map((chunk, index) => {
        if (index !== 0) return chunk;
        const material = chunk.material.slice();
        material[0] = 999;
        return { ...chunk, material };
      }),
    };
    expect(() =>
      restoreWorldSnapshot(corrupted, { materials: createRenumberedRegistry(), materialMapping: "by-key" }),
    ).toThrow(/无法重映射/);
  });

  it("存档使用目标注册表缺失的 key 时直接拒绝", () => {
    const source = new MaterialRegistry([
      defineMaterial({ id: 0, key: "empty", name: "空气", solid: false }),
      defineMaterial({ id: 1, key: "rock", name: "岩石" }),
      defineMaterial({ id: 2, key: "lava", name: "岩浆", durability: 50 }),
    ]);
    const grid = new WorldGrid({ materials: source });
    grid.setMaterial(0.5, 0.5, 2);
    const snapshot = createWorldSnapshot(grid);

    expect(() => restoreWorldSnapshot(snapshot)).toThrow(/缺少存档用到的物质 key/);
  });

  it("快照自带物质表，是自描述的", () => {
    const snapshot = createWorldSnapshot(buildSampleWorld());
    expect(snapshot.materialTable.version).toBe(MATERIAL_TABLE_VERSION);
    expect(snapshot.materialTable.entries).toEqual([
      { id: 0, key: "empty" },
      { id: ROCK, key: "rock" },
      { id: DIRT, key: "dirt" },
      { id: WOOD, key: "wood" },
    ]);
  });
});

describe("权威状态 与 可丢弃事件 的边界", () => {
  it("事件队列溢出时，权威变更汇总仍然完整", () => {
    // 队列刻意设成 8 条，一次爆炸就必然溢出
    const grid = new WorldGrid({ maxQueuedEvents: 8 });
    grid.ensureChunk(0, 0, 0, DIRT);
    grid.drainEvents();
    grid.takeChangedChunks();

    const before = countEmptyCells(grid);
    const result = grid.damageCircle(10.5, 10.5, 5, 2000);

    // 1) 逐格事件被丢了一部分
    expect(grid.droppedEventCount).toBeGreaterThan(0);
    // 2) 但权威汇总一格不少
    const changes = grid.takeChangedChunks();
    const removedFromChanges = changes.reduce((sum, info) => sum + info.cellsRemoved, 0);
    expect(removedFromChanges).toBe(result.cellsRemoved);
    // 3) 与世界实际数据变化一致
    expect(countEmptyCells(grid) - before).toBe(result.cellsRemoved);
    // 4) 被摧毁物质的统计也一致
    const removedDirt = changes.reduce((sum, info) => sum + (info.removedByMaterial[DIRT] ?? 0), 0);
    expect(removedDirt).toBe(result.cellsRemoved);
    // 5) 脏区块通知同样完整（表现层不会漏重建）
    expect(grid.drainDirtyChunks()).toEqual([{ layer: 0, x: 0, z: 0 }]);
  });

  it("takeChangedChunks 会清空，且按坐标排序", () => {
    const grid = new WorldGrid();
    grid.setMaterial(0.5, 0.5, ROCK); // 区块 (0,0)
    grid.setMaterial(-0.5, 0.5, ROCK); // 区块 (-1,0)
    const changes = grid.takeChangedChunks();
    expect(changes.map((info) => [info.x, info.z])).toEqual([
      [-1, 0],
      [0, 0],
    ]);
    expect(changes[1]?.cellsPlaced).toBe(1);
    expect(changes[1]?.revision).toBeGreaterThanOrEqual(2); // 创建 + 放置
    expect(grid.takeChangedChunks()).toEqual([]);
  });

  it("事件顺序与内容仍然可用（只是不能作为逻辑依据）", () => {
    const grid = new WorldGrid({ maxQueuedEvents: 4 });
    grid.ensureChunk(0, 0, 0, DIRT);
    grid.drainEvents();
    grid.takeChangedChunks();

    grid.damageCell(0.5, 0.5, 100);
    const events = grid.drainEvents();
    expect(events).toHaveLength(1);
    expect(events[0]?.kind).toBe("cell-removed");
    expect(grid.droppedEventCount).toBe(0);
  });
});

describe("单位约定（世界单位 / 单元 / 破坏力）", () => {
  it("世界长度 ↔ 单元数只经过 layout.cellSize 换算", () => {
    expect(worldUnitsToCells(2, 1)).toBe(2);
    expect(worldUnitsToCells(2, 0.5)).toBe(4);
    expect(worldUnitsToCells(2.1, 1)).toBe(3); // 向上取整，保证覆盖完整
    expect(cellsToWorldUnits(4, 0.5)).toBe(2);
    expect(() => worldUnitsToCells(-1)).toThrow(RangeError);
    expect(() => cellsToWorldUnits(1, 0)).toThrow(RangeError);
  });

  it("圆形包围盒随 cellSize 变化，但覆盖的世界范围不变", () => {
    const coarse = cellRangeForCircle(1, 1, 0.5, 2);
    expect(coarse).toEqual({ minCellX: 0, maxCellX: 0, minCellZ: 0, maxCellZ: 0 });

    const fine = cellRangeForCircle(1, 1, 0.5, 0.5);
    expect(fine).toEqual({ minCellX: 1, maxCellX: 3, minCellZ: 1, maxCellZ: 3 });
    // 两个包围盒覆盖的世界区间都是 [0.5, 1.5] 附近
    expect(coarse.minCellX * 2).toBe(0);
    expect(fine.minCellX * 0.5).toBe(0.5);
  });

  it("爆炸半径是世界单位：同一世界半径在不同 cellSize 下破坏同样的世界区域", () => {
    // 两个世界用**同一个世界半径 2**，只是网格密度不同
    const coarse = new WorldGrid({ cellSize: 1 }); // 单元半径 = 2 格
    fillWorldRect(coarse, -6, -6, 6, 6, DIRT);
    const coarseResult = coarse.damageCircle(0.5, 0.5, 2, 400);

    const fine = new WorldGrid({ cellSize: 0.5 }); // 单元半径 = 4 格
    fillWorldRect(fine, -6, -6, 6, 6, DIRT);
    const fineResult = fine.damageCircle(0.75, 0.75, 2, 400);

    // 同一世界面积 → 格数按面积比 (1 / 0.5)² = 4 倍增长
    expect(coarseResult.cellsScanned).toBe(13); // 半径 2 格覆盖 13 个单元中心
    expect(fineResult.cellsScanned).toBe(49); // 半径 4 格覆盖 49 个
    // 破坏的物理结果一致，差别只来自栅格量化（9 × 4 = 36 vs 37）
    expect(coarseResult.cellsRemoved).toBe(9);
    expect(fineResult.cellsRemoved).toBe(37);
  });

  it("explosionDamage 与真实爆炸写入的伤害一致（估算不会分叉）", () => {
    const grid = new WorldGrid();
    grid.setMaterial(0.5, 0.5, ROCK); // 单元中心 (0.5, 0.5)
    // 爆炸中心正好在该单元中心 → 距离 0 → 只有抗性起作用
    const expected = explosionDamage(0, 4, 100, grid.materials.resistanceOf(ROCK));
    const result = grid.damageCell(0.5, 0.5, 100); // damageCell 等价于距离 0
    expect(expected).toBe(result.appliedDamage);

    const grid2 = new WorldGrid();
    fillCellRegion(grid2, -6, -6, 6, 6, ROCK);
    grid2.damageCircle(0.5, 0.5, 4, 100);
    expect(grid2.getCell(0.5, 0.5).damage).toBe(expected);
  });

  it("explode(spec) 与 damageCircle 位置参数版完全等价（防参数写反）", () => {
    const build = (): WorldGrid => {
      const grid = new WorldGrid();
      fillCellRegion(grid, -8, -8, 8, 8, ROCK);
      return grid;
    };
    const positional = build().damageCircle(0.5, 0.5, 5, 900);
    const named = build().explode({ x: 0.5, z: 0.5, radius: 5, power: 900 });
    expect(named).toEqual(positional);
  });
});

/** 统计世界里「已加载区域内」的空气格数量，用于核对权威变化量。 */
function countEmptyCells(grid: WorldGrid): number {
  let empty = 0;
  grid.forEachChunk((chunk) => {
    for (let index = 0; index < chunk.cellCount; index += 1) {
      if (chunk.material[index] === 0) empty += 1;
    }
  });
  return empty;
}
