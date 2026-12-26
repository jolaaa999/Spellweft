/**
 * World Micro 0.2 核心测试：坐标、局部破坏、微单元碰撞、跨区块、存档往返。
 *
 * 只测「规则能不能立住」，不追求覆盖率数字：
 * 每条用例对应一个会真实出问题的场景（整格消失、碰撞不同步、跨块错位、存档丢数据）。
 */
import { describe, expect, it } from "vitest";
import {
  DEFAULT_MATERIAL_IDS,
  WorldGrid,
  castTerrainRay,
  createMicroLayout,
  createWorldSnapshot,
  isSolidAt,
  microToCell,
  queryTerrainCircle,
  restoreWorldSnapshot,
  worldToMicro,
  type CellSample,
} from "../src/index";
import { fillCellRegion } from "./helpers";

const ROCK = DEFAULT_MATERIAL_IDS.rock;
const DIRT = DEFAULT_MATERIAL_IDS.dirt;

/** 微单元世界坐标（块内任意微单元中心） */
function microCenter(index: number): number {
  return (index + 0.5) * 0.25;
}

/** 遍历所有细化块，验证「粗粒度摘要是微单元平面的忠实摘要」。 */
function assertSummaryConsistent(grid: WorldGrid): void {
  const layout = grid.micro.layout;
  let cells = 0;
  grid.micro.forEachBlock((block) => {
    for (let localZ = 0; localZ < layout.blockCells; localZ += 1) {
      for (let localX = 0; localX < layout.blockCells; localX += 1) {
        const cellX = block.mx * layout.blockCells + localX;
        const cellZ = block.mz * layout.blockCells + localZ;
        const summary = grid.micro.cellSummary(block, localX, localZ);
        const sample: CellSample = grid.getCellAtCell(cellX, cellZ);
        const summarySolid = summary.solidCount > 0;
        expect(sample.solid, `大格 (${cellX},${cellZ}) 的实心摘要与微单元不一致`).toBe(summarySolid);
        if (summarySolid) expect(sample.material).toBe(summary.material);
        else expect(sample.material).toBe(0);
        cells += 1;
      }
    }
  });
  expect(cells).toBeGreaterThan(0);
}

describe("World Micro 坐标契约", () => {
  it("4×4 微单元 / 16 大格一块，坐标换算在负数与边界上对称", () => {
    const layout = createMicroLayout(1);
    expect(layout.microPerCell).toBe(4);
    expect(layout.blockCells).toBe(16);
    expect(layout.microSize).toBeCloseTo(0.25, 12);
    expect(layout.blockDim).toBe(64);

    // 正负对称：world 0.25 与 -0.25 分别落在相邻微单元
    expect(worldToMicro(0.25, layout)).toBe(1);
    expect(worldToMicro(-0.25, layout)).toBe(-1);
    expect(microToCell(1, layout)).toBe(0);
    expect(microToCell(-1, layout)).toBe(-1);
    // 微单元 → 大格 与 世界坐标 → 大格 必须一致（不能差一格）
    for (const value of [-3.26, -1, -0.001, 0, 0.249, 0.25, 3.999, 4]) {
      expect(microToCell(worldToMicro(value, layout), layout)).toBe(Math.floor(value));
    }
  });

  it("非默认 cellSize / 分辨率也被支持", () => {
    const layout = createMicroLayout(0.5, { microPerCell: 2, blockCells: 8 });
    expect(layout.microSize).toBeCloseTo(0.25, 12);
    expect(layout.blockDim).toBe(16);
    expect(worldToMicro(0.5, layout)).toBe(2);
  });
});

