import { createWandState, type SpellCatalog, type WandDefinition } from "@spellweft/spell-core";
import { describe, expect, it } from "vitest";
import { PLAYER_DEFAULTS, TERRAIN_FOOTPRINT_LIMIT, terrainFootprint } from "../src/index";
import {
  createCombatState,
  createEnemy,
  findSpawnPosition,
  stepCombat,
  terrainPowerFromDamage,
  vec3,
  type CombatEvent,
  type CombatState,
  type EnemyDefinition,
  type TerrainCircleQuery,
  type TerrainExplosionOutcome,
  type TerrainRayHit,
  type TerrainService,
  type TerrainSolidity,
  type WeaponContext,
} from "../src/index";

/**
 * 战斗核心与地形的接触面测试。
 *
 * 用的是一个**假地形**（格子里有墙 / 空气 / 未知），目的不是测世界实现，
 * 而是钉住三件在集成里最容易坏掉的事：
 * 1. 未知区域不能当成空地（玩家/敌人/弹丸都会穿过去）；
 * 2. 快速弹丸不能穿墙（必须扫掠，而不是按帧采样）；
 * 3. 一次爆炸只写一次地形（不能重复挖洞，也不能由表现层写）。
 */
class FakeTerrain implements TerrainService {
  /** "x,z" → "solid" | "unloaded" */
  readonly cells = new Map<string, "solid" | "unloaded">();
  readonly explosions: { x: number; z: number; radius: number; power: number }[] = [];
  /** 打开后 explode 不摧毁任何格：模拟「爆炸能量不足以破开这面墙」 */
  immuneToExplosions = false;

  fill(x0: number, z0: number, x1: number, z1: number, state: "solid" | "unloaded" = "solid"): void {
    for (let x = x0; x <= x1; x += 1) {
      for (let z = z0; z <= z1; z += 1) this.cells.set(x + "," + z, state);
    }
  }

  private cellState(cellX: number, cellZ: number): "solid" | "unloaded" | "empty" {
    return this.cells.get(cellX + "," + cellZ) ?? "empty";
  }

  solidityAt(x: number, z: number): TerrainSolidity {
    return this.cellState(Math.floor(x), Math.floor(z));
  }

  queryCircle(x: number, z: number, radius: number): TerrainCircleQuery {
    const minX = Math.floor(x - radius);
    const maxX = Math.floor(x + radius);
    const minZ = Math.floor(z - radius);
    const maxZ = Math.floor(z + radius);
    let touchesUnloaded = false;
    const contacts: { normalX: number; normalZ: number; penetration: number }[] = [];
    for (let cellX = minX; cellX <= maxX; cellX += 1) {
      for (let cellZ = minZ; cellZ <= maxZ; cellZ += 1) {
        const state = this.cellState(cellX, cellZ);
        if (state === "solid") contacts.push({ normalX: 0, normalZ: 0, penetration: 0.01 });
        if (state === "unloaded") touchesUnloaded = true;
      }
    }
    return { blocked: contacts.length > 0, contacts, touchesUnloaded };
  }

  castRay(origin: { x: number; z: number }, delta: { x: number; z: number }, maxDistance: number): TerrainRayHit | null {
    const length = Math.hypot(delta.x, delta.z);
    if (length < 1e-9) return null;
    const ux = delta.x / length;
    const uz = delta.z / length;
    const stepSize = 0.05;
    let crossedUnloaded = false;
    for (let travelled = 0; travelled <= length + 1e-9; travelled += stepSize) {
      const x = origin.x + ux * travelled;
      const z = origin.z + uz * travelled;
      const state = this.solidityAt(x, z);
      if (state === "solid") return { distance: travelled, x, z, normalX: -ux, normalZ: -uz, crossedUnloaded };
      if (state === "unloaded") crossedUnloaded = true;
    }
    // 与真实适配层一致：只有「扫过未知区域」时才返回非 null，让调用方能保守处理
    if (crossedUnloaded) return { distance: maxDistance, x: origin.x + delta.x, z: origin.z + delta.z, normalX: 0, normalZ: 0, crossedUnloaded: true };
    return null;
  }

  damageCell(x: number, z: number, power: number): { remaining: number; removed: boolean } {
    const key = Math.floor(x) + "," + Math.floor(z);
    if (this.cells.get(key) !== "solid") return { remaining: 0, removed: false };
    // 假地形不做耐久累积：超过 1 点破坏力就算打穿，方便断言「直击有写地形」
    if (power <= 0) return { remaining: 1, removed: false };
    this.cells.delete(key);
    return { remaining: 0, removed: true };
  }

