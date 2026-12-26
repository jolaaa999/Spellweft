import { describe, expect, it } from "vitest";
import {
  createWandState,
  diffPreviews,
  evaluateCast,
  previewWandCycle,
  wastedModifierSlots,
  type SpellCatalog,
  type WandDefinition,
} from "../src/index";

/** 与 evaluator.test.ts 一致的最小法杖/目录，保证两套测试面对同一套语义 */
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
};

const wand: WandDefinition = {
  id: "wand.test",
  name: "测试法杖",
  capacity: 3,
  shuffle: false,
  spellsPerCast: 1,
  castDelay: 0.3,
  rechargeTime: 0.5,
  manaMax: 200,
  manaRegen: 30,
  spread: 0,
};

describe("法杖顺序预览", () => {
  it("展开一整轮循环，并在读到牌尾时结束", () => {
    const preview = previewWandCycle({
      build: { wandId: wand.id, slots: ["test.haste", "test.fireball", null] },
      wand,
      catalog,
    });

    // 槽位 1 修正器 + 槽位 2 投射物：一发打完游标之后只剩空槽，直接进入装填，
    // 所以一轮只有一次施法（对齐原版「牌抽完立刻装填」，不再多打一发空包）
    expect(preview.casts).toHaveLength(1);
    expect(preview.casts[0]?.endsCycle).toBe(true);
    expect(preview.casts[0]?.projectiles).toHaveLength(1);
    expect(preview.cycleSeconds).toBeCloseTo(Math.max(0.3, 0.5), 3);
    expect(preview.warnings.some((warning) => warning.includes("空放"))).toBe(false);
  });

  it("预览里的数值必须与真实解释器完全一致（不允许 UI 另算一套）", () => {
    const build = { wandId: wand.id, slots: ["test.haste", "test.sharpen", "test.fireball"] };
    const preview = previewWandCycle({ build, wand, catalog });
    const real = evaluateCast({
      build,
      wand,
      catalog,
      state: { ...createWandState(wand), mana: wand.manaMax },
      time: 0,
    });

    const previewProjectile = preview.casts[0]?.projectiles[0];
    const realProjectile = real.plan.projectiles[0];
    expect(previewProjectile?.damage).toBeCloseTo(realProjectile?.damage ?? -1, 6);
    expect(previewProjectile?.speed).toBeCloseTo(realProjectile?.speed ?? -1, 6);
    expect(previewProjectile?.radius).toBeCloseTo(realProjectile?.radius ?? -1, 6);
  });

  it("标出每个修正器实际影响了哪些投射物", () => {
    // 修正器在投射物之前：生效；在第 3 槽但没有后续投射物：浪费
    const preview = previewWandCycle({
      build: { wandId: wand.id, slots: ["test.haste", "test.fireball", "test.sharpen"] },
      wand,
      catalog,
    });

    const first = preview.casts[0];
    expect(first?.projectiles[0]?.speed).toBe(40);
    expect(first?.projectiles[0]?.modifiers.map((modifier) => modifier.spellId)).toEqual(["test.haste"]);

    const second = preview.casts[1];
    // 第二次施法只剩锐化修正、后面没有投射物 → 记为浪费
    expect(second?.projectiles).toHaveLength(0);
    expect(second?.modifiers[0]?.wasted).toBe(true);
    expect(wastedModifierSlots(preview)).toEqual([2]);
  });

  it("同一次施法内的多个修正器按顺序叠加", () => {
    const doubleWand: WandDefinition = { ...wand, spellsPerCast: 3, capacity: 4 };
    const preview = previewWandCycle({
      build: { wandId: doubleWand.id, slots: ["test.haste", "test.sharpen", "test.fireball", "test.ice"] },
      wand: doubleWand,
      catalog,
    });

    const cast = preview.casts[0];
    expect(cast?.projectiles.map((projectile) => projectile.spellId)).toEqual(["test.fireball", "test.ice"]);
    // 火球与冰锥都在两个修正器之后抽取，因此都吃到加速与锐化
    expect(cast?.projectiles[0]?.damage).toBe(30);
    expect(cast?.projectiles[0]?.speed).toBe(40);
    expect(cast?.projectiles[1]?.damage).toBe(15);
    expect(cast?.projectiles[1]?.speed).toBe(60);
    expect(cast?.modifiers.map((modifier) => modifier.affectsProjectiles)).toEqual([
      [0, 1],
      [0, 1],
    ]);
  });

  it("交换顺序后能给出数值差异", () => {
    const before = previewWandCycle({
      build: { wandId: wand.id, slots: ["test.haste", "test.fireball", null] },
      wand,
      catalog,
    });
    const after = previewWandCycle({
      build: { wandId: wand.id, slots: ["test.fireball", "test.haste", null] },
      wand,
      catalog,
    });

    const diffs = diffPreviews(before, after);
    expect(diffs).toContainEqual(
      expect.objectContaining({ spellId: "test.fireball", field: "speed", before: 40, after: 20 }),
    );

    // 顺序没变时不应该报差异
    expect(diffPreviews(before, before)).toHaveLength(0);
  });

  it("预览能显示触发弹的载荷层级，且数值来自真实解释器", () => {
    const triggerCatalog: SpellCatalog = {
      ...catalog,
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

    const preview = previewWandCycle({
      build: { wandId: wand.id, slots: ["test.trigger", "test.fireball", null] },
      wand,
      catalog: triggerCatalog,
    });

    const first = preview.casts[0];
    const carrier = first?.projectiles[0];
    expect(carrier?.name).toBe("测试触发弹");
    expect(carrier?.trigger?.depth).toBe(1);
    expect(carrier?.trigger?.projectiles.map((projectile) => projectile.name)).toEqual(["测试火球"]);
    expect(carrier?.trigger?.manaCost).toBe(10);
    // 载荷法力已经算进这一轮的法力里（6 + 10）
    expect(first?.manaCost).toBe(16);

    // 与直接调用解释器的结果一致：预览不另算一套
    const direct = evaluateCast({
      build: { wandId: wand.id, slots: ["test.trigger", "test.fireball", null] },
      wand,
      catalog: triggerCatalog,
      state: { ...createWandState(wand), mana: wand.manaMax },
      time: 0,
    });
    expect(first?.manaCost).toBe(direct.plan.manaCost);
    expect(carrier?.trigger?.projectiles[0]?.damage).toBe(direct.plan.projectiles[0]?.onHit?.projectiles[0]?.damage);
  });

  it("多重施法在预览里标出作用对象与抽取数", () => {
    const multicastCatalog: SpellCatalog = {
      ...catalog,
      "test.double": {
        id: "test.double",
        name: "测试双重施法",
        kind: "multicast",
        manaCost: 4,
        castDelayDelta: 0,
        rechargeDelta: 0,
        drawCount: 1,
      },
    };

    const preview = previewWandCycle({
      build: { wandId: wand.id, slots: ["test.double", "test.fireball", "test.ice"] },
      wand,
      catalog: multicastCatalog,
    });

    const first = preview.casts[0];
    expect(first?.projectiles.map((projectile) => projectile.name)).toEqual(["测试火球", "测试冰锥"]);
    expect(first?.multicasts.map((multicast) => multicast.extraDraws)).toEqual([1]);
    expect(first?.drawTotal).toBe(2);
    expect(first?.budget.exhausted).toBeNull();
  });

  it("空法杖给出明确警告而不是抛错", () => {
    const preview = previewWandCycle({
      build: { wandId: wand.id, slots: [null, null, null] },
      wand,
      catalog,
    });
    expect(preview.casts).toHaveLength(0);
    expect(preview.warnings.length).toBeGreaterThan(0);
  });

  it("法力不够时停止展开并给出警告", () => {
    const poorWand: WandDefinition = { ...wand, manaMax: 12, capacity: 3 };
    const preview = previewWandCycle({
      build: { wandId: poorWand.id, slots: ["test.fireball", "test.fireball", "test.ice"] },
      wand: poorWand,
      catalog,
    });
    expect(preview.casts.length).toBe(1);
    expect(preview.warnings.some((warning) => warning.includes("法力"))).toBe(true);
  });
});
