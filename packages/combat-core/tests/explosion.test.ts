import { createWandState, type SpellCatalog, type WandDefinition } from "@spellweft/spell-core";
import { describe, expect, it } from "vitest";
import {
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

/**
 * 爆炸规则测试（P0.1）。
 *
 * 这里验证的是「规则层」：范围多大、谁受伤、受多少、会不会重复受伤、
 * 暂停/结算时是否继续掉血、以及同一个种子能不能复现。
 * 表现层（冲击波、音效）不在这里测——它不许反过来影响伤害。
 */

const boom: Extract<SpellCatalog[string], { kind: "projectile" }> = {
  id: "p.boom",
  name: "测试火球",
  kind: "projectile",
  manaCost: 10,
  castDelayDelta: 0,
  rechargeDelta: 0,
  element: "fire",
  damage: 20,
  speed: 24,
  radius: 0.5,
  lifetime: 1.5,
  explosion: { radius: 2.4, damage: 40, falloff: 0.4 },
};

/** 短命爆炸弹：用来验证「存活结束也炸」，它在飞到目标前就会消失 */
const mortar: Extract<SpellCatalog[string], { kind: "projectile" }> = {
  ...boom,
  id: "p.mortar",
  name: "测试短命爆炸弹",
  lifetime: 0.05,
  speed: 24,
};

const plain: Extract<SpellCatalog[string], { kind: "projectile" }> = {
  ...boom,
  id: "p.plain",
  name: "测试普通弹",
  explosion: undefined,
};

const trigger: Extract<SpellCatalog[string], { kind: "trigger" }> = {
  id: "p.trigger",
  name: "测试触发弹",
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

const doubleCast: Extract<SpellCatalog[string], { kind: "multicast" }> = {
  id: "p.double",
  name: "测试双重施法",
  kind: "multicast",
  manaCost: 5,
  castDelayDelta: 0,
  rechargeDelta: 0,
  drawCount: 1,
};

const catalog: SpellCatalog = {
  [boom.id]: boom,
  [mortar.id]: mortar,
  [plain.id]: plain,
  [trigger.id]: trigger,
  [doubleCast.id]: doubleCast,
};

function makeWand(capacity = 5, singleShot = false): WandDefinition {
  return {
    id: "wand.boom",
    name: "爆炸测试法杖",
    capacity,
    shuffle: false,
    spellsPerCast: 1,
    // 单发法杖：一次测试窗口里只施法一次，断言不会被第二次爆炸污染
    castDelay: singleShot ? 30 : 0.3,
    rechargeTime: singleShot ? 30 : 0.2,
    manaMax: 400,
    manaRegen: 0,
    spread: 0,
  };
}

function makeWeapon(slots: (string | null)[], wand: WandDefinition): WeaponContext {
  const padded = [...slots];
  while (padded.length < wand.capacity) padded.push(null);
  return { catalog, wand, build: { wandId: wand.id, slots: padded }, state: createWandState(wand) };
}

function makeState(slots: (string | null)[], wand: WandDefinition = makeWand()): CombatState {
  return createCombatState({ weapon: makeWeapon(slots, wand), arenaHalfSize: 60, spawn: null });
}

const dummy: EnemyDefinition = {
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

describe("爆炸范围伤害", () => {
  it("火球命中产生爆炸事件，并把附近两个敌人一起打伤", () => {
    const state = makeState(["p.boom", null, null, null, null], makeWand(5, true));
    const primary = spawnEnemy(state, dummy, vec3(10, 0, 0));
    const neighbour = spawnEnemy(state, dummy, vec3(10, 0, 1.8));

    const events = run(state, 1.2);
    const explosions = events.filter((event) => event.type === "explosion");

    expect(explosions).toHaveLength(1);
    expect(explosions[0]?.type === "explosion" && explosions[0].radius).toBe(2.4);
    // 两个都在半径内 → 都被结算
    expect(explosions[0]?.type === "explosion" && explosions[0].affected).toBe(2);
    expect(primary.hp).toBeLessThan(dummy.maxHp);
    expect(neighbour.hp).toBeLessThan(dummy.maxHp);
  });

  it("伤害按距离衰减：擦边的敌人受的伤明显少于中心的那个", () => {
    const state = makeState(["p.boom", null, null, null, null], makeWand(5, true));
    const primary = spawnEnemy(state, dummy, vec3(10, 0, 0));
    const edge = spawnEnemy(state, dummy, vec3(10, 0, 2.0));

    const events = run(state, 1.2);
    const splash = events.filter((event) => event.type === "projectile-hit" && event.source === "explosion");
    const primarySplash = splash.find((event) => event.type === "projectile-hit" && event.enemyId === primary.id);
    const edgeSplash = splash.find((event) => event.type === "projectile-hit" && event.enemyId === edge.id);

    // 爆炸中心是「命中点」而不是敌人圆心：投射物在接触面就炸，所以圆心伤害略低于满值
    const primaryDamage = primarySplash?.type === "projectile-hit" ? primarySplash.damage : 0;
    const edgeDamage = edgeSplash?.type === "projectile-hit" ? edgeSplash.damage : 0;
    expect(primaryDamage).toBeGreaterThan(30);
    expect(primaryDamage).toBeLessThanOrEqual(40);
    // 2 单位外的敌人只吃到衰减后的伤害，且明显低于圆心
    expect(edgeDamage).toBeGreaterThan(0);
    expect(edgeDamage).toBeLessThan(primaryDamage * 0.75);
    expect(primary.hp).toBeLessThan(edge.hp);
  });

  it("同一次爆炸对同一个目标只结算一次", () => {
    const state = makeState(["p.boom", null, null, null, null], makeWand(5, true));
    const primary = spawnEnemy(state, dummy, vec3(10, 0, 0));
    spawnEnemy(state, dummy, vec3(10, 0, 1.5));

    const events = run(state, 1.2);
    const hitsOnPrimary = events.filter((event) => event.type === "projectile-hit" && event.enemyId === primary.id);
    // 一发火球 = 一次直击 + 一次爆炸溅射，不会因为事件重复广播多扣血
    expect(hitsOnPrimary).toHaveLength(2);
    expect(hitsOnPrimary.filter((event) => event.type === "projectile-hit" && event.source === "direct")).toHaveLength(1);
    expect(hitsOnPrimary.filter((event) => event.type === "projectile-hit" && event.source === "explosion")).toHaveLength(1);
    // 数值上等价：hp 减少量 === 两次伤害之和 + 燃烧持续伤害
    // （Wand & Spell 0.2 起火属性直击会点燃目标，dot 是额外伤害；爆炸重复结算的断言仍必须成立）
    const total = hitsOnPrimary.reduce((sum, event) => sum + (event.type === "projectile-hit" ? event.damage : 0), 0);
    const lost = dummy.maxHp - primary.hp;
    expect(lost).toBeGreaterThanOrEqual(total - 0.001);
    expect(lost).toBeLessThan(total + 10);
  });

  it("没有爆炸字段的投射物不会产生爆炸事件", () => {
    const state = makeState(["p.plain", null, null, null, null], makeWand(5, true));
    const primary = spawnEnemy(state, dummy, vec3(10, 0, 0));
    const events = run(state, 1.2);

    expect(events.some((event) => event.type === "explosion")).toBe(false);
    expect(events.filter((event) => event.type === "projectile-hit" && event.enemyId === primary.id)).toHaveLength(1);
  });

  it("存活结束也会爆炸（对应原版 on_lifetime_out_explode）", () => {
    const state = makeState(["p.mortar", null, null, null, null], makeWand(5, true));
    // 目标在 24 单位外，短命弹飞不到就被判超时
    spawnEnemy(state, dummy, vec3(24, 0, 0));
    const events = run(state, 0.5);
    const explosions = events.filter((event) => event.type === "explosion");

    expect(explosions).toHaveLength(1);
    // 炸在半路上，附近没人
    expect(explosions[0]?.type === "explosion" && explosions[0].affected).toBe(0);
  });

  it("爆炸本身不会生成新投射物，也不会绕过执行预算", () => {
    const state = makeState(["p.boom", null, null, null, null], makeWand(5, true));
    spawnEnemy(state, dummy, vec3(10, 0, 0));
    spawnEnemy(state, dummy, vec3(10, 0, 1.5));
    run(state, 1.2);

    // 爆炸只结算伤害：结束后场上不该有残留投射物
    expect(state.projectiles).toHaveLength(0);
  });

  it("单步爆炸数量有上限：超预算的爆炸被丢弃并计数", () => {
    const state = makeState(["p.boom", null, null, null, null], makeWand(5, true));
    // 直接把这一局的爆炸预算压到 0：等价于「本步已经炸满」，验证限流分支真的会拦住范围伤害
    state.maxExplosionsPerStep = 0;
    const primary = spawnEnemy(state, dummy, vec3(10, 0, 0));

    const events = run(state, 1.2);
    // 已被限流：只有直击，没有爆炸
    expect(events.some((event) => event.type === "explosion")).toBe(false);
    expect(state.explosionsDropped).toBeGreaterThan(0);
    // 只有直击 20 + 燃烧 dot（5 dps × 1.2s ≤ 6），关键是否决范围伤害被限流
    const lostByDirect = dummy.maxHp - primary.hp;
    expect(lostByDirect).toBeGreaterThanOrEqual(20);
    expect(lostByDirect).toBeLessThan(30);
  });

  it("暂停期间不推进爆炸伤害", () => {
    const state = makeState(["p.boom", null, null, null, null], makeWand(5, false));
    const primary = spawnEnemy(state, dummy, vec3(10, 0, 0));
    run(state, 0.5);
    const hpBefore = primary.hp;

    const frozen = state.projectiles.map((projectile) => ({ ...projectile.position }));
    state.run.phase = "paused";
    const paused = run(state, 1);
    expect(paused).toHaveLength(0);
    expect(primary.hp).toBe(hpBefore);
    // 暂停是「冻住」不是「清场」：飞行中的投射物还在原位，不会继续推进也不会结算伤害
    expect(state.projectiles.map((projectile) => ({ ...projectile.position }))).toEqual(frozen);
  });

  it("结算阶段不再造成任何爆炸伤害", () => {
    const state = makeState(["p.boom", null, null, null, null], makeWand(5, false));
    const primary = spawnEnemy(state, dummy, vec3(10, 0, 0));
    run(state, 0.5);
    const hpBefore = primary.hp;

    state.run.phase = "gameover";
    const tail = run(state, 1);
    expect(tail).toHaveLength(0);
    expect(primary.hp).toBe(hpBefore);
  });
});

describe("触发器与爆炸的组合", () => {
  it("触发弹命中后释放火球，载荷火球同样会爆炸", () => {
    const state = makeState(["p.trigger", "p.boom", null, null, null], makeWand(5, true));
    const primary = spawnEnemy(state, dummy, vec3(8, 0, 0));
    const neighbour = spawnEnemy(state, dummy, vec3(8, 0, 1.5));

    const events = run(state, 1.5);
    expect(events.filter((event) => event.type === "trigger-activated")).toHaveLength(1);

    const explosions = events.filter((event) => event.type === "explosion");
    expect(explosions).toHaveLength(1);
    // 载荷火球炸在命中点附近，另一个木桩也被波及
    expect(explosions[0]?.type === "explosion" && explosions[0].affected).toBe(2);
    expect(neighbour.hp).toBeLessThan(dummy.maxHp);
    expect(primary.hp).toBeLessThan(dummy.maxHp);
  });

  it("一次命中只会激活一次载荷（爆炸不会把触发再激活一遍）", () => {
    const state = makeState(["p.trigger", "p.boom", null, null, null], makeWand(5, true));
    spawnEnemy(state, dummy, vec3(8, 0, 0));
    spawnEnemy(state, dummy, vec3(8, 0, 1.0));

    const events = run(state, 1.5);
    expect(events.filter((event) => event.type === "trigger-activated")).toHaveLength(1);
    // 爆炸只产生一次，说明溅射没有反过来再触发载体
    expect(events.filter((event) => event.type === "explosion")).toHaveLength(1);
  });

  it("双重施法 + 触发弹：两个载体各自只激活自己的载荷", () => {
    const state = makeState(["p.double", "p.trigger", "p.boom", null, null], makeWand(5, true));
    spawnEnemy(state, dummy, vec3(8, 0, 0));

    const events = run(state, 1.5);
    const activated = events.filter((event) => event.type === "trigger-activated");
    expect(activated).toHaveLength(1);
    const casts = events.filter((event) => event.type === "cast");
    expect(casts).toHaveLength(1);
  });

  it("相同初始状态与种子得到完全相同的爆炸序列（可复现）", () => {
    const simulate = () => {
      const state = makeState(["p.boom", "p.boom", null, null, null], makeWand(5, false));
      spawnEnemy(state, dummy, vec3(10, 0, 0));
      spawnEnemy(state, dummy, vec3(10, 0, 1.4));
      spawnEnemy(state, dummy, vec3(9.5, 0, -1.2));
      const events = run(state, 4);
      return {
        explosions: events
          .filter((event) => event.type === "explosion")
          .map((event) => (event.type === "explosion" ? [event.position.x, event.position.z, event.affected] : [])),
        hits: events
          .filter((event) => event.type === "projectile-hit")
          .map((event) => (event.type === "projectile-hit" ? [event.enemyId, event.damage.toFixed(4), event.source] : [])),
      };
    };

    expect(JSON.stringify(simulate())).toBe(JSON.stringify(simulate()));
  });

  it("重开一局不会残留上一局的爆炸计数与事件", () => {
    const state = makeState(["p.boom", null, null, null, null], makeWand(5, true));
    spawnEnemy(state, dummy, vec3(10, 0, 0));
    run(state, 1.2);
    expect(state.explosionsDropped).toBe(0);

    // 新一局的状态必须从零开始：没有残留的爆炸计数、事件或投射物
    const fresh = makeState(["p.boom", null, null, null, null], makeWand(5, true));
    expect(fresh.explosionsThisStep).toBe(0);
    expect(fresh.maxExplosionsPerStep).toBe(16);
    expect(fresh.explosionsDropped).toBe(0);
    expect(fresh.events).toHaveLength(0);
    expect(fresh.projectiles).toHaveLength(0);
  });
});
