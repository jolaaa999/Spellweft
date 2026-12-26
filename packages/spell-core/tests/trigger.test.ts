import { describe, expect, it } from "vitest";
import {
  createWandState,
  DEFAULT_CAST_BUDGET,
  evaluateCast,
  type SpellCatalog,
  type SpellDefinition,
  type WandBuild,
  type WandDefinition,
  type WandRuntimeState,
} from "../src/index";

/**
 * P0 语义测试：多重施法、命中触发器、嵌套上下文、执行预算。
 * 这些测试只面对解释器，不涉及任何渲染或战斗运行时。
 */

const fireball: SpellDefinition = {
  id: "t.fire",
  name: "火",
  kind: "projectile",
  manaCost: 10,
  castDelayDelta: 0,
  rechargeDelta: 0,
  element: "fire",
  damage: 20,
  speed: 20,
  radius: 0.4,
  lifetime: 2,
};

const ice: SpellDefinition = {
  ...(fireball as Extract<SpellDefinition, { kind: "projectile" }>),
  id: "t.ice",
  name: "冰",
  element: "ice",
  damage: 10,
  speed: 30,
  manaCost: 8,
};

const haste: SpellDefinition = {
  id: "t.haste",
  name: "疾速",
  kind: "modifier",
  manaCost: 5,
  castDelayDelta: 0,
  rechargeDelta: 0,
  speedMultiplier: 2,
};

const sharpen: SpellDefinition = {
  id: "t.sharpen",
  name: "锐化",
  kind: "modifier",
  manaCost: 5,
  castDelayDelta: 0,
  rechargeDelta: 0,
  damageMultiplier: 1.5,
};

const homing: SpellDefinition = {
  id: "t.homing",
  name: "追踪",
  kind: "modifier",
  manaCost: 5,
  castDelayDelta: 0,
  rechargeDelta: 0,
  homing: true,
};

const doubleCast: SpellDefinition = {
  id: "t.double",
  name: "双重",
  kind: "multicast",
  manaCost: 6,
  castDelayDelta: 0,
  rechargeDelta: 0,
  drawCount: 1,
};

/** 载荷抽 1 个法术的触发弹 */
const trigger1: SpellDefinition = {
  id: "t.trigger",
  name: "触发弹",
  kind: "trigger",
  manaCost: 9,
  castDelayDelta: 0,
  rechargeDelta: 0,
  element: "arcane",
  damage: 3,
  speed: 30,
  radius: 0.4,
  lifetime: 1.5,
  hook: "on-hit",
  payloadDraws: 1,
};

/** 载荷抽 2 个法术的触发弹，用来测「触发器 + 多重施法」 */
const trigger2: SpellDefinition = { ...trigger1, id: "t.trigger2", payloadDraws: 2 } as SpellDefinition;

const catalog: SpellCatalog = {
  [fireball.id]: fireball,
  [ice.id]: ice,
  [haste.id]: haste,
  [sharpen.id]: sharpen,
  [homing.id]: homing,
  [doubleCast.id]: doubleCast,
  [trigger1.id]: trigger1,
  [trigger2.id]: trigger2,
};

const wand: WandDefinition = {
  id: "wand.t",
  name: "测试法杖",
  capacity: 6,
  shuffle: false,
  spellsPerCast: 1,
  castDelay: 0.3,
  rechargeTime: 0.5,
  manaMax: 400,
  manaRegen: 0,
  spread: 0,
};

function build(slots: (string | null)[]): WandBuild {
  const padded = [...slots];
  while (padded.length < wand.capacity) padded.push(null);
  return { wandId: wand.id, slots: padded };
}

function cast(slots: (string | null)[], state?: WandRuntimeState, customWand: WandDefinition = wand) {
  return evaluateCast({
    build: build(slots),
    wand: customWand,
    catalog,
    state: state ?? createWandState(customWand),
    time: 1,
  });
}

