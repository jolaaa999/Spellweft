import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  createWandState,
  deriveWandSeed,
  evaluateCast,
  type CastEvaluation,
  type CastRng,
  type SpellCatalog,
  type WandDefinition,
  type WandRuntimeState,
} from "../src/index";

/**
 * 洗牌法杖（Shuffle / Non-Shuffle）测试。
 *
 * 本轮校正的规则（证据见 docs/WAND_SEMANTICS.md 第 3 节）：
 * 洗牌时机是「首次装备 / 牌组首次生成」「每次装填」「构筑变化重建」，
 * 所以**第一轮就已经是洗过的顺序**——上一版按 shuffle_deck_when_empty 字面语义实现的
 * 「第一轮走槽位顺序」是错的，这里把断言改到正确行为上。
 *
 * 仍然关注三件事：
 * 1. 随机性只来自注入的确定性 RNG，同种子必须完全一致；
 * 2. 洗牌只改「抽取顺序」，不碰抽取额度、修正器作用域、法力与预算；
 * 3. 一轮之内绝不重排。
 */

const catalog: SpellCatalog = {
  "t.one": {
    id: "t.one",
    name: "一号弹",
    kind: "projectile",
    manaCost: 1,
    castDelayDelta: 0,
    rechargeDelta: 0,
    element: "arcane",
    damage: 1,
    speed: 20,
    radius: 0.3,
    lifetime: 2,
  },
  "t.two": {
    id: "t.two",
    name: "二号弹",
    kind: "projectile",
    manaCost: 1,
    castDelayDelta: 0,
    rechargeDelta: 0,
    element: "arcane",
    damage: 2,
    speed: 20,
    radius: 0.3,
    lifetime: 2,
  },
  "t.three": {
    id: "t.three",
    name: "三号弹",
    kind: "projectile",
    manaCost: 1,
    castDelayDelta: 0,
    rechargeDelta: 0,
    element: "arcane",
    damage: 3,
    speed: 20,
    radius: 0.3,
    lifetime: 2,
  },
  "t.four": {
    id: "t.four",
    name: "四号弹",
    kind: "projectile",
    manaCost: 1,
    castDelayDelta: 0,
    rechargeDelta: 0,
    element: "arcane",
    damage: 4,
    speed: 20,
    radius: 0.3,
    lifetime: 2,
  },
  "t.five": {
    id: "t.five",
    name: "五号弹",
    kind: "projectile",
    manaCost: 1,
    castDelayDelta: 0,
    rechargeDelta: 0,
    element: "arcane",
    damage: 5,
    speed: 20,
    radius: 0.3,
    lifetime: 2,
  },
  "t.six": {
    id: "t.six",
    name: "六号弹",
    kind: "projectile",
    manaCost: 1,
    castDelayDelta: 0,
    rechargeDelta: 0,
    element: "arcane",
    damage: 6,
    speed: 20,
    radius: 0.3,
    lifetime: 2,
  },
  "t.haste": {
    id: "t.haste",
    name: "加速",
    kind: "modifier",
    manaCost: 1,
    castDelayDelta: 0,
    rechargeDelta: 0,
    speedMultiplier: 2,
  },
  "t.double": {
    id: "t.double",
    name: "双重施法",
    kind: "multicast",
    manaCost: 0,
    castDelayDelta: 0,
    rechargeDelta: 0,
    drawCount: 1,
  },
};

/** 六槽洗牌法杖：法力管够，节奏 0.3 秒，避免测试被「缺蓝/冷却」干扰 */
function makeWand(overrides: Partial<WandDefinition> = {}): WandDefinition {
  return {
    id: "wand.shuffle-test",
    name: "洗牌测试杖",
    capacity: 6,
    shuffle: true,
    spellsPerCast: 1,
    castDelay: 0.3,
    rechargeTime: 0.5,
    manaMax: 1000,
    manaRegen: 100,
    spread: 0,
    ...overrides,
  };
}

const sixCards: (string | null)[] = ["t.one", "t.two", "t.three", "t.four", "t.five", "t.six"];

/** 逐次施法：每次把时间推进 1 秒，规避冷却与充能窗口 */
function runCasts(params: {
  wand: WandDefinition;
  slots: (string | null)[];
  count: number;
  seed?: number;
  rng?: CastRng;
  state?: WandRuntimeState;
}): CastEvaluation[] {
  const { wand, slots, count, seed, rng } = params;
  let current: WandRuntimeState = params.state ?? createWandState(wand, seed === undefined ? undefined : { rngSeed: seed });
  const results: CastEvaluation[] = [];
  let time = 1;

  for (let index = 0; index < count; index += 1) {
    const evaluation = evaluateCast({
      build: { wandId: wand.id, slots },
      wand,
      catalog,
      state: current,
      time,
      ...(rng ? { rng } : {}),
    });
    if (!evaluation.ok) throw new Error("意料之外的施法失败：" + String(evaluation.reason));
    results.push(evaluation);
    current = evaluation.state;
    time += 1;
  }
  return results;
}

