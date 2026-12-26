import { createWandState, type SpellCatalog, type WandDefinition } from "@spellweft/spell-core";
import { describe, expect, it } from "vitest";
import {
  autoCastIntent,
  createCombatState,
  drainEvents,
  resolveCastIntent,
  spawnEnemy,
  stepCombat,
  vec3,
  type CombatEvent,
  type CombatState,
  type ControlMode,
  type EnemyDefinition,
  type RawControlInput,
  type WeaponContext,
} from "../src/index";

/**
 * 双控制模式测试（P0.2）。
 *
 * 核心断言只有一句：**两种模式共用同一条施法管线**。
 * 所以这里既比「什么时候开火」，也比「打出去的到底是什么」——
 * 费用、投射物、触发载荷、爆炸事件都必须逐项一致。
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
  speed: 24,
  radius: 0.5,
  lifetime: 1.5,
  explosion: { radius: 2.4, damage: 40, falloff: 0.4 },
};

const ice: Extract<SpellCatalog[string], { kind: "projectile" }> = {
  ...fire,
  id: "p.ice",
  name: "测试冰锥",
  damage: 12,
  manaCost: 8,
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
  [fire.id]: fire,
  [ice.id]: ice,
  [trigger.id]: trigger,
  [doubleCast.id]: doubleCast,
};

function makeWand(capacity = 5, spellsPerCast = 1): WandDefinition {
  return {
    id: "wand.control",
    name: "控制测试法杖",
    capacity,
    shuffle: false,
    spellsPerCast,
    castDelay: 0.3,
    rechargeTime: 0.2,
    manaMax: 400,
    manaRegen: 20,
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

/**
 * 跑一段模拟：每步用 resolveCastIntent 把「玩家操作」变成意图，
 * 和 GameApp 里真实走的是同一个函数。
 */
function runWith(
  state: CombatState,
  seconds: number,
  input: RawControlInput | ((state: CombatState) => RawControlInput),
): CombatEvent[] {
  const events: CombatEvent[] = [];
  const steps = Math.round(seconds * 60);
  for (let index = 0; index < steps; index += 1) {
    const raw = typeof input === "function" ? input(state) : input;
    const cast = resolveCastIntent(state, raw);
    stepCombat(state, { moveX: 0, moveZ: 0, dash: false, cast }, 1 / 60);
    events.push(...drainEvents(state));
  }
  return events;
}

const manualHeld = (aim: { x: number; y: number; z: number } | null, fire = true): RawControlInput => ({
  mode: "manual",
  fireHeld: fire,
  pointerAim: aim,
});

describe("手动模式", () => {
  it("不按开火键就不施法，按住才施法", () => {
    const state = makeState(["p.fire", null, null, null, null]);
    spawnEnemy(state, dummy, vec3(10, 0, 0));

    const idle = runWith(state, 1, manualHeld({ x: 10, y: 0, z: 0 }, false));
    expect(idle.filter((event) => event.type === "cast")).toHaveLength(0);
    expect(state.projectiles).toHaveLength(0);

    const firing = runWith(state, 1, manualHeld({ x: 10, y: 0, z: 0 }, true));
    const casts = firing.filter((event) => event.type === "cast");
    expect(casts.length).toBeGreaterThan(0);
    expect(casts[0]?.type === "cast" && casts[0].mode).toBe("manual");
    expect(casts[0]?.type === "cast" && casts[0].aimSource).toBe("manual");
  });

  it("可以朝没有敌人的方向开火", () => {
    const state = makeState(["p.fire", null, null, null, null]);
    // 场上完全没有敌人：自动模式不会开火，手动模式必须能打空
    const events = runWith(state, 1, manualHeld({ x: 0, y: 0, z: -20 }, true));
    const casts = events.filter((event) => event.type === "cast");
    expect(casts.length).toBeGreaterThan(0);
  });

  it("没有有效瞄准点（光标失焦/指向无效区域）时不施法", () => {
    const state = makeState(["p.fire", null, null, null, null]);
    spawnEnemy(state, dummy, vec3(10, 0, 0));
    const events = runWith(state, 1, manualHeld(null, true));
    expect(events.filter((event) => event.type === "cast")).toHaveLength(0);
  });

  it("投射物朝鼠标方向飞，而不是朝最近敌人飞", () => {
    const state = makeState(["p.fire", null, null, null, null]);
    spawnEnemy(state, dummy, vec3(10, 0, 0));
    // 敌人站在 +X，鼠标指向 -Z：应该打向 -Z
    runWith(state, 0.1, manualHeld({ x: 0, y: 0, z: -20 }, true));

    const shot = state.projectiles.find((projectile) => projectile.owner === "player");
    expect(shot).toBeDefined();
    if (!shot) return;
    expect(shot.velocity.z).toBeLessThan(-10);
    expect(Math.abs(shot.velocity.x)).toBeLessThan(2);
  });
});

