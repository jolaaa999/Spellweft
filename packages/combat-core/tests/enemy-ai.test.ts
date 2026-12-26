import { createWandState, type SpellCatalog, type WandDefinition } from "@spellweft/spell-core";
import { describe, expect, it } from "vitest";
import {
  createCombatState,
  drainEvents,
  pauseRun,
  spawnEnemy,
  stepCombat,
  vec3,
  type CastIntent,
  type CombatEvent,
  type CombatState,
  type EnemyDefinition,
  type EnemyState,
  type SpawnConfig,
  type TerrainCircleQuery,
  type TerrainExplosionOutcome,
  type TerrainRayHit,
  type TerrainService,
  type TerrainSolidity,
  type WeaponContext,
} from "../src/index";

/**
 * 敌人 AI 0.1 的行为验收。
 *
 * 这里刻意**不测表现层**：只验证「决策 + 既有 Combat Core 解算」这一条链路，
 * 因为验收要求是「玩家能靠走位/闪避/选时机活下来」，那全部可归结为
 * 位移、预警、攻击节奏与伤害结算四件事。
 *
 * 所有断言都不读时钟、不读 Math.random：同一份种子 + 同一串输入必须得到同一结果。
 */

const bolt = {
  id: "s.bolt",
  name: "测试弹丸",
  kind: "projectile" as const,
  manaCost: 1,
  castDelayDelta: 0,
  rechargeDelta: 0,
  element: "arcane" as const,
  damage: 5,
  speed: 40,
  radius: 0.3,
  lifetime: 2,
};

const heavy = { ...bolt, id: "s.heavy", damage: 400, speed: 80, lifetime: 3 };
/** 中等伤害：能打出明显击退，又不至于一发秒掉测试敌人 */
const shove = { ...bolt, id: "s.shove", damage: 20, speed: 50 };

const catalog: SpellCatalog = { [bolt.id]: bolt, [heavy.id]: heavy, [shove.id]: shove };

function makeWand(castDelay: number): WandDefinition {
  return {
    id: "wand.ai",
    name: "AI 测试法杖",
    capacity: 2,
    shuffle: false,
    spellsPerCast: 1,
    castDelay,
    rechargeTime: 0.1,
    manaMax: 999,
    manaRegen: 200,
    spread: 0,
  };
}

/** 不施法的意图：AI 测试里玩家只走位，避免弹丸击退/击杀干扰行为断言 */
const NO_FIRE: CastIntent = { wantsToFire: false, aimDirection: null, targetId: null, aimSource: "none", mode: "auto" };

function makeState(options: { spell?: string; terrain?: TerrainService | null; half?: number } = {}): CombatState {
  const wand = makeWand(0.05);
  const weapon: WeaponContext = {
    catalog,
    wand,
    build: { wandId: wand.id, slots: [options.spell ?? bolt.id, null] },
    state: createWandState(wand),
  };
  return createCombatState({ weapon, arenaHalfSize: options.half ?? 24, terrain: options.terrain ?? null });
}

type Step = { moveX?: number; moveZ?: number; fire?: boolean };

/** 跑固定步长，返回期间的全部事件 */
function run(state: CombatState, steps: number, step: Step = {}): CombatEvent[] {
  const events: CombatEvent[] = [];
  for (let index = 0; index < steps; index += 1) {
    stepCombat(
      state,
      {
        moveX: step.moveX ?? 0,
        moveZ: step.moveZ ?? 0,
        dash: false,
        cast: step.fire ? undefined : NO_FIRE,
      },
      1 / 60,
    );
    events.push(...drainEvents(state));
  }
  return events;
}

function distanceToPlayer(state: CombatState, enemyIndex = 0): number {
  const enemy = state.enemies[enemyIndex];
  if (!enemy) return Number.POSITIVE_INFINITY;
  return Math.hypot(enemy.position.x - state.player.position.x, enemy.position.z - state.player.position.z);
}

function attackSpec(id: string, overrides: Record<string, unknown>) {
  return {
    id,
    kind: "melee" as const,
    damage: 5,
    windup: 0.4,
    cooldown: 1,
    minRange: 0,
    maxRange: 2,
    shape: "circle" as const,
    telegraphRadius: 2,
    radius: 1.6,
    recovery: 0.15,
    ...overrides,
  };
}