  explode(x: number, z: number, radius: number, power: number): TerrainExplosionOutcome {
    this.explosions.push({ x, z, radius, power });
    if (this.immuneToExplosions) return { cellsRemoved: 0, incomplete: false };
    let cellsRemoved = 0;
    for (const key of [...this.cells.keys()]) {
      const [cellX, cellZ] = key.split(",").map(Number) as [number, number];
      if (Math.hypot(cellX + 0.5 - x, cellZ + 0.5 - z) > radius) continue;
      this.cells.delete(key);
      cellsRemoved += 1;
    }
    return { cellsRemoved, incomplete: false };
  }
}

const bolt: Extract<SpellCatalog[string], { kind: "projectile" }> = {
  id: "p.bolt",
  name: "测试直射弹",
  kind: "projectile",
  manaCost: 5,
  castDelayDelta: 0,
  rechargeDelta: 0,
  element: "arcane",
  damage: 10,
  speed: 120,
  radius: 0.35,
  lifetime: 3,
};

const fireball: Extract<SpellCatalog[string], { kind: "projectile" }> = {
  ...bolt,
  id: "p.fireball",
  name: "测试火球",
  damage: 40,
  speed: 60,
  lifetime: 3,
  explosion: { radius: 2.4, damage: 40, falloff: 0.4 },
};

const catalog: SpellCatalog = { [bolt.id]: bolt, [fireball.id]: fireball };

function makeWand(): WandDefinition {
  return {
    id: "wand.terrain",
    name: "地形测试法杖",
    capacity: 3,
    shuffle: false,
    spellsPerCast: 1,
    castDelay: 0.05,
    rechargeTime: 0.1,
    manaMax: 500,
    manaRegen: 50,
    spread: 0,
  };
}

function makeState(slot: string, terrain: TerrainService, position = vec3(0, 0, 0)): CombatState {
  const wand = makeWand();
  const weapon: WeaponContext = {
    catalog,
    wand,
    build: { wandId: wand.id, slots: [slot, null, null] },
    state: createWandState(wand),
  };
  return createCombatState({ weapon, arenaHalfSize: 200, playerPosition: position, spawn: null, terrain });
}

const dummy: EnemyDefinition = {
  id: "t.stump",
  name: "木桩",
  maxHp: 200,
  speed: 0,
  radius: 0.5,
  attackDamage: 0,
  attackRange: 1,
  attackCooldown: 1,
  color: "#ffffff",
  behavior: "melee",
  xp: 0,
};

/** 手动朝 +X 开火：不依赖自动锁敌，也不需要场上有敌人 */
const manualFire = (x: number, z: number) => ({
  moveX: 0,
  moveZ: 0,
  dash: false,
  cast: {
    wantsToFire: true,
    aimDirection: { x, y: 0, z },
    targetId: null,
    aimSource: "manual" as const,
    mode: "manual" as const,
  },
});

describe("未知区域不等于空地", () => {
  it("未加载区块挡住玩家移动（不会被当成可通行）", () => {
    const terrain = new FakeTerrain();
    terrain.fill(2, -4, 4, 4, "unloaded");
    const state = makeState("p.bolt", terrain);

    for (let index = 0; index < 120; index += 1) {
      stepCombat(state, { moveX: 1, moveZ: 0, dash: false }, 1 / 60);
    }
    // 玩家半径 0.55，撞到 x=2 的未知区块边界前必须停下
    expect(state.player.position.x).toBeLessThan(2);
    expect(state.player.position.x).toBeGreaterThan(0.5);
  });

  it("实心地形挡住玩家，但允许沿墙滑动", () => {
    const terrain = new FakeTerrain();
    terrain.fill(3, -40, 5, 40); // 一整堵墙：+X 方向必然被挡
    const state = makeState("p.bolt", terrain);

    for (let index = 0; index < 180; index += 1) {
      stepCombat(state, { moveX: 1, moveZ: 1, dash: false }, 1 / 60);
    }
    expect(state.player.position.x).toBeLessThan(3);
    // z 方向没有被挡：分轴滑动生效，玩家沿着墙往上滑而不是被粘住
    expect(state.player.position.z).toBeGreaterThan(1);
  });
});