/** 取第 n 轮（从 1 开始）里每一次施法的抽取顺序 */
function cycleOrders(results: CastEvaluation[], cycle: number, castsPerCycle: number): number[][] {
  const start = (cycle - 1) * castsPerCycle;
  return results.slice(start, start + castsPerCycle).map((result) => result.plan.drawOrder);
}

describe("洗牌法杖：确定性与变化", () => {
  it("同种子洗牌一致：两局从同一 rngSeed 出发，第一轮与第二轮的抽取顺序完全相同", () => {
    const wand = makeWand();
    const first = runCasts({ wand, slots: sixCards, count: 12, seed: 20240501 });
    const second = runCasts({ wand, slots: sixCards, count: 12, seed: 20240501 });

    expect(cycleOrders(first, 1, 6)).toEqual(cycleOrders(second, 1, 6));
    expect(cycleOrders(first, 2, 6)).toEqual(cycleOrders(second, 2, 6));
    // 连状态里的随机种子与洗牌计数都要一致，否则「同种子复现」只是表面成立
    expect(first[11]?.state.deck?.rngSeed).toBe(second[11]?.state.deck?.rngSeed);
    expect(first[11]?.state.deck?.shuffleCount).toBe(second[11]?.state.deck?.shuffleCount);
  });

  it("不同种子洗牌变化：换一个 rngSeed，第一轮抽取顺序不同", () => {
    const wand = makeWand();
    const left = runCasts({ wand, slots: sixCards, count: 12, seed: 1 });
    const right = runCasts({ wand, slots: sixCards, count: 12, seed: 2 });
    expect(cycleOrders(left, 1, 6)[0]).not.toEqual(cycleOrders(right, 1, 6)[0]);
  });

  it("非洗牌法杖保持顺序：每一轮的抽取顺序都是槽位原顺序", () => {
    const wand = makeWand({ shuffle: false });
    const results = runCasts({ wand, slots: sixCards, count: 12 });
    for (const result of results) {
      expect(result.plan.drawOrder).toEqual([0, 1, 2, 3, 4, 5]);
      expect(result.plan.shuffleApplied).toBe(false);
    }
    expect(results[11]?.state.deck?.shuffleCount).toBe(0);
  });

  it("首次施法就用洗过的顺序：第一轮不是槽位顺序，而是一副完整的排列", () => {
    const wand = makeWand();
    const results = runCasts({ wand, slots: sixCards, count: 6, seed: 424242 });

    // 依据：wiki Wands#Shuffle「switch to the wand」与 Expert Guide: Draw「before the first cast」
    const firstOrder = cycleOrders(results, 1, 6)[0] as number[];
    expect(firstOrder).not.toEqual([0, 1, 2, 3, 4, 5]);
    expect(firstOrder.slice().sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 4, 5]);
    // 首次装备洗过 1 次，装填之前不再增加
    expect(results[0]?.state.deck?.shuffleCount).toBe(1);
  });

  it("一轮之内绝不重排：六次施法共用同一份抽取顺序", () => {
    const wand = makeWand();
    const results = runCasts({ wand, slots: sixCards, count: 6, seed: 424242 });

    for (const order of cycleOrders(results, 1, 6)) {
      expect(order).toEqual(cycleOrders(results, 1, 6)[0]);
    }
    for (let index = 0; index < 5; index += 1) {
      expect(results[index]?.plan.endsCycle).toBe(false);
      expect(results[index]?.plan.shuffleApplied).toBe(false);
    }
    // 六次读完，最后一次施法触发装填洗牌
    expect(results[5]?.plan.endsCycle).toBe(true);
    expect(results[5]?.plan.shuffleApplied).toBe(true);
  });

  it("洗牌是一副牌的排列：一轮内每张牌恰好被抽一次", () => {
    const wand = makeWand();
    const results = runCasts({ wand, slots: sixCards, count: 18, seed: 99 });

    for (const cycle of [1, 2, 3]) {
      const orders = cycleOrders(results, cycle, 6);
      const order = orders[0] as number[];
      for (const each of orders) expect(each).toEqual(order);
      expect(order.slice().sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 4, 5]);
      expect(order).not.toEqual([0, 1, 2, 3, 4, 5]);
    }

    // 逐次施法读到的槽位连起来正好是这一轮的排列，一张不多一张不少
    const secondCycle = cycleOrders(results, 2, 6);
    const order = secondCycle[0] as number[];
    expect(secondCycle.map((_, castIndex) => order[castIndex] as number)).toEqual(order);
  });

  it("每次装填都重新洗牌，洗牌计数从「首次装备的那一次」开始累加", () => {
    const wand = makeWand();
    const results = runCasts({ wand, slots: sixCards, count: 18, seed: 7 });
    // 第 1 次施法前洗过 1 次（首次装备），第 6/12/18 次施法后各加 1
    const counts = [0, 5, 11, 17].map((index) => results[index]?.state.deck?.shuffleCount);
    expect(counts).toEqual([1, 2, 3, 4]);
  });

  it("构筑变化（槽位数）会触发重建并按重新装备处理：洗牌法杖重洗一次", () => {
    const wand = makeWand({ capacity: 4 });
    const narrow: (string | null)[] = ["t.one", "t.two", "t.three", "t.four"];
    const wide: (string | null)[] = ["t.one", "t.two", "t.three", "t.four", "t.five", "t.six"];

    const first = runCasts({ wand, slots: narrow, count: 3, seed: 8080 });
    expect(first[2]?.state.deck?.shuffleCount).toBe(1);

    const rebuilt = evaluateCast({
      build: { wandId: wand.id, slots: wide },
      wand,
      catalog,
      state: first[2]?.state as WandRuntimeState,
      time: 100,
    });
    expect(rebuilt.ok).toBe(true);
    expect(rebuilt.plan.drawOrder).toHaveLength(6);
    // 重建 = 重新装备：洗牌法杖再洗一次
    expect(rebuilt.state.deck?.shuffleCount).toBe(2);
    // 而且是从旧随机状态继续推进，没有被打回「法杖 id 派生种子」的起点
    expect(rebuilt.state.deck?.rngSeed).not.toBe(deriveWandSeed(wand.id));

    // 同一份旧状态再重建一次必须完全一致（可复现）
    const again = evaluateCast({
      build: { wandId: wand.id, slots: wide },
      wand,
      catalog,
      state: first[2]?.state as WandRuntimeState,
      time: 100,
    });
    expect(again.state.deck?.rngSeed).toBe(rebuilt.state.deck?.rngSeed);
  });

  it("构筑变化时非洗牌法杖仍然不洗：重建后还是槽位顺序", () => {
    const wand = makeWand({ shuffle: false, capacity: 4 });
    const narrow: (string | null)[] = ["t.one", "t.two", "t.three", "t.four"];
    const wide: (string | null)[] = ["t.one", "t.two", "t.three", "t.four", "t.five", "t.six"];

    const first = runCasts({ wand, slots: narrow, count: 2, seed: 1 });
    const rebuilt = evaluateCast({
      build: { wandId: wand.id, slots: wide },
      wand,
      catalog,
      state: first[1]?.state as WandRuntimeState,
      time: 100,
    });
    expect(rebuilt.plan.drawOrder).toEqual([0, 1, 2, 3, 4, 5]);
    expect(rebuilt.state.deck?.shuffleCount).toBe(0);
  });
});