describe("多重施法", () => {
  it("双重施法 + 火球 + 冰锥 → 一次施法生成两个投射物", () => {
    const result = cast(["t.double", "t.fire", "t.ice", null, null, null]);
    expect(result.ok).toBe(true);
    expect(result.plan.projectiles.map((projectile) => projectile.spellId)).toEqual(["t.fire", "t.ice"]);
    // 双重施法本身不消耗抽取额度，只有两个投射物各消耗一次
    expect(result.plan.projectiles).toHaveLength(2);
  });

  it("修正器作用于它之后的所有抽取值，且顺序可解释", () => {
    const result = cast(["t.haste", "t.double", "t.fire", "t.ice", null, null]);
    const [fire, ice] = result.plan.projectiles;
    expect(fire?.speed).toBe(40);
    expect(ice?.speed).toBe(60);
    expect(fire?.appliedModifiers).toEqual(["t.haste"]);
    // 轨迹里修正器在读双持之前，双持在两个投射物之前
    const actions = result.trace.entries.filter((entry) => entry.depth === 0).map((entry) => entry.action);
    expect(actions.slice(0, 4)).toEqual(["read-modifier", "multicast", "spawn-projectile", "spawn-projectile"]);
  });

  it("追踪修正器把 homing 标记带到被它影响的投射物上", () => {
    const result = cast(["t.homing", "t.double", "t.fire", "t.ice", null, null]);
    expect(result.plan.projectiles.map((projectile) => projectile.homing)).toEqual([true, true]);
  });
});

describe("命中触发器的载荷展开", () => {
  it("载荷在施法阶段就被展开成纯数据，并计入法力", () => {
    const result = cast(["t.trigger", "t.fire", null, null, null, null]);
    const carrier = result.plan.projectiles[0];
    expect(result.plan.projectiles).toHaveLength(1);
    expect(carrier?.spellId).toBe("t.trigger");
    expect(carrier?.onHit?.hook).toBe("on-hit");
    expect(carrier?.onHit?.projectiles.map((projectile) => projectile.spellId)).toEqual(["t.fire"]);
    expect(carrier?.onHit?.depth).toBe(1);
    // 载荷法力（10）在发射时一次结算进总法力（9 + 10）
    expect(result.plan.manaCost).toBe(19);
    expect(carrier?.onHit?.manaCost).toBe(10);
  });

  it("载荷占的是后续槽位：外层读取位置随载荷推进", () => {
    // 槽位 1 触发弹 + 槽位 2 火球（载荷）→ 一次施法把两格都读掉了
    const result = cast(["t.trigger", "t.fire", "t.ice", null, null, null]);
    expect(result.state.deckCursor).toBe(2);
    // 第二次施法从槽位 3 开始，能抽到冰锥
    const second = evaluateCast({
      build: build(["t.trigger", "t.fire", "t.ice", null, null, null]),
      wand,
      catalog,
      state: result.state,
      time: 2,
    });
    expect(second.plan.projectiles.map((projectile) => projectile.spellId)).toEqual(["t.ice"]);
  });

  it("轨迹能用 depth 还原嵌套结构", () => {
    const result = cast(["t.trigger", "t.fire", null, null, null, null]);
    const entries = result.trace.entries;
    const triggerEntry = entries.find((entry) => entry.action === "read-trigger");
    const payloadEntry = entries.find((entry) => entry.action === "trigger-payload");
    const innerProjectile = entries.find((entry) => entry.action === "spawn-projectile");
    expect(triggerEntry?.depth).toBe(0);
    expect(innerProjectile?.depth).toBe(1);
    expect(payloadEntry?.depth).toBe(0);
    // read-trigger 在子项之前，trigger-payload 在子项之后
    expect(entries.indexOf(triggerEntry!)).toBeLessThan(entries.indexOf(innerProjectile!));
    expect(entries.indexOf(innerProjectile!)).toBeLessThan(entries.indexOf(payloadEntry!));
  });

  it("触发器里的多重施法：载荷能展开出两个投射物", () => {
    // 外层：触发弹（载荷抽 2）+ 双持 + 火 + 冰
    const result = cast(["t.trigger2", "t.double", "t.fire", "t.ice", null, null]);
    const carrier = result.plan.projectiles[0];
    expect(result.plan.projectiles).toHaveLength(1);
    expect(carrier?.onHit?.projectiles.map((projectile) => projectile.spellId)).toEqual(["t.fire", "t.ice"]);
    expect(carrier?.onHit?.depth).toBe(1);
  });

  it("嵌套上下文之间互不污染修正器", () => {
    // 外层锐化，载荷里是疾速 + 火球：载荷的投射物不应该吃到外层锐化
    const result = cast(["t.sharpen", "t.trigger2", "t.haste", "t.fire", "t.ice", null]);
    const carrier = result.plan.projectiles[0];
    expect(carrier?.appliedModifiers).toEqual(["t.sharpen"]);
    const payload = carrier?.onHit?.projectiles ?? [];
    // 载荷里疾速作用于其后抽取的两个投射物，但没有任何锐化
    expect(payload.map((projectile) => projectile.speed)).toEqual([40, 60]);
    expect(payload.map((projectile) => projectile.damage)).toEqual([20, 10]);
    for (const projectile of payload) expect(projectile.appliedModifiers).not.toContain("t.sharpen");
    // 反过来：载荷里的疾速也不能影响外层的其它投射物
    expect(carrier?.speed).toBe(30);
  });
});

