import type { WandDefinition } from "./types";
import type { CastRng } from "./rng";
import { createSeededRng, deriveWandSeed, shuffleWith } from "./rng";

/**
 * 牌组（Deck / Discard）模型的纯函数集合。
 *
 * 三个概念分开写清楚，避免和「槽位」混为一谈：
 * - 槽位（slot）：法杖物理面板上的一格，索引固定，玩家编辑的是它；
 * - 牌组（drawPile）：本轮**抽取顺序**，存的是槽位下标；洗牌只改这个数组的顺序；
 * - 弃牌（discard）：本轮已经抽出去的槽位下标，装填时清空（牌回到牌组）。
 *
 * 洗牌时机对齐原版（见 WAND_SEMANTICS.md 第 3 节的证据表）：
 * 1. 首次装备 / 牌组首次生成（原版「switch to the wand」「before the first cast」）；
 * 2. 每次装填（reload）；
 * 3. 构筑变化导致重建（等价于重新装备）。
 * 未实现的两种（原版还有）：draw 造成的 wrap、Wand Refresh。
 */

/** 牌组的运行时结构（与 types.ts 的 WandDeckState 同形） */
export interface DeckState {
  drawPile: number[];
  drawIndex: number;
  discard: number[];
  slotCount: number;
  rngSeed: number;
  shuffleCount: number;
}

/** 新的一轮牌组：非洗牌法杖就是槽位原顺序 */
export function identityPile(slotCount: number): number[] {
  const pile: number[] = [];
  for (let index = 0; index < slotCount; index += 1) pile.push(index);
  return pile;
}

/**
 * 刚创建的法杖状态里的牌组占位。
 * 这里还不知道槽位数（createWandState 只拿到 WandDefinition），
 * 所以先给空牌组，等 evaluateCast 拿到 build.slots 时由 normalizeDeck 补齐。
 */
export function emptyDeck(wand: WandDefinition): DeckState {
  return {
    drawPile: [],
    drawIndex: 0,
    discard: [],
    slotCount: -1,
    rngSeed: deriveWandSeed(wand.id),
    shuffleCount: 0,
  };
}

/** 牌组是否与当前构筑相容（槽位数一致、drawPile 是 0..n-1 的一个排列） */
export function isDeckUsable(deck: DeckState | undefined, slotCount: number): deck is DeckState {
  if (deck === undefined) return false;
  if (deck.slotCount !== slotCount) return false;
  if (!Array.isArray(deck.drawPile) || deck.drawPile.length !== slotCount) return false;
  const seen = new Set<number>();
  for (const slot of deck.drawPile) {
    if (!Number.isInteger(slot) || slot < 0 || slot >= slotCount) return false;
    if (seen.has(slot)) return false;
    seen.add(slot);
  }
  return true;
}

/**
 * 生成一副全新的牌组。
 *
 * 洗牌法杖在这里就要洗：原版在「切换到该法杖」和「该法杖第一次施法之前」就会随机化顺序
 * （wiki Wands#Shuffle 的四种时机之首就是 switch to the wand；Expert Guide: Draw 写的是
 * before the first cast of the wand），所以「第一轮按槽位顺序、抽空才第一次洗」是错的。
 *
 * 随机源：注入的 rng 优先；否则由 seed 派生 mulberry32，并把推进后的状态写回牌组，
 * 于是不注入也能复现（预览与实战顺序一致）。
 */
export function createInitialDeck(params: {
  wand: WandDefinition;
  slotCount: number;
  /** 省略时由法杖 id 派生；存档恢复必须把这个种子传回来 */
  rngSeed?: number;
  rng?: CastRng;
}): { deck: DeckState; shuffled: boolean } {
  const { wand, slotCount, rng } = params;
  const seed = (params.rngSeed ?? deriveWandSeed(wand.id)) >>> 0;
  const base: DeckState = {
    drawPile: identityPile(slotCount),
    drawIndex: 0,
    discard: [],
    slotCount,
    rngSeed: seed,
    shuffleCount: 0,
  };

  if (!wand.shuffle) return { deck: base, shuffled: false };

  const seeded = rng ? null : createSeededRng(seed);
  const source: CastRng = rng ?? (seeded as CastRng);
  return {
    deck: {
      ...base,
      drawPile: shuffleWith(base.drawPile, source),
      shuffleCount: 1,
      // 注入 rng 时随机状态的所有权在调用方，不回写种子（否则会覆盖对方的序列）
      rngSeed: seeded ? seeded.state : seed,
    },
    shuffled: true,
  };
}