describe("洗牌法杖：Reload 边界", () => {
  it("读到牌尾：进入充能、弃牌清空、游标指向新一轮的第一张", () => {
    const wand = makeWand();
    const results = runCasts({ wand, slots: sixCards, count: 6, seed: 3 });
    const last = results[5] as CastEvaluation;

    expect(last.plan.endsCycle).toBe(true);
    // 洗牌法杖装填后，游标指向**新一轮牌组的第一个槽位**，不一定是槽位 0
    expect(last.state.deckCursor).toBe(last.state.deck?.drawPile[0]);
    expect(last.state.deck?.discard).toEqual([]);
    expect(last.state.deck?.drawIndex).toBe(0);
    expect(last.state.rechargeUntil).toBeGreaterThan(6);
  });

  it("没读完牌组时不会重排：中途三次施法共用同一份顺序", () => {
    const wand = makeWand();
    const results = runCasts({ wand, slots: sixCards, count: 3, seed: 555 });
    const order = results[0]?.plan.drawOrder as number[];

    for (const result of results) expect(result.plan.drawOrder).toEqual(order);
    expect(results.map((result) => result.state.deckCursor)).toEqual([order[1], order[2], order[3]]);
    expect(results[2]?.state.deck?.shuffleCount).toBe(1);
  });

  it("空槽在洗牌法杖里同样只推进位置、不消耗抽取额度", () => {
    const wand = makeWand();
    const slots: (string | null)[] = ["t.one", null, "t.two", null, "t.three", null];
    // 注入 next() === 0 的固定 rng：洗出来的顺序是 [1,2,3,4,5,0]，可逐位推算
    const results = runCasts({ wand, slots, count: 3, seed: 11, rng: { next: () => 0 } });

    expect(results.map((result) => result.plan.projectiles.length)).toEqual([1, 1, 1]);
    // 第 1 次：槽位 1 空 → 跳过后读到槽位 2；第 2 次：槽位 3 空 → 读到槽位 4；
    // 第 3 次：槽位 5 空 → 读到槽位 0，同时读到牌尾触发装填，游标回到新牌组第一位
    expect(results.map((result) => result.state.deckCursor)).toEqual([3, 5, 1]);
    expect(results[2]?.plan.endsCycle).toBe(true);
  });
});

