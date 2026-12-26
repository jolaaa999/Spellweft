import { describe, expect, it } from "vitest";
import {
  DEFAULT_MATERIAL_IDS,
  WorldGrid,
  createWorldSnapshot,
  restoreWorldSnapshot,
  validateWorld,
  worldChecksum,
} from "../src/index";
import { fillCellRegion, mulberry32, worldSignature } from "./helpers";

const ROCK = DEFAULT_MATERIAL_IDS.rock;
const DIRT = DEFAULT_MATERIAL_IDS.dirt;
const WOOD = DEFAULT_MATERIAL_IDS.wood;

/** 用固定种子跑同一串破坏命令：这是「确定性」的可执行定义。 */
function runScript(grid: WorldGrid, seed: number, steps: number): void {
  const random = mulberry32(seed);
  for (let step = 0; step < steps; step += 1) {
    const x = Math.round((random() * 120 - 60) * 4) / 4;
    const z = Math.round((random() * 120 - 60) * 4) / 4;
    if (random() < 0.25) {
      grid.damageCell(x, z, Math.round(random() * 400));
    } else {
      const radius = Math.round((0.5 + random() * 5) * 4) / 4;
      const power = Math.round(50 + random() * 1500);
      grid.damageCircle(x, z, radius, power);
    }
  }
}

function buildArena(): WorldGrid {
  const grid = new WorldGrid();
  for (let chunkX = -1; chunkX <= 1; chunkX += 1) {
    for (let chunkZ = -1; chunkZ <= 1; chunkZ += 1) {
      grid.ensureChunk(chunkX, chunkZ, 0, ROCK);
    }
  }
  fillCellRegion(grid, -40, -40, 40, 40, DIRT);
  fillCellRegion(grid, -10, -10, 10, 10, WOOD);
  return grid;
}

describe("相同输入 → 完全相同结果", () => {
  it("同一串命令跑两遍：校验和、逐格数据、事件流全部一致", () => {
    const a = buildArena();
    const b = buildArena();
    runScript(a, 20240607, 300);
    runScript(b, 20240607, 300);

    expect(worldChecksum(b)).toBe(worldChecksum(a));
    expect(worldSignature(b)).toBe(worldSignature(a));
    expect(JSON.stringify(b.drainEvents())).toBe(JSON.stringify(a.drainEvents()));
  });

  it("区块插入顺序不影响结果（遍历与校验和都走确定性排序）", () => {
    const ascending = new WorldGrid();
    const descending = new WorldGrid();
    const coords: { x: number; z: number }[] = [];
    for (let chunkX = 0; chunkX < 4; chunkX += 1) {
      for (let chunkZ = 0; chunkZ < 4; chunkZ += 1) coords.push({ x: chunkX, z: chunkZ });
    }
    for (const coord of coords) ascending.ensureChunk(coord.x, coord.z, 0, ROCK);
    for (const coord of [...coords].reverse()) descending.ensureChunk(coord.x, coord.z, 0, ROCK);

    expect(worldChecksum(descending)).toBe(worldChecksum(ascending));

    ascending.damageCircle(32.5, 32.5, 6, 900);
    descending.damageCircle(32.5, 32.5, 6, 900);
    expect(worldSignature(descending)).toBe(worldSignature(ascending));
  });

  it("爆炸结果对象本身也逐字段一致", () => {
    const a = buildArena();
    const b = buildArena();
    const resultA = a.damageCircle(12.5, -7.5, 3.25, 777);
    const resultB = b.damageCircle(12.5, -7.5, 3.25, 777);
    expect(resultB).toEqual(resultA);
    expect(JSON.stringify(resultB)).toBe(JSON.stringify(resultA));
  });
});