describe("弹丸与地形", () => {
  it("高速弹丸打不穿墙：停在墙面并产生 terrain-hit", () => {
    const terrain = new FakeTerrain();
    terrain.fill(6, -4, 6, 4);
    const state = makeState("p.bolt", terrain);

    const events: CombatEvent[] = [];
    for (let index = 0; index < 30; index += 1) {
      stepCombat(state, manualFire(1, 0), 1 / 60);
      events.push(...state.events.splice(0, state.events.length));
    }

    const hits = events.filter((event) => event.type === "terrain-hit");
    expect(hits.length).toBeGreaterThan(0);
    const hit = hits[0];
    if (hit?.type !== "terrain-hit") return;
    // 弹丸速度 120，一步 2 单位：如果按帧采样会直接越过 x=6 的墙。
    // 命中点落在墙面附近就证明扫掠生效（越过去的话这里会是 8 附近）。
    expect(hit.position.x).toBeGreaterThan(5.5);
    expect(hit.position.x).toBeLessThan(6.5);
    expect(hit.normalX).toBeCloseTo(-1, 1);
  });

  it("撞墙的爆炸弹只写一次地形，且破坏力按伤害换算", () => {
    const terrain = new FakeTerrain();
    terrain.fill(6, -4, 6, 4);
    const state = makeState("p.fireball", terrain);

    for (let index = 0; index < 60; index += 1) {
      stepCombat(state, manualFire(1, 0), 1 / 60);
    }

    expect(terrain.explosions.length).toBeGreaterThan(0);
    const first = terrain.explosions[0];
    expect(first?.power).toBe(terrainPowerFromDamage(40));
    expect(first?.radius).toBe(2.4);
  });

  it("爆炸没削掉任何格子时不发 terrain-explosion（不演「墙被炸开」）", () => {
    const terrain = new FakeTerrain();
    terrain.immuneToExplosions = true;
    terrain.fill(6, -4, 6, 4);
    const state = makeState("p.fireball", terrain);

    const events: CombatEvent[] = [];
    for (let index = 0; index < 60; index += 1) {
      stepCombat(state, manualFire(1, 0), 1 / 60);
      events.push(...state.events.splice(0, state.events.length));
    }

    // 爆炸本身照常结算（敌人/冲击波要照打），只是没有地形破坏结果
    expect(terrain.explosions.length).toBeGreaterThan(0);
    expect(events.some((event) => event.type === "explosion")).toBe(true);
    expect(events.some((event) => event.type === "terrain-explosion")).toBe(false);
  });

  it("爆炸后的地形立刻反映到碰撞查询（墙被打穿就能走过去）", () => {
    const terrain = new FakeTerrain();
    terrain.fill(2, -1, 2, 1); // 一格厚的薄墙
    const state = makeState("p.fireball", terrain);
    expect(terrain.solidityAt(2.5, 0)).toBe("solid");

    const events: CombatEvent[] = [];
    for (let index = 0; index < 60; index += 1) {
      stepCombat(state, manualFire(1, 0), 1 / 60);
      events.push(...state.events.splice(0, state.events.length));
    }

    // 同一次模拟里，墙被炸掉后查询结果必须立刻变（不能等「下一帧同步」）
    expect(terrain.solidityAt(2.5, 0)).toBe("empty");
    const terrainBlasts = events.filter((event) => event.type === "terrain-explosion");
    expect(terrainBlasts.length).toBe(1);
    const blast = terrainBlasts[0];
    if (blast?.type === "terrain-explosion") expect(blast.cellsRemoved).toBeGreaterThan(0);

    // 墙没了，玩家此刻应该能走过去
    for (let index = 0; index < 120; index += 1) {
      stepCombat(state, { moveX: 1, moveZ: 0, dash: false }, 1 / 60);
      state.events.length = 0;
    }
    expect(state.player.position.x).toBeGreaterThan(2.6);
  });
});

describe("直击破坏地形", () => {
  it("不带爆炸的直射弹也能把墙打穿（便宜法术同样改变地形）", () => {
    const terrain = new FakeTerrain();
    terrain.fill(3, -1, 3, 1);
    const state = makeState("p.bolt", terrain);

    const events: CombatEvent[] = [];
    for (let index = 0; index < 30; index += 1) {
      stepCombat(state, manualFire(1, 0), 1 / 60);
      events.push(...state.events.splice(0, state.events.length));
    }

    const hits = events.filter((event) => event.type === "terrain-hit");
    expect(hits.length).toBeGreaterThan(0);
    // 假地形里任何正破坏力都算打穿：这里断言的是「直击确实写了地形」
    expect(terrain.solidityAt(3.5, 0)).toBe("empty");
  });
});

