import { createWandState, type SpellCatalog, type WandDefinition } from "@spellweft/spell-core";
import { describe, expect, it } from "vitest";
import {
  createCombatState,
  drainEvents,
  findAutoTarget,
  spawnEnemy,
  stepCombat,
  vec3,
  vec3Distance,
  type CombatEvent,
  type CombatState,
  type EnemyDefinition,
  type InputCommand,
  type WeaponContext,
} from "../src/index";

const catalog: SpellCatalog = {
  "s.fire": {
    id: "s.fire",
    name: "测试火球",
    kind: "projectile",
    manaCost: 10,
    castDelayDelta: 0,
    rechargeDelta: 0,
    element: "fire",
    damage: 20,
    speed: 40,
    radius: 0.5,
    lifetime: 2,
  },
};

const wand: WandDefinition = {
  id: "wand.test",
  name: "测试法杖",
  capacity: 2,
  shuffle: false,
  spellsPerCast: 1,
  castDelay: 0.3,
  rechargeTime: 0.2,
  manaMax: 200,
  manaRegen: 20,
  spread: 0,
};

const enemyDef: EnemyDefinition = {
  id: "e.chaser",
  name: "测试敌人",
  maxHp: 40,
  speed: 2,
  radius: 0.5,
  attackDamage: 5,
  attackRange: 1.6,
  attackCooldown: 1,
  color: "#ffffff",
};

const idle: InputCommand = { moveX: 0, moveZ: 0, dash: false };

function makeState(slots: (string | null)[] = ["s.fire", "s.fire"]): CombatState {
  const weapon: WeaponContext = {
    catalog,
    wand,
    build: { wandId: wand.id, slots },
    state: createWandState(wand),
  };
  return createCombatState({ weapon, arenaHalfSize: 20 });
}

/** 跑 n 步固定 1/60 秒的模拟，并收集所有事件 */
function run(state: CombatState, steps: number, command: InputCommand = idle): CombatEvent[] {
  const collected: CombatEvent[] = [];
  for (let i = 0; i < steps; i++) {
    stepCombat(state, command, 1 / 60);
    collected.push(...drainEvents(state));
  }
  return collected;
}

describe("自动锁敌", () => {
  it("选择最近的敌人", () => {
    const state = makeState();
    spawnEnemy(state, enemyDef, vec3(10, 0, 0));
    const near = spawnEnemy(state, enemyDef, vec3(4, 0, 0));
    expect(findAutoTarget(state)?.id).toBe(near.id);
  });

  it("超出施法范围时不锁敌", () => {
    const state = makeState();
    spawnEnemy(state, enemyDef, vec3(60, 0, 0));
    expect(findAutoTarget(state)).toBeUndefined();
    const events = run(state, 30);
    expect(events.some((event) => event.type === "cast")).toBe(false);
    expect(state.projectiles).toHaveLength(0);
  });
});

describe("法杖自动施法与命中", () => {
  it("会向范围内的敌人自动发射投射物并造成伤害", () => {
    const state = makeState();
    const enemy = spawnEnemy(state, enemyDef, vec3(9, 0, 0));
    const events = run(state, 30);

    expect(events.some((event) => event.type === "cast")).toBe(true);
    const hits = events.filter((event) => event.type === "projectile-hit");
    expect(hits.length).toBeGreaterThan(0);

    const stillAlive = state.enemies.find((item) => item.id === enemy.id);
    const died = events.some((event) => event.type === "enemy-died");
    expect(died || (stillAlive !== undefined && stillAlive.hp < stillAlive.maxHp)).toBe(true);
  });

  it("持续攻击可以击杀敌人并广播死亡事件", () => {
    const state = makeState();
    spawnEnemy(state, enemyDef, vec3(9, 0, 0));
    const events = run(state, 60 * 6);
    expect(events.some((event) => event.type === "enemy-died")).toBe(true);
    expect(state.enemies).toHaveLength(0);
  });

  it("投射物按 CastPlan 里的速度飞行（法术数值真正被战斗层采用）", () => {
    const state = makeState(["s.fire", "s.fire"]);
    spawnEnemy(state, enemyDef, vec3(9, 0, 0));
    stepCombat(state, idle, 1 / 60);

    const projectile = state.projectiles[0];
    expect(projectile).toBeDefined();
    // 速度是三维向量（含朝目标高度俯冲的分量），所以比较模长
    const speed = Math.hypot(projectile?.velocity.x ?? 0, projectile?.velocity.y ?? 0, projectile?.velocity.z ?? 0);
    expect(speed).toBeCloseTo(40, 5);
    expect(projectile?.damage).toBe(20);
  });
});

describe("敌人行为", () => {
  it("会朝玩家靠近", () => {
    const state = makeState([]);
    const enemy = spawnEnemy(state, enemyDef, vec3(10, 0, 0));
    const before = vec3Distance(enemy.position, state.player.position);
    run(state, 60);
    const after = vec3Distance(enemy.position, state.player.position);
    expect(after).toBeLessThan(before);
  });

  it("贴身时会攻击玩家", () => {
    const state = makeState([]);
    spawnEnemy(state, enemyDef, vec3(1, 0, 0));
    const events = run(state, 60 * 3);
    expect(events.some((event) => event.type === "player-hit")).toBe(true);
    expect(state.player.hp).toBeLessThan(state.player.maxHp);
  });

  it("玩家死亡后广播事件并停止推进模拟", () => {
    const state = makeState([]);
    state.player.hp = 5;
    spawnEnemy(state, enemyDef, vec3(1, 0, 0));
    const events = run(state, 60 * 3);
    expect(events.some((event) => event.type === "player-died")).toBe(true);
    const timeAtDeath = state.time;
    run(state, 30);
    expect(state.time).toBe(timeAtDeath);
  });
});

describe("玩家移动", () => {
  it("冲刺期间位移大于普通移动", () => {
    const normal = makeState([]);
    run(normal, 1, { moveX: 1, moveZ: 0, dash: false });

    const dashed = makeState([]);
    run(dashed, 1, { moveX: 1, moveZ: 0, dash: true });

    expect(dashed.player.position.x).toBeGreaterThan(normal.player.position.x);
  });

  it("移动被限制在场地边界内", () => {
    const state = makeState([]);
    run(state, 60 * 10, { moveX: 1, moveZ: 0, dash: false });
    expect(state.player.position.x).toBeLessThanOrEqual(state.arenaHalfSize);
  });
});
