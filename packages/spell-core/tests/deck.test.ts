import { describe, expect, it } from "vitest";
import {
  createWandState,
  DEFAULT_CAST_BUDGET,
  evaluateCast,
  type CastEvaluation,
  type SpellCatalog,
  type WandDefinition,
  type WandRuntimeState,
} from "../src/index";

/**
 * 牌组抽取与弃牌管理（Deck / Discard）测试。
 *
 * 这一层管的是「哪些牌这一轮已经抽掉了、装填时怎么回到牌组」，
 * 和洗牌分开测：洗牌只改顺序，弃牌管理只改「还有没有牌可抽」。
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
};

const wand: WandDefinition = {
  id: "wand.deck-test",
  name: "牌组测试杖",
  capacity: 6,
  shuffle: false,
  spellsPerCast: 1,
  castDelay: 0.3,
  rechargeTime: 0.5,
  manaMax: 1000,
  manaRegen: 100,
  spread: 0,
};

function cast(params: {
  slots: (string | null)[];
  state?: WandRuntimeState;
  time?: number;
  budget?: typeof DEFAULT_CAST_BUDGET;
  wandDef?: WandDefinition;
}): CastEvaluation {
  const wandDef = params.wandDef ?? wand;
  return evaluateCast({
    build: { wandId: wandDef.id, slots: params.slots },
    wand: wandDef,
    catalog,
    state: params.state ?? createWandState(wandDef),
    time: params.time ?? 1,
    ...(params.budget ? { budget: params.budget } : {}),
  });
}

describe("牌组抽取与弃牌", () => {
  it("抽出去的牌进弃牌堆，按抽取顺序累积", () => {
    const slots: (string | null)[] = ["t.fire", "t.ice", "t.fire", "t.ice"];
    const first = cast({ slots });
    expect(first.state.deck?.discard).toEqual([0]);

    const second = cast({ slots, state: first.state, time: 2 });
    expect(second.state.deck?.discard).toEqual([0, 1]);
    expect(second.state.deck?.drawIndex).toBe(2);
  });

  it("读到牌尾时装填：弃牌清空、牌组从头开始、非洗牌法杖不洗", () => {
    const slots: (string | null)[] = ["t.fire", "t.ice"];
    const first = cast({ slots });
    const second = cast({ slots, state: first.state, time: 2 });

    expect(second.plan.endsCycle).toBe(true);
    expect(second.plan.shuffleApplied).toBe(false);
    expect(second.state.deck?.discard).toEqual([]);
    expect(second.state.deck?.drawIndex).toBe(0);
    expect(second.state.deck?.drawPile).toEqual([0, 1]);
    expect(second.state.deck?.shuffleCount).toBe(0);
    expect(second.state.deckCursor).toBe(0);
  });

  it("构筑被改过（槽位数变化）时重整牌组，并且从原游标继续读", () => {
    const shortSlots: (string | null)[] = ["t.fire", "t.ice", "t.fire"];
    const first = cast({ slots: shortSlots });
    expect(first.state.deckCursor).toBe(1);

    // 玩家在暂停界面把法杖从 3 槽换成 6 槽，牌组必须重整而不是崩掉
    const wideSlots: (string | null)[] = ["t.fire", "t.ice", "t.fire", "t.ice", null, null];
    const second = cast({ slots: wideSlots, state: first.state, time: 2 });

    expect(second.ok).toBe(true);
    expect(second.plan.drawOrder).toEqual([0, 1, 2, 3, 4, 5]);
    expect(second.plan.projectiles.map((projectile) => projectile.spellId)).toEqual(["t.ice"]);
    expect(second.state.deckCursor).toBe(2);
  });

  it("兼容没有 deck 字段的旧状态：按 deckCursor 起读", () => {
    const legacy: WandRuntimeState = { ...createWandState(wand), deckCursor: 1 };
    delete (legacy as { deck?: unknown }).deck;

    const result = cast({ slots: ["t.fire", "t.ice", "t.fire"], state: legacy, time: 1 });
    expect(result.ok).toBe(true);
    expect(result.plan.projectiles.map((projectile) => projectile.spellId)).toEqual(["t.ice"]);
    expect(result.state.deck?.drawPile).toEqual([0, 1, 2]);
  });

  it("不修改传入的状态对象（牌组是值语义）", () => {
    const state = createWandState(wand);
    const slots: (string | null)[] = ["t.fire", "t.ice", "t.fire"];
    const before = JSON.stringify(state);

    const result = cast({ slots, state });
    expect(JSON.stringify(state)).toBe(before);
    expect(result.state.deck).not.toBe(state.deck);
  });

  it("预算触顶时只推进真正读过的牌位", () => {
    const twoDraw: WandDefinition = { ...wand, spellsPerCast: 2 };
    const slots: (string | null)[] = ["t.fire", "t.ice", "t.fire", "t.ice"];
    const result = cast({
      slots,
      wandDef: twoDraw,
      budget: { ...DEFAULT_CAST_BUDGET, maxSpellReads: 1 },
    });

    expect(result.plan.budget.exhausted).toBe("reads");
    expect(result.plan.projectiles.map((projectile) => projectile.spellId)).toEqual(["t.fire"]);
    // 第二张没被读，就还留在牌组里：游标停在 1
    expect(result.state.deckCursor).toBe(1);
    expect(result.state.deck?.discard).toEqual([0]);
  });

  it("弃牌只在装填时回牌组：一轮之内不会重复抽到同一张", () => {
    const slots: (string | null)[] = ["t.fire", "t.ice", "t.fire"];
    let state: WandRuntimeState = createWandState(wand);
    const drawn: number[] = [];

    for (let index = 0; index < 3; index += 1) {
      const result = cast({ slots, state, time: index + 1 });
      drawn.push(result.state.deckCursor);
      state = result.state;
    }

    // 三次施法分别读到槽位 0/1/2（第三次读到牌尾后游标归零）
    expect(drawn).toEqual([1, 2, 0]);
  });
});
