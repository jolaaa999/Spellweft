import { describe, expect, it } from "vitest";
import {
  createWandState,
  evaluateCast,
  type CastEvaluation,
  type SpellCatalog,
  type WandDefinition,
  type WandRuntimeState,
} from "../src/index";

/**
 * 有限使用次数（原版 max_uses / Uses）与消耗状态。
 *
 * 证据（本轮抓取，引文为原文）：
 * - 原版本地数据：有限次数的卡在 gun_actions.lua 里写 max_uses，没写这个字段的卡就是无限；
 *   取值范围实测 1..1000（136 / 160 张有该字段）。
 * - wiki Spells#Uses：「For spells with limited uses, the number of times they can be cast before
 *   being depleted. ... Wands will just skip over any depleted spells ...」
 * - wiki Expert Guide: Draw：「If the spell is out of charges ... instead of going into the Hand it
 *   goes straight into the Discard and the spell after it gets drawn instead (the spell is
 *   effectively skipped). This happens so long as the failed spell isn't the very last spell in the
 *   Deck, in which case it eats 1 Draw but still gets discarded.」
 * - wiki Wands#Always Casts：「Spells which normally have limited charges will be unlimited as an
 *   Always Cast」。
 *
 * 解释器负责的是「这张卡还剩几次」这份状态与跳过规则；次数恢复需要与牌组一起存档（见 save.test.ts）。
 */

const catalog: SpellCatalog = {
  // 有限次数：2 次
  "t.limited": {
    id: "t.limited",
    name: "测试两次弹",
    kind: "projectile",
    manaCost: 5,
    castDelayDelta: 0,
    rechargeDelta: 0,
    element: "fire",
    damage: 12,
    speed: 22,
    radius: 0.3,
    lifetime: 1,
    maxUses: 2,
  },
  // 有限次数：1 次
  "t.once": {
    id: "t.once",
    name: "测试一次弹",
    kind: "projectile",
    manaCost: 9,
    castDelayDelta: 0,
    rechargeDelta: 0,
    element: "lightning",
    damage: 20,
    speed: 26,
    radius: 0.3,
    lifetime: 1,
    maxUses: 1,
  },
  // 有限次数 + 明显延迟，用来验证「耗尽后不再产生任何开销」
  "t.slowLimit": {
    id: "t.slowLimit",
    name: "测试笨重有限弹",
    kind: "projectile",
    manaCost: 30,
    castDelayDelta: 0.4,
    rechargeDelta: 0.1,
    element: "ice",
    damage: 15,
    speed: 12,
    radius: 0.4,
    lifetime: 1,
    maxUses: 1,
  },
  // 无限次数（原版没写 max_uses 的卡）
  "t.free": {
    id: "t.free",
    name: "测试无限弹",
    kind: "projectile",
    manaCost: 4,
    castDelayDelta: 0,
    rechargeDelta: 0,
    element: "arcane",
    damage: 6,
    speed: 24,
    radius: 0.2,
    lifetime: 1,
  },
  // 多播：+1 抽取，用来构造「一次施法里还能再抽一张」的场景
  "t.double": {
    id: "t.double",
    name: "测试双重施法",
    kind: "multicast",
    manaCost: 2,
    castDelayDelta: 0,
    rechargeDelta: 0,
    drawCount: 1,
  },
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
};