describe("刷怪与地形", () => {
  it("不会把敌人刷进实心地形或未加载区块", () => {
    const terrain = new FakeTerrain();
    // +X 半边是实心岩壁：环形采样落在这里的候选必须被拒绝
    terrain.fill(0, -40, 40, 40, "solid");

    const state = makeState("p.bolt", terrain);
    state.spawn = {
      melee: dummy,
      ranged: dummy,
      stages: [{ from: 0, target: 3, interval: 0.1, rangedRatio: 0, batch: 1 }],
      minDistance: 5,
      maxDistance: 12,
      maxAlive: 8,
    };

    for (let index = 0; index < 120; index += 1) {
      stepCombat(state, { moveX: -1, moveZ: 0, dash: false }, 1 / 60);
    }

    for (const enemy of state.enemies) {
      expect(terrain.solidityAt(enemy.position.x, enemy.position.z)).toBe("empty");
    }
    // 环形采样 + 地形校验：至少能刷出怪，否则说明校验过严
    expect(state.enemies.length).toBeGreaterThan(0);
  });

  it("findSpawnPosition 在有上界时贴住玩家，不会散落到视野之外", () => {
    const terrain = new FakeTerrain();
    const state = makeState("p.bolt", terrain);
    const config = {
      melee: dummy,
      ranged: dummy,
      stages: [],
      minDistance: 6,
      maxDistance: 10,
      maxAlive: 4,
    };

    for (let index = 0; index < 40; index += 1) {
      const position = findSpawnPosition(state, config);
      const distance = Math.hypot(position.x - state.player.position.x, position.z - state.player.position.z);
      expect(distance).toBeGreaterThanOrEqual(6 - 1e-6);
      expect(distance).toBeLessThanOrEqual(10 + 1e-6);
    }
  });
});

describe("敌人不穿墙", () => {
  it("墙后的敌人被地形挡住，不会穿过墙体", () => {
    const terrain = new FakeTerrain();
    terrain.fill(4, -20, 4, 20); // 玩家与世界之间的一堵长墙
    const state = makeState("p.bolt", terrain);
    const enemy = createEnemy(1, { ...dummy, speed: 4, attackRange: 1.2, behavior: "melee" }, vec3(10, 0, 0));
    state.enemies.push(enemy);

    // 明确「不开火」：这里测的是敌人寻路受地形阻挡，不要被自动施法打乱
    const holdFire = {
      moveX: 0,
      moveZ: 0,
      dash: false,
      cast: { wantsToFire: false, aimDirection: null, targetId: null, aimSource: "none" as const, mode: "auto" as const },
    };
    for (let index = 0; index < 300; index += 1) {
      stepCombat(state, holdFire, 1 / 60);
      state.events.length = 0;
    }

    expect(enemy.position.x).toBeGreaterThan(5);
    expect(enemy.alive).toBe(true);
  });
});

describe("地形足迹", () => {
  it("足迹上限只缩小不放大，且玩家足迹小于半格", () => {
    expect(TERRAIN_FOOTPRINT_LIMIT).toBeLessThan(0.5);
    expect(terrainFootprint(PLAYER_DEFAULTS.radius)).toBe(TERRAIN_FOOTPRINT_LIMIT);
    // 比上限还小的实体保持原样（小怪不该被放大）
    expect(terrainFootprint(0.3)).toBe(0.3);
    // 非法输入回退到上限，而不是 0（0 会让实体卡在体素边界上）
    expect(terrainFootprint(0)).toBe(TERRAIN_FOOTPRINT_LIMIT);
    expect(terrainFootprint(Number.NaN)).toBe(TERRAIN_FOOTPRINT_LIMIT);
  });

  it("玩家能穿过 1 格宽的走廊（战斗半径 0.55 但地形足迹被限制）", () => {
    const terrain = new FakeTerrain();
    // z ∈ [-1, 0) 是一条 1 格宽的通道，两侧全是墙
    terrain.fill(-40, 1, 40, 40);
    terrain.fill(-40, -40, 40, -2);
    const state = makeState("p.fireball", terrain, vec3(-6, 0, -0.5));
    for (let index = 0; index < 180; index += 1) {
      stepCombat(state, { moveX: 1, moveZ: 0, dash: false }, 1 / 60);
      state.events.length = 0;
    }
    // 3 秒 × 6.5 速 ≈ 19 格；这里只要求「没被走廊卡住」
    expect(state.player.position.x).toBeGreaterThan(6);
    expect(state.player.position.z).toBeCloseTo(-0.5, 6);
  });
});
