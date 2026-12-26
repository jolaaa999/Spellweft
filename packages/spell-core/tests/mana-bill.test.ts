import { describe, expect, it } from "vitest";
import { createWandState, evaluateCast, type SpellCatalog, type WandDefinition } from "../src/index";

/**
 * 法力账单守恒测试。
 *
 * 目标不是「数字看起来对不对」，而是：**每次扣费都必须出现在账单里，且账单之和等于总价**。
 * 之前 UI 是自己拿槽位成本去乘的，一旦出现「载荷提前扣费」「修正器白读」「未知法术」这类情况就会算错，
 * 所以从现在开始账单只从执行轨迹的扣费点产生。
 */
const catalog: SpellCatalog = {
  "t.fire": {
    id: "t.fire",
    name: "测试火球",
    kind: "projectile",
    manaCost: 70,
    castDelayDelta: 0,
    rechargeDelta: 0,
    element: "fire",
    damage: 30,
    speed: 20,
    radius: 0.5,
    lifetime: 2,
    explosion: { radius: 2.4, damage: 40, falloff: 0.4 },
  },
  "t.ice": {
    id: "t.ice",
    name: "测试冰锥",
    kind: "projectile",
    manaCost: 8,
    castDelayDelta: 0,
    rechargeDelta: 0,
    element: "ice",
    damage: 11,
    speed: 34,
    radius: 0.3,
    lifetime: 2,
  },
  "t.homing": {
    id: "t.homing",
    name: "测试追踪",
    kind: "modifier",
    manaCost: 50,
    castDelayDelta: 0,
    rechargeDelta: 0,
    homing: true,
  },
  "t.double": {
    id: "t.double",
    name: "测试双重施法",
    kind: "multicast",
    manaCost: 0,
    castDelayDelta: 0,
    rechargeDelta: 0,
    drawCount: 1,
  },
  "t.triple": {
    id: "t.triple",
    name: "测试三重施法",
    kind: "multicast",
    manaCost: 2,
    castDelayDelta: 0,
    rechargeDelta: 0,
    drawCount: 2,
  },
  "t.trigger": {
    id: "t.trigger",
    name: "测试命中触发弹",
    kind: "trigger",
    manaCost: 15,
    castDelayDelta: 0,
    rechargeDelta: 0,
    element: "arcane",
    damage: 10,
    speed: 28,
    radius: 0.3,
    lifetime: 2,
    hook: "on-hit",
    payloadDraws: 1,
  },
};

const wand: WandDefinition = {
  id: "wand.bill",
  name: "账单法杖",
  capacity: 8,
  spellsPerCast: 1,
  castDelay: 0.2,
  rechargeTime: 0.4,
  manaMax: 500,
  manaRegen: 100,
  spread: 0,
  shuffle: false,
};

const build = (slots: (string | null)[]) => ({ wandId: wand.id, slots });

const castOnce = (slots: (string | null)[]) =>
  evaluateCast({
    build: build(slots),
    wand,
    catalog,
    state: createWandState(wand),
    time: 1,
  });