/** A. 史莱姆：突进 + 贴身 */
const SLIME: EnemyDefinition = {
  id: "test.slime",
  name: "测试史莱姆",
  maxHp: 200,
  speed: 2,
  radius: 0.6,
  attackDamage: 5,
  attackRange: 2,
  attackCooldown: 1,
  color: "#65a30d",
  behavior: "melee",
  archetype: "slime",
  xp: 1,
  attacks: [
    attackSpec("slime.flop", { kind: "melee", damage: 5, windup: 0.2, maxRange: 2.2 }),
    attackSpec("slime.rush", {
      kind: "rush",
      damage: 8,
      windup: 0.4,
      cooldown: 3,
      minRange: 2.2,
      maxRange: 9,
      shape: "line",
      telegraphRadius: 6,
      radius: 0.9,
      dashSpeed: 10,
      dashDuration: 0.3,
      recovery: 0.3,
    }),
  ],
};

/** B. 弓手：保持距离 + 射击 */
const ARCHER: EnemyDefinition = {
  id: "test.archer",
  name: "测试弓手",
  maxHp: 200,
  speed: 3,
  radius: 0.5,
  attackDamage: 5,
  attackRange: 14,
  attackCooldown: 2,
  color: "#e2e8f0",
  behavior: "ranged",
  archetype: "archer",
  preferredRange: 9,
  xp: 1,
  attacks: [
    attackSpec("archer.shoot", {
      kind: "shoot",
      damage: 6,
      windup: 0.3,
      cooldown: 2,
      minRange: 4.5,
      maxRange: 14,
      shape: "line",
      telegraphRadius: 4,
      projectile: { damage: 6, speed: 16, radius: 0.3, lifetime: 2 },
    }),
  ],
};

/** C. 法师：弹丸 + 落点范围技 */
const MAGE: EnemyDefinition = {
  id: "test.mage",
  name: "测试法师",
  maxHp: 200,
  speed: 2.4,
  radius: 0.5,
  attackDamage: 5,
  attackRange: 12,
  attackCooldown: 1,
  color: "#a78bfa",
  behavior: "ranged",
  archetype: "mage",
  preferredRange: 8,
  xp: 1,
  attacks: [
    attackSpec("mage.bolt", {
      kind: "bolt",
      damage: 6,
      windup: 0.3,
      cooldown: 1.2,
      minRange: 2,
      maxRange: 12,
      shape: "line",
      telegraphRadius: 3,
      projectile: { damage: 6, speed: 14, radius: 0.35, lifetime: 2.5 },
    }),
    attackSpec("mage.nova", {
      kind: "aoe",
      damage: 14,
      windup: 0.5,
      cooldown: 2.4,
      minRange: 0,
      maxRange: 9,
      shape: "ring",
      telegraphRadius: 2.2,
      radius: 2.2,
    }),
  ],
};

/** Boss：冲锋 + 弹幕，二阶段开放连招 */
const GUARDIAN: EnemyDefinition = {
  id: "test.guardian",
  name: "测试守卫",
  maxHp: 100,
  speed: 2,
  radius: 1.2,
  attackDamage: 10,
  attackRange: 4,
  attackCooldown: 2,
  color: "#7c3aed",
  behavior: "ranged",
  archetype: "guardian",
  isBoss: true,
  preferredRange: 5,
  xp: 10,
  ai: { enrageAt: 0.5, enrageCooldownScale: 0.6 },
  attacks: [
    attackSpec("guardian.barrage", {
      kind: "barrage",
      damage: 4,
      windup: 0.3,
      cooldown: 4,
      minRange: 4,
      maxRange: 20,
      shape: "fan",
      telegraphRadius: 9,
      radius: 0.4,
      count: 3,
      spread: 0.4,
      projectile: { damage: 4, speed: 12, radius: 0.35, lifetime: 3 },
    }),
    attackSpec("guardian.charge", {
      kind: "charge",
      damage: 10,
      windup: 0.3,
      cooldown: 5,
      minRange: 4,
      maxRange: 16,
      shape: "line",
      telegraphRadius: 8,
      radius: 1.2,
      dashSpeed: 12,
      dashDuration: 0.2,
      followUpId: "guardian.barrage",
      followUpMinPhase: 2,
    }),
  ],
};

