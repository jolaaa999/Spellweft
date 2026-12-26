import { createWandState, type SpellCatalog, type WandDefinition } from "@spellweft/spell-core";
import { createCombatState, createEnemy, drainEvents, stepCombat, type CombatEvent, type CombatState, type EnemyDefinition, type WeaponContext } from "@spellweft/combat-core";
import { describe, expect, it } from "vitest";
import { WorldRuntime, createTerrainService } from "../src/index.ts";

/**
 * 战斗 ↔ 地形的真实链路测试（不是假地形）。
 *
 * 覆盖三件集成最容易出错的事：
 * 1. 手动施法能真的打到岩壁并把地形炸开；
 * 2. 自动施法在有地形的世界里不退化；
 * 3. 地形破坏不重复扣法力，也不会让弹丸穿墙。
 */

const fireball: Extract<SpellCatalog[string], { kind: "projectile" }> = {
  id: "p.terrain-fireball",
  name: "测试火球",
  kind: "projectile",
  manaCost: 12,
  castDelayDelta: 0,
  rechargeDelta: 0,
  element: "fire",
  damage: 40,
  speed: 70,
  radius: 0.5,
  lifetime: 3,
  explosion: { radius: 2.4, damage: 40, falloff: 0.4 },
};

/** 不带爆炸的直射弹：用来验证「便宜法术也能挖墙」 */
const bolt: Extract<SpellCatalog[string], { kind: "projectile" }> = {
  ...fireball,
  id: "p.terrain-bolt",
  name: "测试直射弹",
  manaCost: 4,
  damage: 30,
  speed: 100,
  explosion: undefined,
};

const catalog: SpellCatalog = { [fireball.id]: fireball, [bolt.id]: bolt };

function makeWeapon(slotId: string = fireball.id): WeaponContext {
  const wand: WandDefinition = {
    id: "wand.integration",
    name: "集成测试法杖",
    capacity: 2,
    shuffle: false,
    spellsPerCast: 1,
    castDelay: 0.15,
    rechargeTime: 0.2,
    manaMax: 500,
    manaRegen: 30,
    spread: 0,
  };
  return { catalog, wand, build: { wandId: wand.id, slots: [slotId, null] }, state: createWandState(wand) };
}

const dummy: EnemyDefinition = {
  id: "t.dummy",
  name: "木桩",
  maxHp: 500,
  speed: 0,
  radius: 0.5,
  attackDamage: 0,
  attackRange: 1,
  attackCooldown: 5,
  color: "#fff",
  behavior: "melee",
  xp: 0,
};

/** 会挖墙的敌人：验证「被挡住的敌人能自己开出路来」 */
const digger: EnemyDefinition = {
  ...dummy,
  id: "t.digger",
  name: "掘地怪",
  speed: 4,
  attackDamage: 24,
  attackRange: 1.2,
};

/** 读某个大格的微单元摘要；没细化返回 null。 */
function microSummary(runtime: WorldRuntime, cellX: number, cellZ: number) {
  const grid = runtime.grid;
  const block = grid.micro.blockForCell(cellX, cellZ);
  if (!block) return null;
  const layout = grid.micro.layout;
  return grid.micro.cellSummary(
    block,
    cellX - block.mx * layout.blockCells,
    cellZ - block.mz * layout.blockCells,
  );
}

/** 出生点周围找一对「开放格 + 相邻实心格」，用于对墙开火 */
interface WallPair {
  open: { x: number; z: number };
  wall: { x: number; z: number };
  wallCell: { cellX: number; cellZ: number };
}

function findWallPair(runtime: WorldRuntime): WallPair | null {
  const spawn = runtime.findSpawnPoint();
  runtime.ensureAround(spawn.x, spawn.z, 1);
  const spawnCell = runtime.worldToCell(spawn.x, spawn.z);
  const startX = spawnCell.cellX;
  const startZ = spawnCell.cellZ;
  for (let radius = 1; radius <= 12; radius += 1) {
    for (let dx = -radius; dx <= radius; dx += 1) {
      for (let dz = -radius; dz <= radius; dz += 1) {
        const cellX = startX + dx;
        const cellZ = startZ + dz;
        if (runtime.grid.getCellAtCell(cellX, cellZ).status !== "empty") continue;
        const neighbors: [number, number][] = [
          [cellX + 1, cellZ],
          [cellX - 1, cellZ],
          [cellX, cellZ + 1],
          [cellX, cellZ - 1],
        ];
        for (const [wallX, wallZ] of neighbors) {
          if (runtime.grid.getCellAtCell(wallX, wallZ).status === "solid") {
            return {
              open: { x: runtime.cellToWorldX(cellX), z: runtime.cellToWorldZ(cellZ) },
              wall: { x: runtime.cellToWorldX(wallX), z: runtime.cellToWorldZ(wallZ) },
              wallCell: { cellX: wallX, cellZ: wallZ },
            };
          }
        }
      }
    }
  }
  return null;
}