describe("微单元局部破坏", () => {
  it("一次爆炸只啃掉局部：整格不会被整体删除，摘要同步更新", () => {
    const grid = new WorldGrid();
    fillCellRegion(grid, 10, 10, 10, 10, ROCK); // 只有一个大格

    const before = grid.getCellAtCell(10, 10);
    expect(before.solid).toBe(true);

    // 爆心打在格子边缘：只有一部分微单元会被移除
    const result = grid.damageMicroCircle(10.06, 10.06, 0.5, 480);
    expect(result.microCellsRemoved).toBeGreaterThan(0);
    expect(result.cellsCleared).toBe(0);
    // 整格摘要仍然实心（还有微单元活着）
    expect(grid.getCellAtCell(10, 10).solid).toBe(true);
    // 被炸掉的微单元位置确实空了
    expect(isSolidAt(grid, 10.125, 10.125)).toBe(false);
    // 远处的微单元还在
    expect(isSolidAt(grid, 10.875, 10.875)).toBe(true);
    assertSummaryConsistent(grid);
  });

  it("微单元全部移除后整格才变空；cellsCleared 只在那时计 1", () => {
    const grid = new WorldGrid();
    fillCellRegion(grid, 10, 10, 10, 10, ROCK);

    const result = grid.damageMicroCircle(10.5, 10.5, 1, 100000);
    expect(result.cellsCleared).toBe(1);
    const after = grid.getCellAtCell(10, 10);
    expect(after.solid).toBe(false);
    expect(after.material).toBe(0);
    expect(isSolidAt(grid, 10.5, 10.5)).toBe(false);
    assertSummaryConsistent(grid);
  });

  it("爆炸坑洞按圆形衰减：中心移除、边缘只受损，不是整圆删除", () => {
    const grid = new WorldGrid();
    fillCellRegion(grid, 8, 8, 16, 16, ROCK);

    const result = grid.damageMicroCircle(12.5, 12.5, 2.4, 480);
    expect(result.microCellsInRange).toBeGreaterThan(0);
    expect(result.microCellsRemoved).toBeGreaterThan(0);
    // 关键：边缘一层仍然存在（只累积伤害），否则就是「整圆删除」
    expect(result.microCellsDamaged).toBeGreaterThan(0);
    expect(result.microCellsRemoved).toBeLessThan(result.microCellsInRange);

    // 移除的微单元必须都在半径内（形状与半径对应，不是包围盒）
    const removedCenter = microCenter(worldToMicro(12.5, grid.micro.layout));
    void removedCenter;
    for (let dz = -10; dz <= 10; dz += 1) {
      for (let dx = -10; dx <= 10; dx += 1) {
        const x = 12.5 + dx * 0.25;
        const z = 12.5 + dz * 0.25;
        if (isSolidAt(grid, x, z)) continue;
        expect(Math.hypot(x - 12.5, z - 12.5)).toBeLessThanOrEqual(2.4 + 1e-9);
      }
    }
    assertSummaryConsistent(grid);
  });

  it("不同材质：同样的爆炸，泥土被移除的微单元多于岩石", () => {
    // 必须用多格区域：只有一格时半径内的 16 个微单元会被双方全部移除，比不出差异
    const rockGrid = new WorldGrid();
    fillCellRegion(rockGrid, 10, 10, 13, 13, ROCK);
    const dirtGrid = new WorldGrid();
    fillCellRegion(dirtGrid, 10, 10, 13, 13, DIRT);

    const rock = rockGrid.damageMicroCircle(11.5, 11.5, 2.4, 480);
    const dirt = dirtGrid.damageMicroCircle(11.5, 11.5, 2.4, 480);
    expect(rock.microCellsRemoved).toBeGreaterThan(0);
    // 岩石微单元耐久 105、泥土 28：同样破坏力下泥土的坑必须更大
    expect(dirt.microCellsRemoved).toBeGreaterThan(rock.microCellsRemoved);
  });

  it("直击只削一个微单元，连续直击才能挖穿；不会误删整格", () => {
    const grid = new WorldGrid();
    fillCellRegion(grid, 10, 10, 10, 10, ROCK);
    expect(grid.isMicroRefinedAtCell(10, 10)).toBe(false);

    const first = grid.damageMicroCell(10.125, 10.125, 400);
    expect(first.reason).toBe("destroyed");
    expect(first.microX).toBe(40);
    expect(first.microZ).toBe(40);
    expect(grid.getCellAtCell(10, 10).solid).toBe(true);

    // 同一微单元重复攻击：已经空了，不再产生变化
    const second = grid.damageMicroCell(10.125, 10.125, 400);
    expect(second.reason).toBe("empty-cell");
    expect(second.changed).toBe(false);
  });

  it("空气上的爆炸不分配微块平面（16 KiB 不白花）", () => {
    const grid = new WorldGrid();
    grid.ensureChunk(0, 0);
    const result = grid.damageMicroCircle(8.5, 8.5, 2, 1000);
    expect(result.blocksRefined).toBe(0);
    expect(result.microCellsRemoved).toBe(0);
    expect(grid.micro.blockCount).toBe(0);
  });

  it("未加载区域：不造地形，结果标记 incomplete", () => {
    const grid = new WorldGrid();
    const result = grid.damageMicroCircle(1000.5, 1000.5, 2, 1000);
    expect(result.incomplete).toBe(true);
    expect(result.blocksUnloaded).toBeGreaterThan(0);
    expect(grid.chunkCount).toBe(0);
    expect(grid.micro.blockCount).toBe(0);
  });

  it("写入事件带微单元地址，且世界坐标就是微单元中心", () => {
    const grid = new WorldGrid();
    fillCellRegion(grid, 10, 10, 10, 10, ROCK);
    grid.drainEvents();
    grid.damageMicroCircle(10.5, 10.5, 0.5, 1000);
    const events = grid.drainEvents().filter((event) => event.kind === "cell-removed" || event.kind === "cell-damaged");
    expect(events.length).toBeGreaterThan(0);
    const microEvent = events.find((event) => event.microX !== undefined)!;
    expect(microEvent).toBeDefined();
    expect(microEvent.worldX).toBeCloseTo(microCenter(microEvent.microX!), 12);
    expect(microEvent.worldZ).toBeCloseTo(microCenter(microEvent.microZ!), 12);
  });
});