function makeWand(overrides: Partial<WandDefinition> = {}): WandDefinition {
  return {
    id: "wand.charges",
    name: "次数测试杖",
    capacity: 2,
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

/** 连续施法若干次，返回每一次的结果（时间每次 +1s，足够跨过冷却与装填） */
function sequence(params: {
  wand: WandDefinition;
  slots: (string | null)[];
  count: number;
  state?: WandRuntimeState;
}): CastEvaluation[] {
  let state = params.state ?? createWandState(params.wand);
  const results: CastEvaluation[] = [];
  for (let index = 0; index < params.count; index += 1) {
    const result = cast({ wand: params.wand, slots: params.slots, state, time: 1 + index * 1 });
    results.push(result);
    state = result.state;
  }
  return results;
}

const ids = (result: CastEvaluation): string[] => result.plan.projectiles.map((projectile) => projectile.spellId);

describe("使用次数的扣减", () => {
  it("有限次数的卡每执行一次扣一次，无限次数的卡不记账", () => {
    const wand = makeWand({ capacity: 2 });
    const slots = ["t.limited", "t.free"];
    const casts = sequence({ wand, slots, count: 4 });

    // 第 1、3 次打到有限次数卡（第 3 次是新一轮牌组）
    expect(ids(casts[0] as CastEvaluation)).toEqual(["t.limited"]);
    expect(ids(casts[1] as CastEvaluation)).toEqual(["t.free"]);
    expect(ids(casts[2] as CastEvaluation)).toEqual(["t.limited"]);
    expect(ids(casts[3] as CastEvaluation)).toEqual(["t.free"]);

    const finalUses = (casts[3] as CastEvaluation).state.uses;
    expect(finalUses).toEqual([{ slot: 0, spellId: "t.limited", remaining: 0 }]);
    // 无限次数的卡不产生记录（否则存档里会堆一堆没意义的数据）
    expect(finalUses?.some((entry) => entry.spellId === "t.free")).toBe(false);
  });

  it("耗尽后跳过：不占抽取额度，后面的牌照打，并记录进 depletedSpells", () => {
    const wand = makeWand({ capacity: 2 });
    const slots = ["t.limited", "t.free"];
    const casts = sequence({ wand, slots, count: 5 });

    const fifth = casts[4] as CastEvaluation;
    // 槽位 0 已经用完 → 跳过，后面那张无限弹仍然在这一发里打出去了
    expect(ids(fifth)).toEqual(["t.free"]);
    expect(fifth.plan.depletedSpells).toEqual([{ slotIndex: 0, spellId: "t.limited" }]);
    expect(fifth.trace.entries.some((entry) => entry.action === "depleted")).toBe(true);
    // 跳过不花钱：这一发只付了无限弹的 4 点
    expect(fifth.plan.manaCost).toBe(4);
    expect(fifth.plan.manaBill.map((entry) => entry.spellId)).toEqual(["t.free"]);
  });

  it("耗尽的卡不产生法力与施法延迟（数值上等于它不存在）", () => {
    const wand = makeWand({ capacity: 2 });
    const slots = ["t.slowLimit", "t.free"];
    const casts = sequence({ wand, slots, count: 4 });

    const first = casts[0] as CastEvaluation;
    expect(first.plan.manaCost).toBe(30); // 每次施法只抽 1 张：这一发只有那张笨重弹
    expect(first.plan.castDelay).toBeCloseTo(0.5, 6); // 0.1 + 0.4

    // 第 2 次装填后第 3 次开始是新一轮：槽位 0 已耗尽
    const third = casts[2] as CastEvaluation;
    expect(ids(third)).toEqual(["t.free"]);
    expect(third.plan.manaCost).toBe(4);
    expect(third.plan.castDelay).toBeCloseTo(0.1, 6);
    // 充能也只剩法杖自身的值（没有被跳过的那张的 +0.1 污染）；第 3 次施法发生在 t=3
    expect(third.state.rechargeUntil - 3).toBeCloseTo(0.2, 6);
  });

  it("全部耗尽时这一发没有投射物，但牌组照样走到牌尾并装填", () => {
    const wand = makeWand({ capacity: 1 });
    const slots = ["t.once"];
    const casts = sequence({ wand, slots, count: 2 });

    const second = casts[1] as CastEvaluation;
    expect(second.plan.projectiles).toEqual([]);
    expect(second.plan.manaCost).toBe(0);
    expect(second.plan.endsCycle).toBe(true);
    expect(second.plan.depletedSpells).toEqual([{ slotIndex: 0, spellId: "t.once" }]);
    expect(second.state.deck?.drawIndex).toBe(0);
  });
});

describe("Always Cast 与载荷里的次数", () => {
  it("作为 Always Cast 时无限次数：不扣、不记账", () => {
    const wand = makeWand({ capacity: 2, alwaysCast: ["t.once"] });
    const slots = ["t.free", null];
    const casts = sequence({ wand, slots, count: 4 });

    // 4 次施法里 Always Cast 一直在打（若按普通卡算，1 次之后就该耗尽）
    for (const result of casts) {
      expect(ids(result)[0]).toBe("t.once");
    }
    expect((casts[3] as CastEvaluation).state.uses).toEqual([]);
  });

  it("载荷里的有限次数卡同样扣次数，耗尽后载荷为空但触发弹照常发射", () => {
    const wand = makeWand({ capacity: 2 });
    const slots = ["t.hit", "t.limited"];
    const casts = sequence({ wand, slots, count: 3 });

    const payloadIds = (result: CastEvaluation) =>
      (result.plan.projectiles[0]?.onHit?.projectiles ?? []).map((projectile) => projectile.spellId);

    expect(ids(casts[0] as CastEvaluation)).toEqual(["t.hit"]);
    expect(payloadIds(casts[0] as CastEvaluation)).toEqual(["t.limited"]);
    expect(payloadIds(casts[1] as CastEvaluation)).toEqual(["t.limited"]);

    // 第三次：载荷里的卡已耗尽 → 载荷为空，但触发弹还在飞
    const third = casts[2] as CastEvaluation;
    expect(ids(third)).toEqual(["t.hit"]);
    expect(payloadIds(third)).toEqual([]);
    expect(third.plan.depletedSpells).toEqual([{ slotIndex: 1, spellId: "t.limited" }]);
    expect(third.state.uses).toEqual([{ slot: 1, spellId: "t.limited", remaining: 0 }]);
  });
});

describe("次数状态的确定性与合法性", () => {
  it("槽位换了别的法术时，旧次数记录作废、按定义重新计", () => {
    const wand = makeWand({ capacity: 1 });
    const first = sequence({ wand, slots: ["t.limited"], count: 1 })[0] as CastEvaluation;
    expect(first.state.uses).toEqual([{ slot: 0, spellId: "t.limited", remaining: 1 }]);

    // 同一张卡继续用：扣到 0
    const second = cast({ wand, slots: ["t.limited"], state: first.state, time: 9 });
    expect(second.state.uses).toEqual([{ slot: 0, spellId: "t.limited", remaining: 0 }]);

    // 玩家把槽位 0 换成了另一张有限次数卡：旧记录必须丢掉，新卡按自己定义的次数从满开始
    const rebuilt = cast({ wand, slots: ["t.once"], state: first.state, time: 9 });
    expect(rebuilt.state.uses).toEqual([{ slot: 0, spellId: "t.once", remaining: 0 }]);

    // 换成无限次数的卡：连记录都不该存在
    const swapped = cast({ wand, slots: ["t.free"], state: first.state, time: 9 });
    expect(swapped.state.uses).toEqual([]);
  });

  it("不修改传入的状态（值语义），并且次数表按槽位排序写回", () => {
    const wand = makeWand({ capacity: 3 });
    const slots = ["t.free", "t.limited", "t.once"];
    const state = createWandState(wand);
    const snapshot = JSON.stringify(state);

    const a = cast({ wand, slots, state, time: 1 });
    expect(JSON.stringify(state)).toBe(snapshot);

    const b = cast({ wand, slots, state: a.state, time: 2 });
    const c = cast({ wand, slots, state: b.state, time: 3 });
    // 槽位 1、2 都扣过一次 → 排序稳定（1 在 2 前面）
    expect(c.state.uses?.map((entry) => entry.slot)).toEqual([1, 2]);
  });

  it("同一序列两次执行得到完全相同的次数状态（可复现）", () => {
    const wand = makeWand({ capacity: 2 });
    const slots = ["t.limited", "t.once"];
    const left = sequence({ wand, slots, count: 3 });
    const right = sequence({ wand, slots, count: 3 });
    expect((left[2] as CastEvaluation).state.uses).toEqual((right[2] as CastEvaluation).state.uses);
  });

  it("法力账单之和永远等于本次施法的 manaCost（含跳过与载荷）", () => {
    const wand = makeWand({ capacity: 2 });
    const slots = ["t.hit", "t.limited"];
    for (const result of sequence({ wand, slots, count: 3 })) {
      const sum = result.plan.manaBill.reduce((total, entry) => total + entry.manaCost, 0);
      expect(sum).toBe(result.plan.manaCost);
    }
  });
});

describe("耗尽卡的 Draw 边界（末牌例外）", () => {
  /** 取本次施法里「耗尽」那一步的轨迹说明，用来区分「继续抽下一张」与「末牌仍占 1 次抽取」 */
  const depletedDetail = (result: CastEvaluation): string => {
    const entry = result.trace.entries.find((item) => item.action === "depleted");
    if (!entry) throw new Error("本次施法没有出现耗尽跳过");
    return entry.detail ?? "";
  };

  it("耗尽卡后面还有可用法术：不占抽取额度，后面的牌照抽", () => {
    const wand = makeWand({ capacity: 3 });
    const slots = ["t.free", "t.once", "t.free"];
    const casts = sequence({ wand, slots, count: 5 });

    // 第 2 次用掉那张一次性卡
    expect(ids(casts[1] as CastEvaluation)).toEqual(["t.once"]);
    // 第 5 次：槽位 1 已耗尽，但它后面还有牌 → 免费跳过，后面的 t.free 照抽
    const fifth = casts[4] as CastEvaluation;
    expect(ids(fifth)).toEqual(["t.free"]);
    expect(depletedDetail(fifth)).toContain("继续抽下一张");
    expect(depletedDetail(fifth)).not.toContain("末牌");
  });

  it("耗尽卡恰好是牌堆最后一张法术：仍占 1 次抽取，并在轨迹里标明", () => {
    const wand = makeWand({ capacity: 2, spellsPerCast: 2 });
    const slots = ["t.free", "t.once"];
    const casts = sequence({ wand, slots, count: 2 });

    // 第 1 次两张都打出去，一次性卡用尽
    expect(ids(casts[0] as CastEvaluation)).toEqual(["t.free", "t.once"]);
    // 第 2 次：t.free 占 1 次抽取，末牌那次耗尽占掉第 2 次抽取 → 这一发只有一发投射物
    const second = casts[1] as CastEvaluation;
    expect(ids(second)).toEqual(["t.free"]);
    expect(depletedDetail(second)).toContain("末牌");
    expect(second.plan.depletedSpells).toEqual([{ slotIndex: 1, spellId: "t.once" }]);
    // 牌堆被读完 → 照常装填
    expect(second.plan.endsCycle).toBe(true);
  });

  it("非洗牌法杖：末牌耗尽那一发没有投射物，随后装填且游标归零", () => {
    const wand = makeWand({ capacity: 1 });
    const slots = ["t.once"];
    const casts = sequence({ wand, slots, count: 2 });

    const second = casts[1] as CastEvaluation;
    expect(second.plan.projectiles).toEqual([]);
    expect(second.plan.manaCost).toBe(0);
    expect(second.plan.endsCycle).toBe(true);
    expect(second.plan.shuffleApplied).toBe(false);
    expect(depletedDetail(second)).toContain("末牌");
    // 装填：弃牌清空、从头开始读；充能窗口按法杖自身的 rechargeTime
    expect(second.state.deck?.drawIndex).toBe(0);
    expect(second.state.deck?.discard).toEqual([]);
    expect(second.state.deckCursor).toBe(0);
    expect(second.state.rechargeUntil - 2).toBeCloseTo(wand.rechargeTime, 6);
  });

  it("洗牌法杖：末牌耗尽同样装填，并按确定性 RNG 重排下一次的抽取顺序", () => {
    const wand = makeWand({ capacity: 3, shuffle: true });
    const slots = ["t.once", null, null];
    let state = createWandState(wand, { rngSeed: 20261029 });
    const first = cast({ wand, slots, state, time: 1 });
    state = first.state;
    expect(ids(first)).toEqual(["t.once"]);
    const shuffleBefore = state.deck?.shuffleCount ?? 0;

    const second = cast({ wand, slots, state, time: 2 });
    expect(second.plan.projectiles).toEqual([]);
    expect(second.plan.endsCycle).toBe(true);
    expect(second.plan.shuffleApplied).toBe(true);
    expect(depletedDetail(second)).toContain("末牌");
    // 装填时又洗了一次：洗牌计数递增，牌组仍是完整一副（排列合法）
    expect(second.state.deck?.shuffleCount).toBe(shuffleBefore + 1);
    expect((second.state.deck?.drawPile ?? []).slice().sort()).toEqual([0, 1, 2]);
  });

  it("Multicast 抽到耗尽卡：末牌按例外处理，非末牌仍免费跳过", () => {
    // 多播卡自己不吃抽取额度（draw_actions 是「加抽取数」），所以一次施法能连读三张
    // 末牌情形：多播 → t.free 用掉第 1 次，第 2 次落在末牌的耗尽卡上
    const wandA = makeWand({ capacity: 3 });
    const slotsA = ["t.double", "t.free", "t.once"];
    const castsA = sequence({ wand: wandA, slots: slotsA, count: 2 });
    // 多播卡本身不产出投射物，它只是把抽取数抬高
    expect(ids(castsA[0] as CastEvaluation)).toEqual(["t.free", "t.once"]);
    const laterA = castsA[1] as CastEvaluation;
    expect(ids(laterA)).toEqual(["t.free"]);
    expect(depletedDetail(laterA)).toContain("末牌");

    // 非末牌情形：耗尽卡后面还有一张，多播的额度没有因为跳过而减少
    const wandB = makeWand({ capacity: 3 });
    const slotsB = ["t.double", "t.once", "t.free"];
    const castsB = sequence({ wand: wandB, slots: slotsB, count: 2 });
    expect(ids(castsB[0] as CastEvaluation)).toEqual(["t.once", "t.free"]);
    const laterB = castsB[1] as CastEvaluation;
    expect(ids(laterB)).toEqual(["t.free"]);
    expect(depletedDetail(laterB)).toContain("继续抽下一张");
  });
});
