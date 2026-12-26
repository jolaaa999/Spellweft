import {
  createWandState, type ProjectileWeave, type ProjectileSpellDefinition, type TriggerHook,
  type TriggerSpellDefinition, type WandDefinition,
} from "@spellweft/spell-core";
import { describe, expect, it, vi } from "vitest";
import {
  createCombatState, drainEvents, spawnEnemy, stepCombat, vec3,
  type CombatEvent, type CombatState, type InputCommand, type TerrainService,
} from "../src";

const wand: WandDefinition = {
  id: "loom", name: "织迹", capacity: 2, shuffle: false, spellsPerCast: 1,
  castDelay: 30, rechargeTime: 30, manaMax: 120, manaRegen: 0, spread: 0,
};
const seed: ProjectileSpellDefinition = {
  id: "seed", name: "种子", kind: "projectile", element: "arcane", damage: 12,
  manaCost: 9, castDelayDelta: 0, rechargeDelta: 0, speed: 24, radius: 0.14, lifetime: 1,
};
const held: InputCommand = {
  moveX: 0, moveZ: 0, dash: false,
  cast: { wantsToFire: true, aimDirection: vec3(1, 0, 0), targetId: null, aimSource: "manual", mode: "manual" },
};
function setup(weave?: ProjectileWeave, hook?: TriggerHook) {
  const carrier: TriggerSpellDefinition = {
    ...seed, id: "carrier", kind: "trigger", damage: 3, hook: hook ?? "on-hit",
    timerFrames: 12, payloadDraws: 1, manaCost: 7, weave,
  };
  return createCombatState({
    weapon: {
      catalog: { carrier, seed: hook ? seed : { ...seed, weave } },
      build: { wandId: wand.id, slots: hook ? ["carrier", "seed"] : ["seed", null] },
      wand, state: createWandState(wand),
    },
    arenaHalfSize: 60, spawn: null,
  });
}
function dummy(state: CombatState, x: number, z = 0, hp = 100) {
  return spawnEnemy(state, {
    id: "post", name: "标靶", maxHp: hp, speed: 0, radius: 0.32, attackDamage: 0,
    attackCooldown: 100, attackRange: 0.1, color: "#fff", behavior: "melee", xp: 0,
  }, vec3(x, 0, z));
}
function wall(x: number, unloaded = false): TerrainService {
  return {
    solidityAt: px => px < x ? "empty" : unloaded ? "unloaded" : "solid",
    queryCircle: () => ({ blocked: false, contacts: [], touchesUnloaded: false }),
    castRay: (o, d, length) => {
      if (d.x <= 0 || x < o.x) return null;
      const distance = (x - o.x) * Math.hypot(d.x, d.z) / d.x;
      if (distance > length + 1e-8) return null;
      return { distance, x, z: o.z + d.z / d.x * (x - o.x), normalX: -1, normalZ: 0, crossedUnloaded: unloaded };
    },
    damageCell: vi.fn(() => ({ remaining: 500, removed: false })),
    explode: vi.fn(() => ({ cellsRemoved: 1, incomplete: false })),
  };
}
function run(state: CombatState, ticks: number, dt = 1 / 60) {
  const events: CombatEvent[] = [];
  for (let tick = 0; tick < ticks; tick += 1) {
    stepCombat(state, held, dt);
    events.push(...drainEvents(state));
  }
  return events;
}
const releases = (events: CombatEvent[]) => events.filter(e => e.type === "trigger-activated");
const hits = (events: CombatEvent[]) => events.filter(e => e.type === "projectile-hit");