describe("自动模式", () => {
  it("有目标就连续施法", () => {
    const state = makeState(["p.fire", null, null, null, null]);
    spawnEnemy(state, dummy, vec3(10, 0, 0));
    const events = runWith(state, 1.2, { mode: "auto", fireHeld: false, pointerAim: null });
    const casts = events.filter((event) => event.type === "cast");
    expect(casts.length).toBeGreaterThanOrEqual(2);
    expect(casts.every((event) => event.type === "cast" && event.aimSource === "auto")).toBe(true);
  });

  it("没有目标就不开火，也不会凭空造出目标", () => {
    const state = makeState(["p.fire", null, null, null, null]);
    const events = runWith(state, 1, { mode: "auto", fireHeld: false, pointerAim: null });
    expect(events.filter((event) => event.type === "cast")).toHaveLength(0);
    expect(state.enemies).toHaveLength(0);
  });

  it("按住左键时临时接管瞄准，松开立刻回到自动锁敌", () => {
    const state = makeState(["p.fire", null, null, null, null]);
    spawnEnemy(state, dummy, vec3(10, 0, 0));

    // 按住：朝 -Z 打
    runWith(state, 0.1, { mode: "auto", fireHeld: true, pointerAim: { x: 0, y: 0, z: -20 } });
    const override = state.projectiles.find((projectile) => projectile.owner === "player");
    expect(override).toBeDefined();
    expect(override && override.velocity.z).toBeLessThan(-10);

    // 松开：下一发恢复朝 +X 的自动预瞄
    state.projectiles = [];
    runWith(state, 0.5, { mode: "auto", fireHeld: false, pointerAim: null });
    const auto = state.projectiles.find((projectile) => projectile.owner === "player");
    expect(auto).toBeDefined();
    expect(auto && auto.velocity.x).toBeGreaterThan(5);
  });
});