function makeState(runtime: WorldRuntime, position: { x: number; z: number }, slotId?: string): CombatState {
  return createCombatState({
    weapon: makeWeapon(slotId),
    arenaHalfSize: runtime.halfExtent(),
    playerPosition: { x: position.x, y: 0, z: position.z },
    spawn: null,
    terrain: createTerrainService(runtime.grid, runtime.gridOffset),
  });
}

describe("施法与地形", () => {
  it("手动施法能打中岩壁并把地形炸开（真链路）", () => {
    const runtime = new WorldRuntime({ seedInput: "spellweft-combat-terrain" });
    const pair = findWallPair(runtime);
    expect(pair).not.toBeNull();
    if (!pair) return;

    const state = makeState(runtime, pair.open);
    const dx = pair.wall.x - pair.open.x;
    const dz = pair.wall.z - pair.open.z;
    const length = Math.hypot(dx, dz);
    const intent = {
      moveX: 0,
      moveZ: 0,
      dash: false,
      cast: {
        wantsToFire: true,
        aimDirection: { x: dx / length, y: 0, z: dz / length },
        targetId: null,
        aimSource: "manual" as const,
        mode: "manual" as const,
      },
    };

    const events: CombatEvent[] = [];
    for (let index = 0; index < 120; index += 1) {
      stepCombat(state, intent, 1 / 60);
      events.push(...drainEvents(state));
    }

    const terrainHits = events.filter((event) => event.type === "terrain-hit");
    expect(terrainHits.length).toBeGreaterThan(0);
    const blasts = events.filter((event) => event.type === "terrain-explosion");
    expect(blasts.length).toBeGreaterThan(0);
    // 墙面被真的挖掉了：贴脸那一格已经不再是实心
    expect(runtime.grid.getCellAtCell(pair.wallCell.cellX, pair.wallCell.cellZ).status).not.toBe("solid");
  });

  it("不带爆炸的直射弹反复直击也能把岩壁打穿（真链路）", () => {
    const runtime = new WorldRuntime({ seedInput: "spellweft-dig" });
    const pair = findWallPair(runtime);
    expect(pair).not.toBeNull();
    if (!pair) return;

    const state = makeState(runtime, pair.open, bolt.id);
    const dx = pair.wall.x - pair.open.x;
    const dz = pair.wall.z - pair.open.z;
    const length = Math.hypot(dx, dz);
    const intent = {
      moveX: 0,
      moveZ: 0,
      dash: false,
      cast: {
        wantsToFire: true,
        aimDirection: { x: dx / length, y: 0, z: dz / length },
        targetId: null,
        aimSource: "manual" as const,
        mode: "manual" as const,
      },
    };

    expect(runtime.grid.getCellAtCell(pair.wallCell.cellX, pair.wallCell.cellZ).status).toBe("solid");
    const events: CombatEvent[] = [];
    for (let index = 0; index < 300; index += 1) {
      stepCombat(state, intent, 1 / 60);
      events.push(...drainEvents(state));
    }

    expect(events.some((event) => event.type === "terrain-hit")).toBe(true);
    // 直击现在挖的是格内的一条微单元隧道：大格仍是实心（周围还有岩石），
    // 但格内确实少了微单元——这正是「局部破坏」而不是「整格删除」的证据。
    expect(runtime.grid.isMicroRefinedAtCell(pair.wallCell.cellX, pair.wallCell.cellZ)).toBe(true);
    const summary = microSummary(runtime, pair.wallCell.cellX, pair.wallCell.cellZ);
    expect(summary).not.toBeNull();
    // 单格 solidCount 上限是 microPerCell² = 16；旧的 < 16*16 恒真，等于没测。
    expect(summary!.solidCount).toBeLessThan(16);
    expect(summary!.solidCount).toBeGreaterThan(0);
  });

  it("敌人被墙挡住会挖墙逼近（没有寻路时也能追上玩家）", () => {
    const runtime = new WorldRuntime({ seedInput: "spellweft-dig" });
    const pair = findWallPair(runtime);
    expect(pair).not.toBeNull();
    if (!pair) return;

    // 玩家站在墙的一侧，敌人墙对面一格
    const state = makeState(runtime, pair.open, bolt.id);
    const oppositeCell = {
      cellX: pair.wallCell.cellX + (pair.wallCell.cellX - runtime.worldToCell(pair.open.x, pair.open.z).cellX),
      cellZ: pair.wallCell.cellZ + (pair.wallCell.cellZ - runtime.worldToCell(pair.open.x, pair.open.z).cellZ),
    };
    const enemy = createEnemy(state.nextEnemyId++, digger, {
      x: runtime.cellToWorldX(oppositeCell.cellX),
      y: 0,
      z: runtime.cellToWorldZ(oppositeCell.cellZ),
    });
    state.enemies.push(enemy);

    const initialCells = runtime.grid.getCellAtCell(pair.wallCell.cellX, pair.wallCell.cellZ);
    expect(initialCells.status).toBe("solid");

    const holdFire = {
      moveX: 0,
      moveZ: 0,
      dash: false,
      cast: { wantsToFire: false, aimDirection: null, targetId: null, aimSource: "none" as const, mode: "auto" as const },
    };
    // 20 秒：硬岩（耐久 300）应该已经被挖穿，至少伤害累积到可见程度
    for (let index = 0; index < 1200; index += 1) {
      stepCombat(state, holdFire, 1 / 60);
      drainEvents(state);
    }

    // 旧断言看「整格伤害」；微单元化后整格可能一直实心（只挖出一个洞），
    // 真正该验证的是格内微单元被削掉了。
    const after = microSummary(runtime, pair.wallCell.cellX, pair.wallCell.cellZ);
    expect(after).not.toBeNull();
    expect(after!.solidCount).toBeLessThan(16);
  });

  it("每一次施法只扣一次法力（地形破坏不额外收费）", () => {
    const runtime = new WorldRuntime({ seedInput: "spellweft-mana-once" });
    const spawn = runtime.findSpawnPoint();
    runtime.ensureAround(spawn.x, spawn.z, 1);
    const state = makeState(runtime, spawn);
    const manaBefore = state.weapon.state.mana;

    const castCosts: number[] = [];
    for (let index = 0; index < 180; index += 1) {
      stepCombat(state, { moveX: 0, moveZ: 0, dash: false, cast: { wantsToFire: true, aimDirection: { x: 1, y: 0, z: 0 }, targetId: null, aimSource: "manual", mode: "manual" } }, 1 / 60);
      for (const event of drainEvents(state)) {
        if (event.type === "cast") castCosts.push(event.manaCost);
      }
    }

    expect(castCosts.length).toBeGreaterThan(0);
    const spent = castCosts.reduce((sum, cost) => sum + cost, 0);
    // 回蓝会往回补，所以只能用「花掉的总量 >= 单次费用」这种下界断言，
    // 真正的判据是：每次施法事件的费用必须等于法术表里的价格（没有被结算两遍）
    expect(castCosts.every((cost) => cost === fireball.manaCost)).toBe(true);
    expect(spent).toBeGreaterThan(0);
    expect(state.weapon.state.mana).toBeLessThanOrEqual(manaBefore);
  });

  it("自动施法在有地形的世界里不退化", () => {
    const runtime = new WorldRuntime({ seedInput: "spellweft-auto-terrain" });
    const spawn = runtime.findSpawnPoint();
    runtime.ensureAround(spawn.x, spawn.z, 1);
    const state = makeState(runtime, spawn);
    // 找一个开放格放木桩，保证自动锁敌有目标
    const spawnCell = runtime.worldToCell(spawn.x, spawn.z);
    let placed = false;
    for (let dx = 3; dx <= 8 && !placed; dx += 1) {
      const cellX = spawnCell.cellX + dx;
      const cellZ = spawnCell.cellZ;
      if (runtime.grid.getCellAtCell(cellX, cellZ).status !== "empty") continue;
      state.enemies.push(
        createEnemy(state.nextEnemyId++, dummy, { x: runtime.cellToWorldX(cellX), y: 0, z: runtime.cellToWorldZ(cellZ) }),
      );
      placed = true;
    }
    expect(placed).toBe(true);

    let casts = 0;
    for (let index = 0; index < 180; index += 1) {
      stepCombat(state, { moveX: 0, moveZ: 0, dash: false }, 1 / 60);
      for (const event of drainEvents(state)) if (event.type === "cast") casts += 1;
    }
    expect(casts).toBeGreaterThan(0);
  });
});