describe("洗牌法杖：与既有机制的兼容", () => {
  it("洗牌只改顺序，不改语义：加速要么作用在这发上，要么留到下一次", () => {
    // [加速, 弹]：加速不消耗抽取额度，所以一次施法要么「加速 + 弹」，
    // 要么只读到弹（加速被挤到牌组末尾，下一发才读到）
    const wand = makeWand({ capacity: 2 });
    const slots: (string | null)[] = ["t.haste", "t.one"];
    const behaviors = new Set<string>();

    for (let seed = 1; seed <= 40; seed += 1) {
      const results = runCasts({ wand, slots, count: 2, seed });
      for (const result of results) {
        const projectile = result.plan.projectiles[0];
        if (!projectile) continue;
        if (projectile.speed === 40) {
          expect(projectile.appliedModifiers).toEqual(["t.haste"]);
          behaviors.add("modifier-applied");
        } else {
          expect(projectile.speed).toBe(20);
          expect(projectile.appliedModifiers).toEqual([]);
          behaviors.add("modifier-not-applied");
        }
      }
    }

    // 两种语义都必须出现：洗牌不该让某种结果「消失」
    expect(behaviors.size).toBe(2);
  });

  it("多重施法与洗牌协同：一次施法的抽取顺序就是牌组顺序的前 n 个", () => {
    const wand = makeWand({ spellsPerCast: 2 });
    const results = runCasts({ wand, slots: sixCards, count: 6, seed: 31415 });
    // 6 张牌、每次抽 2 张 ⇒ 一轮 3 次施法，第二轮是 results[3..5]
    const secondCycle = cycleOrders(results, 2, 3);

    for (const [castIndex, order] of secondCycle.entries()) {
      const evaluation = results[3 + castIndex] as CastEvaluation;
      const read = order.slice(castIndex * 2, castIndex * 2 + 2);
      expect(evaluation.plan.projectiles.map((projectile) => projectile.spellId)).toEqual(
        read.map((slot) => sixCards[slot] as string),
      );
      // 同一轮的两次施法读的是同一份顺序
      expect(evaluation.plan.drawOrder).toEqual(order);
    }
  });

  it("注入的 rng 优先于状态种子，且不会改写状态里的种子", () => {
    const wand = makeWand();
    // next() 恒为 0 时 Fisher–Yates 每次都与第 0 位交换，结果是确定的：
    // [0,1,2,3,4,5] → [1,2,3,4,5,0]
    const fixedZero: CastRng = { next: () => 0 };
    const results = runCasts({ wand, slots: sixCards, count: 7, seed: 10, rng: fixedZero });

    expect(results[0]?.plan.drawOrder).toEqual([1, 2, 3, 4, 5, 0]);
    expect(results[6]?.plan.drawOrder).toEqual([1, 2, 3, 4, 5, 0]);
    expect(results[6]?.state.deck?.rngSeed).toBe(results[0]?.state.deck?.rngSeed);
  });

  it("spell-core 不使用 Math.random()：随机性只能来自注入的 RNG", () => {
    const dir = new URL("../src/", import.meta.url);
    for (const file of readdirSync(dir)) {
      if (!file.endsWith(".ts")) continue;
      // 注释里允许提到 Math.random()（说明「不要用它」），所以先把注释剥掉再检查代码
      const source = readFileSync(new URL(file, dir), "utf8")
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/^\s*\/\/.*$/gm, "");
      expect(source.includes("Math.random")).toBe(false);
    }
  });
});
