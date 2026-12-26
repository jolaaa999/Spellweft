import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  createWandState,
  evaluateCast,
  regenerateMana,
  type SpellCatalog,
  type WandBuild,
  type WandDefinition,
} from "../src/index";

/** 测试用的最小法术目录：与游戏内容解耦，避免测试被内容数值牵着走 */
const catalog: SpellCatalog = {
  "test.fireball": {
    id: "test.fireball",
    name: "测试火球",
    kind: "projectile",
    manaCost: 10,
    castDelayDelta: 0,
    rechargeDelta: 0,
    element: "fire",
    damage: 20,
    speed: 20,
    radius: 0.4,
    lifetime: 2,
  },
  "test.ice": {
    id: "test.ice",
    name: "测试冰锥",
    kind: "projectile",
    manaCost: 8,
    castDelayDelta: 0,
    rechargeDelta: 0,
    element: "ice",
    damage: 10,
    speed: 30,
    radius: 0.3,
    lifetime: 2,
  },
  "test.haste": {
    id: "test.haste",
    name: "测试加速",
    kind: "modifier",
    manaCost: 5,
    castDelayDelta: 0,
    rechargeDelta: 0,
    speedMultiplier: 2,
  },
  "test.sharpen": {
    id: "test.sharpen",
    name: "测试锐化",
    kind: "modifier",
    manaCost: 5,
    castDelayDelta: 0,
    rechargeDelta: 0,
    damageMultiplier: 1.5,
  },
  "test.double": {
    id: "test.double",
    name: "测试双重施法",
    kind: "multicast",
    manaCost: 4,
    castDelayDelta: 0,
    rechargeDelta: 0,
    drawCount: 1,
  },
  "test.trigger": {
    id: "test.trigger",
    name: "测试触发弹",
    kind: "trigger",
    manaCost: 6,
    castDelayDelta: 0,
    rechargeDelta: 0,
    element: "arcane",
    damage: 2,
    speed: 30,
    radius: 0.3,
    lifetime: 1.5,
    hook: "on-hit",
    payloadDraws: 1,
  },
};

/** 3 槽位、每次施法 1 发的测试法杖 */
const wand: WandDefinition = {
  id: "wand.test",
  name: "测试法杖",
  capacity: 3,
  shuffle: false,
  spellsPerCast: 1,
  castDelay: 0.3,
  rechargeTime: 0.5,
  manaMax: 100,
  manaRegen: 10,
  spread: 0,
};

function build(slots: (string | null)[]): WandBuild {
  return { wandId: wand.id, slots };
}

function castAt(slots: (string | null)[], time: number, state = createWandState(wand)) {
  return evaluateCast({ build: build(slots), wand, catalog, state, time });
}

describe("evaluateCast 基础行为", () => {
  it("单个投射物按基础数值输出施法计划", () => {
    const result = castAt(["test.fireball", null, null], 1);
    expect(result.ok).toBe(true);
    expect(result.plan.projectiles).toHaveLength(1);
    expect(result.plan.projectiles[0]?.damage).toBe(20);
    expect(result.plan.projectiles[0]?.speed).toBe(20);
    expect(result.plan.manaCost).toBe(10);
  });

  it("修正器放在投射物之前会改变投射物数值", () => {
    const result = castAt(["test.haste", "test.fireball", null], 1);
    expect(result.ok).toBe(true);
    expect(result.plan.projectiles[0]?.speed).toBe(40);
    expect(result.plan.projectiles[0]?.appliedModifiers).toEqual(["test.haste"]);
  });

  it("修正器放在投射物之后，下一次施法没有投射物可作用，被记为浪费", () => {
    // [火球, 加速]：第一次抽取火球后游标停在「加速」上，第二次施法读到加速却没有投射物
    const first = castAt(["test.fireball", "test.haste", null], 1);
    expect(first.plan.projectiles).toHaveLength(1);
    expect(first.state.deckCursor).toBe(1);

    const second = castAt(["test.fireball", "test.haste", null], 1.31, first.state);
    expect(second.ok).toBe(true);
    expect(second.plan.projectiles).toHaveLength(0);
    expect(second.trace.entries.some((entry) => entry.action === "wasted-modifier")).toBe(true);
  });

  it("同样的两张卡换一个顺序，第一发法术的表现就不同", () => {
    const fast = castAt(["test.haste", "test.fireball", null], 1);
    const plain = castAt(["test.fireball", "test.haste", null], 1);
    expect(fast.plan.projectiles[0]?.speed).toBe(40);
    expect(plain.plan.projectiles[0]?.speed).toBe(20);
  });

  it("多个修正器会乘法叠加", () => {
    const result = castAt(["test.haste", "test.sharpen", "test.fireball"], 1);
    expect(result.plan.projectiles[0]?.speed).toBe(40);
    expect(result.plan.projectiles[0]?.damage).toBeCloseTo(30);
    expect(result.plan.projectiles[0]?.appliedModifiers).toEqual(["test.haste", "test.sharpen"]);
  });

  it("多重施法提高抽取数量", () => {
    const result = castAt(["test.double", "test.fireball", "test.ice"], 1);
    expect(result.plan.projectiles.map((p) => p.spellId)).toEqual(["test.fireball", "test.ice"]);
  });

  it("未实现类型的法术占用抽取次数并写入轨迹，但不中断整次施法", () => {
    // 一次抽 2 发：第一发是尚未实现的 material 类型，第二发仍然应该正常生成
    const twoDrawWand: WandDefinition = { ...wand, spellsPerCast: 2 };
    const materialCatalog: SpellCatalog = {
      ...catalog,
      "test.material": {
        id: "test.material",
        name: "测试材料法术",
        kind: "material",
        manaCost: 3,
        castDelayDelta: 0,
        rechargeDelta: 0,
      },
    };
    const result = evaluateCast({
      build: build(["test.material", "test.fireball", null]),
      wand: twoDrawWand,
      catalog: materialCatalog,
      state: createWandState(twoDrawWand),
      time: 1,
    });
    expect(result.ok).toBe(true);
    expect(result.trace.entries.some((entry) => entry.action === "unsupported")).toBe(true);
    expect(result.plan.projectiles.map((p) => p.spellId)).toEqual(["test.fireball"]);
  });

  it("空法杖无法施法", () => {
    const result = castAt([null, null, null], 1);
    expect(result.ok).toBe(false);
    expect(result.reason).toBe("empty-wand");
  });
});

