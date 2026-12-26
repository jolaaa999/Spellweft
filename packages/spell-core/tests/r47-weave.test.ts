import { describe, expect, it } from "vitest";
import {
  createWandState, evaluateCast, previewWandCycle,
  type ProjectileWeave, type SpellCatalog, type WandDefinition,
} from "../src/index";

const base = { name: "测试", castDelayDelta: 0, rechargeDelta: 0, manaCost: 3 };
const shot = {
  ...base, kind: "projectile", element: "arcane", damage: 10, speed: 20, radius: 0.4, lifetime: 2,
} as const;
const relay = { ...shot, kind: "trigger", payloadDraws: 1 } as const;
const full: ProjectileWeave = {
  bounces: 4, pierce: 5, chain: 3, split: 5, dig: 3, leech: 0.2, push: 2.5,
  angleOffset: 2, lateralOffset: 3, motion: "wave", field: "burn",
};
const catalog: SpellCatalog = {
  plain: { ...shot, id: "plain" },
  rich: { ...shot, id: "rich", weave: full },
  wild: { ...shot, id: "wild", weave: { chain: Infinity, split: -2, bounces: 2.8, push: NaN, dig: 0 } },
  scale: { ...base, kind: "modifier", id: "scale", weave: full },
  turn: {
    ...base, kind: "modifier", id: "turn", elementOverride: "ice", lifetimeMultiplier: 0.5,
    weave: { motion: "return", field: "frost", pierce: 1, push: 1 },
  },
  fan: { ...base, kind: "multicast", id: "fan", drawCount: 2, formation: { kind: "fan", spacing: 0.2 } },
  rails: { ...base, kind: "multicast", id: "rails", drawCount: 1, formation: { kind: "parallel", spacing: 1 } },
  ring: { ...base, kind: "multicast", id: "ring", drawCount: 3, formation: { kind: "ring" } },
  timer: { ...relay, id: "timer", hook: "on-timer", timerFrames: 90, weave: { pierce: 2 } },
  death: { ...relay, id: "death", hook: "on-death", weave: { motion: "mine", field: "venom" } },
};

function setup(slots: string[], overrides: Partial<WandDefinition> = {}) {
  const wand: WandDefinition = {
    id: "test", name: "演练", castDelay: 0.1, rechargeTime: 0.2, manaMax: 200,
    manaRegen: 10, capacity: slots.length, spellsPerCast: 1, spread: 0, shuffle: false, ...overrides,
  };
  return { build: { wandId: wand.id, slots }, wand, catalog, time: 0, state: createWandState(wand) };
}

function cast(slots: string[], overrides: Partial<WandDefinition> = {}) {
  return evaluateCast(setup(slots, overrides));
}

describe("投射物织式", () => {
  it("载体与前置修正相加并逐项封顶，后读修正替代轨迹和场，不改目录", () => {
    const [p] = cast(["scale", "turn", "rich"]).plan.projectiles;
    expect(p.weave).toEqual({
      motion: "return", field: "frost", bounces: 6, pierce: 9, chain: 5, split: 8,
      dig: 4, leech: 0.3, push: 4, angleOffset: Math.PI, lateralOffset: 4,
    });
    expect(p.element).toBe("ice");
    expect(p.lifetime).toBe(1);
    expect(full.motion).toBe("wave");
    expect(cast(["rich"]).plan.projectiles[0].weave).not.toBe(full);
    expect(cast(["plain"]).plan.projectiles[0]).not.toHaveProperty("weave");
  });

  it("拒绝非有限、无效的计数，避免保存时写入 null", () => {
    expect(cast(["wild"]).plan.projectiles[0].weave).toEqual({ bounces: 2 });
  });

  it("载体寿命缩短时同步收紧触发条件，外层修正不会污染内层", () => {
    const p = cast(["turn", "timer", "death", "plain"]).plan.projectiles[0];
    expect(p.weave).toMatchObject({ motion: "return", pierce: 3 });
    expect(p.onHit?.conditions).toEqual([{ kind: "hit" }, { kind: "timer", atSeconds: 1 }]);
    const child = p.onHit!.projectiles[0];
    expect(child).toMatchObject({ element: "arcane", lifetime: 2, weave: { motion: "mine", field: "venom" } });
    expect(child.onHit?.conditions).toEqual([{ kind: "expire", atSeconds: 2 }]);
    expect(child.onHit?.projectiles[0].weave).toBeUndefined();
    expect(cast(["turn", "death", "plain"]).plan.projectiles[0].onHit?.conditions)
      .toEqual([{ kind: "expire", atSeconds: 1 }]);
  });

  it("按实际余下弹数居中，先发射的弹不受影响，编队不占额外预算", () => {
    const { plan } = cast(["plain", "fan", "plain", "plain"], { spellsPerCast: 2 });
    expect(plan.projectiles.map(p => p.weave?.angleOffset)).toEqual([undefined, -0.1, 0.1]);
    expect(plan.budget.projectiles).toBe(3);
    expect(plan.manaCost).toBe(12);
    const { projectiles } = cast(["rails", "plain", "plain"], { alwaysCast: ["plain"] }).plan;
    expect(projectiles.map(p => p.weave?.lateralOffset)).toEqual([undefined, -0.5, 0.5]);
  });

  it("四向环形与内层扇形分别排布，子弹不会被计入外层", () => {
    const { projectiles } = cast(["ring", "timer", "fan", "plain", "plain", "plain", "plain", "plain", "plain"]).plan;
    expect(projectiles.map(p => p.weave?.angleOffset)).toEqual([0, Math.PI / 2, Math.PI, -Math.PI / 2]);
    expect(projectiles[0].onHit?.projectiles.map(p => p.weave?.angleOffset)).toEqual([-0.2, 0, 0.2]);
    expect(projectiles[0].weave?.pierce).toBe(2);
  });

  it("同层后来的编队接管新弹，既有组保持居中", () => {
    const { projectiles } = cast(["fan", "plain", "plain", "rails", "plain", "plain"]).plan;
    expect(projectiles.map(p => p.weave)).toEqual([
      { angleOffset: -0.1 }, { angleOffset: 0.1 }, { lateralOffset: -0.5 }, { lateralOffset: 0.5 },
    ]);
  });
});

it("双触发预览按各自的槽位分组，载荷保留编队、修正和实际寿命", () => {
  const params = setup(["timer", "plain", "death", "turn", "rails", "plain", "plain"], { spellsPerCast: 2 });
  const [first, second] = previewWandCycle(params).casts[0].projectiles;
  expect(first.trigger?.projectiles.map(p => p.slotIndex)).toEqual([1]);
  expect(second.trigger?.projectiles.map(p => p.slotIndex)).toEqual([5, 6]);
  expect(second.trigger?.projectiles[1]).toMatchObject({ lifetime: 1, weave: { lateralOffset: 0.5, motion: "return" } });
  const broken = previewWandCycle(setup(["timer", "plain", "death", "turn"], { spellsPerCast: 2 }));
  expect(broken.casts[0].projectiles.map(p => p.trigger?.wastedModifiers.map(m => m.slotIndex))).toEqual([[], [3]]);
});

it("触发事件不能晚于寿命已缩短的载体", () => {
  const original = catalog.timer;
  const spell = { ...original, lifetime: 0.35 };
  const params = setup(["turn", "timer", "plain"]);
  const p = evaluateCast({ ...params, catalog: { ...catalog, timer: spell } }).plan.projectiles[0];
  expect(p.onHit?.conditions[1].atSeconds).toBeLessThanOrEqual(p.lifetime);
});