describe("法力账单", () => {
  it("单发法术：账单只有一条，且与总价相等", () => {
    const result = castOnce(["t.fire", null, null, null, null, null, null, null]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.plan.manaBill).toHaveLength(1);
    expect(result.plan.manaBill[0]).toMatchObject({ slotIndex: 0, spellId: "t.fire", manaCost: 70, depth: 0 });
    expect(result.plan.manaCost).toBe(70);
  });

  it("修正器 + 多播 + 触发载荷：账单逐项列出并标出层级", () => {
    // 槽位：追踪(50) → 触发弹(15) → 双重(0) → 火球(70) → 冰锥(8)
    // 载荷抽 1 张 = 双重施法，它再加一次抽取 → 火球 + 冰锥都进载荷
    const result = castOnce(["t.homing", "t.trigger", "t.double", "t.fire", "t.ice", null, null, null]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const bill = result.plan.manaBill.map((entry) => ({
      spellId: entry.spellId,
      manaCost: entry.manaCost,
      depth: entry.depth,
    }));
    expect(bill).toEqual([
      { spellId: "t.homing", manaCost: 50, depth: 0 },
      { spellId: "t.trigger", manaCost: 15, depth: 0 },
      { spellId: "t.double", manaCost: 0, depth: 1 },
      { spellId: "t.fire", manaCost: 70, depth: 1 },
      { spellId: "t.ice", manaCost: 8, depth: 1 },
    ]);

    // 守恒：账单之和 = 计划总价 = 载荷自己的报价 + 外层
    const sum = result.plan.manaBill.reduce((total, entry) => total + entry.manaCost, 0);
    expect(sum).toBe(result.plan.manaCost);
    expect(result.plan.manaCost).toBe(143);

    const payload = result.plan.projectiles.find((projectile) => projectile.onHit)?.onHit;
    expect(payload?.manaCost).toBe(78);
  });

  it("mana 为 0 的多播也会进账单：账单覆盖所有被扣过费的法术", () => {
    const result = castOnce(["t.double", "t.ice", "t.ice", null, null, null, null, null]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    // 双重施法本身 0 费，但它确实被读了，账单要能解释「这张卡在这个位置做了什么」
    expect(result.plan.manaBill.map((entry) => entry.spellId)).toEqual(["t.double", "t.ice", "t.ice"]);
    expect(result.plan.manaBill[0]?.manaCost).toBe(0);
    expect(result.plan.manaCost).toBe(16);
  });

  it("未知法术不进账单，但仍然消耗一次抽取额度", () => {
    // 一张卡一次抽取：读到未知法术就把它那一次额度用掉了，后面的冰锥不会被读
    const single = castOnce(["t.unknown", "t.ice", null, null, null, null, null, null]);
    expect(single.ok).toBe(true);
    if (!single.ok) return;
    expect(single.plan.manaBill).toHaveLength(0);
    expect(single.plan.manaCost).toBe(0);
    expect(single.trace.entries.some((entry) => entry.action === "skipped")).toBe(true);

    // 抽两张时才会读到冰锥，此时账单里只有真正扣费的冰锥
    const twoWand: WandDefinition = { ...wand, spellsPerCast: 2 };
    const double = evaluateCast({
      build: build(["t.unknown", "t.ice", null, null, null, null, null, null]),
      wand: twoWand,
      catalog,
      state: createWandState(twoWand),
      time: 1,
    });
    expect(double.ok).toBe(true);
    if (!double.ok) return;
    expect(double.plan.manaBill.map((entry) => entry.spellId)).toEqual(["t.ice"]);
    expect(double.plan.manaCost).toBe(8);
  });

  it("法力不足被拒绝时不产生账单（也没有扣费）", () => {
    const poorWand: WandDefinition = { ...wand, manaMax: 20, manaRegen: 0 };
    const result = evaluateCast({
      build: build(["t.fire", null, null, null, null, null, null, null]),
      wand: poorWand,
      catalog,
      state: { ...createWandState(poorWand), mana: 20 },
      time: 1,
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe("no-mana");
  });

  it("账单守恒对多个构筑都成立（防止某条分支漏记账）", () => {
    const builds: (string | null)[][] = [
      ["t.fire", null, null, null, null, null, null, null],
      ["t.homing", "t.fire", null, null, null, null, null, null],
      ["t.triple", "t.fire", "t.ice", null, null, null, null, null],
      ["t.trigger", "t.fire", null, null, null, null, null, null],
      ["t.homing", "t.trigger", "t.double", "t.fire", "t.ice", null, null, null],
      ["t.trigger", "t.trigger", "t.fire", "t.ice", null, null, null, null],
    ];

    for (const slots of builds) {
      const result = castOnce(slots);
      expect(result.ok, JSON.stringify(slots) + " 应该能施法").toBe(true);
      if (!result.ok) continue;
      const sum = result.plan.manaBill.reduce((total, entry) => total + entry.manaCost, 0);
      expect(sum, JSON.stringify(slots) + " 的账单必须守恒").toBeCloseTo(result.plan.manaCost, 6);
      // 每次施法至少扣了一次费（哪怕是 0 费的卡也要有记录）
      expect(result.plan.manaBill.length).toBeGreaterThan(0);
    }
  });
});