describe("微单元碰撞与射线", () => {
  it("完整岩壁仍然阻挡；炸出缺口后玩家足迹可以通过", () => {
    const grid = new WorldGrid();
    fillCellRegion(grid, 10, 8, 11, 14, ROCK); // 两格厚的墙：内格打穿、外格只被削掉内侧

    expect(queryTerrainCircle(grid, 10.5, 10.5, 0.3).blocked).toBe(true);
    expect(grid.castTerrainRay({ x: 8.5, z: 10.375 }, { x: 1, z: 0 }, 5).hit).not.toBeNull();

    // 火球参数（combat-core 的 explosion damage 40 → power 480）
    const result = grid.damageMicroCircle(10.5, 10.5, 1.2, 480);
    expect(result.microCellsRemoved).toBeGreaterThan(0);

    // 命中格被完全打穿（这一格是整格摘要变空），碰撞必须承认
    expect(grid.getCellAtCell(10, 10).solid).toBe(false);
    expect(isSolidAt(grid, 10.5, 10.5)).toBe(false);
    // 玩家足迹半径 0.48（世界值）可以通过 1 格宽的打穿区
    expect(queryTerrainCircle(grid, 10.5, 10.5, 0.48).blocked).toBe(false);
    // 相邻格只被削掉内侧微单元：摘要仍然实心，这正是「局部破坏」的证据
    expect(grid.getCellAtCell(11, 10).solid).toBe(true);
    expect(isSolidAt(grid, 11.125, 10.5)).toBe(false);
    expect(isSolidAt(grid, 11.875, 10.875)).toBe(true);
    // 墙体之外的空气格不该被「顺手」细化成实心
    expect(grid.getCellAtCell(12, 10).solid).toBe(false);
    // 射线在 z=10.375 这一行被残存的微单元挡住，停在 x=11.25
    const blocked = grid.castTerrainRay({ x: 8.5, z: 10.375 }, { x: 1, z: 0 }, 5).hit!;
    expect(blocked).not.toBeNull();
    expect(blocked.micro!.x).toBe(45);
    expect(blocked.x).toBeCloseTo(11.25, 10);
    // 缺口之外仍然阻挡
    expect(isSolidAt(grid, 10.5, 8.5)).toBe(true);
  });

  it("射线精确命中未破坏的微单元边界，而不是整格中心", () => {
    const grid = new WorldGrid();
    fillCellRegion(grid, 10, 10, 10, 10, ROCK);

    // 先打掉 x/z 都是第一个的微单元
    const hitCell = grid.damageMicroCell(10.125, 10.125, 1000);
    expect(hitCell.removed).toBe(true);

    const result = grid.castTerrainRay({ x: 9.5, z: 10.125 }, { x: 1, z: 0 }, 5);
    const hit = result.hit!;
    expect(hit).not.toBeNull();
    expect(hit.micro).not.toBeNull();
    expect(hit.micro!.x).toBe(41); // 第二个微单元
    expect(hit.distance).toBeCloseTo(0.75, 10); // 10.25 边界
    expect(hit.x).toBeCloseTo(10.25, 10);
    expect(hit.normalX).toBeCloseTo(-1, 10);
    expect(hit.centerX).toBeCloseTo(10.375, 10);

    // 只打掉了一行：相邻 z 的微单元仍然实心
    const neighbor = grid.castTerrainRay({ x: 9.5, z: 10.375 }, { x: 1, z: 0 }, 5).hit!;
    expect(neighbor.micro!.z).toBe(41);
    expect(neighbor.distance).toBeCloseTo(0.5, 10);
  });

  it("斜向射线在微单元层依然连续、确定", () => {
    const grid = new WorldGrid();
    fillCellRegion(grid, 8, 8, 14, 14, ROCK);
    grid.damageMicroCircle(11, 11, 2, 480);
    const first = grid.castTerrainRay({ x: 6.5, z: 6.5 }, { x: 1, z: 1 }, 30);
    const second = grid.castTerrainRay({ x: 6.5, z: 6.5 }, { x: 1, z: 1 }, 30);
    expect(JSON.stringify(first)).toBe(JSON.stringify(second));
    expect(first.hit).not.toBeNull();
  });
});

