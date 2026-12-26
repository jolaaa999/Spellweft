import type { WandDefinition, WandRuntimeState } from "./types";
import { emptyDeck } from "./deck";

/**
 * 创建法杖运行时状态：法杖开局是满法力、可立即施法。
 *
 * 牌组在这里先放一个占位（槽位数要到 evaluateCast 拿到 build.slots 才知道），
 * 随机种子默认由法杖 id 派生，保证「不注入 rng 也可复现」；
 * 需要每局不同时用 options.rngSeed 传入本局的种子。
 */
export function createWandState(wand: WandDefinition, options?: { rngSeed?: number }): WandRuntimeState {
  const deck = emptyDeck(wand);
  return {
    mana: wand.manaMax,
    deckCursor: 0,
    nextCastAt: 0,
    rechargeUntil: 0,
    castCount: 0,
    deck: options?.rngSeed === undefined ? deck : { ...deck, rngSeed: options.rngSeed >>> 0 },
  };
}

/**
 * 按固定步长恢复法力。
 * 直接修改传入的状态对象——运行时状态本来就是每步都被推进的可变数据，
 * 这样可以避免在 60Hz 的模拟里产生大量无意义的新对象。
 */
export function regenerateMana(wand: WandDefinition, state: WandRuntimeState, dt: number): void {
  state.mana = Math.min(wand.manaMax, state.mana + wand.manaRegen * dt);
}
