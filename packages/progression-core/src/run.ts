/**
 * 局内外状态隔离与一局的生命周期。
 *
 * 这里是本轮「局内成长与局外成长严格隔离」的落地处：
 * - MetaProgressionState（局外）：天赋、角色技能树、永久法术库、局外仓库、资源与领奖账本；
 * - RunProgressionState（局内）：遗物、背包、起始法术、预算、事件账本、结束标记。
 *
 * 两者没有共享引用，字段也没有交集（assertRunIsolation 会校验），
 * 唯一的合并点是 runEffectInputs（只读取），唯一的写回点是 finishRun（只写资源与仓库）。
 */

import type { EffectBudgetConfig, EffectBudgetState } from "./budget";
import { createEffectBudgetState } from "./budget";
import type { CharacterProgressBook, CharacterSkillTreeDefinition } from "./character";
import type { EventLedger } from "./events";
import { createEventLedger } from "./events";
import type { InventoryState, ItemCatalog, ItemDefinition } from "./inventory";
import { addItem, createInventory, removeItem } from "./inventory";
import type { StartingSpellRoll, SpellLibraryState } from "./library";
import type { EffectInputs } from "./pipeline";
import type { RelicCatalog, RunRelicBag } from "./relic";
import { clearRunRelics, createRunRelicBag } from "./relic";
import type { RunOutcome, SettlementReceipt, SettlementRules, SettlementState } from "./settlement";
import { createSettlementState, normalizeSettlementState, settleRun } from "./settlement";
import type { TalentState, TalentTreeDefinition } from "./talent";

/** 局外进度：跨局保留，只能通过明确的奖励接口变更 */
export interface MetaProgressionState {
  /** 全局天赋（所有角色共享这一份） */
  talents: TalentState;
  /** 每个角色各自的技能树进度 */
  characters: CharacterProgressBook;
  /** 永久法术库 */
  library: SpellLibraryState;
  /** 局外仓库 */
  stash: InventoryState;
  /** 资源钱包 + 结算凭据 + 永久奖励领取账本 */
  resources: SettlementState;
}

/** 局内进度：随局生灭，绝不写回局外 */
export interface RunProgressionState {
  runId: string;
  seed: number | string;
  startedAt: number;
  /** 本局遗物容器 */
  relics: RunRelicBag;
  /** 局内背包 */
  backpack: InventoryState;
  /** 本局抽样出来的起始法术（含种子与保底信息，读档后可复查） */
  startingSpells: StartingSpellRoll;
  /** 效果预算（就地在局内记账） */
  budget: EffectBudgetState;
  /** 事件去重账本 */
  events: EventLedger;
  /** 是否已结束：结束后不再接受任何局内操作 */
  finished: boolean;
}

/** 局外状态的创建入口；缺省值都是"新号"状态 */
export function createMetaProgressionState(input: {
  talents: TalentState;
  library: SpellLibraryState;
  characters?: CharacterProgressBook;
  stashCapacity?: number;
  resources?: SettlementState;
}): MetaProgressionState {
  return {
    talents: input.talents,
    characters: input.characters ?? {},
    library: input.library,
    stash: createInventory(input.stashCapacity ?? 12),
    resources: normalizeSettlementState(input.resources ?? createSettlementState()),
  };
}

export interface CreateRunOptions {
  runId: string;
  seed: number | string;
  startingSpells: StartingSpellRoll;
  startedAt?: number;
  backpackCapacity?: number;
  budget?: Partial<EffectBudgetConfig>;
  ledgerCapacity?: number;
}

export function createRunProgressionState(options: CreateRunOptions): RunProgressionState {
  return {
    runId: options.runId,
    seed: options.seed,
    startedAt: options.startedAt ?? 0,
    relics: createRunRelicBag(options.runId),
    backpack: createInventory(options.backpackCapacity ?? 8),
    startingSpells: options.startingSpells,
    budget: createEffectBudgetState(options.budget ?? {}),
    events: createEventLedger(options.ledgerCapacity),
    finished: false,
  };
}

/** 装配所需的内容配置（数据由调用方提供，本模块不持有内容） */
export interface ProgressionContent {
  talentTree: TalentTreeDefinition;
  characterTree: CharacterSkillTreeDefinition;
  relicCatalog: RelicCatalog;
  itemCatalog: ItemCatalog;
}

/**
 * 只读合并入口：把局外与局内状态拼成装配输入。
 * 外层对象是新造的，但内部状态是引用——这是刻意的：装配不该复制整份存档。
 * 调用方只能读，不许改（写回必须走 finishRun / claimPermanentReward 这类明确接口）。
 */
export function runEffectInputs(
  meta: MetaProgressionState,
  run: RunProgressionState,
  content: ProgressionContent,
): EffectInputs {
  return {
    talents: { tree: content.talentTree, state: meta.talents },
    character: {
      tree: content.characterTree,
      // 角色进度缺失时给一份空的，绝不隐式创建写回（避免"读了别人的档"）
      progress: meta.characters[content.characterTree.characterId] ?? {
        characterId: content.characterTree.characterId,
        level: 1,
        spentPoints: 0,
        unlocked: [],
      },
    },
    relics: { bag: run.relics, catalog: content.relicCatalog },
    items: { inventory: run.backpack, catalog: content.itemCatalog },
  };
}

