import { describe, expect, it } from "vitest";
import {
  createWandState,
  evaluateCast,
  isWandStateSave,
  restoreWandState,
  serializeWandState,
  WAND_STATE_SAVE_VERSION,
  type CastEvaluation,
  type SpellCatalog,
  type WandDefinition,
  type WandRuntimeState,
} from "../src/index";

/**
 * 法杖运行时状态的存档恢复一致性。
 *
 * 边界说清楚：这里验证的是**法杖运行时状态**（法力 / 冷却 / 牌组 / 随机推进 / 施法计数），
 * 不是整个游戏世界存档（怪物、掉落、地形不在 spell-core 能力内）。
 *
 * 比较方式：同一次施法序列，一条路径一口气跑完（A），另一条中途存盘→读盘→继续（B），
 * 两次的每一步都必须逐字段一致——抽牌顺序、法力账单、触发结构、装填行为、
 * 洗牌结果、最终牌组状态。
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
  "t.sharpen": {
    id: "t.sharpen",
    name: "测试锐化",
    kind: "modifier",
    manaCost: 5,
    castDelayDelta: 0.05,
    rechargeDelta: 0,
    damageMultiplier: 1.5,
  },
  // 有限次数（2 次）：用来验证「次数」也进存档且读档后不变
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
};

const slab: (string | null)[] = ["t.trigger", "t.ice", "t.double", "t.fire", "t.ice", null];

function makeWand(overrides: Partial<WandDefinition> = {}): WandDefinition {
  return {
    id: "wand.save-test",
    name: "存档测试杖",
    capacity: 6,
    shuffle: true,
    spellsPerCast: 1,
    castDelay: 0.1,
    rechargeTime: 0.2,
    manaMax: 10000,
    manaRegen: 100,
    spread: 0,
    alwaysCast: ["t.sharpen"],
    ...overrides,
  };
}

/** 一次施法里值得比较的全部内容（把结构压平成可 deep-equal 的形状） */
interface CastSnapshot {
  drawOrder: number[];
  manaCost: number;
  bill: { slotIndex: number; spellId: string; manaCost: number; origin?: string; waivedMana?: number }[];
  projectiles: { spellId: string; payload: string[] }[];
  alwaysCast: string[];
  endsCycle: boolean;
  shuffleApplied: boolean;
  deck: unknown;
  mana: number;
  deckCursor: number;
  castCount: number;
  nextCastAt: number;
  rechargeUntil: number;
}

function snapshot(result: CastEvaluation): CastSnapshot {
  return {
    drawOrder: result.plan.drawOrder.slice(),
    manaCost: result.plan.manaCost,
    bill: result.plan.manaBill.map((entry) => ({
      slotIndex: entry.slotIndex,
      spellId: entry.spellId,
      manaCost: entry.manaCost,
      ...(entry.origin === undefined ? {} : { origin: entry.origin }),
      ...(entry.waivedMana === undefined ? {} : { waivedMana: entry.waivedMana }),
    })),
    projectiles: result.plan.projectiles.map((projectile) => ({
      spellId: projectile.spellId,
      payload: projectile.onHit?.projectiles.map((child) => child.spellId) ?? [],
    })),
    alwaysCast: result.plan.alwaysCastSpells.slice(),
    endsCycle: result.plan.endsCycle,
    shuffleApplied: result.plan.shuffleApplied,
    deck: result.state.deck,
    mana: result.state.mana,
    deckCursor: result.state.deckCursor,
    castCount: result.state.castCount,
    nextCastAt: result.state.nextCastAt,
    rechargeUntil: result.state.rechargeUntil,
  };
}

/** 从给定状态连续施法 count 次，每次把时间推进 1 秒 */
function runFrom(params: {
  wand: WandDefinition;
  slots: (string | null)[];
  state: WandRuntimeState;
  count: number;
  startTime: number;
}): CastEvaluation[] {
  const { wand, slots, count, startTime } = params;
  let state = params.state;
  const results: CastEvaluation[] = [];

  for (let index = 0; index < count; index += 1) {
    const result = evaluateCast({
      build: { wandId: wand.id, slots },
      wand,
      catalog,
      state,
      time: startTime + index,
    });
    if (!result.ok) throw new Error("意料之外的施法失败：" + String(result.reason));
    results.push(result);
    state = result.state;
  }
  return results;
}