describe("微单元跨区块", () => {
  it("区块边界上的爆炸两侧都正确细化，坐标不串格", () => {
    const grid = new WorldGrid({ chunkSize: 16 });
    // x=15 与 x=16 分属两个区块
    fillCellRegion(grid, 15, 6, 15, 10, ROCK);
    fillCellRegion(grid, 16, 6, 16, 10, ROCK);

    const result = grid.damageMicroCircle(16, 8.5, 2, 480);
    expect(result.microCellsRemoved).toBeGreaterThan(0);
    expect(grid.micro.blockCount).toBe(2);

    expect(isSolidAt(grid, 16.0, 8.5)).toBe(false);
    expect(isSolidAt(grid, 15.5, 8.5)).toBe(false);
    // 边缘格 (16,9) 只受损、不消失：跨区块的摘要刷新没有过度删除
    expect(grid.getCellAtCell(16, 9).solid).toBe(true);
    expect(isSolidAt(grid, 16.125, 9.125)).toBe(false);
    expect(isSolidAt(grid, 16.875, 9.875)).toBe(true);
    expect(queryTerrainCircle(grid, 16, 8.5, 0.48).blocked).toBe(false);
    expect(grid.castTerrainRay({ x: 13.5, z: 8.5 }, { x: 1, z: 0 }, 6).hit).toBeNull();
    assertSummaryConsistent(grid);
  });

  it("同一世界同一次爆炸可复现（含微单元平面与校验和）", () => {
    const build = (): WorldGrid => {
      const grid = new WorldGrid();
      fillCellRegion(grid, 10, 10, 13, 13, ROCK);
      grid.damageMicroCircle(11.5, 11.5, 2, 480);
      return grid;
    };
    const a = build();
    const b = build();
    const snapshotA = createWorldSnapshot(a);
    const snapshotB = createWorldSnapshot(b);
    expect(snapshotA.checksum).toBe(snapshotB.checksum);
    expect(JSON.stringify(snapshotA)).toBe(JSON.stringify(snapshotB));
  });
});

