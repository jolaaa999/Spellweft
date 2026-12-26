import { describe, expect, it } from "vitest";
import { createWandState, type WandDefinition } from "@spellweft/spell-core";
import { PLAYER_DEFAULTS, createCombatState, stepCombat, type WeaponContext } from "@spellweft/combat-core";
import { DEFAULT_WORLDGEN_CONFIG } from "@spellweft/worldgen-core";
import { PLAYER_TERRAIN_FOOTPRINT, WorldRuntime } from "../src/index.ts";

/**
 * 出生位置集成（P0）。
 *
 * 要求：
 * 1. 出生点来自 spawn 地点的 anchor，而不是区域中心；
 * 2. 出生位置在真实网格上可站立（无碰撞），且不允许「静默回退」蒙混过关；
 * 3. 玩家身体尺寸能通过入口（地形足迹 ≤ 半格）；
 * 4. 旧版无 POI 世界有明确、且经过校验的兼容路径。
 */

const SEEDS = ["spellweft-20261027", "poi-check", "spellweft-poi-contract"];

/** 空法杖：出生点测试不需要施法，只要移动解算 */
function emptyWeapon(): WeaponContext {
  const wand: WandDefinition = {
    id: "wand.spawn-test",
    name: "出生点测试法杖",
    capacity: 1,
    shuffle: false,
    spellsPerCast: 1,
    castDelay: 0.15,
    rechargeTime: 0.2,
    manaMax: 100,
    manaRegen: 10,
    spread: 0,
  };
  return { catalog: {}, wand, build: { wandId: wand.id, slots: [null] }, state: createWandState(wand) };
}

function stateAt(runtime: WorldRuntime, spawn: { x: number; z: number }) {
  return createCombatState({
    weapon: emptyWeapon(),
    arenaHalfSize: runtime.halfExtent(),
    playerPosition: { x: spawn.x, y: 0, z: spawn.z },
    spawn: null,
    terrain: runtime.terrain,
  });
}

