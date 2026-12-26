import { createWandState, type SpellCatalog, type WandDefinition } from "@spellweft/spell-core";
import { describe, expect, it } from "vitest";
import {
  applyUpgrade,
  createCombatState,
  drainEvents,
  spawnEnemy,
  stepCombat,
  vec3,
  type CombatEvent,
  type CombatState,
  type EnemyDefinition,
  type InputCommand,
  type WeaponContext,
} from "../src/index";
import { SPELLS, APPRENTICE_WAND, STARTING_SLOTS, SPAWN_CONFIG } from "../../game-data/src/index";

/**
 * P0 战斗接入测试：多重施法生成多发、触发载荷的命中激活、追踪、去重与可复现。
 * 这些测试只验证「解释器给出的 CastPlan 被忠实执行」，不涉及渲染。
 */

const fire: Extract<SpellCatalog[string], { kind: "projectile" }> = {
  id: "p.fire",
  name: "测试火球",
  kind: "projectile",
  manaCost: 10,
  castDelayDelta: 0,
  rechargeDelta: 0,
  element: "fire",
  damage: 20,
  speed: 20,
  radius: 0.5,
  lifetime: 1.5,
};

const ice: Extract<SpellCatalog[string], { kind: "projectile" }> = {
  ...fire,
  id: "p.ice",
  name: "测试冰锥",
  damage: 12,
  speed: 30,
  manaCost: 8,
};

const homing: Extract<SpellCatalog[string], { kind: "modifier" }> = {
  id: "p.homing",
  name: "追踪",
  kind: "modifier",
  manaCost: 5,
  castDelayDelta: 0,
  rechargeDelta: 0,
  homing: true,
};

const doubleCast: Extract<SpellCatalog[string], { kind: "multicast" }> = {
  id: "p.double",
  name: "双重施法",
  kind: "multicast",
  manaCost: 5,
  castDelayDelta: 0,
  rechargeDelta: 0,
  drawCount: 1,
};

const trigger: Extract<SpellCatalog[string], { kind: "trigger" }> = {
  id: "p.trigger",
  name: "触发弹",
  kind: "trigger",
  manaCost: 6,
  castDelayDelta: 0,
  rechargeDelta: 0,
  element: "arcane",
  damage: 3,
  speed: 30,
  radius: 0.4,
  lifetime: 1.2,
  hook: "on-hit",
  payloadDraws: 1,
};

const catalog: SpellCatalog = {
  [fire.id]: fire,
  [ice.id]: ice,
  [homing.id]: homing,
  [doubleCast.id]: doubleCast,
  [trigger.id]: trigger,
};

function makeWand(capacity = 5): WandDefinition {
  return {
    id: "wand.sem",
    name: "语义测试法杖",
    capacity,
    shuffle: false,
    spellsPerCast: 1,
    castDelay: 0.3,
    rechargeTime: 0.2,
    manaMax: 400,
    manaRegen: 0,
    spread: 0,
  };
}

function makeWeapon(slots: (string | null)[], wand = makeWand()): WeaponContext {
  const padded = [...slots];
  while (padded.length < wand.capacity) padded.push(null);
  return { catalog, wand, build: { wandId: wand.id, slots: padded }, state: createWandState(wand) };
}

const target: EnemyDefinition = {
  id: "t.dummy",
  name: "木桩",
  maxHp: 400,
  speed: 0,
  radius: 0.5,
  attackDamage: 0,
  attackRange: 1,
  attackCooldown: 1,
  color: "#ffffff",
  behavior: "melee",
  xp: 0,
};

function makeState(slots: (string | null)[], wand = makeWand()): CombatState {
  return createCombatState({
    weapon: makeWeapon(slots, wand),
    arenaHalfSize: 60,
    spawn: null,
  });
}

/**
 * 只打一次的法杖：施法间隔与充能都很长，
 * 这样测试窗口内只会发生一次施法，触发类断言不会被后续施法污染。
 */
function makeSingleShotWand(capacity = 5, spellsPerCast = 1): WandDefinition {
  return { ...makeWand(capacity), spellsPerCast, castDelay: 30, rechargeTime: 30 };
}

const idle: InputCommand = { moveX: 0, moveZ: 0, dash: false };

