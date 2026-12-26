import { describe, expect, it } from "vitest";
import {
  DEFAULT_MATERIAL_IDS,
  WorldGrid,
  type CellDamagedEvent,
  type CellPlacedEvent,
  type ChunkCreatedEvent,
  type WorldEvent,
} from "../src/index";

const ROCK = DEFAULT_MATERIAL_IDS.rock;
const DIRT = DEFAULT_MATERIAL_IDS.dirt;
const EMPTY = DEFAULT_MATERIAL_IDS.empty;

describe("按需生成与只读查询", () => {
  it("未生成的区块按空气处理：不阻挡、不可破坏、不产生副作用", () => {
    const grid = new WorldGrid();
    expect(grid.chunkCount).toBe(0);
    expect(grid.isSolid(0.5, 0.5)).toBe(false);
    expect(grid.getMaterialAt(1000.5, -1000.5)).toBe(EMPTY);

    const sample = grid.getCell(0.5, 0.5);
    expect(sample.exists).toBe(false);
    expect(sample.material).toBe(EMPTY);
    expect(sample.solid).toBe(false);

    // 查询不应该因为读空气就创建区块
    expect(grid.chunkCount).toBe(0);
    expect(grid.pendingEventCount).toBe(0);
  });

  it("ensureChunk 创建区块并标记 dirty", () => {
    const grid = new WorldGrid();
    const chunk = grid.ensureChunk(0, 0);
    expect(grid.chunkCount).toBe(1);
    expect(chunk.size).toBe(64);
    expect(chunk.material.length).toBe(64 * 64);
    expect(chunk.damage.length).toBe(64 * 64);
    expect(grid.isDirty(0, 0)).toBe(true);
    // 再取一次不会重复创建
    expect(grid.ensureChunk(0, 0)).toBe(chunk);
    expect(grid.chunkCount).toBe(1);
  });

  it("区块按三种尺寸各自独立：64 与 -1 是两个不同区块", () => {
    const grid = new WorldGrid();
    grid.setMaterial(0.5, 0.5, ROCK); // 区块 (0,0) 局部 (0,0)
    grid.setMaterial(-0.5, -0.5, DIRT); // 区块 (-1,-1) 局部 (63,63)
    expect(grid.chunkCount).toBe(2);
    expect(grid.getChunk(0, 0)?.getMaterial(0, 0)).toBe(ROCK);
    expect(grid.getChunk(-1, -1)?.getMaterial(63, 63)).toBe(DIRT);
    expect(grid.getChunk(-1, 63)).toBeUndefined();
  });

  it("setMaterial 写入后 isSolid 立刻为真；写空气立刻为假", () => {
    const grid = new WorldGrid();
    grid.setMaterial(10.5, 10.5, ROCK);
    expect(grid.isSolid(10.1, 10.1)).toBe(true);
    expect(grid.isSolid(10.9, 10.9)).toBe(true);
    // 相邻单元仍是空气
    expect(grid.isSolid(11.5, 10.5)).toBe(false);

    grid.setMaterial(10.5, 10.5, EMPTY);
    expect(grid.isSolid(10.5, 10.5)).toBe(false);
  });

  it("未注册的物质 ID 直接抛错（写入路径不允许脏数据）", () => {
    const grid = new WorldGrid();
    expect(() => grid.setMaterial(0.5, 0.5, 999)).toThrow(RangeError);
    expect(() => grid.ensureChunk(0, 0, 0, 999)).toThrow(RangeError);
  });

  it("removeChunk 移除区块并清理脏标记", () => {
    const grid = new WorldGrid();
    grid.setMaterial(0.5, 0.5, ROCK);
    expect(grid.removeChunk(0, 0)).toBe(true);
    expect(grid.getChunk(0, 0)).toBeUndefined();
    expect(grid.dirtyChunkCount).toBe(0);
    expect(grid.removeChunk(0, 0)).toBe(false);
  });
});