/** 假地形：只关心「这格是不是实心」，用来验证敌人不会穿墙 */
class FakeTerrain implements TerrainService {
  private readonly cells = new Set<string>();

  fill(x0: number, z0: number, x1: number, z1: number): void {
    for (let x = x0; x <= x1; x += 1) {
      for (let z = z0; z <= z1; z += 1) this.cells.add(x + "," + z);
    }
  }

  solidityAt(x: number, z: number): TerrainSolidity {
    return this.cells.has(Math.floor(x) + "," + Math.floor(z)) ? "solid" : "empty";
  }

  queryCircle(x: number, z: number, radius: number): TerrainCircleQuery {
    const contacts: { normalX: number; normalZ: number; penetration: number }[] = [];
    for (let cellX = Math.floor(x - radius); cellX <= Math.floor(x + radius); cellX += 1) {
      for (let cellZ = Math.floor(z - radius); cellZ <= Math.floor(z + radius); cellZ += 1) {
        if (this.cells.has(cellX + "," + cellZ)) contacts.push({ normalX: 0, normalZ: 0, penetration: 0.01 });
      }
    }
    return { blocked: contacts.length > 0, contacts, touchesUnloaded: false };
  }

  castRay(origin: { x: number; z: number }, delta: { x: number; z: number }, _maxDistance: number): TerrainRayHit | null {
    const length = Math.hypot(delta.x, delta.z);
    if (length < 1e-9) return null;
    const ux = delta.x / length;
    const uz = delta.z / length;
    for (let travelled = 0; travelled <= length; travelled += 0.05) {
      const x = origin.x + ux * travelled;
      const z = origin.z + uz * travelled;
      if (this.solidityAt(x, z) === "solid") {
        return { distance: travelled, x, z, normalX: -ux, normalZ: -uz, crossedUnloaded: false };
      }
    }
    return null;
  }

  damageCell(): { remaining: number; removed: boolean } {
    return { remaining: 1, removed: false };
  }

  explode(): TerrainExplosionOutcome {
    return { cellsRemoved: 0, incomplete: false };
  }
}

