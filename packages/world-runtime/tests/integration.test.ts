import { describe, expect, it } from "vitest";
import { worldChecksum, validateWorld } from "@spellweft/world-core";
import { sampleTile } from "@spellweft/worldgen-core";
import { WorldRuntime, createTerrainService } from "../src/index.ts";

/**
 * WorldGen → WorldCore 的集成测试。
 *
 * 只测「真链路」：真生成、真烘焙、真爆炸。不用假数据、不 mock 世界，
 * 因为这一层最容易坏的地方正是「两个模块对坐标/物质/区块的理解不一致」。
 */

const SEED = "spellweft-integration";

function makeRuntime(seed = SEED): WorldRuntime {
  return new WorldRuntime({ seedInput: seed });
}

/** 在已加载区域里找一格实心地形（找不到就跳过，避免测试依赖具体地形） */
function findSolidCell(runtime: WorldRuntime, radiusChunks: number): { cellX: number; cellZ: number } | null {
  const spawn = runtime.findSpawnPoint();
  runtime.ensureAround(spawn.x, spawn.z, radiusChunks);
  const span = runtime.world.chunkSizeTiles;
  const center = runtime.chunkOf(spawn.x, spawn.z);
  for (let chunkX = center.chunkX - radiusChunks; chunkX <= center.chunkX + radiusChunks; chunkX += 1) {
    for (let chunkZ = center.chunkZ - radiusChunks; chunkZ <= center.chunkZ + radiusChunks; chunkZ += 1) {
      const chunk = runtime.grid.getChunk(chunkX, chunkZ);
      if (!chunk) continue;
      for (let localZ = 0; localZ < span; localZ += 1) {
        for (let localX = 0; localX < span; localX += 1) {
          if (chunk.getMaterial(localX, localZ) !== 0) {
            return { cellX: chunkX * span + localX, cellZ: chunkZ * span + localZ };
          }
        }
      }
    }
  }
  return null;
}

