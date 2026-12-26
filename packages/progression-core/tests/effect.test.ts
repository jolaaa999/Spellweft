import { describe, expect, it } from "vitest";
import {
  DEFAULT_BASE_STATS,
  collectSkillStats,
  createTriggerBudget,
  dispatchTriggers,
  hasNestedTrigger,
  resolveStats,
  skillStatsFor,
  statEffects,
  triggersFor,
  validateEffectDescriptor,
  validateEffectList,
  type EffectDescriptor,
} from "../src/index";

const HEALTH_AND_ARMOR: EffectDescriptor[] = [
  { channel: "stat", stat: "maxHealth", op: "add", value: 20 },
  { channel: "stat", stat: "damageReduction", op: "mul", value: 0.9 },
  { channel: "stat", stat: "maxHealth", op: "add", value: 5 },
  { channel: "stat", stat: "damageReduction", op: "mul", value: 0.5 },
];

describe("统一效果接口", () => {
  it("先累加 add 再连乘 mul", () => {
    const resolved = resolveStats(HEALTH_AND_ARMOR, { maxHealth: 100, damageReduction: 1 });
    expect(resolved.stats.maxHealth).toBe(125);
    expect(resolved.stats.damageReduction).toBeCloseTo(0.45);
    expect(resolved.adds.maxHealth).toBe(25);
    expect(resolved.muls.damageReduction).toBeCloseTo(0.45);
  });

  it("结算结果与效果来源顺序无关", () => {
    const shuffled: EffectDescriptor[] = [HEALTH_AND_ARMOR[2], HEALTH_AND_ARMOR[3], HEALTH_AND_ARMOR[0], HEALTH_AND_ARMOR[1]].filter(
      (effect): effect is EffectDescriptor => effect !== undefined,
    );
    const a = resolveStats(HEALTH_AND_ARMOR, { maxHealth: 100, damageReduction: 1 });
    const b = resolveStats(shuffled, { maxHealth: 100, damageReduction: 1 });
    expect(a.stats).toEqual(b.stats);
  });

  it("没有基础值时倍率不会凭空造出属性", () => {
    const resolved = resolveStats([{ channel: "stat", stat: "moveSpeed", op: "mul", value: 2 }], {});
    expect(resolved.stats.moveSpeed).toBeUndefined();
    // 用默认基线（moveSpeed=1）就会生效
    const withBase = resolveStats([{ channel: "stat", stat: "moveSpeed", op: "mul", value: 2 }], DEFAULT_BASE_STATS);
    expect(withBase.stats.moveSpeed).toBe(2);
  });

  it("技能修正按槽位分开结算，只有 E 与 Q", () => {
    const effects: EffectDescriptor[] = [
      { channel: "skill", slot: "E", modifier: { kind: "cooldown", multiplier: 0.8 } },
      { channel: "skill", slot: "E", modifier: { kind: "cooldown", multiplier: 0.5 } },
      { channel: "skill", slot: "E", modifier: { kind: "flag", flag: "ignite" } },
      { channel: "skill", slot: "E", modifier: { kind: "flag", flag: "ignite" } },
      { channel: "skill", slot: "Q", modifier: { kind: "charges", add: 2 } },
    ];
    const stats = collectSkillStats(effects);
    expect(Object.keys(stats).sort()).toEqual(["E", "Q"]);
    expect(stats.E.cooldownMultiplier).toBeCloseTo(0.4);
    expect(stats.E.flags).toEqual(["ignite"]);
    expect(stats.Q.charges).toBe(2);
    expect(skillStatsFor("Q", effects).cooldownMultiplier).toBe(1);
  });

  it("触发派发只响应匹配阶段，并受事件预算约束", () => {
    const effects: EffectDescriptor[] = [
      {
        channel: "relic-trigger",
        on: "on-kill",
        actions: [
          { channel: "world", request: { kind: "spawn-pickup", pickup: "xp-orb", amount: 1 } },
          { channel: "stat", stat: "luck", op: "add", value: 1 },
        ],
      },
      {
        channel: "relic-trigger",
        on: "on-hit",
        actions: [{ channel: "world", request: { kind: "reveal-area", radius: 5 } }],
      },
    ];

    expect(triggersFor(effects, "on-kill")).toHaveLength(1);

    const kill = dispatchTriggers(effects, { phase: "on-kill", amount: 1 });
    expect(kill.fired).toBe(2);
    expect(kill.requests).toEqual([{ kind: "spawn-pickup", pickup: "xp-orb", amount: 1 }]);
    expect(kill.stats.luck).toBe(1);

    const hit = dispatchTriggers(effects, { phase: "on-hit" });
    expect(hit.fired).toBe(1);
    expect(hit.requests).toEqual([{ kind: "reveal-area", radius: 5 }]);

    const miss = dispatchTriggers(effects, { phase: "on-cast" });
    expect(miss.fired).toBe(0);
    expect(miss.requests).toEqual([]);

    const budget = createTriggerBudget(1);
    const capped = dispatchTriggers(effects, { phase: "on-kill" }, budget);
    expect(capped.fired).toBe(1);
    expect(capped.dropped).toBe(1);
    expect(budget.remaining).toBe(0);
  });

  it("通道筛选各取所需", () => {
    expect(statEffects(HEALTH_AND_ARMOR)).toHaveLength(4);
    expect(hasNestedTrigger([{ channel: "stat" }])).toBe(false);
    expect(hasNestedTrigger([{ channel: "relic-trigger" }])).toBe(true);
  });
});

describe("外部数据校验", () => {
  it("合法的描述符没有问题", () => {
    expect(validateEffectList(HEALTH_AND_ARMOR)).toEqual([]);
    expect(
      validateEffectDescriptor({
        channel: "relic-trigger",
        on: "on-kill",
        actions: [{ channel: "world", request: { kind: "spawn-pickup", pickup: "xp-orb", amount: 1 } }],
      }),
    ).toEqual([]);
  });

  it("能把配置错误定位到具体字段", () => {
    expect(validateEffectDescriptor({ channel: "stat", stat: "nope", op: "add", value: 1 })).toEqual([
      "effect:unknown-stat",
    ]);
    // 技能只允许 E / Q，写 R 直接被指出来
    expect(
      validateEffectDescriptor({ channel: "skill", slot: "R", modifier: { kind: "cooldown", multiplier: 0.9 } }),
    ).toEqual(["effect:skill-slot-must-be-E-or-Q"]);
    expect(validateEffectDescriptor({ channel: "unknown" })).toEqual(["effect:unknown-channel"]);
    expect(validateEffectDescriptor(null)).toEqual(["effect:not-an-object"]);
  });

  it("嵌套触发会在校验阶段被拒绝并标出位置", () => {
    const nested = {
      channel: "relic-trigger",
      on: "on-kill",
      actions: [{ channel: "relic-trigger", on: "on-hit", actions: [] }],
    };
    const issues = validateEffectDescriptor(nested);
    expect(issues).toContain("effect:nested-trigger-is-not-allowed");
  });
});