describe("敌人 AI · 行为状态机", () => {
  it("史莱姆会靠近玩家，并在突进距离内起手（直线预警）", () => {
    const state = makeState();
    spawnEnemy(state, SLIME, vec3(10, 0, 0));
    const start = distanceToPlayer(state);

    // 事件必须从第 0 步就收：第一发突进可能在接近过程中就打完了
    const events = run(state, 300);
    expect(distanceToPlayer(state)).toBeLessThan(start - 1);

    const telegraph = events.find(
      (event): event is Extract<CombatEvent, { type: "enemy-telegraph" }> => event.type === "enemy-telegraph" && event.attack === "rush",
    );
    expect(telegraph).toBeDefined();
    expect(telegraph?.shape).toBe("line");
    // 预警必须给玩家足够的反应时间，否则等于没有预警
    expect(telegraph?.duration ?? 0).toBeGreaterThanOrEqual(0.35);
  });

  it("突进方向在前摇开始时锁定：玩家走开也不会追着改方向", () => {
    const state = makeState();
    spawnEnemy(state, SLIME, vec3(7, 0, 0));
    const events = run(state, 90);
    const telegraph = events.find(
      (event): event is Extract<CombatEvent, { type: "enemy-telegraph" }> => event.type === "enemy-telegraph" && event.attack === "rush",
    );
    expect(telegraph).toBeDefined();

    const lockedAimX = state.enemies[0]?.ai.aimX ?? 0;
    run(state, 20, { moveZ: 1 });
    // 玩家横向移动之后，锁定方向不变：这正是「看到预警横移就能躲」的前提
    expect(state.enemies[0]?.ai.aimX).toBeCloseTo(lockedAimX, 5);
  });

  it("弓手贴脸会后撤，距离合适才射击，且受冷却限制", () => {
    const close = makeState();
    spawnEnemy(close, ARCHER, vec3(1.2, 0, 0));
    const before = distanceToPlayer(close);
    run(close, 90);
    expect(distanceToPlayer(close)).toBeGreaterThan(before + 1);

    const far = makeState();
    spawnEnemy(far, ARCHER, vec3(9, 0, 0));
    const events = run(far, 600);
    const shots = events.filter((event) => event.type === "enemy-fired");
    expect(shots.length).toBeGreaterThan(0);
    // 冷却 2 秒 + 前摇 0.3 秒：10 秒最多 5 发（给一点边界余量）
    expect(shots.length).toBeLessThanOrEqual(6);
    // 站桩不动的玩家必须真的挨打：说明弹丸走的是既有命中结算，而不是「只有音效」
    expect(events.some((event) => event.type === "player-hit")).toBe(true);
  });

  it("法师会轮转弹丸与落点范围技", () => {
    const state = makeState();
    spawnEnemy(state, MAGE, vec3(6, 0, 0));
    const events = run(state, 600);
    const kinds = new Set(
      events
        .filter((event): event is Extract<CombatEvent, { type: "enemy-telegraph" }> => event.type === "enemy-telegraph")
        .map((event) => event.attack),
    );
    expect(kinds.has("bolt")).toBe(true);
    expect(kinds.has("aoe")).toBe(true);
    expect(events.some((event) => event.type === "enemy-aoe")).toBe(true);
  });

  it("范围技落点在前摇时锁定：玩家走出圈就不掉血", () => {
    const state = makeState();
    const mage: EnemyDefinition = { ...MAGE, attacks: MAGE.attacks?.filter((attack) => attack.id === "mage.nova") };
    spawnEnemy(state, mage, vec3(5, 0, 0));

    // 先跑到第一发范围技的预警出现
    let steps = 0;
    let telegraph: Extract<CombatEvent, { type: "enemy-telegraph" }> | undefined;
    while (steps < 600 && !telegraph) {
      const events = run(state, 1);
      telegraph = events.find(
        (event): event is Extract<CombatEvent, { type: "enemy-telegraph" }> => event.type === "enemy-telegraph" && event.attack === "aoe",
      );
      steps += 1;
    }
    expect(telegraph).toBeDefined();
    const hpBefore = state.player.hp;

    // 直接离开落点（模拟玩家已经走出去），剩下的前摇里不应该再产生伤害
    state.player.position.x += 12;
    state.player.position.z += 12;
    const events = run(state, 120);
    const aoe = events.find((event): event is Extract<CombatEvent, { type: "enemy-aoe" }> => event.type === "enemy-aoe");
    expect(aoe).toBeDefined();
    expect(aoe?.hit).toBe(false);
    expect(state.player.hp).toBe(hpBefore);
  });

  it("受击硬直不会取消已经起手的前摇（预警必须诚实）", () => {
    const state = makeState();
    spawnEnemy(state, ARCHER, vec3(9, 0, 0));
    let enemy = state.enemies[0];
    let seen = false;
    for (let index = 0; index < 240 && !seen; index += 1) {
      run(state, 1);
      enemy = state.enemies[0];
      if (enemy && enemy.windupTimer > 0) seen = true;
    }
    expect(seen).toBe(true);
    const windupBefore = enemy?.windupTimer ?? 0;

    // 蓄力期间被击中：硬直生效，但前摇计时不能重置成 0 或翻倍
    if (enemy) {
      enemy.hp -= 1;
      enemy.ai.hurtLeft = 0.25;
    }
    run(state, 1);
    const after = state.enemies[0];
    expect(after?.windupTimer ?? 0).toBeGreaterThan(0);
    expect(after?.windupTimer ?? 0).toBeLessThanOrEqual(windupBefore + 1e-6);
  });

  it("死亡敌人不会继续攻击", () => {
    const state = makeState();
    spawnEnemy(state, ARCHER, vec3(9, 0, 0));
    const enemy = state.enemies[0];
    if (enemy) {
      enemy.hp = 0;
      enemy.alive = false;
    }
    const events = run(state, 180);
    expect(events.some((event) => event.type === "enemy-telegraph")).toBe(false);
    expect(events.some((event) => event.type === "enemy-fired")).toBe(false);
    // 尸体必须被移出数组：留着「隐形尸体」会让后续的索敌与刷怪上限全部算错
    expect(state.enemies).toHaveLength(0);
  });

  it("暂停期间 AI 完全冻结", () => {
    const state = makeState();
    spawnEnemy(state, SLIME, vec3(8, 0, 0));
    run(state, 30);
    const before = { x: state.enemies[0]?.position.x ?? 0, time: state.enemies[0]?.ai.stateTime ?? 0 };
    pauseRun(state);
    run(state, 60);
    expect(state.enemies[0]?.position.x).toBeCloseTo(before.x, 6);
    expect(state.enemies[0]?.ai.stateTime).toBeCloseTo(before.time, 6);
  });

  it("撞墙不会穿过去（地形阻挡对所有原型生效）", () => {
    const terrain = new FakeTerrain();
    terrain.fill(8, -6, 8, 6);
    const state = makeState({ terrain, half: 24 });
    // 玩家在墙后，敌人只能绕行或贴墙停住，绝不能出现在墙的另一侧
    state.player.position.x = 14;
    spawnEnemy(state, SLIME, vec3(4, 0, 0));
    let maxX = -Infinity;
    for (let index = 0; index < 360; index += 1) {
      run(state, 1);
      maxX = Math.max(maxX, state.enemies[0]?.position.x ?? -Infinity);
    }
    expect(maxX).toBeLessThan(8.2);
  });

  it("被击退的敌人会被推开，并短暂进入硬直", () => {
    const state = makeState({ spell: shove.id });
    spawnEnemy(state, SLIME, vec3(4, 0, 0));
    const enemy = state.enemies[0];

    // 一步一步跑，命中那一帧立刻读状态：击退是「位移 + 硬直」，会很快衰减掉
    let hitAtX = Number.NaN;
    let staggered = false;
    let hit = false;
    for (let index = 0; index < 60; index += 1) {
      const xBefore = enemy?.position.x ?? 0;
      const events = run(state, 1, { fire: true });
      if (events.some((event) => event.type === "projectile-hit")) {
        hit = true;
        hitAtX = xBefore;
        staggered = (enemy?.knockbackLeft ?? 0) > 0 && (enemy?.ai.hurtLeft ?? 0) > 0;
        break;
      }
    }
    expect(hit).toBe(true);
    // 击退与硬直是两件事：分开断言，避免「只要被推开就算有硬直」的假通过
    expect((enemy?.knockbackLeft ?? 0) > 0).toBe(true);
    expect((enemy?.ai.hurtLeft ?? 0) > 0).toBe(true);
    expect(staggered).toBe(true);

    // 敌人本来在朝玩家走（-x）：击退窗口内必须净向外移动，
    // 这个窗口只有 0.18 秒，所以要紧接着命中帧测，否则追击位移会把它抵掉
    run(state, 6);
    expect((enemy?.position.x ?? 0) > hitAtX + 0.05).toBe(true);
  });

  it("相同种子与输入得到完全一致的战斗过程（确定性）", () => {
    const simulate = () => {
      const state = makeState();
      spawnEnemy(state, SLIME, vec3(9, 0, 0));
      spawnEnemy(state, ARCHER, vec3(-9, 0, 3));
      run(state, 240, { moveX: 0.4, moveZ: -0.2 });
      return JSON.stringify(
        state.enemies.map((enemy) => ({
          x: Number(enemy.position.x.toFixed(5)),
          z: Number(enemy.position.z.toFixed(5)),
          behavior: enemy.ai.behavior,
          windup: Number(enemy.windupTimer.toFixed(5)),
          cooldowns: enemy.ai.cooldowns.map((value) => Number(value.toFixed(5))),
        })),
      );
    };
    expect(simulate()).toBe(simulate());
  });
});