describe("两种模式共享同一套规则", () => {
  it("切换模式不重置法杖状态（游标/法力/冷却都连续）", () => {
    const state = makeState(["p.fire", "p.ice", "p.fire", null, null]);
    spawnEnemy(state, dummy, vec3(10, 0, 0));

    runWith(state, 0.4, { mode: "auto", fireHeld: false, pointerAim: null });
    const cursorAfterAuto = state.weapon.state.deckCursor;
    const manaAfterAuto = state.weapon.state.mana;
    expect(cursorAfterAuto).toBeGreaterThan(0);

    // 切换模式（等价于按 F）：只换控制策略，不碰法杖
    runWith(state, 0.05, manualHeld({ x: 10, y: 0, z: 0 }, false));
    expect(state.weapon.state.deckCursor).toBe(cursorAfterAuto);
    // 法力只会按回蓝小幅回升，绝不能被重置成满值（那就说明法杖被重建了）
    expect(state.weapon.state.mana).toBeGreaterThanOrEqual(manaAfterAuto - 0.001);
    expect(state.weapon.state.mana).toBeLessThan(manaAfterAuto + 5);
    expect(state.weapon.state.mana).toBeLessThan(state.weapon.wand.manaMax);
  });

  it("同一构筑下两种模式的单次施法费用完全一致", () => {
    const build = ["p.trigger", "p.fire", null, null, null];
    const autoState = makeState(build);
    spawnEnemy(autoState, dummy, vec3(9, 0, 0));
    const manualState = makeState(build);
    spawnEnemy(manualState, dummy, vec3(9, 0, 0));

    const autoEvents = runWith(autoState, 0.1, { mode: "auto", fireHeld: false, pointerAim: null });
    const manualEvents = runWith(manualState, 0.1, manualHeld({ x: 9, y: 0, z: 0 }));

    const autoCast = autoEvents.find((event) => event.type === "cast");
    const manualCast = manualEvents.find((event) => event.type === "cast");
    expect(autoCast?.type === "cast" ? autoCast.manaCost : null).toBe(manualCast?.type === "cast" ? manualCast.manaCost : undefined);
    // 触发弹 6 + 载荷火球 10 = 16，两种模式一分不差
    expect(autoCast?.type === "cast" ? autoCast.manaCost : null).toBe(16);
  });

  it("触发器、多重施法与爆炸在两种模式下表现一致", () => {
    const build = ["p.double", "p.trigger", "p.fire", null, null];

    const runMode = (mode: ControlMode) => {
      const state = makeState(build);
      spawnEnemy(state, dummy, vec3(9, 0, 0));
      spawnEnemy(state, dummy, vec3(9, 0, 1.4));
      const input: RawControlInput =
        mode === "auto" ? { mode, fireHeld: false, pointerAim: null } : manualHeld({ x: 9, y: 0, z: 0 });
      const events = runWith(state, 2, input);
      return {
        casts: events.filter((event) => event.type === "cast").map((event) => event.type === "cast" && event.projectileCount),
        triggers: events.filter((event) => event.type === "trigger-activated").length,
        explosions: events.filter((event) => event.type === "explosion").length,
        hits: events.filter((event) => event.type === "projectile-hit").length,
      };
    };

    const auto = runMode("auto");
    const manual = runMode("manual");
    expect(auto.triggers).toBeGreaterThan(0);
    expect(manual.triggers).toBe(auto.triggers);
    expect(manual.explosions).toBe(auto.explosions);
    expect(manual.hits).toBe(auto.hits);
    // 这个构筑里第一发只有触发弹载体（火球进了载荷），两种模式必须一致
    expect(auto.casts[0]).toBe(1);
    expect(manual.casts[0]).toBe(1);
    expect(manual.casts).toEqual(auto.casts);
  });

  it("相同初始状态与相同意图序列得到完全一致的施法结果（可复现）", () => {
    const simulate = () => {
      const state = makeState(["p.double", "p.fire", "p.ice", null, null]);
      spawnEnemy(state, dummy, vec3(9, 0, 1));
      const events = runWith(state, 2, manualHeld({ x: 9, y: 0, z: 0 }));
      return {
        casts: events
          .filter((event) => event.type === "cast")
          .map((event) => (event.type === "cast" ? [event.projectileCount, event.manaCost, event.mode, event.aimSource] : [])),
        hits: events.filter((event) => event.type === "projectile-hit").length,
        cursor: state.weapon.state.deckCursor,
        mana: Number(state.weapon.state.mana.toFixed(4)),
      };
    };
    expect(JSON.stringify(simulate())).toBe(JSON.stringify(simulate()));
  });
});

describe("禁止施法的场合", () => {
  it("暂停 / 升级 / 结算期间按住开火键也不会施法", () => {
    for (const phase of ["paused", "levelup", "gameover"] as const) {
      const state = makeState(["p.fire", null, null, null, null]);
      spawnEnemy(state, dummy, vec3(10, 0, 0));
      state.run.phase = phase;
      const events = runWith(state, 1, manualHeld({ x: 10, y: 0, z: 0 }, true));
      expect(events.filter((event) => event.type === "cast"), phase + " 阶段不应施法").toHaveLength(0);
    }
  });

  it("意图明确说不开火时，即使有目标也不会施法（UI 点击不会误触发）", () => {
    const state = makeState(["p.fire", null, null, null, null]);
    spawnEnemy(state, dummy, vec3(10, 0, 0));
    const steps = 60;
    for (let index = 0; index < steps; index += 1) {
      // 直接给出「不开火」的意图：这是点击升级卡片、拖拽 UI 时的情形
      stepCombat(
        state,
        {
          moveX: 0,
          moveZ: 0,
          dash: false,
          cast: { wantsToFire: false, aimDirection: null, targetId: null, aimSource: "none", mode: "manual" },
        },
        1 / 60,
      );
      drainEvents(state);
    }
    expect(state.projectiles).toHaveLength(0);
  });

  it("缺省意图与旧行为一致（有目标就自动开火）", () => {
    const state = makeState(["p.fire", null, null, null, null]);
    spawnEnemy(state, dummy, vec3(10, 0, 0));
    const events: CombatEvent[] = [];
    for (let index = 0; index < 60; index += 1) {
      // 不传 cast：走 autoCastIntent 兜底，保证既有脚本/测试行为不变
      stepCombat(state, { moveX: 0, moveZ: 0, dash: false }, 1 / 60);
      events.push(...drainEvents(state));
    }
    expect(events.filter((event) => event.type === "cast").length).toBeGreaterThan(0);
    expect(autoCastIntent(state).mode).toBe("auto");
  });
});