function run(state: CombatState, seconds: number): CombatEvent[] {
  const events: CombatEvent[] = [];
  const steps = Math.round(seconds * 60);
  for (let index = 0; index < steps; index += 1) {
    stepCombat(state, idle, 1 / 60);
    events.push(...drainEvents(state));
  }
  return events;
}

/** 敌人在 +(x) 方向 10 个单位处 */
function placeDummy(state: CombatState, x = 10, z = 0) {
  return spawnEnemy(state, target, vec3(x, 0, z));
}

describe("多重施法在战斗中生成多发", () => {
  it("双重施法 + 火球 + 冰锥 → 一次施法生成两个投射物", () => {
    const state = makeState(["p.double", "p.fire", "p.ice", null, null]);
    placeDummy(state);
    const events = run(state, 0.05);

    const castEvents = events.filter((event) => event.type === "cast");
    expect(castEvents).toHaveLength(1);
    expect(state.projectiles.filter((projectile) => projectile.owner === "player")).toHaveLength(2);
    expect(state.projectiles.map((projectile) => projectile.spellId)).toEqual(["p.fire", "p.ice"]);
  });

  it("两个投射物都能造成伤害（不会被同一发卡掉）", () => {
    const state = makeState(["p.double", "p.fire", "p.ice", null, null]);
    const dummy = placeDummy(state, 6);
    const events = run(state, 1.2);
    const hits = events.filter((event) => event.type === "projectile-hit");
    expect(hits.length).toBeGreaterThanOrEqual(2);
    expect(dummy.hp).toBeLessThan(target.maxHp);
  });
});

describe("命中触发器的运行时", () => {
  it("触发弹命中后从命中位置释放载荷", () => {
    const state = makeState(["p.trigger", "p.fire", null, null, null], makeSingleShotWand(5));
    placeDummy(state, 8);
    const events = run(state, 1.2);

    const activated = events.filter((event) => event.type === "trigger-activated");
    expect(activated).toHaveLength(1);
    expect(activated[0]?.type === "trigger-activated" && activated[0].projectileCount).toBe(1);

    // 载荷投射物确实出现过（命中后短暂存活）
    const payloadHits = events.filter((event) => event.type === "projectile-hit" && event.element === "fire");
    expect(payloadHits.length).toBeGreaterThanOrEqual(1);
  });

  it("载荷载荷的法力在发射时就结算，命中不再计价", () => {
    const state = makeState(["p.trigger", "p.fire", null, null, null], makeSingleShotWand(5));
    placeDummy(state, 8);
    const manaBefore = state.weapon.state.mana;
    run(state, 1.2);
    // 触发弹 6 + 载荷火球 10 = 16，一次扣完（manaRegen = 0）
    expect(manaBefore - state.weapon.state.mana).toBeCloseTo(16, 5);
  });

  it("触发弹没命中（目标被移除 → 弹丸超时）时不释放载荷", () => {
    const state = makeState(["p.trigger", "p.fire", null, null, null], makeSingleShotWand(5));
    placeDummy(state, 8);
    // 先让触发弹成功发射出去，然后清空敌人：弹丸会一路飞到期销毁
    run(state, 0.05);
    expect(state.projectiles.some((projectile) => projectile.payload !== null)).toBe(true);
    state.enemies.length = 0;

    const events = run(state, 2);
    expect(events.filter((event) => event.type === "trigger-activated")).toHaveLength(0);
    // 触发弹已经过期销毁，也没有留下载荷投射物
    expect(state.projectiles).toHaveLength(0);
  });

  it("同一个命中事件不会重复激活（每枚触发弹只触发一次）", () => {
    const state = makeState(["p.trigger", "p.fire", null, null, null], makeSingleShotWand(5));
    placeDummy(state, 8);
    const events = run(state, 3);

    const activated = events.filter((event) => event.type === "trigger-activated");
    expect(activated).toHaveLength(1);
    // 已触发的弹丸不会留在场上重复触发
    expect(state.projectiles.every((projectile) => !projectile.triggered || projectile.payload === null)).toBe(true);
  });

  it("多枚触发弹各自只触发一次，且顺序稳定", () => {
    // 一次抽 2 发：两颗都是触发弹，载荷都是火球
    const wand = makeSingleShotWand(4, 2);
    const state = makeState(["p.trigger", "p.fire", "p.trigger", "p.fire"], wand);
    placeDummy(state, 7);
    const events = run(state, 3);

    const activated = events.filter((event) => event.type === "trigger-activated");
    expect(activated.length).toBe(2);
    // 两个 id 不同 → 不会因为「同一枚弹丸」被去重
    const ids = activated.map((event) => (event.type === "trigger-activated" ? event.projectileId : -1));
    expect(new Set(ids).size).toBe(2);
  });
});

