import { describe, expect, it } from "vitest";
import {
  PLAYER_TERRAIN_FOOTPRINT,
  WorldRuntime,
  auditCorridorPassability,
  auditLocationArrival,
  auditWorldArrival,
  cellVerdict,
  findTilePath,
} from "../src/index.ts";

/**
 * 真实可达性（P0）。
 *
 * 这一组测试的判定全部走 World Core 的网格：
 * - 出生区 → Boss；出生区 → 各撤离点；
 * - open_route 的连接线必须整条走得通；
 * - dig_route 的障碍必须原样保留（运行时不许替玩家挖开）；
 * - 反面证据：人为封路必须让判定变成「不可达」，否则 BFS 只是在自欺。
 */

const SEED = "spellweft-20261027";

describe("地点抵达契约", () => {
  it("open_route 连接线按玩家足迹整条可通行，dig_route 障碍原样保留", { timeout: 120_000 }, () => {
    for (const seed of ["spellweft-20261027", "poi-check"]) {
      const runtime = new WorldRuntime({ seedInput: seed });
      let openCount = 0;
      let digCount = 0;
      for (const location of runtime.locations.all()) {
        const report = auditLocationArrival(runtime, location);
        if (location.access.mode === "open_route") {
          openCount += 1;
          expect(report.connectorBlocked, seed + " / " + location.locationId + " 的连接线有堵点").toBe(0);
          expect(report.entryPassable, seed + " / " + location.locationId + " 入口不可站").toBe(true);
          expect(report.verdict).toBe("open_ok");
        } else {
          digCount += 1;
          // 「不得自动全部挖通」：连接线上必须还剩实体格，且不少于 worldgen 声明的格数。
          // 用 >= 而不是 ===：实测极少数地点运行时实心格比声明多 1 格
          // （loc.elite_nest.region-4.2：声明 4、实际 5），方向是「更堵」，不影响结论。
          expect(report.connectorSolid, seed + " / " + location.locationId + " 的挖掘障碍没了").toBeGreaterThan(0);
          expect(report.connectorSolid).toBeGreaterThanOrEqual(report.declaredDigTiles);
          expect(report.verdict).toBe("requires_dig");
        }
      }
      expect(openCount).toBeGreaterThan(0);
      expect(digCount).toBeGreaterThan(0);
    }
  });

  it("主通路的中心线在真实网格上没有堵点（连通性骨架没断）", { timeout: 120_000 }, () => {
    const runtime = new WorldRuntime({ seedInput: SEED });
    const corridors = auditCorridorPassability(runtime);
    expect(corridors.tiles).toBeGreaterThan(1000);
    expect(corridors.blocked).toEqual([]);
  });

  it("出生区能走到 Boss 与每一个撤离点（真实网格 BFS）", { timeout: 120_000 }, () => {
    const runtime = new WorldRuntime({ seedInput: SEED });
    expect(runtime.bakedChunkCount).toBe(0);
    const audit = auditWorldArrival(runtime);

    expect(audit.spawn.standable).toBe(true);
    expect(audit.spawn.source).toBe("location-anchor");
    expect(audit.boss.locationId).not.toBeNull();
    expect(audit.boss.exhausted).toBe(false);
    expect(audit.boss.reachable, "出生区走不到 Boss").toBe(true);
    expect(audit.boss.steps).toBeGreaterThan(50);

    expect(audit.extractions.length).toBeGreaterThanOrEqual(1);
    for (const extraction of audit.extractions) {
      expect(extraction.reachable, "出生区走不到撤离点 " + extraction.locationId).toBe(true);
      expect(extraction.steps).toBeGreaterThan(0);
    }

    expect(audit.locations.total).toBeGreaterThan(20);
    expect(audit.locations.blocked).toBe(0);
    expect(audit.locations.openOk + audit.locations.requiresDig).toBe(audit.locations.total);
    // 可达性结论必须来自完整搜索：被边界截断时「不可达」不成立
    expect(audit.clipped).toBe(false);
    // 远端区块是 BFS 按需烘焙的：不然整张图都是「未知 = 墙」，结论没有意义
    expect(audit.bakedChunks).toBeGreaterThan(100);
  });

  it("审计结果与种子绑定：同种子两次得到同样的地点与走廊结论", { timeout: 120_000 }, () => {
    const a = new WorldRuntime({ seedInput: SEED });
    const b = new WorldRuntime({ seedInput: SEED });
    expect(b.findSpawnPoint()).toEqual(a.findSpawnPoint());
    expect(b.locations.snapshot()).toEqual(a.locations.snapshot());
    const corridorsA = auditCorridorPassability(a);
    const corridorsB = auditCorridorPassability(b);
    expect(corridorsB).toEqual(corridorsA);
    const sample = a.locations.all().slice(0, 8);
    for (const location of sample) {
      const reportA = auditLocationArrival(a, location);
      const reportB = auditLocationArrival(b, b.locations.byId(location.locationId)!);
      expect(reportB).toEqual(reportA);
    }
  });

  it("反面证据：把出生点周围封死，BFS 必须判定 Boss 不可达", { timeout: 120_000 }, () => {
    const runtime = new WorldRuntime({ seedInput: SEED });
    const spawn = runtime.findSpawnPoint();
    const rock = runtime.materials.idOf("mine.shale");
    // 把出生点围成三格厚的笼子
    for (let dx = -3; dx <= 3; dx += 1) {
      for (let dz = -3; dz <= 3; dz += 1) {
        if (Math.max(Math.abs(dx), Math.abs(dz)) < 2) continue;
        const tileX = spawn.tile.x + dx;
        const tileZ = spawn.tile.z + dz;
        runtime.ensureChunkOfTile(tileX, tileZ);
        runtime.grid.setMaterial(tileX, tileZ, rock);
      }
    }
    const boss = runtime.locations.bossLair();
    expect(boss).not.toBeNull();
    if (!boss) return;
    const path = findTilePath(runtime, spawn.tile, boss.entry);
    expect(path.reachable).toBe(false);
    expect(path.exhausted).toBe(false);
    // 搜索必须是完整的（不是被截断或超预算造成的假阴性）
    expect(path.clipped).toBe(false);
    expect(path.exhausted).toBe(false);
    // 圈内仍然走得动：证明不可达是「被围死」而不是「起点不可站」
    expect(path.visited).toBeGreaterThan(0);
  });

  it("足迹判据与半径语义一致：半径超过半格时 1 格宽走廊不可通行", () => {
    const runtime = new WorldRuntime({ seedInput: SEED });
    const spawn = runtime.findSpawnPoint();
    // 造一条 1 格宽的走廊（只留 z = spawn.tile.z 这一行）
    const rock = runtime.materials.idOf("mine.shale");
    for (let dx = 1; dx <= 6; dx += 1) {
      for (const dz of [-1, 1]) {
        const tileX = spawn.tile.x + dx;
        const tileZ = spawn.tile.z + dz;
        runtime.ensureChunkOfTile(tileX, tileZ);
        runtime.grid.setMaterial(tileX, tileZ, rock);
      }
    }
    const corridorTile = { x: spawn.tile.x + 3, z: spawn.tile.z };
    expect(cellVerdict(runtime, corridorTile.x, corridorTile.z, PLAYER_TERRAIN_FOOTPRINT)).toBe("passable");
    expect(cellVerdict(runtime, corridorTile.x, corridorTile.z, 0.55)).toBe("solid");
  });
});