describe("载荷真实飞行", () => {
  it("第 12 帧按时发射，后来命中与到期都不重复放，法力只扣一次", () => {
    const state = setup(undefined, "on-timer");
    dummy(state, 9);
    expect(releases(run(state, 11))).toHaveLength(0);
    const events = releases(run(state, 1));
    expect(events).toHaveLength(1);
    expect(events[0]!.position.x).toBeCloseTo(4.8);
    expect(state.weapon.state.mana).toBe(104);
    expect(releases(run(state, 90))).toHaveLength(0);
    expect(state.weapon.state.mana).toBe(104);
  });

  it("空射时只有消散型在寿命末端放出子弹，命中型空过", () => {
    const state = setup(undefined, "on-death");
    expect(releases(run(state, 59))).toHaveLength(0);
    const events = releases(run(state, 1));
    expect(events).toHaveLength(1);
    expect(events[0]!.position.x).toBeCloseTo(24);
    expect(state.projectiles.map(p => p.spellId)).toEqual(["seed"]);
    expect(releases(run(setup(undefined, "on-hit"), 90))).toHaveLength(0);
  });

  it.each(["on-hit", "on-timer", "on-death"] as const)("%s 撞击真实墙面只释放一次", hook => {
    const state = setup(undefined, hook);
    state.terrain = wall(2.24);
    const events = releases(run(state, 100));
    expect(events).toHaveLength(1);
    expect(events[0]!.position.x).toBeCloseTo(2.24);
  });

  it("碰到未加载的边界不引爆载荷，也不破坏未知格", () => {
    const state = setup(undefined, "on-timer");
    state.terrain = wall(2.4, true);
    expect(releases(run(state, 40))).toEqual([]);
    expect(state.terrain.damageCell).not.toHaveBeenCalled();
  });

  it("提前命中优先于计时，载体停止后仍然只释放一次", () => {
    const state = setup(undefined, "on-timer");
    dummy(state, 2.8);
    const events = releases(run(state, 60));
    expect(events).toHaveLength(1);
    expect(events[0]!.position.x).toBeLessThan(3);
  });
});

describe("飞行与旧投射物边界", () => {
  it.each([0, Math.PI / 2] as const)("伏雷消散后无敌人，载荷沿停驻前的方向继续，偏转 %f", angleOffset => {
    const state = setup({ motion: "mine", angleOffset }, "on-death");
    const events = run(state, 60);
    expect(releases(events)).toHaveLength(1);
    expect(state.projectiles[0]?.spellId).toBe("seed");
    expect(state.projectiles[0]?.velocity.x).toBeCloseTo(24 * Math.cos(angleOffset));
    expect(state.projectiles[0]?.velocity.z).toBeCloseTo(-24 * Math.sin(angleOffset));
  });

  it("计时点恰与未知区重合时，边界不产生子弹", () => {
    const state = setup(undefined, "on-timer");
    state.terrain = wall(4.8, true);
    expect(releases(run(state, 12))).toHaveLength(0);
    expect(state.projectiles).toHaveLength(0);
  });

  it("同一投射物开凿和爆破只扣一次范围预算，只向地形发一次请求", () => {
    const state = setup({ dig: 3 });
    state.terrain = wall(2);
    run(state, 1);
    state.projectiles[0]!.explosion = { radius: 2, damage: 22, falloff: 0.5 };
    const events = run(state, 4);
    expect(events.filter(e => e.type === "explosion")).toHaveLength(1);
    expect(state.terrain.explode).toHaveBeenCalledTimes(1);
    expect(state.terrain.explode).toHaveBeenCalledWith(2, 0, 3, 480);
    expect(state.explosionsThisStep).toBe(1);
  });

  it.each([0, 2])("开凿同时撞墙不能绕过范围破坏预算 %i", budget => {
    const state = setup({ dig: 3 });
    state.terrain = wall(0.8);
    run(state, 1);
    const p = state.projectiles[0]!;
    for (let i = 0; i < 4; i++) state.projectiles.push({ ...structuredClone(p), id: state.nextProjectileId++ });
    state.maxExplosionsPerStep = budget;
    run(state, 1);
    expect(state.terrain.damageCell).toHaveBeenCalledTimes(5);
    expect(state.terrain.explode).toHaveBeenCalledTimes(budget);
    expect(state.explosionsDropped).toBe(5 - budget);
  });

  it("既有未修正的敌弹在本步寿命已结束时不再追加一次碰撞", () => {
    const state = setup();
    run(state, 1);
    const p = state.projectiles[0]!;
    p.owner = "enemy";
    p.age = p.lifetime - 0.01;
    p.position = vec3(1.5, 1, 0);
    p.velocity = vec3(-130, 0, 0);
    const hp = state.player.hp;
    run(state, 1);
    expect(state.player.hp).toBe(hp);
    expect(state.projectiles).toHaveLength(0);
  });
});

