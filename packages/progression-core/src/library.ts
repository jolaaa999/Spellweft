/**
 * 模块三：永久法术库。
 *
 * 必须严格区分三个概念（本轮任务书的硬要求）：
 * 1. 永久法术解锁（PermanentSpellUnlock）：账号级、跨局保留，写在这里；
 * 2. 本局起始法术抽样（RunStartingSpellRoll）：每局开始时随机抽几张开局用，写在这里；
 * 3. 法杖内部 Deck 抽取：属于 Spell Core 的施法语义，本包一行都不碰。
 *
 * 法术定义由调用方提供（泛型 T extends SpellLike），本包只依赖 id / kind（以及可选的 manaCost），
 * 绝不复制另一份 Spell Core。
 *
 * 本轮加强的是「可施放性保障」：
 * - 抽样阶段先按「能直接打出去」的条件保底挑够名额；
 * - 抽样结果过一次 validateStartingSpells，把「抽到了但打不出去」的情况变成显式问题而不是隐性 bug。
 */

import { createRngState, shuffle, type RngState } from "./rng";

/** 永久法术库状态（账号级，跨局保留） */
export interface SpellLibraryState {
  /** 已永久解锁的法术 id，按解锁顺序保存 */
  unlocked: string[];
  /** 研究点：解锁法术消耗的货币 */
  researchPoints: number;
}

/**
 * 调用方提供的法术定义最少需要这几个字段（结构化类型，不依赖 spell-core）。
 * manaCost 是可选字段：给了就参与「打不打得出去」的判定，不给就只按 kind 判断。
 */
export interface SpellLike {
  id: string;
  /** 法术大类；Spell Core 里是 projectile / modifier / multicast / trigger ... */
  kind: string;
  /** 法力消耗，可选。提供后会参与花费上限校验 */
  manaCost?: number;
}

/** 判断「能不能直接施放」：默认只看 kind 是否属于可直接施放的大类 */
export type CastablePredicate<T extends SpellLike> = (spell: T) => boolean;

/** 默认认为「可以直接施放」的法术大类：投射物 */
export const CASTABLE_SPELL_KINDS: readonly string[] = ["projectile"];

export const DEFAULT_CASTABLE_PREDICATE: CastablePredicate<SpellLike> = (spell) =>
  CASTABLE_SPELL_KINDS.includes(spell.kind);

/** 默认每局抽取的起始法术数量 */
export const DEFAULT_STARTING_SPELL_COUNT = 3;

/** 默认至少抽到几个能直接施放的法术 */
export const DEFAULT_REQUIRED_CASTABLE_COUNT = 1;

export interface StartingSpellRollOptions<T extends SpellLike> {
  library: SpellLibraryState;
  /** 调用方的法术目录；不在目录里的已解锁 id 会被跳过（应对内容删改） */
  catalog: Readonly<Record<string, T>>;
  /** 随机种子：同一种子 + 同一库存 = 同一结果 */
  seed: number | string;
  /** 抽取数量，默认 3 */
  count?: number;
  /**
   * 至少要抽出几个「能直接施放」的法术，默认 1。
   * 设成 0 表示放弃保障（不推荐：会让玩家开局一套按不出伤害的牌）。
   */
  requireCastableCount?: number;
  /** 覆盖「可直接施放」的大类集合，默认 ["projectile"] */
  castableKinds?: readonly string[];
  /** 打出去的法术法力消耗上限；只有法术带了 manaCost 才校验 */
  maxManaCost?: number;
  isDirectlyCastable?: CastablePredicate<T>;
}

/** 一次起始法术抽样的结果（纯数据，可存进存档与战斗日志） */
export interface StartingSpellRoll {
  seed: number | string;
  count: number;
  /** 抽到的法术 id，顺序即 UI 展示顺序 */
  spellIds: string[];
  /** 其中「能直接施放」的那部分（保底名额就在里面） */
  castableIds: string[];
  /** 保底塞进来的可直接施放法术，一定出现在 spellIds 里 */
  guaranteedCastableId: string;
}

export type StartingSpellRollFailure = "invalid-count" | "empty-library" | "no-castable-spell";

export type StartingSpellRollResult =
  | { ok: true; roll: StartingSpellRoll }
  | { ok: false; reason: StartingSpellRollFailure };

/** 抽样结果的问题清单（空数组表示合法） */
export type StartingSpellIssue =
  | "count-mismatch"
  | "duplicate"
  | "unknown-spell"
  | "missing-castable"
  | "cost-too-high";

export function createSpellLibrary(unlocked: string[] = [], researchPoints = 0): SpellLibraryState {
  return { unlocked: [...new Set(unlocked)], researchPoints: Math.max(0, Math.floor(researchPoints)) };
}

export function isSpellUnlocked(library: SpellLibraryState, spellId: string): boolean {
  return library.unlocked.includes(spellId);
}

export type SpellUnlockResult =
  | { ok: true; library: SpellLibraryState; spellId: string }
  | { ok: false; reason: "already-unlocked" | "not-enough-research"; library: SpellLibraryState; spellId: string };

/**
 * 永久解锁一个法术。
 * 幂等：重复解锁同一个法术直接返回 already-unlocked 且不改状态，
 * 这样「重复领取奖励」不会白扣研究点。
 */