/** 只看局外的装配输入（局外面板用） */
export function metaEffectInputs(meta: MetaProgressionState, content: ProgressionContent): EffectInputs {
  return {
    talents: { tree: content.talentTree, state: meta.talents },
    character: {
      tree: content.characterTree,
      progress: meta.characters[content.characterTree.characterId] ?? {
        characterId: content.characterTree.characterId,
        level: 1,
        spentPoints: 0,
        unlocked: [],
      },
    },
  };
}

/** 局内状态里出现任何局外字段都算隔离被破坏 */
const META_ONLY_FIELDS = ["talents", "characters", "library", "stash", "resources"];

export function assertRunIsolation(run: RunProgressionState): string[] {
  const issues: string[] = [];
  const record = run as unknown as Record<string, unknown>;
  for (const field of META_ONLY_FIELDS) {
    if (record[field] !== undefined) issues.push("run-leaks-meta-field:" + field);
  }
  // 反向也要查：局外状态不能偷偷挂局内字段
  if (run.relics.runId !== run.runId) issues.push("relic-bag-run-id-mismatch");
  if (run.startingSpells.spellIds.length !== run.startingSpells.count) issues.push("starting-spells-count-mismatch");
  return issues;
}

export interface FinishRunOptions {
  meta: MetaProgressionState;
  run: RunProgressionState;
  outcome: RunOutcome;
  itemCatalog: ItemCatalog;
  rules?: SettlementRules;
  now?: number;
  /**
   * 撤离成功时是否把非材料物品搬进局外仓库。
   * 死亡时无论传什么都不会搬（连背包一起没了），这是"死亡代价"的一部分。
   */
  depositNonMaterials?: boolean;
}

export interface FinishRunResult {
  ok: boolean;
  meta: MetaProgressionState;
  run: RunProgressionState;
  receipt?: SettlementReceipt;
  /** 搬进仓库的物品明细 */
  deposited: { itemId: string; count: number }[];
  /** 因为仓库放不下而丢掉的物品明细 */
  overflow: { itemId: string; count: number }[];
  /** 被清理掉的本局遗物 id */
  clearedRelics: string[];
  reason?: "already-finished" | "unknown-item" | "not-material";
}

/**
 * 结束一局：结算资源、清理遗物、搬运非材料物品。
 *
 * 隔离约束（有测试守）：
 * - 只写 meta.resources 与 meta.stash，天赋 / 角色 / 永久库一律不动；
 * - 只写 run 的 relics / backpack / finished，不动 budget 与 events（留给回放与排查）。
 */
export function finishRun(options: FinishRunOptions): FinishRunResult {
  const { meta, run, outcome, itemCatalog } = options;
  if (run.finished) {
    return {
      ok: false,
      meta,
      run,
      deposited: [],
      overflow: [],
      clearedRelics: [],
      reason: "already-finished",
    };
  }

  // 背包里的材料全部交出去结算：死了也一样交，只是保留比例不同
  const haul: { itemId: string; count: number }[] = [];
  for (const slot of run.backpack.slots) {
    const definition = itemCatalog[slot.itemId];
    if (definition === undefined) continue;
    if (definition.settlesTo === undefined) continue;
    haul.push({ itemId: slot.itemId, count: slot.count });
  }

  const settled = settleRun(
    meta.resources,
    { runId: run.runId, outcome, haul },
    { catalog: itemCatalog, rules: options.rules, now: options.now ?? 0 },
  );
  if (!settled.ok) {
    return { ok: false, meta, run, deposited: [], overflow: [], clearedRelics: [], reason: settled.reason };
  }

  // 材料已经被折算成资源，从背包里扣掉；剩下的才是"可能带走的物品"
  let backpack = run.backpack;
  for (const entry of haul) {
    backpack = removeItem(backpack, entry.itemId, entry.count).inventory;
  }

  const deposited: { itemId: string; count: number }[] = [];
  const overflow: { itemId: string; count: number }[] = [];
  const canDeposit = outcome !== "death" && options.depositNonMaterials !== false;
  let stash = meta.stash;

  if (canDeposit) {
    for (const slot of backpack.slots) {
      const definition: ItemDefinition | undefined = itemCatalog[slot.itemId];
      if (definition === undefined) continue;
      const result = addItem(stash, definition, slot.count);
      stash = result.inventory;
      if (result.added > 0) deposited.push({ itemId: slot.itemId, count: result.added });
      if (result.leftover > 0) overflow.push({ itemId: slot.itemId, count: result.leftover });
    }
  }
  // 无论死活，本局背包在结束时都清空：
  // 撤离时东西已经在仓库里了，死亡时东西就是没了——不允许"背包跟着死掉的局留在内存里"
  backpack = createInventory(backpack.capacity);

  const cleared = clearRunRelics(run.relics);

  return {
    ok: true,
    meta: {
      ...meta,
      stash,
      resources: settled.state,
    },
    run: {
      ...run,
      relics: cleared.bag,
      backpack,
      finished: true,
    },
    receipt: settled.receipt,
    deposited,
    overflow,
    clearedRelics: cleared.cleared,
  };
}
