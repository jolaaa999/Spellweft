import type { WandDeckState, WandDefinition, WandRuntimeState, WandUsesEntry } from "./types";
import { createInitialDeck, isDeckUsable, type DeckState } from "./deck";

/**
 * 法杖运行时状态的存档格式。
 *
 * 边界写清楚：**这里只管「法杖运行时状态」**（法力、冷却、牌组、随机推进、施法计数）。
 * 法杖定义（capacity / shuffle / alwaysCast）与构筑（每个槽位放了什么）属于构建与数据，
 * 由调用方自己的存档负责；本模块只要求读档时把同一份 WandDefinition 与槽位传回来。
 * 世界状态（怪物、掉落、地形）不在这个模块的能力范围内。
 *
 * 为什么要一个版本号：WandRuntimeState 会随规则演进（例如以后加 max_uses 的按卡计数），
 * 没有版本号的裸对象一旦结构变化就只能靠猜。这里用 { version, state } 包一层，
 * 版本不认识时明确拒绝，而不是读出一份「看起来正常」的错误状态。
 */
export const WAND_STATE_SAVE_VERSION = 2;

/*
 * 版本历史：
 * - v1：法力 / 冷却 / 施法计数 / 牌组（drawPile、drawIndex、discard、slotCount、rngSeed、shuffleCount）。
 * - v2：加入有限次数法术的剩余次数（state.uses）。v1 存档仍然可以读：缺 uses 就当作「全部满次数」，
 *   这与 v1 时代的行为一致，不会让老存档读出来就少几次。
 */

export interface WandStateSave {
  version: number;
  state: WandRuntimeState;
}

