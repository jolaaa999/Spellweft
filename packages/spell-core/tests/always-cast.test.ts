import { describe, expect, it } from "vitest";
import {
  createWandState,
  DEFAULT_CAST_BUDGET,
  evaluateCast,
  MAX_ALWAYS_CAST_SLOTS,
  previewWandCycle,
  type CastEvaluation,
  type SpellCatalog,
  type WandDefinition,
  type WandRuntimeState,
} from "../src/index";

/**
 * Always Cast 测试。
 *
 * 本轮校正后的规则（证据与争议点见 docs/WAND_SEMANTICS.md 第 4 节）：
 * 1. 每次施法都先读一遍，顺序在牌组抽取之前，与牌组共享同一个修正器上下文；
 * 2. 不消耗抽取额度，也不参与洗牌（它根本不在牌组里）；
 * 3. **正费用一律免除**，负费用照常生效（原版 wiki：don't cost more than 0 mana）；
 * 4. 作为 Always Cast 的触发弹**不会触发**它的载荷，也不会占牌位；
 * 5. 有使用次数限制的法术作为 Always Cast 时视为无限（本轮只落契约）。
 */

const catalog: SpellCatalog = {
  "t.fire": {
    id: "t.fire",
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
  "t.haste": {
    id: "t.haste",
    name: "测试加速",
    kind: "modifier",
    manaCost: 5,
    castDelayDelta: 0,
    rechargeDelta: 0,
    speedMultiplier: 2,
  },
  "t.sharpen": {
    id: "t.sharpen",
    name: "测试锐化",
    kind: "modifier",
    manaCost: 5,
    castDelayDelta: 0.05,
    rechargeDelta: 0,
    damageMultiplier: 1.5,
  },
  /** 原版 Add Mana 的替身：负费用，效果就是给法力 */
  "t.addmana": {
    id: "t.addmana",
    name: "测试加蓝",
    kind: "modifier",
    manaCost: -50,
    castDelayDelta: 0.05,
    rechargeDelta: 0,
  },
  "t.double": {
    id: "t.double",
    name: "测试双重施法",
    kind: "multicast",
    manaCost: 4,
    castDelayDelta: 0,
    rechargeDelta: 0,
    drawCount: 1,
  },
  "t.trigger": {
    id: "t.trigger",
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
  "t.material": {
    id: "t.material",
    name: "测试材料法术",
    kind: "material",
    manaCost: 3,
    castDelayDelta: 0,
    rechargeDelta: 0,
  },
  /** 有限次数的法术：本轮解释器还不消耗次数，只用来锁契约 */
  "t.limited": {
    id: "t.limited",
    name: "测试有限次数弹",
    kind: "projectile",
    manaCost: 4,
    castDelayDelta: 0,
    rechargeDelta: 0,
    element: "arcane",
    damage: 5,
    speed: 20,
    radius: 0.3,
    lifetime: 2,
    maxUses: 1,
  },
};

function makeWand(alwaysCast: (string | null)[], overrides: Partial<WandDefinition> = {}): WandDefinition {
  return {
    id: "wand.always-cast-test",
    name: "Always Cast 测试杖",
    capacity: 5,
    shuffle: false,
    spellsPerCast: 1,
    castDelay: 0.3,
    rechargeTime: 0.5,
    manaMax: 1000,
    manaRegen: 100,
    spread: 0,
    alwaysCast,
    ...overrides,
  };
}

function cast(params: {
  wand: WandDefinition;
  slots: (string | null)[];
  state?: WandRuntimeState;
  time?: number;
}): CastEvaluation {
  return evaluateCast({
    build: { wandId: params.wand.id, slots: params.slots },
    wand: params.wand,
    catalog,
    state: params.state ?? createWandState(params.wand),
    time: params.time ?? 1,
  });
}

const billSum = (result: CastEvaluation): number =>
  result.plan.manaBill.reduce((total, entry) => total + entry.manaCost, 0);

describe("Always Cast：与牌组的关系", () => {
  it("不消耗抽取额度：每次施法都会额外产出 Always Cast 的投射物", () => {
    const wand = makeWand(["t.fire"]);
    // 后面留两张牌，避免这一轮读空后立刻装填，才看得到游标连续推进
    const slots: (string | null)[] = ["t.fire", "t.ice", "t.fire", "t.ice"];

    const first = cast({ wand, slots });
    expect(first.ok).toBe(true);
    // 1 发 Always Cast + 1 发牌组 = 2 发，说明它没有占用 spellsPerCast 的额度
    expect(first.plan.projectiles.map((projectile) => projectile.spellId)).toEqual(["t.fire", "t.fire"]);
    expect(first.plan.alwaysCastSpells).toEqual(["t.fire"]);

    const second = cast({ wand, slots, state: first.state, time: 2 });
    expect(second.plan.projectiles.map((projectile) => projectile.spellId)).toEqual(["t.fire", "t.ice"]);
    // 牌组照常一次推进一张，没有被 Always Cast 挤占
    expect(first.state.deckCursor).toBe(1);
    expect(second.state.deckCursor).toBe(2);
  });

  it("不污染普通牌组：抽取顺序里只有槽位，没有 Always Cast 卡", () => {
    const wand = makeWand(["t.fire", null, "t.ice"]);
    const slots: (string | null)[] = ["t.ice", "t.fire", null, null, null];
    const result = cast({ wand, slots });

    expect(result.plan.drawOrder).toEqual([0, 1, 2, 3, 4]);
    // 空位在 Always Cast 序列里直接跳过，不占额度也不产生条目
    expect(result.plan.alwaysCastSpells).toEqual(["t.fire", "t.ice"]);
    expect(result.plan.projectiles.map((projectile) => projectile.spellId)).toEqual([
      "t.fire",
      "t.ice",
      "t.ice",
    ]);
  });
});

describe("Always Cast：法力结算", () => {
  it("正费用一律免除：总价里只有牌组那几张，账单记下被免除的额度", () => {
    const wand = makeWand(["t.fire"]);
    const slots: (string | null)[] = ["t.fire", "t.ice", null, null, null];
    const first = cast({ wand, slots });

    // Always Cast 的火球（10）被免除，只剩牌组抽到的火球（10）
    expect(first.plan.manaCost).toBe(10);
    const alwaysEntry = first.plan.manaBill[0];
    expect(alwaysEntry?.origin).toBe("always-cast");
    expect(alwaysEntry?.slotIndex).toBeLessThan(0);
    expect(alwaysEntry?.manaCost).toBe(0);
    expect(alwaysEntry?.waivedMana).toBe(10);
    expect(first.plan.manaBill[1]?.origin).toBe("deck");
    expect(first.plan.manaBill[1]?.manaCost).toBe(10);
    // 账单守恒：sum(账单) === 总价
    expect(billSum(first)).toBe(first.plan.manaCost);

    const second = cast({ wand, slots, state: first.state, time: 2 });
    expect(second.plan.manaCost).toBe(8);
    expect(second.state.mana).toBe(1000 - 10 - 8);
  });

  it("负费用照常生效：Add Mana 这类 Always Cast 仍然给法力", () => {
    const wand = makeWand(["t.addmana"]);
    const slots: (string | null)[] = ["t.fire", null, null, null, null];
    const state: WandRuntimeState = { ...createWandState(wand), mana: 500 };

    const result = cast({ wand, slots, state });
    expect(result.ok).toBe(true);
    // 加蓝 -50 + 火球 10 = -40：净收益
    expect(result.plan.manaCost).toBe(-40);
    expect(result.plan.manaBill[0]?.manaCost).toBe(-50);
    expect(result.plan.manaBill[0]?.waivedMana).toBeUndefined();
    expect(billSum(result)).toBe(-40);
    expect(result.state.mana).toBe(540);
  });

  it("负费用也不会把法力顶过上限", () => {
    const wand = makeWand(["t.addmana"]);
    const slots: (string | null)[] = ["t.fire", null, null, null, null];
    const state: WandRuntimeState = { ...createWandState(wand), mana: 990 };

    const result = cast({ wand, slots, state });
    expect(result.plan.manaCost).toBe(-40);
    // 990 + 40 = 1030 > 1000，钳到上限
    expect(result.state.mana).toBe(1000);
  });

  it("与普通法术组合：牌组照常收费，Always Cast 只贡献免掉的那部分", () => {
    const wand = makeWand(["t.sharpen", "t.fire"]);
    const slots: (string | null)[] = ["t.ice", null, null, null, null];
    const result = cast({ wand, slots });

    // 两张 Always Cast（5 + 10）都免，牌组冰锥 8 照收
    expect(result.plan.manaCost).toBe(8);
    expect(result.plan.manaBill.map((entry) => entry.origin)).toEqual([
      "always-cast",
      "always-cast",
      "deck",
    ]);
    expect(result.plan.manaBill.map((entry) => entry.manaCost)).toEqual([0, 0, 8]);
    expect(result.plan.manaBill.map((entry) => entry.waivedMana)).toEqual([5, 10, undefined]);
    expect(billSum(result)).toBe(8);
  });

  it("牌组的费用仍然会导致法力不足：整次施法原子失败", () => {
    const wand = makeWand(["t.fire"]);
    const slots: (string | null)[] = ["t.ice", null, null, null, null];
    const state: WandRuntimeState = { ...createWandState(wand), mana: 5 };

    // 冰锥要 8 点（Always Cast 的火球已经免费），法力 5 仍然不够
    const result = cast({ wand, slots, state });
    expect(result.ok).toBe(false);
    expect(result.reason).toBe("no-mana");
    expect(result.plan.projectiles).toHaveLength(0);
    expect(result.state.mana).toBe(5);
  });

  it("空牌组仍然不能施法（Always Cast 不构成「有牌可抽」）", () => {
    const wand = makeWand(["t.fire"]);
    const result = cast({ wand, slots: [null, null, null, null, null] });
    expect(result.ok).toBe(false);
    expect(result.reason).toBe("empty-wand");
  });
});

describe("Always Cast：与修正器 / 多播 / 触发器的协同", () => {
  it("Always Cast 修正器作用于牌组投射物，且生效顺序在牌组之前", () => {
    const wand = makeWand(["t.sharpen"]);
    const slots: (string | null)[] = ["t.haste", "t.fire", null, null, null];
    const result = cast({ wand, slots });

    const projectile = result.plan.projectiles[0];
    expect(projectile?.spellId).toBe("t.fire");
    expect(projectile?.damage).toBeCloseTo(30);
    expect(projectile?.speed).toBe(40);
    expect(projectile?.appliedModifiers).toEqual(["t.sharpen", "t.haste"]);
  });

  it("Always Cast 的法术也贡献施法延迟（费用免除不影响节奏）", () => {
    const wand = makeWand(["t.sharpen"]);
    const slots: (string | null)[] = ["t.fire", "t.ice", null, null, null];
    const result = cast({ wand, slots });
    expect(result.plan.castDelay).toBeCloseTo(0.35);
    // 同理：加蓝卡也照常加延迟
    const addMana = cast({ wand: makeWand(["t.addmana"]), slots });
    expect(addMana.plan.castDelay).toBeCloseTo(0.35);
  });

  it("Always Cast 多重施法会给本次施法加抽取数（原版不会自然出现，保留为构筑扩展）", () => {
    // wiki：自然生成的 Always Cast 不含 Multicast / Material / Other 类，
    // 所以这条行为是我们显式支持的扩展，而不是原版可复现的构筑。
    const wand = makeWand(["t.double"]);
    const slots: (string | null)[] = ["t.fire", "t.ice", "t.fire", "t.ice"];
    const result = cast({ wand, slots });

    expect(result.plan.projectiles.map((projectile) => projectile.spellId)).toEqual(["t.fire", "t.ice"]);
    expect(result.state.deckCursor).toBe(2);
  });

  it("Always Cast 触发器不展开载荷、不占牌位（原版规则）", () => {
    const wand = makeWand(["t.trigger"]);
    const slots: (string | null)[] = ["t.fire", "t.ice", "t.fire", "t.ice"];
    const result = cast({ wand, slots });

    // 触发弹自己照常打出去，但它的载荷不会生成
    expect(result.plan.projectiles.map((projectile) => projectile.spellId)).toEqual(["t.trigger", "t.fire"]);
    expect(result.plan.projectiles[0]?.onHit).toBeUndefined();
    // 牌组只被读走一张：载荷没有吃掉槽位
    expect(result.state.deckCursor).toBe(1);
    // 费用：Always Cast 的触发弹免掉，只付牌组那张火球
    expect(result.plan.manaCost).toBe(10);
    // 轨迹里留下「载荷被禁用」这一步，排查时不至于莫名其妙
    expect(result.trace.entries.some((entry) => entry.action === "trigger-disabled")).toBe(true);
  });

  it("牌组里的触发弹不受影响：载荷照常从牌组继续读", () => {
    const wand = makeWand(["t.haste"]);
    const slots: (string | null)[] = ["t.trigger", "t.ice", "t.fire", "t.ice"];
    const result = cast({ wand, slots });

    expect(result.plan.projectiles.map((projectile) => projectile.spellId)).toEqual(["t.trigger"]);
    expect(result.plan.projectiles[0]?.onHit?.projectiles.map((projectile) => projectile.spellId)).toEqual([
      "t.ice",
    ]);
    expect(result.state.deckCursor).toBe(2);
  });

  it("Always Cast 里的未实现类型进轨迹，不静默忽略", () => {
    const wand = makeWand(["t.material"]);
    const slots: (string | null)[] = ["t.fire", null, null, null, null];
    const result = cast({ wand, slots });

    const entry = result.trace.entries.find((item) => item.action === "unsupported");
    expect(entry?.spellId).toBe("t.material");
    expect(entry?.origin).toBe("always-cast");
    expect(result.plan.projectiles.map((projectile) => projectile.spellId)).toEqual(["t.fire"]);
  });

  it("使用次数：作为 Always Cast 视为无限（本轮只锁契约，解释器还不消耗次数）", () => {
    // 原版规则：Spells which normally have limited charges will be unlimited as an Always Cast。
    // 目前解释器完全没有 max_uses 机制，所以这条测试锁的是「不会因为 maxUses 而有任何行为差异」，
    // 等 max_uses 落地后需要改成「连续多次施法仍然每次都发射」的断言。
    const wand = makeWand(["t.limited"]);
    const slots: (string | null)[] = ["t.fire", "t.ice", "t.fire"];
    let state = createWandState(wand);
    let time = 1;

    for (let index = 0; index < 3; index += 1) {
      const result = cast({ wand, slots, state, time });
      expect(result.plan.projectiles.filter((projectile) => projectile.spellId === "t.limited")).toHaveLength(1);
      state = result.state;
      time += 1;
    }
  });
});

describe("Always Cast：预算与洗牌", () => {
  it("Always Cast 也吃投射物预算，且先于牌组消耗", () => {
    const wand = makeWand(["t.ice"]);
    const slots: (string | null)[] = ["t.fire", null, null, null, null];
    const result = evaluateCast({
      build: { wandId: wand.id, slots },
      wand,
      catalog,
      state: createWandState(wand),
      time: 1,
      budget: { ...DEFAULT_CAST_BUDGET, maxProjectiles: 1 },
    });

    expect(result.plan.budget.exhausted).toBe("projectiles");
    expect(result.plan.projectiles.map((projectile) => projectile.spellId)).toEqual(["t.ice"]);
  });

  it("Always Cast 也吃读取预算", () => {
    const wand = makeWand(["t.haste"]);
    const slots: (string | null)[] = ["t.fire", null, null, null, null];
    const result = evaluateCast({
      build: { wandId: wand.id, slots },
      wand,
      catalog,
      state: createWandState(wand),
      time: 1,
      budget: { ...DEFAULT_CAST_BUDGET, maxSpellReads: 1 },
    });

    expect(result.plan.budget.reads).toBe(1);
    expect(result.plan.budget.exhausted).toBe("reads");
  });

  it("洗牌法杖上 Always Cast 不参与洗牌：每轮都在，顺序固定", () => {
    const wand = makeWand(["t.sharpen"], { shuffle: true, capacity: 3 });
    const slots: (string | null)[] = ["t.fire", "t.ice", "t.fire"];
    let state = createWandState(wand, { rngSeed: 1234 });
    let time = 1;

    for (let index = 0; index < 6; index += 1) {
      const result = evaluateCast({ build: { wandId: wand.id, slots }, wand, catalog, state, time });
      expect(result.ok).toBe(true);
      expect(result.plan.alwaysCastSpells).toEqual(["t.sharpen"]);
      // Always Cast 的修正器永远先于牌组生效，洗牌洗不到它
      for (const projectile of result.plan.projectiles) {
        expect(projectile.appliedModifiers[0]).toBe("t.sharpen");
      }
      state = result.state;
      time += 1;
    }
  });

  it("预览会标出 Always Cast 与上限警告", () => {
    const overLimit = ["t.haste", "t.haste", "t.sharpen", "t.sharpen", "t.double"];
    const wand = makeWand(overLimit);
    const preview = previewWandCycle({
      build: { wandId: wand.id, slots: ["t.fire", "t.ice", null, null, null] },
      wand,
      catalog,
    });

    expect(preview.casts[0]?.alwaysCast.map((item) => item.spellId)).toEqual(overLimit);
    expect(preview.warnings.some((warning) => warning.includes("Always Cast"))).toBe(true);
    expect(MAX_ALWAYS_CAST_SLOTS).toBe(4);
  });
});