describe("世界生成与烘焙", () => {
  it("同一种子生成完全一致的地形（含跨区块的校验和）", () => {
    const a = makeRuntime();
    const b = makeRuntime();
    expect(a.world.seed).toBe(b.world.seed);
    expect(a.world.regions.length).toBe(b.world.regions.length);

    const spawnA = a.findSpawnPoint();
    const spawnB = b.findSpawnPoint();
    expect(spawnA).toEqual(spawnB);

    a.ensureAround(spawnA.x, spawnA.z, 1);
    b.ensureAround(spawnB.x, spawnB.z, 1);
    expect(a.bakedChunkCount).toBe(9);
    expect(b.bakedChunkCount).toBe(9);
    expect(worldChecksum(a.grid)).toBe(worldChecksum(b.grid));
  });

  it("不同种子生成不同地形（种子真的进到地形里）", () => {
    const a = makeRuntime("seed-alpha");
    const b = makeRuntime("seed-beta");
    const spawn = a.findSpawnPoint();
    a.ensureAround(spawn.x, spawn.z, 1);
    b.ensureAround(spawn.x, spawn.z, 1);
    expect(worldChecksum(a.grid)).not.toBe(worldChecksum(b.grid));
  });

  it("区块加载顺序不影响结果（顺序无关性）", () => {
    const forward = makeRuntime();
    const backward = makeRuntime();
    const spawn = forward.findSpawnPoint();
    const center = forward.chunkOf(spawn.x, spawn.z);

    const coords: { chunkX: number; chunkZ: number }[] = [];
    for (let dx = -1; dx <= 1; dx += 1) {
      for (let dz = -1; dz <= 1; dz += 1) coords.push({ chunkX: center.chunkX + dx, chunkZ: center.chunkZ + dz });
    }
    for (const coord of coords) forward.ensureChunk(coord.chunkX, coord.chunkZ);
    for (const coord of [...coords].reverse()) backward.ensureChunk(coord.chunkX, coord.chunkZ);

    expect(worldChecksum(forward.grid)).toBe(worldChecksum(backward.grid));
  });

  it("物质映射走 key：烘焙后的格与 worldgen 的材质 id 一一对应", () => {
    const runtime = makeRuntime();
    const spawn = runtime.findSpawnPoint();
    runtime.ensureAround(spawn.x, spawn.z, 1);

    // 世界坐标原点居中，tile 坐标从世界中心反算，避免测试自己假定「世界长在正象限」
    const spawnCell = runtime.worldToCell(spawn.x, spawn.z);
    let checked = 0;
    for (let index = 0; index < 400; index += 1) {
      const tileX = spawnCell.cellX + (index % 20) - 10;
      const tileZ = spawnCell.cellZ + Math.floor(index / 20) - 10;
      // 地点范围内的格由「地点场景」覆盖（铺地、道具、矿脉），本来就和生态采样不同：
      // 出生点现在就在 spawn 地点里，20×20 的采样窗必然扫到场景格。
      // 这条测试验证的是「物质注册表按 key 映射」，所以跳过地点覆盖区。
      if (insideAnyLocation(runtime, tileX, tileZ)) continue;
      const sample = sampleTile(runtime.world, tileX, tileZ);
      const cell = runtime.grid.getCellAtCell(tileX, tileZ);
      if (sample.kind === "solid") {
        // 实心地形必须落到「同一个 key」的物质上，而不是碰巧数字相同的另一种物质
        expect(runtime.materials.keyOf(cell.material)).toBe(sample.materialId);
        checked += 1;
      } else {
        expect(cell.material).toBe(0);
      }
    }
    expect(checked).toBeGreaterThan(0);
  });

  it("跨 Chunk 边界连贯：边界两侧的格与 worldgen 采样一致", () => {
    const runtime = makeRuntime();
    const spawn = runtime.findSpawnPoint();
    runtime.ensureAround(spawn.x, spawn.z, 1);
    const span = runtime.world.chunkSizeTiles;
    const spawnCell = runtime.worldToCell(spawn.x, spawn.z);
    const boundary = Math.floor(spawnCell.cellX / span) * span;

    // 沿区块边界取一条竖线：两侧都由不同的 chunk 生成，结果必须连续
    for (let offset = -span; offset < span; offset += 1) {
      const tileZ = spawnCell.cellZ + offset;
      for (const tileX of [boundary - 1, boundary]) {
        const sample = sampleTile(runtime.world, tileX, tileZ);
        const cell = runtime.grid.getCellAtCell(tileX, tileZ);
        const solid = cell.material !== 0;
        expect(solid, "格 (" + tileX + "," + tileZ + ") 的实心性与 worldgen 不一致").toBe(sample.kind === "solid");
      }
    }
  });

  it("区块加载有分帧预算：一次只生成预算内的数量", () => {
    const runtime = new WorldRuntime({ seedInput: "spellweft-budget" });
    const spawn = runtime.findSpawnPoint();
    // 出生点解析会确保出生区块已烘焙（要用真实地形校验「能不能站」），所以基线是 1 不是 0
    expect(runtime.bakedChunkCount).toBe(1);
    const first = runtime.ensureAround(spawn.x, spawn.z, 2, 1);
    expect(first.length).toBe(1);
    const second = runtime.ensureAround(spawn.x, spawn.z, 2, 3);
    expect(second.length).toBe(3);
    expect(runtime.bakedChunkCount).toBe(5);
    // 预算耗尽后一次补齐剩余（25 - 5）
    const rest = runtime.ensureAround(spawn.x, spawn.z, 2, 100);
    expect(rest.length).toBe(20);
    expect(runtime.ensureAround(spawn.x, spawn.z, 2, 5).length).toBe(0);
  });

  it("未加载区块不会被误判为空地", () => {
    const runtime = makeRuntime();
    const spawn = runtime.findSpawnPoint();
    runtime.ensureAround(spawn.x, spawn.z, 0);

    // 距离出生点很远的区块一定还没加载
    const farX = spawn.x + runtime.world.chunkSizeTiles * 6;
    const farZ = spawn.z + runtime.world.chunkSizeTiles * 6;
    expect(runtime.grid.getCellStatus(farX, farZ)).toBe("unloaded");
    const terrain = createTerrainService(runtime.grid, runtime.gridOffset);
    expect(terrain.solidityAt(farX, farZ)).toBe("unloaded");
    const ray = terrain.castRay({ x: spawn.x, z: spawn.z }, { x: runtime.world.chunkSizeTiles, z: 0 }, 40);
    expect(ray?.crossedUnloaded ?? true).toBe(true);
  });
});