describe("微单元存档", () => {
  it("快照包含微块；恢复后碰撞、射线、校验和与源世界一致", () => {
    const source = new WorldGrid();
    fillCellRegion(source, 10, 10, 13, 13, ROCK);
    source.damageMicroCircle(11.5, 11.5, 2, 480);

    const snapshot = createWorldSnapshot(source);
    expect(snapshot.micro).toBeDefined();
    expect(snapshot.micro!.blocks.length).toBeGreaterThan(0);

    const restored = restoreWorldSnapshot(snapshot);
    expect(restored.micro.blockCount).toBe(source.micro.blockCount);
    expect(createWorldSnapshot(restored).checksum).toBe(snapshot.checksum);
    expect(JSON.stringify(createWorldSnapshot(restored))).toBe(JSON.stringify(snapshot));

    for (let dz = -8; dz <= 8; dz += 1) {
      for (let dx = -8; dx <= 8; dx += 1) {
        const x = 11.5 + dx * 0.25;
        const z = 11.5 + dz * 0.25;
        expect(isSolidAt(restored, x, z)).toBe(isSolidAt(source, x, z));
      }
    }
    expect(castTerrainRay(restored, { x: 8.5, z: 11.5 }, { x: 1, z: 0 }, 10)).toEqual(
      castTerrainRay(source, { x: 8.5, z: 11.5 }, { x: 1, z: 0 }, 10),
    );
    expect(restored.queryTerrainCircle(11.5, 11.5, 0.3)).toEqual(source.queryTerrainCircle(11.5, 11.5, 0.3));
  });

  it("没有微块的世界不写 micro 字段（旧存档格式保持不变）", () => {
    const grid = new WorldGrid();
    fillCellRegion(grid, 10, 10, 10, 10, ROCK);
    const snapshot = createWorldSnapshot(grid);
    expect(snapshot.micro).toBeUndefined();
    expect(restoreWorldSnapshot(snapshot).getCellAtCell(10, 10).solid).toBe(true);
  });

  it("旧档里粗格已受损的格子，细化时按同一比例折算成微单元伤害", () => {
    const grid = new WorldGrid();
    fillCellRegion(grid, 10, 10, 10, 10, ROCK);
    // 岩石抗性 0.5：200 点原始破坏力 → 粗格伤害 100/300
    grid.damageCell(10.5, 10.5, 200);
    expect(grid.getCellAtCell(10, 10).damage).toBe(100);

    expect(grid.refineMicroAtCell(10, 10)).toBe(true);
    const block = grid.micro.blockForCell(10, 10)!;
    // 微耐久 105；按 0.35 折算后应约为 35，而不是把 100 直接搬过来（那样一发就碎）。
    // 只检查这一格的 4×4 微单元，块里其余格子本来就是空气（伤害 0）。
    const base = 10 * 4;
    const damages = new Set<number>();
    for (let dz = 0; dz < 4; dz += 1) {
      for (let dx = 0; dx < 4; dx += 1) {
        damages.add(block.damage[(base + dz) * block.blockDim + base + dx]!);
      }
    }
    expect(damages).toEqual(new Set([35]));
    // 摘要折回整格量纲仍是 100，旧 API/AO 看到的手感不变
    expect(grid.getCellAtCell(10, 10).damage).toBe(100);
  });

  it("粗格 2 点小伤害细化后仍能存档回读（有损折算不能把合法档判坏）", () => {
    const grid = new WorldGrid();
    fillCellRegion(grid, 10, 10, 10, 10, ROCK);
    grid.damageCell(10.5, 10.5, 4); // 4 × (1-0.5) = 2
    expect(grid.getCellAtCell(10, 10).damage).toBe(2);

    grid.refineMicroAtCell(10, 10);
    // 2 → round(2*0.35)=1 → 摘要 round(1/0.35)=3；关键是读档不能再判成损坏
    expect(grid.getCellAtCell(10, 10).damage).toBe(3);
    const snapshot = createWorldSnapshot(grid);
    const restored = restoreWorldSnapshot(snapshot);
    expect(createWorldSnapshot(restored)).toEqual(snapshot);
    // 先排空（restore 的 ensureChunk 也会入队），再单独验证 reconcile 会重新入队
    restored.drainDirtyChunks();
    restored.reconcileMicroSummaries();
    expect(restored.drainDirtyChunks().length).toBeGreaterThan(0);
  });

  it("篡改 checksum 的快照会被拒绝", () => {
    const grid = new WorldGrid();
    fillCellRegion(grid, 10, 10, 10, 10, ROCK);
    const snapshot = createWorldSnapshot(grid);
    expect(() => restoreWorldSnapshot({ ...snapshot, checksum: snapshot.checksum + 1 })).toThrow(/校验和/);
  });

  it("读档时用微单元重算被篡改的粗格摘要，不留下「状态说实心、碰撞说空气」", () => {
    const source = new WorldGrid();
    fillCellRegion(source, 10, 10, 10, 10, ROCK);
    source.damageMicroCircle(10.5, 10.5, 1, 1000);
    const snapshot = createWorldSnapshot(source);
    const chunk = snapshot.chunks.find((item) => item.chunkX === 0 && item.chunkZ === 0 && item.layer === 0)!;
    const index = 10 * 64 + 10;
    chunk.material[index] = ROCK;
    chunk.damage[index] = 0;

    const restored = restoreWorldSnapshot(snapshot, { verifyChecksum: false });
    // 微单元是权威：它说这格已经打空，粗格摘要必须被纠正
    expect(restored.getCellAtCell(10, 10).solid).toBe(false);
  });

  it("爆炸首次细化也会归一化同块其他格的粗格伤害（真实玩法路径）", () => {
    const grid = new WorldGrid();
    fillCellRegion(grid, 9, 10, 10, 10, ROCK);
    grid.damageCell(9.5, 10.5, 4); // 9 号格粗格伤害 2
    grid.damageMicroCircle(10.5, 10.5, 0.6, 1000); // 只覆盖 10 号格，首次细化整块

    expect(grid.getCellAtCell(9, 10).damage).toBe(3);
    const snapshot = createWorldSnapshot(grid);
    expect(createWorldSnapshot(restoreWorldSnapshot(snapshot))).toEqual(snapshot);
  });

  it("篡改粗格但保留 checksum：默认校验必须拒绝（锁定校验顺序）", () => {
    const grid = new WorldGrid();
    fillCellRegion(grid, 10, 10, 10, 10, ROCK);
    grid.damageMicroCircle(10.5, 10.5, 1, 1000);
    const snapshot = createWorldSnapshot(grid);
    const chunk = snapshot.chunks.find((item) => item.chunkX === 0 && item.chunkZ === 0 && item.layer === 0)!;
    const index = 10 * 64 + 10;
    chunk.material[index] = ROCK;
    chunk.damage[index] = 0;

    expect(() => restoreWorldSnapshot(snapshot)).toThrow(/校验和/);
  });

  it("跨区块微块缺少任一区块时拒绝恢复（不能留下半微半空的块）", () => {
    const source = new WorldGrid({ chunkSize: 8 });
    fillCellRegion(source, 0, 0, 15, 15, ROCK);
    source.refineMicroAtCell(0, 0);
    const snapshot = createWorldSnapshot(source);
    const partial = {
      ...snapshot,
      chunks: snapshot.chunks.filter((chunk) => !(chunk.chunkX === 1 && chunk.chunkZ === 1)),
    };
    expect(() => restoreWorldSnapshot(partial)).toThrow(/缺少区块数据/);
  });

  it("拒绝重复坐标的微块", () => {
    const grid = new WorldGrid();
    fillCellRegion(grid, 10, 10, 10, 10, ROCK);
    grid.damageMicroCircle(10.5, 10.5, 1, 1000);
    const snapshot = createWorldSnapshot(grid);
    const block = snapshot.micro!.blocks[0]!;
    const broken = { ...snapshot, micro: { ...snapshot.micro!, blocks: [block, block] } };
    expect(() => restoreWorldSnapshot(broken as typeof snapshot)).toThrow(/重复/);
  });

  it("拒绝布局不匹配的微块快照", () => {
    const grid = new WorldGrid();
    fillCellRegion(grid, 10, 10, 10, 10, ROCK);
    grid.damageMicroCircle(10.5, 10.5, 1, 1000);
    const snapshot = createWorldSnapshot(grid);
    const broken = { ...snapshot, micro: { ...snapshot.micro!, microPerCell: 2 } };
    expect(() => restoreWorldSnapshot(broken as typeof snapshot)).toThrow();
  });
});