describe("脏区块", () => {
  it("修改会标记 dirty，drain 之后清空且按坐标排序", () => {
    const grid = new WorldGrid();
    grid.setMaterial(0.5, 0.5, ROCK); // (0,0)
    grid.setMaterial(64.5, 0.5, ROCK); // (1,0)
    grid.setMaterial(-0.5, 0.5, ROCK); // (-1,0)
    grid.drainDirtyChunks(); // 清掉创建时的脏标记

    grid.damageCell(0.5, 0.5, 10);
    grid.damageCell(64.5, 0.5, 10);
    expect(grid.dirtyChunkCount).toBe(2);
    expect(grid.drainDirtyChunks()).toEqual([
      { layer: 0, x: 0, z: 0 },
      { layer: 0, x: 1, z: 0 },
    ]);
    expect(grid.dirtyChunkCount).toBe(0);
    expect(grid.isDirty(0, 0)).toBe(false);
    expect(grid.drainDirtyChunks()).toEqual([]);
  });

  it("重复写入相同物质不产生事件、不增加 revision", () => {
    const grid = new WorldGrid();
    grid.setMaterial(0.5, 0.5, ROCK);
    const revisionBefore = grid.worldRevision;
    const chunkRevisionBefore = grid.getChunk(0, 0)?.revision;
    grid.drainEvents();
    grid.drainDirtyChunks();

    grid.setMaterial(0.5, 0.5, ROCK);
    expect(grid.worldRevision).toBe(revisionBefore);
    expect(grid.getChunk(0, 0)?.revision).toBe(chunkRevisionBefore);
    expect(grid.drainEvents()).toEqual([]);
    expect(grid.drainDirtyChunks()).toEqual([]);
  });

  it("给已有单元换物质会清掉旧伤害（裂纹不继承）", () => {
    const grid = new WorldGrid();
    grid.setMaterial(0.5, 0.5, DIRT);
    grid.damageCell(0.5, 0.5, 50);
    expect(grid.getCell(0.5, 0.5).damage).toBe(50);
    grid.setMaterial(0.5, 0.5, ROCK);
    const sample = grid.getCell(0.5, 0.5);
    expect(sample.material).toBe(ROCK);
    expect(sample.damage).toBe(0);
    expect(sample.remaining).toBe(sample.durability);
  });
});

describe("世界修改事件", () => {
  it("创建区块与放置单元各自产生事件，顺序为产生顺序", () => {
    const grid = new WorldGrid();
    grid.setMaterial(0.5, 0.5, ROCK);
    const events = grid.drainEvents();
    expect(events).toHaveLength(2);

    const created = events[0] as ChunkCreatedEvent;
    expect(created.kind).toBe("chunk-created");
    expect(created).toMatchObject({ layer: 0, chunkX: 0, chunkZ: 0 });

    const placed = events[1] as CellPlacedEvent;
    expect(placed.kind).toBe("cell-placed");
    expect(placed.material).toBe(ROCK);
    expect(placed.previous).toBe(EMPTY);
    expect(placed.cause).toBe("edit");
    // 事件坐标是单元中心
    expect(placed.worldX).toBeCloseTo(0.5, 10);
    expect(placed.worldZ).toBeCloseTo(0.5, 10);
    expect(grid.drainEvents()).toEqual([]);
  });

  it("破坏先发 cell-damaged，摧毁时发 cell-removed", () => {
    const grid = new WorldGrid();
    grid.setMaterial(0.5, 0.5, DIRT);
    grid.drainEvents();

    // 泥土耐久 80，抗性 0：先打 50 剩 30
    grid.damageCell(0.5, 0.5, 50);
    const damagedEvents = grid.drainEvents();
    expect(damagedEvents).toHaveLength(1);
    const damaged = damagedEvents[0] as CellDamagedEvent;
    expect(damaged.kind).toBe("cell-damaged");
    expect(damaged.appliedDamage).toBe(50);
    expect(damaged.damage).toBe(50);
    expect(damaged.remaining).toBe(30);
    expect(damaged.cause).toBe("damage");

    grid.damageCell(0.5, 0.5, 30);
    const removedEvents = grid.drainEvents();
    expect(removedEvents).toHaveLength(1);
    expect(removedEvents[0]?.kind).toBe("cell-removed");
    expect((removedEvents[0] as { material: number }).material).toBe(DIRT);
  });

  it("事件队列溢出时丢弃最新事件并计数（丢弃行为可预期）", () => {
    const grid = new WorldGrid({ maxQueuedEvents: 3 });
    // 第 1 条是 chunk-created，后面每条 setMaterial 各一条
    for (let index = 0; index < 6; index += 1) {
      grid.setMaterial(index + 0.5, 0.5, ROCK);
    }
    expect(grid.pendingEventCount).toBe(3);
    expect(grid.droppedEventCount).toBe(4); // 7 条事件 - 3 条容量
    const events: WorldEvent[] = grid.drainEvents();
    expect(events).toHaveLength(3);
    expect(events[0]?.kind).toBe("chunk-created");
  });
});