describe("编队、命中与层间边界", () => {
  it("光束按真实距离贯穿，最终停在墙边，链路不穿墙", () => {
    const state = setup({ motion: "beam", pierce: 2, chain: 2 });
    state.terrain = wall(7);
    const rear = dummy(state, 8);
    const middle = dummy(state, 5);
    const front = dummy(state, 2);
    const events = run(state, 1);
    expect(hits(events).filter(e => e.source === "direct").map(e => e.enemyId)).toEqual([front.id, middle.id]);
    expect(rear.hp).toBe(100);
    expect(events.find(e => e.type === "weave-beam")?.position.x).toBeCloseTo(7);
    expect(state.projectiles).toHaveLength(0);
  });

  it("单步跨过整个敌人也能命中，抵达时间相同时身份顺序固定", () => {
    const state = setup();
    const first = dummy(state, 1.3);
    dummy(state, 1.3);
    const events = run(state, 1, 0.15);
    expect(hits(events).map(e => e.enemyId)).toEqual([first.id]);
  });

  it("穿透弹禁止同目标重复直击，碰到最后一个目标才释放消散载荷", () => {
    const state = setup({ pierce: 1 }, "on-death");
    const first = dummy(state, 2);
    const second = dummy(state, 8);
    const before = run(state, 14);
    expect(hits(before).map(h => h.enemyId)).toEqual([first.id]);
    expect(releases(before)).toHaveLength(0);
    const next = run(state, 6);
    expect(hits(next)[0]?.enemyId).toBe(second.id);
    expect(releases(next)).toHaveLength(1);
  });

  it("弹跳反射一次，撞墙即放与消散再放不同", () => {
    for (const hook of ["on-death", "on-hit"] as const) {
      const state = setup({ bounces: 1 }, hook);
      state.terrain = wall(1.9);
      const events = run(state, 6);
      const carrier = state.projectiles.find(p => p.spellId === "carrier")!;
      expect(carrier.velocity.x).toBeLessThan(0);
      expect(carrier.weave?.bounces).toBe(0);
      expect(releases(events)).toHaveLength(hook === "on-hit" ? 1 : 0);
      expect(releases(run(state, 65))).toHaveLength(hook === "on-hit" ? 0 : 1);
    }
  });

  it("反射和折射不会改写原法杖计划，横移先查墙", () => {
    const pattern = { angleOffset: Math.PI / 2, lateralOffset: 2 };
    const state = setup(pattern);
    run(state, 1);
    expect(state.projectiles[0]?.position.z).toBeCloseTo(-2.4);
    expect(state.projectiles[0]?.velocity.x).toBeCloseTo(0);
    const walled = setup(pattern);
    walled.terrain = { ...wall(1), castRay: (_o, d, length) =>
      length >= 1 && d.z < 0 ? { x: 0, z: -1, distance: 1, normalX: 0, normalZ: 1, crossedUnloaded: false } : null };
    run(walled, 1);
    expect(walled.projectiles[0]?.position.z).toBeCloseTo(-0.4);
  });

  it("命中弹只连锁一次，按跳衰减且不回传，吸血按实际直击且不溢出", () => {
    const state = setup({ chain: 3, leech: 0.3, push: 2 });
    state.player.hp = state.player.maxHp - 8;
    dummy(state, 2, 0, 4);
    const b = dummy(state, 2.5, 3);
    const c = dummy(state, 3, 7);
    dummy(state, 3, 16);
    const events = hits(run(state, 10));
    expect(events.map(e => e.source)).toEqual(["direct", "chain", "chain"]);
    expect(events[1]?.damage).toBeCloseTo(12 * 0.72);
    expect(events[1]?.from?.x).toBeCloseTo(2);
    expect(events[2]?.damage).toBeCloseTo(12 * 0.72 ** 2);
    expect(events.slice(1).map(e => e.enemyId)).toEqual([b.id, c.id]);
    expect(state.player.hp).toBeCloseTo(state.player.maxHp - 8 + 1.2);
  });

  it("末端分裂不会递归传播载荷或对母弹已命中的目标回灌", () => {
    const s = setup({ split: 8, field: "frost" }, "on-hit");
    const first = dummy(s, 2);
    run(s, 4);
    const children = s.projectiles.filter(p => p.spellId === "carrier");
    expect(children).toHaveLength(8);
    expect(children.every(p => !p.weave && !p.payload && !p.explosion && p.age === 0)).toBe(true);
    expect(children.every(p => p.struckEnemyIds?.includes(first.id))).toBe(true);
    expect(s.fields).toHaveLength(1);
    expect(hits(run(s, 50)).filter(e => e.spellId === "carrier" && e.source === "direct")).toHaveLength(0);
    expect(s.projectiles).toHaveLength(0);
  });

  it("掘进只作用于真实岩层，挖掘与火力为独立数值", () => {
    const state = setup({ dig: 3, split: 4, field: "burn" });
    state.terrain = wall(2, true);
    run(state, 10);
    expect(state.terrain.explode).not.toHaveBeenCalled();
    expect(state.projectiles).toHaveLength(0);
    expect(state.fields).toHaveLength(0);
    const solid = setup({ dig: 3 });
    solid.terrain = wall(2);
    const events = run(solid, 10);
    expect(solid.terrain.explode).toHaveBeenCalledWith(2, 0, 3, 480);
    expect(events.filter(e => e.type === "terrain-explosion")).toHaveLength(1);
  });
});