describe("Boss · 遗迹守卫", () => {
  it("生命降到 50% 时进入第二阶段，只触发一次", () => {
    const state = makeState();
    spawnEnemy(state, GUARDIAN, vec3(6, 0, 0));
    const boss = state.enemies[0];
    expect(boss?.ai.phase).toBe(1);

    run(state, 10);
    if (boss) boss.hp = boss.maxHp * 0.4;
    const events = run(state, 120);
    const phaseEvents = events.filter((event) => event.type === "boss-phase");
    expect(phaseEvents).toHaveLength(1);
    expect(state.enemies[0]?.ai.phase).toBe(2);
    expect(state.boss.phase).toBe(2);
  });

  /**
   * 在「出手的那一帧」读冷却。
   *
   * 旧断言写的是「跑 400 步之后 cooldown ≤ 5」——冷却每帧都在递减，
   * 这个条件恒真，把 enrageCooldownScale 改成 1 也照样绿。
   * 现在改成抓「冷却从 0 跳到满值」的那一帧，直接比对 5.0 vs 3.0。
   */
  function captureChargeFire(state: CombatState, boss: EnemyState): { cooldown: number; pending: string | null } {
    const index = boss.attacks.findIndex((attack) => attack.id === "guardian.charge");
    let previous = boss.ai.cooldowns[index] ?? 0;
    for (let step = 0; step < 2400; step += 1) {
      run(state, 1);
      const current = boss.ai.cooldowns[index] ?? 0;
      if (current > previous + 0.5) return { cooldown: current, pending: boss.ai.pendingFollowUp };
      previous = current;
    }
    throw new Error("Boss 在 40 秒内没有放过冲锋");
  }

  it("第二阶段冷却更短：同一招从 5 秒缩短到 3 秒", () => {
    const phaseOneState = makeState();
    spawnEnemy(phaseOneState, GUARDIAN, vec3(6, 0, 0));
    const phaseOneBoss = phaseOneState.enemies[0];
    if (!phaseOneBoss) throw new Error("boss 没有生成");
    const phaseOne = captureChargeFire(phaseOneState, phaseOneBoss);
    expect(phaseOneBoss.ai.phase).toBe(1);
    expect(phaseOne.cooldown).toBeGreaterThan(4.5);
    expect(phaseOne.cooldown).toBeLessThanOrEqual(5.01);
    // Phase 1 的冲锋不接连招
    expect(phaseOne.pending).toBeNull();

    const phaseTwoState = makeState();
    spawnEnemy(phaseTwoState, GUARDIAN, vec3(6, 0, 0));
    const phaseTwoBoss = phaseTwoState.enemies[0];
    if (!phaseTwoBoss) throw new Error("boss 没有生成");
    phaseTwoBoss.hp = phaseTwoBoss.maxHp * 0.4;
    run(phaseTwoState, 1);
    expect(phaseTwoBoss.ai.phase).toBe(2);
    const phaseTwo = captureChargeFire(phaseTwoState, phaseTwoBoss);
    // 5 秒 × 0.6 = 3 秒；改回 1 就会变成 5，这条会红
    expect(phaseTwo.cooldown).toBeGreaterThan(2.5);
    expect(phaseTwo.cooldown).toBeLessThanOrEqual(3.01);
    // Phase 2 的冲锋接一发弹幕
    expect(phaseTwo.pending).toBe("guardian.barrage");
  });

  it("阶段阈值没有被放宽：血量 60% 仍是第一阶段", () => {
    const state = makeState();
    spawnEnemy(state, GUARDIAN, vec3(6, 0, 0));
    const boss = state.enemies[0];
    if (!boss) throw new Error("boss 没有生成");
    boss.hp = boss.maxHp * 0.6;
    run(state, 120);
    expect(boss.ai.phase).toBe(1);
    expect(state.boss.phase).toBe(1);

    boss.hp = boss.maxHp * 0.49;
    run(state, 2);
    expect(boss.ai.phase).toBe(2);
  });

  it("击杀 Boss 会写进结算数据，并只广播一次击败事件", () => {
    const state = makeState({ spell: heavy.id });
    spawnEnemy(state, GUARDIAN, vec3(4, 0, 0));
    const boss = state.enemies[0];
    if (boss) boss.hp = 1;

    const events = run(state, 120, { fire: true });
    const defeated = events.filter((event) => event.type === "boss-defeated");
    expect(defeated).toHaveLength(1);
    expect(state.boss.defeated).toBe(true);
    expect(state.run.bossDefeated).toBe(true);
    expect(state.run.bossName).toBe("测试守卫");
    // 击败之后不会因为同一帧重复结算再广播一次
    const later = run(state, 60);
    expect(later.some((event) => event.type === "boss-defeated")).toBe(false);
  });

  it("刷怪表到点会生成 Boss，并只生成一次", () => {
    const state = makeState();
    const config: SpawnConfig = {
      melee: SLIME,
      ranged: ARCHER,
      stages: [{ from: 0, target: 0, interval: 1, rangedRatio: 0, batch: 1 }],
      minDistance: 1,
      maxAlive: 4,
      boss: { definition: GUARDIAN, atSeconds: 0, minDistance: 4 },
    };
    state.spawn = config;
    const events = run(state, 60);
    expect(events.filter((event) => event.type === "boss-spawned")).toHaveLength(1);
    expect(state.boss.spawned).toBe(true);
    expect(state.enemies.filter((enemy) => enemy.isBoss)).toHaveLength(1);
  });

  /**
   * 仇恨的视线差异（ISSUE-20261101-014 的另一半）。
   *
   * 远程原型（弓手/法师）看不见玩家就不该开火——否则会隔着墙对射，
   * 玩家既看不到预警也无法反制；近战原型（P0 契约）必须照旧按距离仇恨，
   * 否则 World-Runtime 的「掘地怪挖墙逼近」会直接失效。
   */
  it("旧原型从刷怪环最远处出生也会追击（P0 没有仇恨距离）", () => {
    const state = makeState({ half: 48 });
    // 26 = apps/web 的 SPAWN_MAX_DISTANCE：旧实现在这个距离上直接朝玩家走
    spawnEnemy(state, SLIME, vec3(26, 0, 0));
    run(state, 30);
    const slime = state.enemies[0];
    expect(slime?.ai.behavior).not.toBe("idle");
    expect(slime?.ai.aggro).toBe(true);
    const before = distanceToPlayer(state);
    run(state, 120);
    expect(distanceToPlayer(state)).toBeLessThan(before - 1);
  });

  it("旧原型参数保持 P0：不吃硬直、不被击退", () => {
    const legacy: EnemyDefinition = {
      id: "test.legacy",
      name: "旧近战",
      maxHp: 40,
      speed: 2,
      radius: 0.6,
      attackDamage: 7,
      attackRange: 1.7,
      attackCooldown: 1.2,
      color: "#888888",
      behavior: "melee",
      xp: 1,
    };
    const state = makeState();
    spawnEnemy(state, legacy, vec3(9, 0, 0));
    const enemy = state.enemies[0];
    expect(enemy?.params.archetype).toBe("melee");
    expect(enemy?.params.hurtStagger).toBe(0);
    expect(enemy?.params.knockbackResist).toBe(1);
    // 仇恨不设上限：旧原型永远朝玩家走
    expect(enemy?.params.aggroRange).toBeGreaterThanOrEqual(999);
  });

  it("巡游不消耗战斗随机序列（同帧同种子的巡逻点仍可复现）", () => {
    const state = makeState({ half: 48 });
    // 40 米外：超出所有原型的仇恨范围，敌人只会巡游
    spawnEnemy(state, SLIME, vec3(40, 0, 0));
    const rngBefore = state.run.rng;
    run(state, 600);
    const slime = state.enemies[0];
    expect(slime?.ai.aggro).toBe(false);
    expect(slime?.ai.behavior).toBe("patrol");
    // 战斗中随机序列没有被巡逻「偷用」
    expect(state.run.rng).toBe(rngBefore);

    // 同种子重跑：巡逻路线必须完全一致（证明它走的是种子哈希而不是 Math.random）
    const replay = makeState({ half: 48 });
    spawnEnemy(replay, SLIME, vec3(40, 0, 0));
    run(replay, 600);
    expect(replay.enemies[0]?.position.x).toBe(slime?.position.x);
    expect(replay.enemies[0]?.position.z).toBe(slime?.position.z);
  });

  it("旧近战的落空判定仍是 attackRange * 1.25（2.20 米躲得掉）", () => {
    const legacy: EnemyDefinition = {
      id: "test.legacy.whiff",
      name: "旧近战（落空口径）",
      maxHp: 40,
      speed: 2,
      radius: 0.6,
      attackDamage: 7,
      attackRange: 1.7,
      attackCooldown: 1.2,
      color: "#888888",
      behavior: "melee",
      xp: 1,
    };

    /** 在敌人起手后把玩家放到指定距离，返回这一击是命中还是落空 */
    const strikeFrom = (distance: number) => {
      const state = makeState();
      spawnEnemy(state, legacy, vec3(4, 0, 0));
      let sawTelegraph = false;
      for (let step = 0; step < 900 && !sawTelegraph; step += 1) {
        sawTelegraph = run(state, 1).some((event) => event.type === "enemy-telegraph");
      }
      expect(sawTelegraph).toBe(true);
      const enemy = state.enemies[0];
      if (!enemy) throw new Error("敌人没有生成");
      // 前摇期间敌人站定，所以这个距离会一直保持到出手
      state.player.position.x = enemy.position.x + distance;
      state.player.position.z = enemy.position.z;
      const events = run(state, 40);
      return {
        hit: events.some((event) => event.type === "player-hit"),
        missed: events.some((event) => event.type === "enemy-attack-missed"),
      };
    };

    // attackRange 1.7 → 旧口径的落空线是 2.125：
    // 2.10 命中；2.20 必须落空（若退回 "半径 + 玩家半径 + 0.12" = 2.37 就会被判命中，这条会红）
    expect(strikeFrom(2.1).hit).toBe(true);
    expect(strikeFrom(2.2)).toEqual({ hit: false, missed: true });
  });

  it("突进落空会补一条扑空事件（不是静默收场）", () => {
    const state = makeState();
    // 9 米外起手：这个距离上 flop（maxRange 2.2）不可用，第一招必然是 rush
    spawnEnemy(state, SLIME, vec3(9, 0, 0));
    let telegraph = false;
    for (let step = 0; step < 900 && !telegraph; step += 1) {
      telegraph = run(state, 1).some((event) => event.type === "enemy-telegraph" && event.attack === "rush");
    }
    expect(telegraph).toBe(true);
    const enemy = state.enemies[0];
    if (!enemy) throw new Error("敌人没有生成");

    const events: CombatEvent[] = [];
    for (let step = 0; step < 90; step += 1) {
      // 冲刺期间一直把玩家放到 8 米外：这一下必定撞不到
      state.player.position.x = enemy.position.x + 8;
      state.player.position.z = enemy.position.z;
      events.push(...run(state, 1));
    }
    const missed = events.filter((event) => event.type === "enemy-attack-missed" && event.enemyId === enemy.id);
    expect(missed).toHaveLength(1);
    expect(events.some((event) => event.type === "player-hit")).toBe(false);
  });

  it("二阶段冲锋落空也会补扑空事件（连招不会吞掉它）", () => {
    const state = makeState();
    spawnEnemy(state, GUARDIAN, vec3(6, 0, 0));
    const boss = state.enemies[0];
    if (!boss) throw new Error("boss 没有生成");
    boss.hp = boss.maxHp * 0.4;
    run(state, 1);
    expect(boss.ai.phase).toBe(2);

    // 等它起手冲锋
    let chargeTelegraph = -1;
    let all: CombatEvent[] = [];
    for (let step = 0; step < 2400 && chargeTelegraph < 0; step += 1) {
      all = all.concat(run(state, 1));
      if (all.some((event) => event.type === "enemy-telegraph" && event.attack === "charge")) chargeTelegraph = 1;
    }
    expect(chargeTelegraph).toBe(1);

    const tail: CombatEvent[] = [];
    for (let step = 0; step < 300; step += 1) {
      state.player.position.x = boss.position.x + 12;
      state.player.position.z = boss.position.z;
      tail.push(...run(state, 1));
      if (tail.some((event) => event.type === "enemy-telegraph" && event.attack === "barrage")) break;
    }
    // 冲锋落空必须留下事件；同时二阶段的连招要真的接上
    expect(tail.some((event) => event.type === "enemy-attack-missed" && event.enemyId === boss.id)).toBe(true);
    expect(tail.some((event) => event.type === "enemy-telegraph" && event.attack === "barrage")).toBe(true);
  });

  it("远程原型隔墙不仇恨，近战原型隔墙照样追（P0 契约）", () => {
    const terrain = new FakeTerrain();
    terrain.fill(5, -4, 5, 4);

    const rangedState = makeState({ terrain });
    spawnEnemy(rangedState, ARCHER, vec3(12, 0, 0));
    const rangedEvents = run(rangedState, 90);
    const archer = rangedState.enemies[0];
    expect(archer?.ai.behavior).not.toBe("chase");
    expect(archer?.ai.aggro).toBe(false);
    expect(rangedEvents.some((event) => event.type === "enemy-telegraph")).toBe(false);
    expect(rangedEvents.some((event) => event.type === "enemy-fired")).toBe(false);

    const meleeState = makeState({ terrain });
    spawnEnemy(meleeState, SLIME, vec3(12, 0, 0));
    run(meleeState, 30);
    // 近战不需要视线：隔墙也要进入追击（撞墙后由战斗内核挖墙推进）
    expect(meleeState.enemies[0]?.ai.behavior).toBe("chase");
    expect(meleeState.enemies[0]?.ai.aggro).toBe(true);
  });
});