describe("大量连续爆炸后的数据有效性", () => {
  it("500 次连续爆炸后：不变量仍然成立，快照往返一致", () => {
    const grid = buildArena();
    const random = mulberry32(99887766);

    for (let index = 0; index < 500; index += 1) {
      const x = random() * 180 - 90;
      const z = random() * 180 - 90;
      const radius = 0.5 + random() * 5.5;
      const power = 40 + random() * 2000;
      grid.damageCircle(x, z, radius, power);
    }

    // 1) 语义校验：没有未知物质、没有空气残留伤害、没有超耐久伤害
    const report = validateWorld(grid);
    if (!report.valid) {
      console.error(JSON.stringify(report.issues.slice(0, 5), null, 2));
    }
    expect(report.valid).toBe(true);
    expect(report.chunksChecked).toBe(grid.chunkCount);

    // 2) 数据本身没有 NaN / 越界 / 非法物质（逐格扫描，但只在出错时断言，避免几十万次 expect 拖慢测试）
    const violations: string[] = [];
    grid.forEachChunk((chunk) => {
      if (chunk.material.length !== chunk.size * chunk.size || chunk.damage.length !== chunk.size * chunk.size) {
        violations.push(`数组长度异常 ${chunk.chunkX},${chunk.chunkZ}`);
        return;
      }
      for (let index = 0; index < chunk.cellCount; index += 1) {
        const material = chunk.material[index];
        const damage = chunk.damage[index];
        if (!Number.isInteger(material) || !Number.isInteger(damage)) {
          violations.push(`非整数数据 ${chunk.chunkX},${chunk.chunkZ}#${index}`);
          continue;
        }
        if (!grid.materials.has(material)) {
          violations.push(`未注册物质 ${material}`);
          continue;
        }
        if (material === DEFAULT_MATERIAL_IDS.empty) {
          if (damage !== 0) violations.push(`空气残留伤害 ${damage}`);
          continue;
        }
        if (damage < 0) violations.push(`负伤害 ${damage}`);
        if (damage >= grid.materials.durabilityOf(material)) {
          violations.push(`超耐久伤害 ${material}:${damage}`);
        }
      }
    });
    expect(violations.slice(0, 5)).toEqual([]);

    // 3) 快照往返后仍然一致（序列化不会丢精度或丢失区块）
    const snapshot = createWorldSnapshot(grid);
    const restored = restoreWorldSnapshot(snapshot);
    expect(worldChecksum(restored)).toBe(snapshot.checksum);
    expect(worldSignature(restored)).toBe(worldSignature(grid));

    // 4) 破坏之后碰撞与射线仍然自洽
    const solid = grid.getCell(0.5, 0.5);
    expect(grid.isSolid(0.5, 0.5)).toBe(solid.solid);
    const ray = grid.castTerrainRay({ x: -100.5, z: 0.5 }, { x: 1, z: 0 }, 400);
    if (ray.hit) {
      expect(grid.isSolid(ray.hit.x + 1e-6, ray.hit.z)).toBe(true);
      expect(ray.hit.distance).toBeGreaterThanOrEqual(0);
      expect(ray.hit.distance).toBeLessThanOrEqual(400);
    }
  });

  it("同一位置反复爆炸不会让数据漂移（幂等收敛到空气）", () => {
    const grid = new WorldGrid();
    grid.ensureChunk(0, 0, 0, ROCK);
    for (let index = 0; index < 200; index += 1) {
      grid.damageCircle(10.5, 10.5, 3, 5000);
    }
    expect(grid.getMaterialAt(10.5, 10.5)).toBe(DEFAULT_MATERIAL_IDS.empty);
    const report = validateWorld(grid);
    expect(report.valid).toBe(true);
    // 已经打成空气之后，再炸不应该再产生修改
    const again = grid.damageCircle(10.5, 10.5, 3, 5000);
    expect(again.cellsDamaged).toBe(0);
  });

  it("事件队列有界：连续爆炸只丢弃最新事件并计数，不撑爆内存", () => {
    // 队列刻意设得很小（64），模拟「整合层一帧忘了 drain」的情况
    const grid = new WorldGrid({ maxQueuedEvents: 64 });
    for (let chunkX = 0; chunkX < 4; chunkX += 1) {
      for (let chunkZ = 0; chunkZ < 4; chunkZ += 1) {
        grid.ensureChunk(chunkX, chunkZ, 0, DIRT);
      }
    }
    grid.drainEvents();

    for (let index = 0; index < 8; index += 1) {
      grid.damageCircle(16 + index * 16, 16 + index * 16, 6, 2000);
    }

    expect(grid.droppedEventCount).toBeGreaterThan(0);
    const drained = grid.drainEvents();
    expect(drained.length).toBe(64);
    expect(grid.pendingEventCount).toBe(0);
    // 丢弃只影响「事件通知」，「世界数据」依然完整（校验仍通过）
    expect(validateWorld(grid).valid).toBe(true);
  });
});