describe("轨迹和场", () => {
  it.each(["wave", "helix", "accelerate", "return", "mine", "orbit"] as const)("%s 有独立轨迹，时间耗尽后清场", motion => {
    const s = setup({ motion });
    run(s, 12);
    const early = s.projectiles[0]!;
    if (motion === "wave") expect(Math.abs(early.position.z)).toBeGreaterThan(0.8);
    if (motion === "helix") expect(early.velocity.y).not.toBe(0);
    if (motion === "accelerate") expect(early.velocity.x).toBeGreaterThan(28);
    run(s, 19);
    const p = s.projectiles[0]!;
    if (motion === "mine") {
      expect(p.velocity.x).toBe(0);
      expect(p.position.x).toBeCloseTo(24 * 0.23);
    }
    if (motion === "return") expect(p.velocity.x).toBeLessThan(0);
    if (motion === "orbit") expect(Math.hypot(p.position.x, p.position.z)).toBeCloseTo(2.8, 0);
    run(s, 50);
    expect(s.projectiles).toHaveLength(0);
  });

  it.each(["burn", "frost", "venom", "storm", "gravity", "mend"] as const)("%s 持续场按模拟时间脉冲，暂停不推进，结束不再结算", field => {
    const state = setup({ field });
    state.player.hp = state.player.maxHp - 2;
    const target = dummy(state, 2);
    if (field === "gravity") target.params = { ...target.params, knockbackResist: 0 };
    run(state, 4);
    expect(state.fields[0]?.kind).toBe(field);
    const before = JSON.stringify(state.fields);
    state.run.phase = "paused";
    expect(run(state, 20)).toEqual([]);
    expect(JSON.stringify(state.fields)).toEqual(before);
    state.run.phase = "playing";
    const events = hits(run(state, 6));
    if (field === "mend") {
      expect(events).toHaveLength(0);
      expect(state.player.hp).toBeGreaterThan(state.player.maxHp - 2);
    } else {
      expect(events.some(e => e.source === "field")).toBe(true);
      expect(target.hp).toBeLessThan(88);
      if (field === "burn") expect(target.status?.burnSeconds).toBeGreaterThan(0);
      if (field === "frost") expect(target.status?.wetSeconds).toBeGreaterThan(0);
      if (field === "gravity") expect(target.knockbackX).toBeLessThan(0);
    }
    run(state, 200);
    expect(state.fields).toHaveLength(0);
    expect(state.player.hp).toBeLessThanOrEqual(state.player.maxHp);
    expect(hits(run(state, 30))).toHaveLength(0);
  });
});