/**
 * 规整牌组状态。
 *
 * 需要重整的三种情况：
 * 1. 状态来自旧版本 / 存档导入（没有 deck 字段，或牌组是占位的空数组）；
 * 2. 槽位数变了（玩家在暂停界面扩容、装填、清空槽位）；
 * 3. 调用方手工改写了 deckCursor（测试与存档迁移都会这样用，必须以它为准）。
 *
 * 重建时：
 * - 非洗牌法杖恢复成槽位原顺序，并从 deckCursor 继续读（旧存档里可能只有游标）；
 * - 洗牌法杖按「重新装备」处理：重新洗一次，盘面从头开始（旧游标在洗过的牌组里没有意义）。
 * 两种情况都**沿用旧种子**，否则改一次构筑就会把随机序列重置回去。
 */
export function normalizeDeck(params: {
  wand: WandDefinition;
  slotCount: number;
  deck?: DeckState | undefined;
  deckCursor: number;
  rng?: CastRng | undefined;
}): { deck: DeckState; shuffled: boolean } {
  const { wand, slotCount, deck, deckCursor, rng } = params;

  // 先留一份可能是 undefined 的引用：类型守卫会把否定分支里的 deck 收窄成 never
  const previous: DeckState | undefined = deck;
  if (!isDeckUsable(deck, slotCount)) {
    const seed = previous?.rngSeed ?? deriveWandSeed(wand.id);
    const initial = createInitialDeck({
      wand,
      slotCount,
      rngSeed: seed,
      ...(rng ? { rng } : {}),
    });

    if (initial.shuffled) {
      return {
        deck: { ...initial.deck, shuffleCount: (previous?.shuffleCount ?? 0) + 1 },
        shuffled: true,
      };
    }

    const start = deckCursor >= 0 && deckCursor < slotCount ? deckCursor : 0;
    return {
      deck: { ...initial.deck, drawIndex: start, shuffleCount: previous?.shuffleCount ?? 0 },
      shuffled: false,
    };
  }

  const index = Math.min(Math.max(deck.drawIndex, 0), deck.drawPile.length);
  const expectedCursor = index < deck.drawPile.length ? (deck.drawPile[index] as number) : 0;

  // deckCursor 与牌组对不上 ⇒ 调用方改写过游标，按槽位下标重新定位
  if (deckCursor !== expectedCursor) {
    const located = deck.drawPile.indexOf(deckCursor);
    return { deck: { ...deck, drawIndex: located >= 0 ? located : 0 }, shuffled: false };
  }

  return { deck: { ...deck, drawIndex: index }, shuffled: false };
}

/**
 * 装填：弃牌全部回牌组。
 *
 * 非洗牌法杖恢复成槽位原顺序；洗牌法杖用确定性 RNG 重排一次。
 * 洗牌只重排「抽取顺序」，不增删牌、不动槽位、不影响抽取额度。
 */
export function buildNextCycleDeck(params: {
  wand: WandDefinition;
  slotCount: number;
  deck: DeckState;
  rng: CastRng;
}): { deck: DeckState; shuffled: boolean } {
  const { wand, slotCount, deck, rng } = params;
  const identity = identityPile(slotCount);

  if (!wand.shuffle) {
    return { deck: { ...deck, drawPile: identity, drawIndex: 0, discard: [], slotCount }, shuffled: false };
  }

  // 洗牌法杖：整副牌（含空槽）一起重排，空槽在抽取时仍然只推进位置、不消耗额度
  const shuffledPile = shuffleWith(identity, rng);
  return {
    deck: {
      ...deck,
      drawPile: shuffledPile,
      drawIndex: 0,
      discard: [],
      slotCount,
      shuffleCount: deck.shuffleCount + 1,
    },
    shuffled: true,
  };
}