/** 数字字段的兜底：存档来自外部，任何字段都可能是 NaN / 字符串 / undefined */
function finiteNumber(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function nonNegativeInt(value: unknown, fallback: number): number {
  const number = finiteNumber(value, fallback);
  return number >= 0 ? Math.floor(number) : fallback;
}

/**
 * 序列化：只挑已知字段做深拷贝。
 * 不做 JSON.stringify 之外的花活，是为了让存档是可读、可 diff、可人工排查的纯数据。
 */
export function serializeWandState(state: WandRuntimeState): WandStateSave {
  const deck = state.deck;
  return {
    version: WAND_STATE_SAVE_VERSION,
    state: {
      mana: state.mana,
      deckCursor: state.deckCursor,
      nextCastAt: state.nextCastAt,
      rechargeUntil: state.rechargeUntil,
      castCount: state.castCount,
      // 使用次数是「这张卡还剩几次」，属于必须精确保存的部分：
      // 少存一档，读档后玩家会发现刚用掉的火球又满次数了（相当于白送资源）
      ...(state.uses && state.uses.length > 0
        ? { uses: state.uses.map((entry) => ({ ...entry })) }
        : {}),
      ...(deck
        ? {
            deck: {
              // 深拷贝：牌组是会被后续施法改写的可变数组，存档不能与运行时共享引用
              drawPile: deck.drawPile.slice(),
              drawIndex: deck.drawIndex,
              discard: deck.discard.slice(),
              slotCount: deck.slotCount,
              rngSeed: deck.rngSeed,
              shuffleCount: deck.shuffleCount,
            },
          }
        : {}),
    },
  };
}

/** 判断一个对象是不是本模块写的存档信封 */
export function isWandStateSave(value: unknown): value is WandStateSave {
  if (typeof value !== "object" || value === null) return false;
  const record = value as Record<string, unknown>;
  return typeof record.version === "number" && typeof record.state === "object" && record.state !== null;
}

/**
 * 从存档恢复法杖运行时状态。
 *
 * 三条硬要求：
 * 1. **已有牌组必须原样沿用**：读档不能顺手重洗一次，否则玩家退出再进来顺序变了；
 * 2. 牌组缺失或损坏（旧存档、槽位被改过、越界）时可以重建，但**沿用存档里的 rngSeed**；
 * 3. 任何字段坏了都不抛异常：这一段跑在「进入游戏」路径上，崩在这里等于存档损坏就没救了。
 *
 * 注意：Always Cast 配置在 WandDefinition 上（不在运行时状态里），读档时把同一份定义传进来即可。
 */
export function restoreWandState(
  save: unknown,
  params: { wand: WandDefinition; slotCount: number },
): WandRuntimeState {
  const { wand, slotCount } = params;

  // 兼容两种输入：带版本号的信封，以及早期直接存裸 WandRuntimeState 的写法
  const payload = isWandStateSave(save)
    ? (save.state as unknown as Record<string, unknown>)
    : (save as unknown as Record<string, unknown> | null) ?? {};

  const rawDeck = (payload.deck ?? undefined) as DeckState | undefined;
  // 类型守卫会把否定分支里的 rawDeck 收窄成 never，所以先留一份可能为 undefined 的引用
  const candidate: DeckState | undefined = rawDeck;
  if (!isDeckUsable(rawDeck, slotCount)) {
    // 牌组不可用：按「重新装备」重建，但种子必须沿用存档里的值，保证后续洗牌序列可复现
    const seed = typeof candidate?.rngSeed === "number" ? candidate.rngSeed : undefined;
    const rebuilt = createInitialDeck({
      wand,
      slotCount,
      ...(seed === undefined ? {} : { rngSeed: seed }),
    });
    const deck: WandDeckState = {
      ...rebuilt.deck,
      shuffleCount: nonNegativeInt(candidate?.shuffleCount, rebuilt.deck.shuffleCount),
    };
    return {
      mana: clampMana(finiteNumber(payload.mana, wand.manaMax), wand.manaMax),
      deckCursor: deck.drawPile[deck.drawIndex] ?? 0,
      nextCastAt: Math.max(0, finiteNumber(payload.nextCastAt, 0)),
      rechargeUntil: Math.max(0, finiteNumber(payload.rechargeUntil, 0)),
      castCount: nonNegativeInt(payload.castCount, 0),
      deck,
      ...withUses(payload.uses, slotCount),
    };
  }

  // 牌组可用：原样沿用。只修两件必然要一致的派生数据，避免读到「自相矛盾」的状态：
  // - drawIndex 越界（读坏的文件）→ 夹到合法区间；
  // - discard 必须等于「已经抽出去的那一段」，不一致就按牌组重算。
  const usable: DeckState = rawDeck as DeckState;
  const drawIndex = Math.min(Math.max(nonNegativeInt(usable.drawIndex, 0), 0), usable.drawPile.length - 1);
  const deck: WandDeckState = {
    drawPile: usable.drawPile.slice(),
    drawIndex,
    discard: usable.drawPile.slice(0, drawIndex),
    slotCount: usable.slotCount,
    rngSeed: usable.rngSeed >>> 0,
    shuffleCount: nonNegativeInt(usable.shuffleCount, 0),
  };

  return {
    mana: clampMana(finiteNumber(payload.mana, wand.manaMax), wand.manaMax),
    // 游标是从牌组派生出来的，不信任存档里的旧值
    deckCursor: deck.drawPile[deck.drawIndex] ?? 0,
    nextCastAt: Math.max(0, finiteNumber(payload.nextCastAt, 0)),
    rechargeUntil: Math.max(0, finiteNumber(payload.rechargeUntil, 0)),
    castCount: nonNegativeInt(payload.castCount, 0),
    deck,
    ...withUses(payload.uses, slotCount),
  };
}

/**
 * 恢复使用次数表。
 *
 * 读档路径上的一切都不可信，所以逐条校验：
 * - 槽位必须是 [0, slotCount) 的整数（法杖被改短了就把多出来的丢掉）；
 * - spellId 必须是非空字符串（槽位上换了法术时，解释器还会再比对一次，双保险）；
 * - remaining 必须是非负整数，坏值夹到 0 而不是让整根法杖变成「永远打不出去」。
 * 同一槽位出现多次时后写的为准（与「后来读到的存档更新」直觉一致）。
 */
function withUses(value: unknown, slotCount: number): { uses?: WandUsesEntry[] } {
  if (!Array.isArray(value)) return {};
  const byslot = new Map<number, WandUsesEntry>();
  for (const raw of value) {
    if (typeof raw !== "object" || raw === null) continue;
    const record = raw as Record<string, unknown>;
    const slot = record.slot;
    if (typeof slot !== "number" || !Number.isInteger(slot) || slot < 0 || slot >= slotCount) continue;
    const spellId = record.spellId;
    if (typeof spellId !== "string" || spellId.length === 0) continue;
    const remaining = finiteNumber(record.remaining, Number.NaN);
    if (!Number.isFinite(remaining)) continue;
    byslot.set(slot, { slot, spellId, remaining: Math.max(0, Math.floor(remaining)) });
  }
  if (byslot.size === 0) return {};
  const uses = [...byslot.values()].sort((left, right) => left.slot - right.slot);
  return { uses };
}

function clampMana(mana: number, manaMax: number): number {
  return Math.min(Math.max(mana, 0), manaMax);
}
