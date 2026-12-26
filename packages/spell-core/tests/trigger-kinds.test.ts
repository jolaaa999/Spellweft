import { describe, expect, it } from "vitest";
import {
  createWandState,
  evaluateCast,
  NOITA_FRAMES_PER_SECOND,
  type CastEvaluation,
  type PlannedProjectile,
  type SpellCatalog,
  type WandDefinition,
  type WandRuntimeState,
} from "../src/index";

/**
 * 触发时机：计时触发（Timer）与死亡触发（Death Trigger / Expiration Trigger）。
 *
 * 证据（本轮抓取，引文为原文）：
 * - wiki Trigger：「There are three types of trigger... A spell "with Trigger" specifically refers to
 *   those that release the payload when they hit a target. The others, Timer and Expiration...」
 * - wiki Timer：「casts a payload ... after a fixed duration. **If an obstacle is hit before that
 *   duration has passed it will act similarly to a Trigger instead.**」；
 *   「The time in seconds is calculated based on the lifetime in frames, and Noita's default 60
 *   frames per second」；「If longer, it fires when the projectile lifetime ends.」
 * - wiki Expiration Trigger：「casts another spell after the projectile has run out of lifetime or is
 *   destroyed」；「Expiration Triggers will ignore the usual Cast Delay modifiers of the spells they contain.」
 * - wiki Spells（Recharge Time）：「All spells on a wand which modify Recharge time contribute to the
 *   final value at the end of the spell casting cycle, **including those inside Triggers**.」
 *
 * 解释器只输出「什么时候该放载荷」这份纯数据（conditions），不调用任何世界/表现代码：
 * 命中判定、计时器与投射物生命周期都属于战斗运行时。
 */