describe("存档恢复：法杖运行时状态", () => {
  it("路径 A 与路径 B 完全一致：中途存盘读盘不影响任何后续结果", () => {
    const wand = makeWand();
    const total = 12;
    const savedAt = 5;

    // 路径 A：一口气跑完
    const pathA = runFrom({
      wand,
      slots: slab,
      state: createWandState(wand, { rngSeed: 20260101 }),
      count: total,
      startTime: 1,
    });

    // 路径 B：跑 savedAt 次 → 存盘（真的过一遍 JSON）→ 读盘 → 继续跑
    const firstLeg = runFrom({
      wand,
      slots: slab,
      state: createWandState(wand, { rngSeed: 20260101 }),
      count: savedAt,
      startTime: 1,
    });
    const savedState = (firstLeg[savedAt - 1] as CastEvaluation).state;
    const serialized = JSON.stringify(serializeWandState(savedState));
    const restored = restoreWandState(JSON.parse(serialized), { wand, slotCount: slab.length });

    // 读盘本身不能改变牌组：顺序、游标、随机推进、洗牌计数都要原样
    expect(restored.deck).toEqual(savedState.deck);
    expect(restored.deckCursor).toBe(savedState.deckCursor);
    expect(restored.mana).toBe(savedState.mana);
    expect(restored.castCount).toBe(savedState.castCount);
    expect(restored.nextCastAt).toBe(savedState.nextCastAt);
    expect(restored.rechargeUntil).toBe(savedState.rechargeUntil);

    const secondLeg = runFrom({
      wand,
      slots: slab,
      state: restored,
      count: total - savedAt,
      startTime: 1 + savedAt,
    });

    const pathB = [...firstLeg, ...secondLeg];
    expect(pathB.map(snapshot)).toEqual(pathA.map(snapshot));

    // 另外把关键结构单独再钉一遍，失败时更容易看懂是哪一类不一致
    for (let index = 0; index < total; index += 1) {
      expect(pathB[index]?.plan.drawOrder).toEqual(pathA[index]?.plan.drawOrder);
      expect(pathB[index]?.plan.manaBill).toEqual(pathA[index]?.plan.manaBill);
      expect(pathB[index]?.plan.endsCycle).toBe(pathA[index]?.plan.endsCycle);
      expect(pathB[index]?.plan.shuffleApplied).toBe(pathA[index]?.plan.shuffleApplied);
    }
    expect(pathB[total - 1]?.state.deck).toEqual(pathA[total - 1]?.state.deck);
  });

  it("读盘不会重新洗牌：牌组顺序与随机推进原样沿用", () => {
    const wand = makeWand();
    const leg = runFrom({
      wand,
      slots: slab,
      state: createWandState(wand, { rngSeed: 777 }),
      count: 4,
      startTime: 1,
    });
    const savedState = (leg[3] as CastEvaluation).state;
    const restored = restoreWandState(serializeWandState(savedState), { wand, slotCount: slab.length });

    expect(restored.deck?.drawPile).toEqual(savedState.deck?.drawPile);
    expect(restored.deck?.drawIndex).toBe(savedState.deck?.drawIndex);
    expect(restored.deck?.rngSeed).toBe(savedState.deck?.rngSeed);
    expect(restored.deck?.shuffleCount).toBe(savedState.deck?.shuffleCount);
    // Always Cast 配置在 WandDefinition 上，恢复后照常生效
    const next = evaluateCast({
      build: { wandId: wand.id, slots: slab },
      wand,
      catalog,
      state: restored,
      time: 100,
    });
    expect(next.plan.alwaysCastSpells).toEqual(["t.sharpen"]);
  });

  it("存档格式带版本号：版本号与状态都要能被识别", () => {
    const wand = makeWand();
    // 先真打两次，让牌组是一副真牌（createWandState 里只是占位空牌组）
    const leg = runFrom({
      wand,
      slots: slab,
      state: createWandState(wand, { rngSeed: 1 }),
      count: 2,
      startTime: 1,
    });
    const state = (leg[1] as CastEvaluation).state;
    const save = serializeWandState(state);

    expect(save.version).toBe(WAND_STATE_SAVE_VERSION);
    expect(isWandStateSave(save)).toBe(true);
    expect(isWandStateSave(state)).toBe(false);
    // 序列化是深拷贝：改存档里的数组不会污染运行时状态
    const pile = save.state.deck?.drawPile as number[];
    pile.reverse();
    expect(state.deck?.drawPile).not.toEqual(pile);
  });

  it("旧格式（裸状态、没有 deck 字段）也能读：重建牌组并沿用种子", () => {
    const wand = makeWand();
    const legacy = {
      mana: 500,
      deckCursor: 0,
      nextCastAt: 0,
      rechargeUntil: 0,
      castCount: 3,
      deck: { drawPile: [], drawIndex: 0, discard: [], slotCount: -1, rngSeed: 4242, shuffleCount: 2 },
    };

    const restored = restoreWandState(legacy, { wand, slotCount: slab.length });
    expect(restored.mana).toBe(500);
    expect(restored.castCount).toBe(3);
    expect(restored.deck?.drawPile).toHaveLength(slab.length);
    expect(restored.deck?.rngSeed).not.toBe(4242); // 洗牌推进过种子
    expect(restored.deck?.shuffleCount).toBe(2); // 历史洗牌次数沿用

    const result = evaluateCast({
      build: { wandId: wand.id, slots: slab },
      wand,
      catalog,
      state: restored,
      time: 100,
    });
    expect(result.ok).toBe(true);
  });

  it("损坏的牌组会被修好，而不是让读档炸掉", () => {
    const wand = makeWand();
    const broken = {
      version: WAND_STATE_SAVE_VERSION,
      state: {
        mana: 300,
        deckCursor: 99,
        nextCastAt: 5,
        rechargeUntil: 2,
        castCount: 7,
        // drawPile 不是排列（重复 0、越界 99），drawIndex 越界，discard 与牌组矛盾
        deck: { drawPile: [0, 0, 99], drawIndex: 5, discard: [4, 5], slotCount: 3, rngSeed: 5, shuffleCount: 1 },
      },
    };

    const restored = restoreWandState(broken, { wand, slotCount: 3 });
    const pile = restored.deck?.drawPile as number[];
    expect(pile.slice().sort((a, b) => a - b)).toEqual([0, 1, 2]);
    expect(restored.deck?.drawIndex).toBe(0);
    expect(restored.deck?.discard).toEqual([]);
    expect(restored.mana).toBe(300);
    expect(restored.castCount).toBe(7);

    // 越界的 drawIndex 但牌组合法时：夹到合法区间，并按牌组重算 discard
    const clamped = restoreWandState(
      {
        version: WAND_STATE_SAVE_VERSION,
        state: {
          mana: 100,
          deckCursor: 0,
          nextCastAt: 0,
          rechargeUntil: 0,
          castCount: 1,
          deck: { drawPile: [2, 0, 1], drawIndex: 99, discard: [], slotCount: 3, rngSeed: 9, shuffleCount: 0 },
        },
      },
      { wand, slotCount: 3 },
    );
    expect(clamped.deck?.drawIndex).toBe(2);
    expect(clamped.deck?.discard).toEqual([2, 0]);
    expect(clamped.deckCursor).toBe(1);
  });

  it("非洗牌法杖恢复后仍然是槽位顺序，且洗牌计数为 0", () => {
    const wand = makeWand({ shuffle: false, alwaysCast: [] });
    const leg = runFrom({
      wand,
      slots: slab,
      state: createWandState(wand),
      count: 3,
      startTime: 1,
    });
    const restored = restoreWandState(serializeWandState((leg[2] as CastEvaluation).state), {
      wand,
      slotCount: slab.length,
    });

    expect(restored.deck?.drawPile).toEqual([0, 1, 2, 3, 4, 5]);
    expect(restored.deck?.shuffleCount).toBe(0);

    const next = evaluateCast({
      build: { wandId: wand.id, slots: slab },
      wand,
      catalog,
      state: restored,
      time: 100,
    });
    expect(next.plan.drawOrder).toEqual([0, 1, 2, 3, 4, 5]);
    expect(next.plan.shuffleApplied).toBe(false);
  });

  it("法力与时间字段越界时被钳到合法值", () => {
    const wand = makeWand();
    const restored = restoreWandState(
      {
        version: WAND_STATE_SAVE_VERSION,
        state: {
          mana: 999999,
          deckCursor: 0,
          nextCastAt: -5,
          rechargeUntil: -1,
          castCount: -3,
          deck: { drawPile: [0, 1, 2, 3, 4, 5], drawIndex: 0, discard: [], slotCount: 6, rngSeed: 1, shuffleCount: 0 },
        },
      },
      { wand, slotCount: 6 },
    );

    expect(restored.mana).toBe(wand.manaMax);
    expect(restored.nextCastAt).toBe(0);
    expect(restored.rechargeUntil).toBe(0);
    expect(restored.castCount).toBe(0);
  });
});