describe("执行预算", () => {
  it("投射物数量触顶时安全停止并记录原因", () => {
    const tightBudget = { ...DEFAULT_CAST_BUDGET, maxProjectiles: 2 };
    // 3 次多重施法 → 想要 4 个投射物，但预算只允许 2 个
    const result = evaluateCast({
      build: build(["t.double", "t.double", "t.double", "t.fire", "t.fire", "t.fire"]),
      wand,
      catalog,
      state: createWandState(wand),
      time: 1,
      budget: tightBudget,
    });
    expect(result.ok).toBe(true);
    expect(result.plan.projectiles).toHaveLength(2);
    expect(result.plan.budget.exhausted).toBe("projectiles");
    expect(result.trace.entries.some((entry) => entry.action === "budget-exhausted")).toBe(true);
  });

  it("读取数触顶时安全停止", () => {
    const tightBudget = { ...DEFAULT_CAST_BUDGET, maxSpellReads: 2 };
    const result = evaluateCast({
      build: build(["t.double", "t.fire", "t.ice", null, null, null]),
      wand,
      catalog,
      state: createWandState(wand),
      time: 1,
      budget: tightBudget,
    });
    expect(result.plan.budget.exhausted).toBe("reads");
    expect(result.plan.budget.reads).toBe(2);
    // 已经规划好的部分保留，不会抛错
    expect(result.plan.projectiles.length).toBeGreaterThanOrEqual(1);
  });

  it("嵌套深度触顶时丢弃载荷但仍发射触发弹", () => {
    const shallow = { ...DEFAULT_CAST_BUDGET, maxNestingDepth: 1 };
    const result = evaluateCast({
      build: build(["t.trigger", "t.fire", null, null, null, null]),
      wand,
      catalog,
      state: createWandState(wand),
      time: 1,
      budget: shallow,
    });
    expect(result.ok).toBe(true);
    expect(result.plan.projectiles).toHaveLength(1);
    expect(result.plan.projectiles[0]?.onHit).toBeUndefined();
    expect(result.plan.budget.exhausted).toBe("depth");
  });

  it("连锁触发数触顶时丢弃载荷", () => {
    const noChains = { ...DEFAULT_CAST_BUDGET, maxTriggerChains: 0 };
    const result = evaluateCast({
      build: build(["t.trigger", "t.fire", null, null, null, null]),
      wand,
      catalog,
      state: createWandState(wand),
      time: 1,
      budget: noChains,
    });
    expect(result.plan.budget.exhausted).toBe("chains");
    expect(result.plan.projectiles[0]?.onHit).toBeUndefined();
  });

  it("深层触发弹不会无限递归：深度预算耗尽即停止", () => {
    const loopCatalog: SpellCatalog = {
      ...catalog,
      "t.trigger3": { ...(trigger1 as Extract<SpellDefinition, { kind: "trigger" }>), id: "t.trigger3" },
    };
    // 触发弹载荷又是一个触发弹：深度 1 → 2 → 3 就应停止
    const result = evaluateCast({
      build: build(["t.trigger", "t.trigger", "t.trigger", "t.trigger", "t.fire", null]),
      wand,
      catalog: loopCatalog,
      state: createWandState(wand),
      time: 1,
    });
    expect(result.ok).toBe(true);
    expect(result.plan.budget.maxDepth).toBeLessThan(DEFAULT_CAST_BUDGET.maxNestingDepth);
    expect(result.plan.budget.exhausted).toBe("depth");
  });
});