const catalog: SpellCatalog = {
  "t.bullet": {
    id: "t.bullet",
    name: "测试弹丸",
    kind: "projectile",
    manaCost: 5,
    castDelayDelta: 0,
    rechargeDelta: 0,
    element: "arcane",
    damage: 6,
    speed: 20,
    radius: 0.2,
    lifetime: 1,
  },
  "t.ice": {
    id: "t.ice",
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
  // 命中触发（回归基线）
  "t.hit": {
    id: "t.hit",
    name: "测试触发弹",
    kind: "trigger",
    manaCost: 4,
    castDelayDelta: 0,
    rechargeDelta: 0,
    element: "arcane",
    damage: 2,
    speed: 30,
    radius: 0.3,
    lifetime: 1,
    hook: "on-hit",
    payloadDraws: 1,
  },
  // 计时触发：30 帧 = 0.5 秒
  "t.timer": {
    id: "t.timer",
    name: "测试定时弹",
    kind: "trigger",
    manaCost: 6,
    castDelayDelta: 0,
    rechargeDelta: 0,
    element: "arcane",
    damage: 2,
    speed: 25,
    radius: 0.3,
    lifetime: 2,
    hook: "on-timer",
    timerFrames: 30,
    payloadDraws: 1,
  },
  // 计时比存活时间长：应当截断到存活时间（2 秒）
  "t.timerLong": {
    id: "t.timerLong",
    name: "测试超长定时弹",
    kind: "trigger",
    manaCost: 6,
    castDelayDelta: 0,
    rechargeDelta: 0,
    element: "arcane",
    damage: 2,
    speed: 25,
    radius: 0.3,
    lifetime: 2,
    hook: "on-timer",
    timerFrames: 600,
    payloadDraws: 1,
  },
  // 死亡触发（原版界面叫 Death Trigger，wiki 叫 Expiration Trigger）
  "t.death": {
    id: "t.death",
    name: "测试消亡弹",
    kind: "trigger",
    manaCost: 7,
    castDelayDelta: 0,
    rechargeDelta: 0,
    element: "fire",
    damage: 3,
    speed: 18,
    radius: 0.35,
    lifetime: 1.5,
    hook: "on-death",
    payloadDraws: 1,
  },
  "t.double": {
    id: "t.double",
    name: "测试双重施法",
    kind: "multicast",
    manaCost: 2,
    castDelayDelta: 0,
    rechargeDelta: 0,
    drawCount: 1,
  },
  "t.recharge": {
    id: "t.recharge",
    name: "测试充能修正",
    kind: "modifier",
    manaCost: 3,
    castDelayDelta: 0.2,
    rechargeDelta: 0.3,
    damageMultiplier: 1.2,
  },
};

function makeWand(overrides: Partial<WandDefinition> = {}): WandDefinition {
  return {
    id: "wand.trigger-kinds",
    name: "触发测试杖",
    capacity: 8,
    shuffle: false,
    spellsPerCast: 1,
    castDelay: 0.1,
    rechargeTime: 0.2,
    manaMax: 10000,
    manaRegen: 100,
    spread: 0,
    ...overrides,
  };
}

function cast(params: {
  wand: WandDefinition;
  slots: (string | null)[];
  state: WandRuntimeState;
  time: number;
}): CastEvaluation {
  const result = evaluateCast({
    build: { wandId: params.wand.id, slots: params.slots },
    wand: params.wand,
    catalog,
    state: params.state,
    time: params.time,
  });
  if (!result.ok) throw new Error("意料之外的施法失败：" + String(result.reason));
  return result;
}

/** 只打一次，取回计划（时间固定 1s，状态每次从全新法杖开始） */
function planOnce(slots: (string | null)[], wand = makeWand()): CastEvaluation {
  return cast({ wand, slots, state: createWandState(wand), time: 1 });
}

function payloadOf(projectile: PlannedProjectile | undefined) {
  const payload = projectile?.onHit;
  if (!payload) throw new Error("该投射物没有载荷");
  return payload;
}

describe("计时触发（Timer）", () => {
  it("时长为帧数 / 60，并且同时带「命中即放」的条件", () => {
    // 30 帧 → 0.5 秒
    const result = planOnce(["t.timer", "t.bullet", null, null, null, null, null, null]);
    const payload = payloadOf(result.plan.projectiles[0]);

    expect(payload.hook).toBe("on-timer");
    // 原版：定时期间命中会先当普通 Trigger 释放 → 条件里必须有 hit
    expect(payload.conditions).toEqual([{ kind: "hit" }, { kind: "timer", atSeconds: 0.5 }]);
    expect(payload.projectiles.map((projectile) => projectile.spellId)).toEqual(["t.bullet"]);
  });

  it("定时比存活时间长时截断到存活时间", () => {
    // 600 帧 = 10 秒 > lifetime 2 秒 → 2 秒
    const result = planOnce(["t.timerLong", "t.bullet", null, null, null, null, null, null]);
    const payload = payloadOf(result.plan.projectiles[0]);
    expect(payload.conditions[1]).toEqual({ kind: "timer", atSeconds: 2 });
  });

  it("命中触发仍然是单一 hit 条件（回归）", () => {
    const result = planOnce(["t.hit", "t.bullet", null, null, null, null, null, null]);
    const payload = payloadOf(result.plan.projectiles[0]);
    expect(payload.hook).toBe("on-hit");
    expect(payload.conditions).toEqual([{ kind: "hit" }]);
  });

  it("载荷的施法延迟被忽略、充能修正照常计入（原版的作用域规则）", () => {
    // 载荷里放「充能修正」：它同时带 castDelayDelta 0.2 与 rechargeDelta 0.3
    const wand = makeWand({ capacity: 3 });
    const result = planOnce(["t.hit", "t.recharge", "t.ice"], wand);

    const payload = payloadOf(result.plan.projectiles[0]);
    expect(payload.projectiles.map((projectile) => projectile.spellId)).toEqual(["t.ice"]);
    // 施法延迟：载荷里的修正器不参与 → 只有法杖自身的 0.1
    expect(result.plan.castDelay).toBeCloseTo(0.1, 6);
    // 充能：载荷里的修正器**参与** → 0.2（法杖）+ 0.3（载荷里的修正器）
    expect(result.state.rechargeUntil - 1).toBeCloseTo(0.5, 6);
  });

  it("同样两张卡放在牌组里时，延迟与充能都按普通规则计入（对照组）", () => {
    const wand = makeWand({ capacity: 2 });
    const result = planOnce(["t.recharge", "t.ice"], wand);
    expect(result.plan.castDelay).toBeCloseTo(0.3, 6);
    expect(result.state.rechargeUntil - 1).toBeCloseTo(0.5, 6);
  });
});

describe("死亡触发（Death / Expiration Trigger）", () => {
  it("条件是「消亡」，时刻等于投射物存活时间", () => {
    const result = planOnce(["t.death", "t.bullet", null, null, null, null, null, null]);
    const payload = payloadOf(result.plan.projectiles[0]);
    expect(payload.hook).toBe("on-death");
    expect(payload.conditions).toEqual([{ kind: "expire", atSeconds: 1.5 }]);
    expect(payload.projectiles.map((projectile) => projectile.spellId)).toEqual(["t.bullet"]);
  });

  it("消亡触发不产生命中条件：运行时不能把它当命中弹处理", () => {
    const result = planOnce(["t.death", "t.bullet", null, null, null, null, null, null]);
    const payload = payloadOf(result.plan.projectiles[0]);
    expect(payload.conditions.some((condition) => condition.kind === "hit")).toBe(false);
  });
});

describe("嵌套与多重施法兼容", () => {
  it("定时弹里再放定时弹：两层载荷各自带自己的触发条件", () => {
    const result = planOnce(["t.timer", "t.timer", "t.bullet", null, null, null, null, null]);
    const outer = payloadOf(result.plan.projectiles[0]);
    const innerProjectile = outer.projectiles[0];
    expect(innerProjectile?.spellId).toBe("t.timer");
    const inner = payloadOf(innerProjectile);

    expect(outer.depth).toBe(1);
    expect(inner.depth).toBe(2);
    expect(outer.conditions).toEqual([{ kind: "hit" }, { kind: "timer", atSeconds: 0.5 }]);
    expect(inner.conditions).toEqual([{ kind: "hit" }, { kind: "timer", atSeconds: 0.5 }]);
    expect(inner.projectiles.map((projectile) => projectile.spellId)).toEqual(["t.bullet"]);
    expect(inner.chain).toBe(2);
    // 三层实体：外层定时弹、内层定时弹、载荷弹丸
    expect(result.plan.projectiles).toHaveLength(1);
    expect(result.plan.budget.maxDepth).toBe(2);
  });

  it("载荷里有多重施法时按多重施法的抽取数继续抽（载荷是自己的作用域）", () => {
    const result = planOnce(["t.timer", "t.double", "t.ice", "t.bullet", null, null, null, null]);
    const payload = payloadOf(result.plan.projectiles[0]);
    // 载荷初始抽取 1 + 多重施法 +1 → 抽到冰锥与弹丸两张
    expect(payload.projectiles.map((projectile) => projectile.spellId)).toEqual(["t.ice", "t.bullet"]);
    // 多重施法只在载荷作用域里生效，外层仍然只打一发触发弹
    expect(result.plan.projectiles).toHaveLength(1);
    expect(result.plan.manaCost).toBe(6 + 2 + 8 + 5);
  });

  it("定时弹与多重施法同层：多播抽出的第二发是普通弹丸，不是载荷的一部分", () => {
    const result = planOnce(["t.double", "t.timer", "t.bullet", "t.ice", null, null, null, null]);
    // 多播（抽取 1 + 1 = 2）先抽到定时弹，载荷紧接着抽走弹丸，
    // 外层还剩 1 次抽取 → 第二发是冰锥，而不是载荷的一部分
    const ids = result.plan.projectiles.map((projectile) => projectile.spellId);
    expect(ids).toEqual(["t.timer", "t.ice"]);
    expect(payloadOf(result.plan.projectiles[0]).projectiles.map((p) => p.spellId)).toEqual(["t.bullet"]);
    expect(result.plan.projectiles[1]?.onHit).toBeUndefined();
  });

  it("连锁层数超预算时丢弃最内层载荷，但外层照常发射", () => {
    const wand = makeWand({ capacity: 12 });
    const slots: (string | null)[] = [
      "t.timer", "t.timer", "t.timer", "t.timer", "t.timer", "t.timer", "t.timer", "t.timer",
      "t.bullet", null, null, null,
    ];
    const result = cast({ wand, slots, state: createWandState(wand), time: 1 });

    // 默认预算 maxNestingDepth = 4：外层是 0，载荷最深到 3；第 4 层载荷被丢弃并记录 depth 触顶
    expect(result.plan.budget.exhausted).toBe("depth");
    let depth = 0;
    let current: PlannedProjectile | undefined = result.plan.projectiles[0];
    while (current?.onHit) {
      depth += 1;
      current = current.onHit.projectiles[0];
    }
    expect(depth).toBe(3);
    expect(current?.spellId).toBe("t.timer");
    expect(current?.onHit).toBeUndefined();
  });

  it("Always Cast 的定时弹依旧不展开载荷（原版规则）", () => {
    const wand = makeWand({ capacity: 2, alwaysCast: ["t.timer"] });
    const result = planOnce(["t.bullet", "t.ice"], wand);
    const trace = result.trace.entries.map((entry) => entry.action);
    expect(trace).toContain("trigger-disabled");
    // Always Cast 的定时弹只是一发会飞的投射物，没有载荷
    expect(result.plan.projectiles[0]?.onHit).toBeUndefined();
    expect(result.plan.projectiles.map((projectile) => projectile.spellId)).toEqual(["t.timer", "t.bullet"]);
  });
});

describe("时间换算常量", () => {
  it("原版固定 60 帧/秒", () => {
    expect(NOITA_FRAMES_PER_SECOND).toBe(60);
  });
});