describe("真实地形可通行性", () => {
  it("出生点可站立，且附近有足够的开放空间", () => {
    const runtime = makeRuntime();
    const spawn = runtime.findSpawnPoint();
    runtime.ensureAround(spawn.x, spawn.z, 1);
    const terrain = createTerrainService(runtime.grid, runtime.gridOffset);

    expect(terrain.solidityAt(spawn.x, spawn.z)).toBe("empty");
    // 玩家半径 0.55 内不能有实心格，否则一出生就被卡住
    expect(terrain.queryCircle(spawn.x, spawn.z, 0.55).blocked).toBe(false);

    // 从出生点做一次真实的洪水填充：可达的开放格必须足够多（不是被墙围死的小盒子）
    const span = runtime.world.chunkSizeTiles;
    const spawnCell = runtime.worldToCell(spawn.x, spawn.z);
    const startX = spawnCell.cellX;
    const startZ = spawnCell.cellZ;
    const seen = new Set<string>();
    const queue: [number, number][] = [[startX, startZ]];
    const limit = span * 4;
    while (queue.length > 0 && seen.size < 5000) {
      const [x, z] = queue.shift() as [number, number];
      const key = x + "," + z;
      if (seen.has(key)) continue;
      if (Math.abs(x - startX) > limit || Math.abs(z - startZ) > limit) continue;
      if (runtime.grid.getCellAtCell(x, z).status !== "empty") continue;
      seen.add(key);
      queue.push([x + 1, z], [x - 1, z], [x, z + 1], [x, z - 1]);
    }
    expect(seen.size).toBeGreaterThan(200);
  });
});

describe("爆炸破坏与碰撞同步", () => {
  it("爆炸会改变地形，且碰撞查询立即反映新状态", () => {
    const runtime = makeRuntime();
    const target = findSolidCell(runtime, 1);
    expect(target).not.toBeNull();
    if (!target) return;
    const terrain = createTerrainService(runtime.grid, runtime.gridOffset);
    const centerX = runtime.cellToWorldX(target.cellX);
    const centerZ = runtime.cellToWorldZ(target.cellZ);
    expect(terrain.solidityAt(centerX, centerZ)).toBe("solid");

    const result = terrain.explode(centerX, centerZ, 3, 1000);
    expect(result.cellsRemoved).toBeGreaterThan(0);
    // 立刻查询：不需要任何「同步帧」
    expect(terrain.solidityAt(centerX, centerZ)).toBe("empty");
  });

  it("大量地形变化不会损坏世界数据", () => {
    const runtime = makeRuntime();
    const spawn = runtime.findSpawnPoint();
    runtime.ensureAround(spawn.x, spawn.z, 1);
    const terrain = createTerrainService(runtime.grid, runtime.gridOffset);
    const before = worldChecksum(runtime.grid);

    for (let index = 0; index < 200; index += 1) {
      const x = spawn.x + (index % 20) - 10;
      const z = spawn.z + Math.floor(index / 20) - 5;
      terrain.explode(x, z, 2.5, 800);
    }

    expect(worldChecksum(runtime.grid)).not.toBe(before);
    const report = validateWorld(runtime.grid, runtime.materials.registry);
    expect(report.valid).toBe(true);
  });
});

/**
 * 该格是否落在某个特殊地点的覆盖范围内（含 1 格外扩）。
 *
 * 地点场景会在 chunk 生成时改写自己范围内的格，因此这些格不能用生态采样 `sampleTile` 反推。
 */
function insideAnyLocation(runtime: WorldRuntime, tileX: number, tileZ: number): boolean {
  for (const location of runtime.world.locations) {
    if (
      tileX >= location.bounds.minX - 1 &&
      tileX <= location.bounds.maxX + 1 &&
      tileZ >= location.bounds.minZ - 1 &&
      tileZ <= location.bounds.maxZ + 1
    ) {
      return true;
    }
  }
  return false;
}