export function unlockSpell(library: SpellLibraryState, spellId: string, cost = 0): SpellUnlockResult {
  if (isSpellUnlocked(library, spellId)) {
    return { ok: false, reason: "already-unlocked", library, spellId };
  }
  const price = Math.max(0, Math.floor(cost));
  if (library.researchPoints < price) {
    return { ok: false, reason: "not-enough-research", library, spellId };
  }
  return {
    ok: true,
    library: { unlocked: [...library.unlocked, spellId], researchPoints: library.researchPoints - price },
    spellId,
  };
}

/** 发放研究点（战斗结算、任务奖励都可以走这里） */
export function grantResearch(library: SpellLibraryState, amount: number): SpellLibraryState {
  return { ...library, researchPoints: Math.max(0, library.researchPoints + Math.floor(amount)) };
}

/** 解析出「本次抽样认为可以直接施放」的判定函数 */
function resolveCastablePredicate<T extends SpellLike>(
  options: StartingSpellRollOptions<T>,
): CastablePredicate<T> {
  if (options.isDirectlyCastable !== undefined) return options.isDirectlyCastable;
  const kinds = options.castableKinds ?? CASTABLE_SPELL_KINDS;
  return (spell: T) => kinds.includes(spell.kind);
}

/** 法力花费是否在允许范围内（没提供 manaCost 的法术视为不受限制） */
function passesCostLimit<T extends SpellLike>(spell: T, maxManaCost: number | undefined): boolean {
  if (maxManaCost === undefined) return true;
  if (spell.manaCost === undefined) return true;
  return spell.manaCost <= maxManaCost;
}

/**
 * 本局起始法术抽样。
 *
 * 规则：
 * - 数量默认 3，且不会超过「可用法术数」；
 * - 先按「能直接施放」挑够 requireCastableCount 个（默认 1）做保底，再随机补足其余名额；
 * - 全程只用一个种子驱动的随机流，同一种子必然得到同一套结果（含顺序）。
 *
 * 为什么保底要「先抽」而不是「事后修补」：
 * 事后替换会让被换掉的 id 也消耗随机数，两种实现的随机流对不上，
 * 后续加「再抽一次」功能时很难复现。
 */
export function rollStartingSpells<T extends SpellLike>(
  options: StartingSpellRollOptions<T>,
): StartingSpellRollResult {
  const count = options.count ?? DEFAULT_STARTING_SPELL_COUNT;
  if (!Number.isInteger(count) || count < 1) return { ok: false, reason: "invalid-count" };

  const isCastable = resolveCastablePredicate(options);
  const maxManaCost = options.maxManaCost;

  // 只保留「已永久解锁 + 调用方法术目录里存在」的 id，避免内容删改后抽出空法术
  const pool = options.library.unlocked.filter((id) => options.catalog[id] !== undefined);
  if (pool.length === 0) return { ok: false, reason: "empty-library" };

  const castablePool = pool.filter((id) => {
    const spell = options.catalog[id];
    return spell !== undefined && isCastable(spell) && passesCostLimit(spell, maxManaCost);
  });
  // 一个能直接施放的基础法术都没有时，宁可明确失败，也不要给玩家一套按不出东西的开局
  if (castablePool.length === 0) return { ok: false, reason: "no-castable-spell" };

  const rng: RngState = createRngState(options.seed);
  const wantedCastable = Math.max(0, Math.floor(options.requireCastableCount ?? DEFAULT_REQUIRED_CASTABLE_COUNT));
  // 保底名额不能超过总名额，也不能超过池子里真实存在的可施放数量
  const castableQuota = Math.min(Math.max(wantedCastable, 1), castablePool.length, count);

  const castableOrder = shuffle(rng, castablePool);
  const pickedCastables = castableOrder.slice(0, castableQuota);

  const picked: string[] = [...pickedCastables];
  const rest = shuffle(
    rng,
    pool.filter((id) => !pickedCastables.includes(id)),
  );
  for (const id of rest) {
    if (picked.length >= count) break;
    picked.push(id);
  }

  const spellIds = shuffle(rng, picked);
  const castableIds = spellIds.filter((id) => pickedCastables.includes(id));
  const guaranteedCastableId = pickedCastables[0] ?? "";

  return {
    ok: true,
    roll: {
      seed: options.seed,
      count: spellIds.length,
      spellIds,
      castableIds,
      guaranteedCastableId,
    },
  };
}

/**
 * 校验一份抽样结果是否合法可玩。
 *
 * 之所以要独立成一个函数：抽样结果会进存档，读档时（甚至被手改过时）
 * 必须能重新判定「这套起始法术到底能不能打」，而不是相信存档里的字段。
 */
export function validateStartingSpells<T extends SpellLike>(
  roll: StartingSpellRoll,
  options: StartingSpellRollOptions<T>,
): StartingSpellIssue[] {
  const issues: StartingSpellIssue[] = [];
  if (roll.count !== roll.spellIds.length) issues.push("count-mismatch");
  if (new Set(roll.spellIds).size !== roll.spellIds.length) issues.push("duplicate");

  const isCastable = resolveCastablePredicate(options);
  let castableInRoll = 0;
  for (const id of roll.spellIds) {
    const spell = options.catalog[id];
    if (spell === undefined || !options.library.unlocked.includes(id)) {
      issues.push("unknown-spell");
      continue;
    }
    if (!isCastable(spell)) continue;
    castableInRoll += 1;
    if (!passesCostLimit(spell, options.maxManaCost)) issues.push("cost-too-high");
  }

  const required = Math.max(0, Math.floor(options.requireCastableCount ?? DEFAULT_REQUIRED_CASTABLE_COUNT));
  if (castableInRoll < required) issues.push("missing-castable");
  return issues;
}