describe("evaluateCast 节奏与法力", () => {
  it("法力不足时整次施法失败", () => {
    const state = { ...createWandState(wand), mana: 5 };
    const result = castAt(["test.fireball", null, null], 1, state);
    expect(result.ok).toBe(false);
    expect(result.reason).toBe("no-mana");
    expect(result.plan.projectiles).toHaveLength(0);
    expect(result.state.mana).toBe(5);
  });

  it("施法后进入冷却，冷却期间拒绝施法", () => {
    // 后面还有卡牌，所以这一发不会触发「牌尾装填」，才测得到冷却
    const slots = ["test.fireball", "test.fireball", null];
    const first = castAt(slots, 1);
    expect(first.ok).toBe(true);
    const second = castAt(slots, 1.1, first.state);
    expect(second.ok).toBe(false);
    expect(second.reason).toBe("cooldown");
  });

  it("一轮槽位用尽后进入充能，充能结束可以再次施法", () => {
    let state = createWandState(wand);
    let time = 1;
    for (let i = 0; i < 3; i++) {
      const result = castAt(["test.ice", "test.ice", "test.ice"], time, state);
      expect(result.ok).toBe(true);
      state = result.state;
      time += 0.31;
    }
    expect(state.deckCursor).toBe(0);
    expect(state.rechargeUntil).toBeGreaterThan(0);

    const recharging = castAt(["test.ice", "test.ice", "test.ice"], time, state);
    expect(recharging.ok).toBe(false);
    expect(recharging.reason).toBe("recharging");

    const afterRecharge = castAt(["test.ice", "test.ice", "test.ice"], state.rechargeUntil + 0.01, state);
    expect(afterRecharge.ok).toBe(true);
  });

  it("游标之后已经没有卡牌时直接装填，不会空放", () => {
    // 3 张卡装在 5 槽法杖里：前三次正常施法，第四次必须进入装填而不是打出一发空包
    const wideWand: WandDefinition = { ...wand, capacity: 5 };
    let state = createWandState(wideWand);
    const slots = ["test.fireball", "test.fireball", "test.fireball", null, null];
    let time = 1;

    for (let cast = 0; cast < 3; cast += 1) {
      const result = evaluateCast({ build: build(slots), wand: wideWand, catalog, state, time });
      expect(result.ok).toBe(true);
      expect(result.plan.projectiles).toHaveLength(1);
      state = result.state;
      time += 0.31;
    }

    const blocked = evaluateCast({ build: build(slots), wand: wideWand, catalog, state, time });
    expect(blocked.ok).toBe(false);
    expect(blocked.reason).toBe("recharging");
    expect(blocked.plan.projectiles).toHaveLength(0);
    // 装填把游标归零，并真的打开了充能窗口
    expect(blocked.state.deckCursor).toBe(0);
    expect(blocked.state.rechargeUntil).toBeGreaterThan(time);
  });

  it("法力会被扣除，恢复按秒生效且有上限", () => {
    const result = castAt(["test.fireball", null, null], 1);
    expect(result.state.mana).toBe(90);

    const state = { ...createWandState(wand), mana: 50 };
    regenerateMana(wand, state, 1);
    expect(state.mana).toBe(60);
    regenerateMana(wand, state, 100);
    expect(state.mana).toBe(wand.manaMax);
  });

  it("不修改传入的状态对象", () => {
    const state = createWandState(wand);
    const snapshot = { ...state };
    castAt(["test.fireball", null, null], 1, state);
    expect(state).toEqual(snapshot);
  });
});

describe("架构约束", () => {
  it("spell-core 不依赖 Babylon.js", () => {
    const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
    const deps = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies }).join(",");
    expect(deps.toLowerCase()).not.toContain("babylon");

    const source = readFileSync(new URL("../src/evaluator.ts", import.meta.url), "utf8");
    expect(source.toLowerCase()).not.toContain("babylon");
  });
});