describe("渲染脏块", () => {
  it("chunkSize 小于块宽时，细化会把块覆盖到的所有区块标脏", () => {
    const grid = new WorldGrid({ chunkSize: 8 });
    fillCellRegion(grid, 0, 0, 15, 15, ROCK);
    grid.drainDirtyChunks();

    expect(grid.refineMicroAtCell(0, 0)).toBe(true);
    const dirty = grid.drainDirtyChunks().map((address) => `${address.x},${address.z}`).sort();
    // 块 0,0 覆盖 0..15，跨 chunk(0,0)/(0,1)/(1,0)/(1,1) 四个区块
    expect(dirty).toEqual(["0,0", "0,1", "1,0", "1,1"]);
  });

  it("零伤害直击首次细化也会标脏区块，避免整格面与微块重叠", () => {
    const grid = new WorldGrid();
    fillCellRegion(grid, 10, 10, 10, 10, ROCK);
    grid.drainDirtyChunks();

    const result = grid.damageMicroCell(10.5, 10.5, 0);
    expect(result.reason).toBe("no-effective-damage");
    expect(grid.isMicroRefinedAtCell(10, 10)).toBe(true);
    expect(grid.isDirty(0, 0)).toBe(true);
  });


  it("微单元变化会排进待重建队列，取走后清空", () => {
    const grid = new WorldGrid();
    fillCellRegion(grid, 10, 10, 10, 10, ROCK);
    grid.drainDirtyMicroBlocks();
    grid.damageMicroCircle(10.5, 10.5, 1, 1000);
    const dirty = grid.drainDirtyMicroBlocks();
    expect(dirty.length).toBeGreaterThan(0);
    expect(dirty[0]).toMatchObject({ mx: 0, mz: 0 });
    expect(grid.drainDirtyMicroBlocks()).toEqual([]);
    // 微块标记 dirty，粗粒度区块也必须标脏（整格网格要交出这一块）
    expect(grid.isDirty(0, 0)).toBe(true);
  });
});