describe("法力与槽位边界", () => {
  it("载荷法力不足时整次施法原子失败，状态完全不变", () => {
    const state = { ...createWandState(wand), mana: 15 };
    // 触发弹 9 + 载荷火球 10 = 19 > 15
    const result = cast(["t.trigger", "t.fire", null, null, null, null], state);
    expect(result.ok).toBe(false);
    expect(result.reason).toBe("no-mana");
    expect(result.state.mana).toBe(15);
    expect(result.state.deckCursor).toBe(0);
    expect(result.plan.projectiles).toHaveLength(0);
    expect(result.trace.entries.some((entry) => entry.action === "mana-blocked")).toBe(true);
  });

  it("无效法术 id 与末尾空槽不会产生额外攻击", () => {
    // 未知法术：写进轨迹并消耗一次抽取额度（不会变成免费额度），但不会自己产生投射物
    const twoDrawWand: WandDefinition = { ...wand, spellsPerCast: 2 };
    const withUnknown = evaluateCast({
      build: build(["t.fire", "t.unknown", null, null, null, null]),
      wand: twoDrawWand,
      catalog,
      state: createWandState(twoDrawWand),
      time: 1,
    });
    expect(withUnknown.plan.projectiles.map((projectile) => projectile.spellId)).toEqual(["t.fire"]);
    expect(withUnknown.trace.entries.some((entry) => entry.action === "skipped")).toBe(true);

    // 末尾空槽：抽到最后一发就不再继续，且游标之后已无卡牌 → 直接进入装填（游标归零）
    const trailingEmpty = cast(["t.fire", null, null, null, null, null]);
    expect(trailingEmpty.plan.projectiles).toHaveLength(1);
    expect(trailingEmpty.state.deckCursor).toBe(0);
    expect(trailingEmpty.state.rechargeUntil).toBeGreaterThan(1);

    // 下一次施法从空槽开始：跳过空槽继续往后，直到抽到法术或读到牌尾
    const next = evaluateCast({
      build: build(["t.fire", "t.ice", null, null, null, null]),
      wand,
      catalog,
      state: { ...createWandState(wand), deckCursor: 1 },
      time: 2,
    });
    expect(next.plan.projectiles.map((projectile) => projectile.spellId)).toEqual(["t.ice"]);
  });

  it("相同初始状态得到完全相同的计划（可复现）", () => {
    const slots = ["t.homing", "t.trigger2", "t.double", "t.fire", "t.ice", null];
    const first = cast(slots);
    const second = cast(slots);
    expect(JSON.stringify(first.plan)).toBe(JSON.stringify(second.plan));
    expect(first.state).toEqual(second.state);
  });
});