describe("存档恢复：使用次数", () => {
  it("路径 A 与路径 B 一致：次数也随存档精确恢复", () => {
    const wand = makeWand({ capacity: 2, shuffle: false, alwaysCast: [] });
    const slots: (string | null)[] = ["t.limited", "t.ice"];
    const total = 8;
    const savedAt = 3;

    const pathA = runFrom({ wand, slots, state: createWandState(wand, { rngSeed: 99 }), count: total, startTime: 1 });
    const firstLeg = runFrom({ wand, slots, state: createWandState(wand, { rngSeed: 99 }), count: savedAt, startTime: 1 });
    const savedState = (firstLeg[savedAt - 1] as CastEvaluation).state;
    const restored = restoreWandState(
      JSON.parse(JSON.stringify(serializeWandState(savedState))),
      { wand, slotCount: slots.length },
    );

    // 3 次施法里打到两次有限次数卡，正好耗尽 → 存档里必须有这份「0 次剩余」，否则读档后又能白打两次
    expect(savedState.uses).toEqual([{ slot: 0, spellId: "t.limited", remaining: 0 }]);
    expect(restored.uses).toEqual(savedState.uses);

    const secondLeg = runFrom({ wand, slots, state: restored, count: total - savedAt, startTime: 1 + savedAt });
    const pathB = [...firstLeg, ...secondLeg];

    for (let index = 0; index < total; index += 1) {
      expect(pathB[index]?.state.uses).toEqual(pathA[index]?.state.uses);
      expect(pathB[index]?.plan.projectiles.map((projectile) => projectile.spellId)).toEqual(
        pathA[index]?.plan.projectiles.map((projectile) => projectile.spellId),
      );
      expect(pathB[index]?.plan.depletedSpells).toEqual(pathA[index]?.plan.depletedSpells);
    }
    // 跑到最后那张有限次数卡应该已经耗尽，且两条路径的结论一致
    expect(pathA[total - 1]?.state.uses).toEqual([{ slot: 0, spellId: "t.limited", remaining: 0 }]);
    expect(pathB[total - 1]?.state.uses).toEqual(pathA[total - 1]?.state.uses);
  });

  it("v1 老存档（没有 uses 字段）仍然能读，并按满次数处理", () => {
    const wand = makeWand({ capacity: 2, shuffle: false, alwaysCast: [] });
    const legacyV1 = {
      version: 1,
      state: {
        mana: 700,
        deckCursor: 0,
        nextCastAt: 0,
        rechargeUntil: 0,
        castCount: 2,
        deck: { drawPile: [0, 1], drawIndex: 0, discard: [], slotCount: 2, rngSeed: 7, shuffleCount: 0 },
      },
    };

    const restored = restoreWandState(legacyV1, { wand, slotCount: 2 });
    expect(restored.uses).toBeUndefined();
    // 读回来后第一次施法照常扣到 maxUses - 1，不会一上来就是 0
    const result = runFrom({ wand, slots: ["t.limited", "t.ice"], state: restored, count: 1, startTime: 1 })[0];
    expect(result?.state.uses).toEqual([{ slot: 0, spellId: "t.limited", remaining: 1 }]);
  });

  it("次数表里的坏条目被清理，好条目保留", () => {
    const wand = makeWand({ capacity: 3, shuffle: false, alwaysCast: [] });
    const restored = restoreWandState(
      {
        version: WAND_STATE_SAVE_VERSION,
        state: {
          mana: 500,
          deckCursor: 0,
          nextCastAt: 0,
          rechargeUntil: 0,
          castCount: 4,
          deck: { drawPile: [0, 1, 2], drawIndex: 0, discard: [], slotCount: 3, rngSeed: 3, shuffleCount: 0 },
          uses: [
            { slot: 0, spellId: "t.limited", remaining: 1.7 },
            { slot: 5, spellId: "t.limited", remaining: 2 }, // 槽位越界
            { slot: 1, spellId: "", remaining: 2 }, // 空 spellId
            { slot: 2, spellId: "t.ice", remaining: -3 }, // 负数夹到 0
            { slot: 0, spellId: "t.limited", remaining: 0 }, // 同槽位重复 → 后写的为准
            "not-an-entry",
          ],
        },
      },
      { wand, slotCount: 3 },
    );

    expect(restored.uses).toEqual([
      { slot: 0, spellId: "t.limited", remaining: 0 },
      { slot: 2, spellId: "t.ice", remaining: 0 },
    ]);
  });

  it("法杖被改短后，越界的次数记录被丢掉", () => {
    const wand = makeWand({ capacity: 1, shuffle: false, alwaysCast: [] });
    const restored = restoreWandState(
      {
        version: WAND_STATE_SAVE_VERSION,
        state: {
          mana: 100,
          deckCursor: 0,
          nextCastAt: 0,
          rechargeUntil: 0,
          castCount: 1,
          deck: { drawPile: [0], drawIndex: 0, discard: [], slotCount: 1, rngSeed: 3, shuffleCount: 0 },
          uses: [
            { slot: 0, spellId: "t.limited", remaining: 1 },
            { slot: 1, spellId: "t.limited", remaining: 1 },
          ],
        },
      },
      { wand, slotCount: 1 },
    );
    expect(restored.uses).toEqual([{ slot: 0, spellId: "t.limited", remaining: 1 }]);
  });
});
