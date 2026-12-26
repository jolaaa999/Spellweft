import { describe, expect, it } from "vitest";
import {
  createWandState, evaluateCast, previewWandCycle, SPELL_MEDIA, wastedModifierSlots,
  type SpellCatalog, type SpellMedium, type WandDefinition,
} from "../src";

const base = { name: "试验", castDelayDelta: 0, rechargeDelta: 0, manaCost: 1 };
const shot = {
  ...base, kind: "projectile", element: "arcane", damage: 10, speed: 20, radius: 0.4, lifetime: 1,
} as const;
const coat = (medium: SpellMedium) => ({ ...base, id: medium, kind: "modifier", weave: { medium } } as const);
const catalog: SpellCatalog = {
  plain: { ...shot, id: "plain" },
  carry: { ...shot, id: "carry", weave: { field: "storm", medium: "water", motion: "helix" } },
  ...Object.fromEntries(["water", "oil", "venom", "resin"].map(m => [m, coat(m as SpellMedium)])),
  fire: { ...base, kind: "modifier", id: "fire", elementOverride: "fire", weave: { field: "burn" } },
  boost: { ...base, kind: "modifier", id: "boost", damageMultiplier: 2 },
  pair: { ...base, kind: "multicast", id: "pair", drawCount: 1, formation: { kind: "parallel", spacing: 1 } },
  relay: { ...shot, kind: "trigger", id: "relay", hook: "on-death", payloadDraws: 1, weave: { medium: "oil" } },
};

function setup(slots: string[], changes: Partial<WandDefinition> = {}) {
  const wand: WandDefinition = {
    id: "test", name: "浸染", castDelay: 0.1, rechargeTime: 0.2, manaMax: 180, manaRegen: 15,
    capacity: slots.length, spellsPerCast: 1, spread: 0, shuffle: false, ...changes,
  };
  return { build: { wandId: wand.id, slots }, wand, catalog, time: 0, state: createWandState(wand) };
}

describe("介质、载荷和编杖预览", () => {
  it("四种介质各占一项，未配置介质时兼容普通弹道", () => {
    expect(SPELL_MEDIA).toEqual(["water", "oil", "venom", "resin"]);
    for (const medium of SPELL_MEDIA) {
      const preview = previewWandCycle(setup([medium, "plain", "plain"]));
      expect(preview.casts[0].projectiles[0].weave).toEqual({ medium });
      expect(preview.casts[1].projectiles[0]).not.toHaveProperty("weave");
    }
  });

  it("后读介质覆盖先读介质与载体，不占元素、轨迹或场的槽位", () => {
    for (const [a, b] of [["resin", "venom"], ["venom", "resin"]]) {
      const params = setup([a, "fire", b, "carry"]);
      const p = evaluateCast(params).plan.projectiles[0];
      expect(p.weave).toEqual({ medium: b, field: "burn", motion: "helix" });
      expect(p.element).toBe("fire");
      expect(previewWandCycle(params).casts[0].projectiles[0].weave).toEqual(p.weave);
    }
    expect(evaluateCast(setup(["carry"])).plan.projectiles[0].weave)
      .toEqual({ medium: "water", field: "storm", motion: "helix" });
  });

  it("同层分叉从读取处换介质，嵌套载荷从空修正重新开始", () => {
    const params = setup(["water", "pair", "relay", "relay", "plain", "resin", "carry"]);
    const { plan } = evaluateCast(params);
    expect(plan.manaCost).toBe(7);
    expect(plan.projectiles.map(p => p.weave?.medium)).toEqual(["water", "resin"]);
    const child = plan.projectiles[0].onHit!.projectiles[0];
    expect(child.weave).toEqual({ medium: "oil" });
    expect(child.onHit!.projectiles[0].weave).toBeUndefined();
    const [left, right] = previewWandCycle(params).casts[0].projectiles;
    expect(left.weave).toEqual({ medium: "water", lateralOffset: -0.5 });
    expect(right.weave).toEqual({ medium: "resin", field: "storm", motion: "helix", lateralOffset: 0.5 });
    expect(left.trigger!.projectiles[0].weave).toEqual(child.weave);
  });

  it("重复修正按读取位置对应弹体，第二张生效时不能标成浪费", () => {
    const params = setup(["pair", "boost", "plain", "boost", "plain"]);
    const preview = previewWandCycle(params);
    const cast = preview.casts[0];
    expect(cast.projectiles.map(p => p.damage)).toEqual([20, 40]);
    expect(cast.modifiers.map(m => m.affectsProjectiles)).toEqual([[0, 1], [1]]);
    expect(wastedModifierSlots(preview)).toEqual([]);
    expect(cast.projectiles.map(p => p.modifiers.map(m => m.slotIndex))).toEqual([[1], [1, 3]]);
  });

  it("常驻与普通槽同名时，两份修正的来源均可追踪", () => {
    const cast = previewWandCycle(setup(["boost", "plain"], { alwaysCast: ["boost"] })).casts[0];
    expect(cast.projectiles[0].damage).toBe(40);
    expect(cast.projectiles[0].modifiers.map(m => m.slotIndex)).toEqual([-1, 0]);
    expect(cast.modifiers.map(m => m.affectsProjectiles)).toEqual([[0], [0]]);
  });

  it("同层多重施法已发出首弹，尾部空耗仍须同时进入轨迹和预览", () => {
    const params = setup(["pair", "plain", "boost"]);
    const actual = evaluateCast(params);
    expect(actual.plan.projectiles).toHaveLength(1);
    expect(actual.plan.manaCost).toBe(3);
    expect(wastedModifierSlots(previewWandCycle(params))).toEqual([2]);
    const waste = actual.trace.entries.filter(e => e.action === "wasted-modifier");
    expect(waste.map(e => [e.depth, e.slotIndex])).toEqual([[0, 2]]);
  });

  it("两条同深度分支的修正互不串位，部分发射后的悬空修正仍提示", () => {
    const params = setup(["pair", "relay", "boost", "plain", "relay", "pair", "boost", "plain", "boost"]);
    const [left, right] = previewWandCycle(params).casts[0].projectiles.map(p => p.trigger!);
    const waste = evaluateCast(params).trace.entries.filter(e => e.action === "wasted-modifier");
    expect(waste.map(e => [e.depth, e.slotIndex])).toEqual([[1, 8]]);
    expect(left.wastedModifiers).toEqual([]);
    expect(right.wastedModifiers.map(m => m.slotIndex)).toEqual([8]);
    expect([left, right].map(p => p.projectiles[0].modifiers.map(m => m.slotIndex))).toEqual([[2], [6]]);
  });
});