describe("追踪修正", () => {
  it("追踪投射物会朝目标转向", () => {
    const state = makeState(["p.homing", "p.fire", null, null, null]);
    placeDummy(state, 10, 0);
    run(state, 0.05);

    const projectile = state.projectiles.find((item) => item.owner === "player");
    expect(projectile?.homing).toBe(true);
    if (!projectile) throw new Error("没有生成投射物");

    // 手动把它掰向反方向：追踪应当把它拉回来
    projectile.velocity = vec3(0, 0, -20);
    const angleBefore = Math.atan2(projectile.velocity.x, projectile.velocity.z);
    run(state, 0.2);
    const angleAfter = Math.atan2(projectile.velocity.x, projectile.velocity.z);
    expect(Math.abs(angleAfter - angleBefore)).toBeGreaterThan(0.1);
    // 转向后更接近 +x 方向（目标所在方向）
    expect(Math.sin(angleAfter)).toBeGreaterThan(Math.sin(angleBefore));
  });

  it("没有追踪修正时不转向", () => {
    const state = makeState(["p.fire", null, null, null, null]);
    placeDummy(state, 10, 0);
    run(state, 0.05);
    const projectile = state.projectiles.find((item) => item.owner === "player");
    if (!projectile) throw new Error("没有生成投射物");
    expect(projectile.homing).toBe(false);
    projectile.velocity = vec3(0, 0, -20);
    run(state, 0.2);
    expect(projectile.velocity.x).toBeCloseTo(0, 5);
  });
});

describe("可复现与回归", () => {
  it("相同种子与相同初始状态得到相同的战斗过程", () => {
    const simulate = () => {
      const state = createCombatState({
        weapon: {
          catalog: SPELLS,
          wand: { ...APPRENTICE_WAND },
          build: { wandId: APPRENTICE_WAND.id, slots: [...STARTING_SLOTS, null] },
          state: createWandState({ ...APPRENTICE_WAND }),
        },
        arenaHalfSize: 40,
        run: { durationSeconds: 300, seed: 777, progressionEnabled: true },
        spawn: SPAWN_CONFIG,
      });
      run(state, 20);
      return {
        elapsed: state.run.elapsed,
        kills: state.run.kills,
        enemyPositions: state.enemies.map((enemy) => [Math.round(enemy.position.x * 100), Math.round(enemy.position.z * 100)]),
        playerHp: Math.round(state.player.hp),
      };
    };

    const first = simulate();
    const second = simulate();
    expect(first).toEqual(second);
    expect(first.kills).toBeGreaterThanOrEqual(0);
  });

  it("P-1.2 生存流程无回归：默认构筑能正常跑 60 秒并产生击杀", () => {
    const state = createCombatState({
      weapon: {
        catalog: SPELLS,
        wand: { ...APPRENTICE_WAND },
        build: { wandId: APPRENTICE_WAND.id, slots: [...STARTING_SLOTS, null] },
        state: createWandState({ ...APPRENTICE_WAND }),
      },
      arenaHalfSize: 40,
      run: { durationSeconds: 300, seed: 42, progressionEnabled: true },
      spawn: SPAWN_CONFIG,
    });

    // 简易移动，避免站着不动被秒（只验证流程不崩、击杀正常）
    for (let index = 0; index < 60 * 60; index += 1) {
      const elapsed = state.run.elapsed;
      stepCombat(state, { moveX: Math.sin(elapsed), moveZ: Math.cos(elapsed * 0.7), dash: false }, 1 / 60);
      drainEvents(state);
      if (state.run.phase === "levelup" && state.run.offer) {
        const chosen = state.run.offer[0];
        // 直接走升级接口，模拟玩家选择
        if (chosen) applyUpgrade(state, chosen.id);
      }
      if (state.run.phase !== "playing" && state.run.phase !== "levelup") break;
    }

    expect(["playing", "gameover", "levelup"]).toContain(state.run.phase);
    expect(state.run.kills).toBeGreaterThan(0);
    expect(state.run.elapsed).toBeGreaterThan(30);
  });
});