describe("出生位置", () => {
  it("地形足迹必须小于半格，且不缩小战斗半径", () => {
    // 地形是格子碰撞：半径 > 0.5 会卡在 1 格宽的通路里（实测 46/579 个连接格不可通行）
    expect(PLAYER_TERRAIN_FOOTPRINT).toBeLessThanOrEqual(0.5);
    expect(PLAYER_TERRAIN_FOOTPRINT).toBeGreaterThan(0.3);
    // 受击/命中判定仍用战斗半径 0.55，不因地形足迹而缩水
    expect(PLAYER_DEFAULTS.radius).toBeGreaterThan(PLAYER_TERRAIN_FOOTPRINT);
  });

  it("出生点取自 spawn 地点 anchor，世界坐标与 tile 一一对应", () => {
    for (const seed of SEEDS) {
      const runtime = new WorldRuntime({ seedInput: seed });
      const spawnLocation = runtime.locations.spawn();
      expect(spawnLocation).not.toBeNull();
      if (!spawnLocation) continue;
      const spawn = runtime.findSpawnPoint();
      expect(spawn.source).toBe("location-anchor");
      expect(spawn.locationId).toBe(spawnLocation.locationId);
      expect(spawn.tile).toEqual({ x: spawnLocation.anchor.x, z: spawnLocation.anchor.z });
      expect(spawn.x).toBeCloseTo(runtime.cellToWorldX(spawn.tile.x), 6);
      expect(spawn.z).toBeCloseTo(runtime.cellToWorldZ(spawn.tile.z), 6);
    }
  });

  it("出生位置在真实网格上没有碰撞，四周留得下人", () => {
    for (const seed of SEEDS) {
      const runtime = new WorldRuntime({ seedInput: seed });
      const spawn = runtime.findSpawnPoint();
      const query = runtime.terrain.queryCircle(spawn.x, spawn.z, PLAYER_TERRAIN_FOOTPRINT);
      expect(query.blocked).toBe(false);
      expect(query.touchesUnloaded).toBe(false);
      expect(runtime.grid.getCellAtCell(spawn.tile.x, spawn.tile.z).status).toBe("empty");
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        expect(runtime.isTileStandable(spawn.tile.x + dx, spawn.tile.z + dz)).toBe(true);
      }
    }
  });

  it("战斗核心把玩家放在出生点后不会被地形推挤，且能走出去", () => {
    const runtime = new WorldRuntime({ seedInput: SEEDS[0]! });
    const spawn = runtime.findSpawnPoint();
    const state = stateAt(runtime, spawn);
    expect(state.player.position.x).toBeCloseTo(spawn.x, 6);
    expect(state.player.position.z).toBeCloseTo(spawn.z, 6);

    // 四个方向各走 1 秒：至少两个方向能走出去（出生点不是一人宽的笼子）
    let moved = 0;
    for (const [moveX, moveZ] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const probe = stateAt(runtime, spawn);
      for (let index = 0; index < 60; index += 1) {
        stepCombat(probe, { moveX, moveZ, dash: false }, 1 / 60);
        probe.events.length = 0;
      }
      const travelled = Math.hypot(probe.player.position.x - spawn.x, probe.player.position.z - spawn.z);
      if (travelled > 1) moved += 1;
    }
    expect(moved).toBeGreaterThanOrEqual(2);
  });

  it("锚点被占住时退到最近可站格，而不是跳回区域中心", () => {
    const runtime = new WorldRuntime({ seedInput: SEEDS[0]! });
    const spawnLocation = runtime.locations.spawn();
    expect(spawnLocation).not.toBeNull();
    if (!spawnLocation) return;
    // 模拟「地点场景道具正好压在锚点上」
    const rock = runtime.materials.idOf("mine.shale");
    runtime.ensureChunkOfTile(spawnLocation.anchor.x, spawnLocation.anchor.z);
    runtime.grid.setMaterial(spawnLocation.anchor.x, spawnLocation.anchor.z, rock);

    const spawn = runtime.findSpawnPoint();
    expect(spawn.source).not.toBe("legacy-region-search");
    expect(spawn.tile).not.toEqual({ x: spawnLocation.anchor.x, z: spawnLocation.anchor.z });
    expect(runtime.isTileStandable(spawn.tile.x, spawn.tile.z)).toBe(true);
    const distance = Math.max(
      Math.abs(spawn.tile.x - spawnLocation.anchor.x),
      Math.abs(spawn.tile.z - spawnLocation.anchor.z),
    );
    expect(distance).toBeLessThanOrEqual(Math.max(4, spawnLocation.safeRadius));
  });

  it("锚点、周边与入口全被封死时直接报错，绝不静默回退", () => {
    const runtime = new WorldRuntime({ seedInput: SEEDS[0]! });
    const spawnLocation = runtime.locations.spawn();
    expect(spawnLocation).not.toBeNull();
    if (!spawnLocation) return;
    const rock = runtime.materials.idOf("mine.shale");
    const radius = Math.max(4, spawnLocation.safeRadius);
    for (let dx = -radius; dx <= radius; dx += 1) {
      for (let dz = -radius; dz <= radius; dz += 1) {
        const tileX = spawnLocation.anchor.x + dx;
        const tileZ = spawnLocation.anchor.z + dz;
        runtime.ensureChunkOfTile(tileX, tileZ);
        runtime.grid.setMaterial(tileX, tileZ, rock);
      }
    }
    runtime.ensureChunkOfTile(spawnLocation.entry.x, spawnLocation.entry.z);
    runtime.grid.setMaterial(spawnLocation.entry.x, spawnLocation.entry.z, rock);

    expect(() => runtime.findSpawnPoint()).toThrow(/拒绝回退到区域中心/);
  });

  it("旧版无 POI 世界走显式 legacy 路径，且同样经过真实网格校验", () => {
    const runtime = new WorldRuntime({
      seedInput: SEEDS[0]!,
      config: { locations: { ...DEFAULT_WORLDGEN_CONFIG.locations, enabled: false } },
    });
    expect(runtime.locations.size).toBe(0);
    const spawn = runtime.findSpawnPoint();
    expect(spawn.source).toBe("legacy-region-search");
    expect(spawn.locationId).toBeNull();
    expect(runtime.isTileStandable(spawn.tile.x, spawn.tile.z)).toBe(true);
    expect(runtime.terrain.queryCircle(spawn.x, spawn.z, PLAYER_TERRAIN_FOOTPRINT).blocked).toBe(false);
  });
});
