import type {
  CastBudget,
  CastBudgetExhausted,
  CastBudgetReport,
  CastPlan,
  CastFormation,
  ElementId,
  ProjectileSpellDefinition,
  ProjectileWeave,
  CastTrace,
  ManaBillEntry,
  PlannedProjectile,
  PlannedTriggerPayload,
  SpellCatalog,
  SpellDefinition,
  SpellOrigin,
  TraceEntry,
  TriggerCondition,
  TriggerSpellDefinition,
  WandBuild,
  WandDeckState,
  WandDefinition,
  WandRuntimeState,
  WandUsesEntry,
} from "./types";
import { arrangeFormation, mergeWeave } from "./weave";
import { buildNextCycleDeck, normalizeDeck, type DeckState } from "./deck";
import { createSeededRng, type CastRng } from "./rng";

/** 施法被拒绝的原因，UI 可据此显示提示 */
export type CastBlockedReason = "cooldown" | "recharging" | "empty-wand" | "no-mana";

/**
 * 默认执行预算。
 * 取值的理由：64 次读取足够容纳「双层触发 + 多重施法」这类正常构筑，
 * 但又远小于会让单帧计算失控的量级；32 发投射物与战斗侧的实体上限对齐。
 */
export const DEFAULT_CAST_BUDGET: CastBudget = {
  maxSpellReads: 64,
  maxNestingDepth: 4,
  maxProjectiles: 32,
  maxTriggerChains: 8,
};

/**
 * Always Cast 卡数量上限。
 *
 * 依据：原版「Always Cast」perk（data/scripts/perks/perk_gamble_spawn.lua 的 ALWAYS_CAST 分支）
 * 在法杖已有 always cast 达到 4 张时直接拒绝再添加，并打印 log_always_cast_failed。
 * 所以原版一根法杖最多 4 张 always cast 卡，我们沿用同一上限。
 * 解释器本身不做截断（多给的卡仍然会执行）：上限属于构筑校验，
 * 预览会给出警告，避免「说好 4 张却悄悄只执行 4 张」这种黑箱。
 */
export const MAX_ALWAYS_CAST_SLOTS = 4;

/**
 * 原版固定 60 帧/秒（wiki Spells：「one second = 60 frames」，脚注同样写 60fps）。
 * 定时触发的 frame 数、施法延迟的 frame 数都按这个换算成秒。
 * 之所以放在解释器里而不是让数据侧自己换算：读档、预览、战斗必须用同一个换算，
 * 各写一遍迟早会出现「预览 0.17s、实战 0.18s」这种对不上的问题。
 */
export const NOITA_FRAMES_PER_SECOND = 60;

export interface CastEvaluation {
  ok: boolean;
  reason?: CastBlockedReason;
  plan: CastPlan;
  trace: CastTrace;
  /** 施法后的新状态（不修改传入的 state，便于测试与回放） */
  state: WandRuntimeState;
}

export interface EvaluateCastParams {
  build: WandBuild;
  wand: WandDefinition;
  catalog: SpellCatalog;
  state: WandRuntimeState;
  /** 统一的游戏模拟时间（秒） */
  time: number;
  /** 省略时使用 DEFAULT_CAST_BUDGET */
  budget?: CastBudget;
  /**
   * 注入的确定性随机源，只用在一处：洗牌法杖装填时重排抽取顺序。
   * 省略时由 state.deck.rngSeed 派生（mulberry32），并把推进后的状态写回返回值，
   * 于是「不注入也一样可复现」。战斗侧想做到每局不同，就把 RunState.rng 从这里注入。
   */
  rng?: CastRng;
}

/**
 * 单个上下文（一次顺序执行流）的修正器状态。
 * 「上下文」这个概念是嵌套触发的基础：每个上下文从零开始的修正器状态，
 * 因此外层修正器不会漏进载荷，载荷里的修正器也不会污染外层（见 SPELL_SEMANTICS.md 第 5 节）。
 */
interface ModifierContext {
  weave?: ProjectileWeave;
  lifetimeMultiplier: number;
  elementOverride?: ElementId;
  speedMultiplier: number;
  damageMultiplier: number;
  radiusMultiplier: number;
  homing: boolean;
  /** 已生效的修正器及其槽位与来源，用于「浪费」判定 */
  applied: { spellId: string; slotIndex: number; origin: SpellOrigin }[];
}

/** 一次施法里跨上下文共享的状态：预算计数、轨迹、法力总账 */
interface SharedPlanState {
  budget: CastBudget;
  reads: number;
  projectiles: number;
  maxDepth: number;
  /** 第一个触顶原因（写进 CastPlan.budget.exhausted） */
  exhausted: CastBudgetExhausted;
  /** 硬上限（读取数 / 投射物数）触顶后必须立刻停止整个施法 */
  hardStop: boolean;
  step: number;
  entries: TraceEntry[];
  /** 整棵计划树的法力总和 */
  mana: number;
  /** 逐项法力账单（与 mana 同源，一一对应） */
  manaBill: ManaBillEntry[];
  /** 本次施法实际读取的 Always Cast 法术 id（按读取顺序） */
  alwaysCastRead: string[];
  /**
   * 每张有限次数卡的剩余次数（键是槽位下标）。
   * 从状态里拷一份进来、在施法过程中就地扣减，最后整份写回新状态，
   * 这样「同一张卡在一次施法里被读两次」（父上下文 + 载荷）也只会扣两次，不会互相覆盖。
   */
  uses: Map<number, WandUsesEntry>;
  /** 因为使用次数耗尽被跳过的卡（写进 CastPlan.depletedSpells，UI 要显示「这张用完了」） */
  depleted: { slotIndex: number; spellId: string }[];
}

/**
 * 读取游标：牌组抽取顺序 + 下一个位置。
 *
 * 载荷是「占牌位的」——子上下文直接从这个游标继续往后读，
 * 因此父上下文不需要额外做「载荷占用了几个槽位」的加减法，
 * 少一处手写偏移就少一类 off-by-one 缺陷。
 */
interface ReadCursor {
  pile: number[];
  index: number;
}

interface ContextResult {
  projectiles: PlannedProjectile[];
  /** 本上下文推进的牌组位置数量（含空槽、含载荷占用的牌位） */
  consumed: number;
  castDelay: number;
  recharge: number;
  /** 本上下文内被浪费的修正器 */
  wasted: { spellId: string; slotIndex: number; origin: SpellOrigin }[];
}

function createContext(): ModifierContext {
  return { lifetimeMultiplier: 1, speedMultiplier: 1, damageMultiplier: 1, radiusMultiplier: 1, homing: false, applied: [] };
}

/** 普通弹与触发载体共享修正顺序。只对合成后的数值限幅，保持读牌顺序无关。 */
function planShot(spell: ProjectileSpellDefinition | TriggerSpellDefinition, context: ModifierContext): PlannedProjectile {
  const weave = mergeWeave(spell.weave, context.weave);
  const timing = (weave?.motion && spell.timingByMotion?.[weave.motion]) ?? spell;
  return {
    spellId: spell.id,
    element: context.elementOverride ?? spell.element,
    damage: spell.damage * Math.min(4, context.damageMultiplier),
    speed: timing.speed * Math.min(4, context.speedMultiplier),
    radius: spell.radius * Math.min(3, context.radiusMultiplier),
    lifetime: timing.lifetime * Math.min(2.5, context.lifetimeMultiplier),
    appliedModifiers: context.applied.map((modifier) => modifier.spellId),
    homing: context.homing,
    explosion: spell.explosion ? { ...spell.explosion } : null,
    ...(weave ? { weave } : {}),
  };
}

function emptyPlan(wandId: string, budget: CastBudgetReport): CastPlan {
  return {
    wandId,
    projectiles: [],
    manaCost: 0,
    manaBill: [],
    castDelay: 0,
    budget,
    endsCycle: false,
    drawOrder: [],
    shuffleApplied: false,
    alwaysCastSpells: [],
    depletedSpells: [],
  };
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * 一张触发弹的触发条件集合（原版三种触发时机，见 wiki Trigger / Timer / Expiration Trigger）。
 *
 * - on-hit：命中地形或实体时释放；
 * - on-timer：「with Timer」变体。wiki Timer 原文：到点释放，**但期间命中会先当作普通 Trigger 释放**，
 *   所以这里同时给 hit 与 timer 两个条件，运行时按「先到者生效」处理；
 *   时长取 min(定时帧数 / 60, 存活时间)——wiki 原文：「If longer, it fires when the projectile lifetime ends」；
 * - on-death：原版界面叫 Death Trigger、wiki 叫 Expiration Trigger，投射物消亡（存活耗尽或被打掉）时释放。
 */
function triggerConditions(spell: TriggerSpellDefinition, lifetime: number): TriggerCondition[] {
  switch (spell.hook) {
    case "on-hit":
      return [{ kind: "hit" }];
    case "on-timer": {
      const frames = Math.max(0, spell.timerFrames ?? 0);
      const seconds = frames / NOITA_FRAMES_PER_SECOND;
      return [
        { kind: "hit" },
        { kind: "timer", atSeconds: Math.min(round2(seconds), lifetime) },
      ];
    }
    case "on-death":
      return [{ kind: "expire", atSeconds: lifetime }];
    default:
      return [{ kind: "hit" }];
  }
}

/**
 * 把状态里的使用次数整理成「槽位 → 剩余次数」。
 *
 * 三条过滤规则都是为了读档/改构筑后的确定性：
 * 1. 槽位越界 → 丢弃（法杖被改短了）；
 * 2. 槽位上的法术与记录不一致 → 丢弃并重新按定义初始化（否则新卡会带着旧卡的剩余次数）；
 * 3. 负数/非整数 → 夹到合法的非负整数（存档被手工改坏时不至于让整根法杖卡死）。
 */
function normalizeUses(
  uses: WandUsesEntry[] | undefined,
  slots: (string | null)[],
): Map<number, WandUsesEntry> {
  const map = new Map<number, WandUsesEntry>();
  for (const entry of uses ?? []) {
    if (!entry || typeof entry !== "object") continue;
    if (!Number.isInteger(entry.slot) || entry.slot < 0 || entry.slot >= slots.length) continue;
    if (slots[entry.slot] !== entry.spellId) continue;
    if (typeof entry.remaining !== "number" || !Number.isFinite(entry.remaining)) continue;
    map.set(entry.slot, {
      slot: entry.slot,
      spellId: entry.spellId,
      remaining: Math.max(0, Math.floor(entry.remaining)),
    });
  }
  return map;
}

/** 记录一次预算触顶：只写第一个原因到报告里，但每次触顶都保留轨迹条目 */
function recordBudget(
  shared: SharedPlanState,
  depth: number,
  slotIndex: number,
  reason: Exclude<CastBudgetExhausted, null>,
  detail: string,
  hardStop: boolean,
): void {
  if (shared.exhausted === null) shared.exhausted = reason;
  if (hardStop) shared.hardStop = true;
  shared.entries.push({
    step: shared.step++,
    depth,
    slotIndex,
    spellId: "",
    action: "budget-exhausted",
    detail: detail,
  });
}

function pushWasted(
  shared: SharedPlanState,
  depth: number,
  modifier: { spellId: string; slotIndex: number; origin: SpellOrigin },
): void {
  shared.entries.push({
    step: shared.step++,
    depth,
    slotIndex: modifier.slotIndex,
    spellId: modifier.spellId,
    action: "wasted-modifier",
    detail: "其后没有可作用的投射物",
    origin: modifier.origin,
  });
}

/** Always Cast 卡的「槽位」：没有物理槽位，用 -(序号+1) 表示，便于 UI 与测试区分 */
function alwaysCastSlotIndex(index: number): number {
  return -(index + 1);
}

/**
 * 展开一个施法上下文。
 *
 * 读取顺序固定为：先 Always Cast 序列（不消耗抽取额度），再按牌组抽取顺序读牌，
 * 直到抽取额度用尽、读到牌尾或预算触顶。
 *
 * 递归只发生在「读到触发弹」这一处，且深度与读取数都受预算约束，
 * 因此不存在无界递归路径。
 */
function planContext(params: {
  slots: (string | null)[];
  catalog: SpellCatalog;
  shared: SharedPlanState;
  cursor: ReadCursor;
  draws: number;
  depth: number;
  chain: number;
  /** Always Cast 序列：只在外层上下文读取，载荷里传空数组（否则会层层叠加） */
  alwaysCast: (string | null)[];
}): ContextResult {
  const { slots, catalog, shared, cursor, depth, alwaysCast } = params;
  const startIndex = cursor.index;
  const context = createContext();
  const projectiles: PlannedProjectile[] = [];
  let castDelay = 0;
  let recharge = 0;
  let drawsLeft = Math.max(1, params.draws);
  let formation: CastFormation | undefined;
  let formationStart = 0;

  const pushProjectile = (planned: PlannedProjectile, slotIndex: number): boolean => {
    if (shared.projectiles >= shared.budget.maxProjectiles) {
      recordBudget(
        shared,
        depth,
        slotIndex,
        "projectiles",
        "投射物数量达到上限 " + String(shared.budget.maxProjectiles),
        true,
      );
      return false;
    }
    shared.projectiles += 1;
    projectiles.push(planned);
    return true;
  };

  /** 这张卡当前还剩几次；null = 无限（没有 maxUses，或本身就是 Always Cast） */
  const remainingOf = (slotIndex: number, spell: SpellDefinition): number | null => {
    if (spell.maxUses === undefined) return null;
    const existing = shared.uses.get(slotIndex);
    if (existing && existing.spellId === spell.id) return existing.remaining;
    // 第一次见到这张卡：按定义满次数（不立刻写回，真正扣减时才落记录）
    return Math.max(0, Math.floor(spell.maxUses));
  };

  /** 成功执行一张有限次数卡后扣一次。Always Cast 不扣：原版作为 Always Cast 时无限。 */
  const spendUse = (slotIndex: number, spell: SpellDefinition, origin: SpellOrigin): void => {
    if (origin === "always-cast") return;
    const remaining = remainingOf(slotIndex, spell);
    if (remaining === null) return;
    shared.uses.set(slotIndex, {
      slot: slotIndex,
      spellId: spell.id,
      remaining: Math.max(0, remaining - 1),
    });
  };

  /**
   * 这张卡是不是已经耗尽。
   * 原版规则（wiki Expert Guide: Draw）：「If the spell is out of charges ... instead of going into
   * the Hand it goes straight into the Discard and the spell after it gets drawn instead」，
   * 也就是跳过、弃置，并且**不占抽取额度**。
   */
  const isDepleted = (slotIndex: number, spellId: string): boolean => {
    const spell = catalog[spellId];
    if (!spell) return false;
    const remaining = remainingOf(slotIndex, spell);
    return remaining !== null && remaining <= 0;
  };

  /**
   * 读取并执行一张法术。
   * consumeDraw=false 用于 Always Cast：它不在牌组里，不占「本次施法还能抽几个」的额度。
   */
  const readOne = (
    rawSpellId: string | null,
    slotIndex: number,
    origin: SpellOrigin,
    consumeDraw: boolean,
  ): void => {
    // 空槽：不消耗抽取额度、不计费，但读取位置已经推进（见语义文档第 2 节）
    if (!rawSpellId) return;

    if (shared.reads >= shared.budget.maxSpellReads) {
      recordBudget(
        shared,
        depth,
        slotIndex,
        "reads",
        "法术读取达到上限 " + String(shared.budget.maxSpellReads),
        true,
      );
      return;
    }

    const spell: SpellDefinition | undefined = catalog[rawSpellId];
    shared.reads += 1;

    if (!spell) {
      shared.entries.push({
        step: shared.step++,
        depth,
        slotIndex,
        spellId: rawSpellId,
        action: "skipped",
        detail: "法术目录中不存在该法术",
        origin,
      });
      if (consumeDraw) drawsLeft -= 1;
      return;
    }

    // Always Cast 的收费规则：原版是「不超过 0 法力」，也就是正费用一律免除，
    // 只有 Add Mana / Blood Magic 这类「本身就是改法力」的卡才照常生效
    // （wiki Wands#Always Casts：don't cost more than 0 mana ergo they're free
    // unless it's something like Add Mana or Blood Magic）。
    // 等价写法就是取 min(0, cost)：正数变 0，负数保留。
    const listManaCost = spell.manaCost;
    const chargedMana = origin === "always-cast" ? Math.min(0, listManaCost) : listManaCost;
    shared.mana += chargedMana;
    // 逐项记账：账单必须来自真实扣费点，UI 与预览都从这里读，不允许自己再算一遍
    shared.manaBill.push({
      slotIndex,
      spellId: spell.id,
      manaCost: chargedMana,
      depth,
      origin,
      ...(chargedMana === listManaCost ? {} : { waivedMana: listManaCost - chargedMana }),
    });
    castDelay += spell.castDelayDelta;
    recharge += spell.rechargeDelta;
    if (origin === "always-cast") shared.alwaysCastRead.push(spell.id);
    // 真正执行了才扣次数：耗尽的卡在抽牌循环里就被拦住了，不会走到这里
    spendUse(slotIndex, spell, origin);

    switch (spell.kind) {
      case "modifier": {
        if (spell.speedMultiplier !== undefined) context.speedMultiplier *= spell.speedMultiplier;
        if (spell.damageMultiplier !== undefined) context.damageMultiplier *= spell.damageMultiplier;
        if (spell.radiusMultiplier !== undefined) context.radiusMultiplier *= spell.radiusMultiplier;
        if (spell.homing) context.homing = true;
        if (spell.lifetimeMultiplier !== undefined) context.lifetimeMultiplier *= spell.lifetimeMultiplier;
        if (spell.elementOverride) context.elementOverride = spell.elementOverride;
        if (spell.weave) context.weave = mergeWeave(context.weave, spell.weave);
        context.applied.push({ spellId: spell.id, slotIndex, origin });
        shared.entries.push({ step: shared.step++, depth, slotIndex, spellId: spell.id, action: "read-modifier", origin });
        break;
      }
      case "multicast": {
        // 多重施法只增加「当前上下文」的抽取额度，不影响父/子上下文
        drawsLeft += spell.drawCount;
        if (spell.formation) {
          if (formation) arrangeFormation(projectiles, formationStart, formation);
          formation = spell.formation;
          formationStart = projectiles.length;
        }
        shared.entries.push({
          step: shared.step++,
          depth,
          slotIndex,
          spellId: spell.id,
          action: "multicast",
          detail: "抽取数 +" + String(spell.drawCount),
          origin,
        });
        break;
      }
      case "projectile": {
        pushProjectile(planShot(spell, context), slotIndex);
        shared.entries.push({ step: shared.step++, depth, slotIndex, spellId: spell.id, action: "spawn-projectile", origin });
        if (consumeDraw) drawsLeft -= 1;
        break;
      }
      case "trigger": {
        shared.entries.push({
          step: shared.step++,
          depth,
          slotIndex,
          spellId: spell.id,
          action: "read-trigger",
          detail: "载荷抽取 " + String(spell.payloadDraws) + " 个法术",
          origin,
        });

        const carrier = planShot(spell, context);
        const payloadDepth = depth + 1;
        const payloadChain = params.chain + 1;
        let payload: PlannedTriggerPayload | null = null;

        if (origin === "always-cast") {
          // 原版：作为 Always Cast 的触发/定时法术**永远不会触发**它的触发功能
          // （wiki Wands#Always Casts）。所以这里既不展开载荷、也不占牌位。
          shared.entries.push({
            step: shared.step++,
            depth,
            slotIndex,
            spellId: spell.id,
            action: "trigger-disabled",
            detail: "Always Cast 的触发弹不展开载荷",
            origin,
          });
        } else if (payloadDepth >= shared.budget.maxNestingDepth) {
          // 层级触顶只丢弃载荷，不终止整次施法：触发弹本身仍会打出去
          recordBudget(
            shared,
            depth,
            slotIndex,
            "depth",
            "嵌套深度达到上限 " + String(shared.budget.maxNestingDepth) + "，载荷被丢弃",
            false,
          );
        } else if (payloadChain > shared.budget.maxTriggerChains) {
          recordBudget(
            shared,
            depth,
            slotIndex,
            "chains",
            "连锁触发达到上限 " + String(shared.budget.maxTriggerChains) + "，载荷被丢弃",
            false,
          );
        } else {
          const manaBefore = shared.mana;
          // 载荷从当前牌组位置继续往后读（占牌位），所以直接把同一个游标交给子上下文
          const child = planContext({
            slots,
            catalog,
            shared,
            cursor,
            draws: spell.payloadDraws,
            depth: payloadDepth,
            chain: payloadChain,
            alwaysCast: [],
          });
          shared.maxDepth = Math.max(shared.maxDepth, payloadDepth);
          payload = {
            hook: spell.hook,
            conditions: triggerConditions(spell, carrier.lifetime),
            projectiles: child.projectiles,
            manaCost: round2(shared.mana - manaBefore),
            depth: payloadDepth,
            chain: payloadChain,
          };
          shared.entries.push({
            step: shared.step++,
            depth,
            slotIndex,
            spellId: spell.id,
            action: "trigger-payload",
            detail: "载荷就绪：" + String(child.projectiles.length) + " 个投射物",
            origin,
          });
          // 载荷里的充能修正是**不隔离**的：wiki Spells 原文「All spells on a wand which modify
          // Recharge time contribute to the final value at the end of the spell casting cycle,
          // including those inside Triggers」。而施法延迟相反，载荷里的延迟一律不算（下文不改 castDelay）。
          recharge += child.recharge;
          // 载荷里的修正器同样要判浪费
          for (const modifier of child.wasted) pushWasted(shared, payloadDepth, modifier);
        }

        if (payload) carrier.onHit = payload;
        pushProjectile(carrier, slotIndex);
        if (consumeDraw) drawsLeft -= 1;
        break;
      }
      default: {
        // material / utility：P0 未实现，写进轨迹而不是静默忽略，也不让它变成免费额度
        shared.entries.push({
          step: shared.step++,
          depth,
          slotIndex,
          spellId: spell.id,
          action: "unsupported",
          detail: "该法术类型尚未实现",
          origin,
        });
        if (consumeDraw) drawsLeft -= 1;
        break;
      }
    }
  };

  // ---- 1) Always Cast 预读：每次施法都先读一遍，不占抽取额度 ----
  for (let index = 0; index < alwaysCast.length && !shared.hardStop; index += 1) {
    readOne(alwaysCast[index] ?? null, alwaysCastSlotIndex(index), "always-cast", false);
  }

  // ---- 2) 牌组抽取 ----
  while (cursor.index < cursor.pile.length && drawsLeft > 0 && !shared.hardStop) {
    const slotIndex = cursor.pile[cursor.index] as number;
    const rawSpellId = slots[slotIndex] ?? null;

    // 读取预算在推进游标之前检查：触顶时这张牌必须留在牌组里，
    // 否则「预算耗尽」会顺手把一张没执行过的牌丢进弃牌堆。
    if (rawSpellId !== null && shared.reads >= shared.budget.maxSpellReads) {
      recordBudget(
        shared,
        depth,
        slotIndex,
        "reads",
        "法术读取达到上限 " + String(shared.budget.maxSpellReads),
        true,
      );
      break;
    }

    cursor.index += 1;

    // 使用次数耗尽：这张卡直接进弃牌堆，不执行、不计费。
    // 常规情况下它**不占抽取额度**，后面的牌继续抽（wiki Expert Guide: Draw / Spells#Uses）。
    // 仍然算一次「读取」，避免构筑里塞一堆废卡时无限膨胀计算量。
    if (rawSpellId !== null && isDepleted(slotIndex, rawSpellId)) {
      shared.reads += 1;
      shared.depleted.push({ slotIndex, spellId: rawSpellId });
      // 原版末牌例外（wiki Expert Guide: Draw）：
      // 「This happens so long as the failed spell isn't the very last spell in the Deck,
      //   in which case it eats 1 Draw but still gets discarded.」
      // 也就是没有「下一张」可抽时，这张失败的卡仍然吃掉 1 次抽取。
      // 判定标准取「它之后还有没有法术」（空槽不算法术）：原版说的是 last *spell*，
      // 不是最后一个槽位；我们这里同样按法术判定，避免尾部空槽把例外判成常规。
      const tail = cursor.pile.slice(cursor.index);
      const isLastSpell = !tail.some((slot) => slots[slot] !== null);
      if (isLastSpell) drawsLeft -= 1;
      shared.entries.push({
        step: shared.step++,
        depth,
        slotIndex,
        spellId: rawSpellId,
        action: "depleted",
        detail: isLastSpell
          ? "使用次数耗尽，弃置（末牌例外：仍占 1 次抽取）"
          : "使用次数耗尽，弃置并继续抽下一张",
        origin: "deck",
      });
      continue;
    }

    readOne(rawSpellId, slotIndex, "deck", true);
  }

  if (formation) arrangeFormation(projectiles, formationStart, formation);

  // 修正只在本层累积。最后一发之后读到的修正均无目标，部分完成的多重载荷也要给出提示。
  const appliedCount = projectiles.at(-1)?.appliedModifiers.length ?? 0;
  const wasted = context.applied.slice(appliedCount).map((modifier) => ({ ...modifier }));

  return { projectiles, consumed: cursor.index - startIndex, castDelay, recharge, wasted };
}

/**
 * 法杖解释器：把「法杖配置 + 运行时状态 + 时间」解释成一份 CastPlan。
 *
 * 规则见 SPELL_SEMANTICS.md 与 WAND_SEMANTICS.md，要点：
 * 1. 每次施法先读 Always Cast 序列（不占抽取额度），再按牌组抽取顺序读牌。
 * 2. 牌组抽取顺序：不洗牌法杖 = 槽位顺序；洗牌法杖每轮装填时用确定性 RNG 重排。
 * 3. 空槽跳过且不消耗抽取次数，但推进读取位置。
 * 4. 修正器只作用于「同一上下文里它之后读取」的投射物。
 * 5. 多重施法增加当前上下文的抽取数；触发弹展开自己的子上下文（隔离的修正器状态）。
 * 6. 法力不足时整次施法原子失败（不产生半截攻击、不推游标、不扣法力）。
 * 7. 读到牌尾 → 施法后进入充能、弃牌回牌组（洗牌法杖此时重排）。
 */
export function evaluateCast(params: EvaluateCastParams): CastEvaluation {
  const { build, wand, catalog, state, time } = params;
  const budget = params.budget ?? DEFAULT_CAST_BUDGET;

  const blocked = (reason: CastBlockedReason, report?: CastBudgetReport): CastEvaluation => ({
    ok: false,
    reason,
    plan: emptyPlan(
      wand.id,
      report ?? { reads: 0, projectiles: 0, maxDepth: 0, exhausted: null },
    ),
    trace: { entries: [], totalMana: 0 },
    state: { ...state },
  });

  if (time < state.rechargeUntil) return blocked("recharging");
  if (time < state.nextCastAt) return blocked("cooldown");

  const slots = build.slots;
  if (slots.length === 0 || slots.every((slot) => slot === null)) return blocked("empty-wand");

  // 牌组：缺省 / 槽位数变化 / 游标被手工改写时都在这里重整成可读状态。
  // 洗牌法杖的「首次装备洗牌」也发生在这里（牌组第一次生成 = 切换到该法杖）。
  const normalized = normalizeDeck({
    wand,
    slotCount: slots.length,
    deck: state.deck,
    deckCursor: state.deckCursor,
    ...(params.rng ? { rng: params.rng } : {}),
  });
  const deck: DeckState = normalized.deck;

  // 随机源：外部注入优先；否则用牌组里持久化的种子派生，推进后的状态写回返回值
  const seededRng = params.rng ? null : createSeededRng(deck.rngSeed);
  const rng: CastRng = params.rng ?? (seededRng as CastRng);

  const cursor: ReadCursor = { pile: deck.drawPile, index: deck.drawIndex };
  const alwaysCast = wand.alwaysCast ?? [];

  const shared: SharedPlanState = {
    budget,
    reads: 0,
    projectiles: 0,
    maxDepth: 0,
    exhausted: null,
    hardStop: false,
    step: 0,
    entries: [],
    mana: 0,
    manaBill: [],
    alwaysCastRead: [],
    uses: normalizeUses(state.uses, slots),
    depleted: [],
  };

  const outcome = planContext({
    slots,
    catalog,
    shared,
    cursor,
    draws: wand.spellsPerCast,
    depth: 0,
    chain: 0,
    alwaysCast,
  });

  const report: CastBudgetReport = {
    reads: shared.reads,
    projectiles: shared.projectiles,
    maxDepth: shared.maxDepth,
    exhausted: shared.exhausted,
  };

  // 外层上下文的浪费修正器（载荷的已在递归中记录）
  for (const modifier of outcome.wasted) pushWasted(shared, 0, modifier);

  // 法力不够：整次施法原子失败
  if (shared.mana > state.mana) {
    shared.entries.push({
      step: shared.step++,
      depth: 0,
      slotIndex: cursor.pile[deck.drawIndex] ?? 0,
      spellId: "",
      action: "mana-blocked",
      detail: "需要 " + String(shared.mana) + " 点法力，当前只有 " + String(Math.floor(state.mana)),
    });
    return {
      ok: false,
      reason: "no-mana",
      plan: emptyPlan(wand.id, report),
      trace: { entries: shared.entries, totalMana: shared.mana },
      state: { ...state },
    };
  }

  // 读到牌尾（或牌组里剩下的位置全是空槽）→ 施法后装填。
  // 「剩余位置全空槽」也算牌尾：原版是牌抽完立刻装填，不会再多打一发空包。
  const remaining = cursor.index >= cursor.pile.length;
  const wrapped = remaining || cursor.pile.slice(cursor.index).every((slot) => slots[slot] === null);

  // 装填：弃牌回牌组；洗牌法杖在这一步用确定性 RNG 重排抽取顺序
  const drawnNow = cursor.pile.slice(deck.drawIndex, cursor.index);
  const nextCycle = wrapped ? buildNextCycleDeck({ wand, slotCount: slots.length, deck, rng }) : null;
  const nextDeck: WandDeckState = nextCycle
    ? nextCycle.deck
    : {
        ...deck,
        drawPile: cursor.pile,
        drawIndex: cursor.index,
        discard: deck.discard.concat(drawnNow),
      };

  // 原版把 fire_rate_wait 钳在下限 0（spitter 的 math.max(x - 1, 0) 就是例子），
  // 我们这里同样钳一次，避免「减延迟」类法术把施法间隔压成负数
  const totalCastDelay = Math.max(0, wand.castDelay + outcome.castDelay);
  const totalRecharge = Math.max(0, wand.rechargeTime + outcome.recharge);
  // 游标写回「下一次要读的槽位下标」：装填后就是新一轮牌组的第 0 位。
  // 洗牌法杖的新牌组第 0 位不一定是槽位 0，这里必须从牌组里取，否则
  // 下一次施法会以为「游标被外部改写」，把洗好的顺序按下标重新定位回去。
  const nextPile = nextCycle ? nextCycle.deck.drawPile : cursor.pile;
  const nextIndex = nextCycle ? 0 : cursor.index;
  const nextState: WandRuntimeState = {
    // 负费用卡（Add Mana 之类）会让本次施法净收益，原版法力不会超过上限，这里同样钳一次
    mana: Math.min(wand.manaMax, state.mana - shared.mana),
    deckCursor: nextPile[nextIndex] ?? 0,
    nextCastAt: time + totalCastDelay,
    rechargeUntil: wrapped ? time + totalRecharge : state.rechargeUntil,
    castCount: state.castCount + 1,
    deck: { ...nextDeck, rngSeed: seededRng ? seededRng.state : deck.rngSeed },
    // 使用次数按槽位排序后写回，保证序列化结果稳定（同一局同一构筑永远同一份字节）
    uses: [...shared.uses.values()].sort((left, right) => left.slot - right.slot),
  };

  return {
    ok: true,
    plan: {
      wandId: wand.id,
      projectiles: outcome.projectiles,
      manaCost: shared.mana,
      manaBill: shared.manaBill,
      castDelay: totalCastDelay,
      budget: report,
      endsCycle: wrapped,
      drawOrder: cursor.pile.slice(),
      shuffleApplied: nextCycle?.shuffled ?? false,
      alwaysCastSpells: shared.alwaysCastRead.slice(),
      depletedSpells: shared.depleted.slice(),
    },
    trace: { entries: shared.entries, totalMana: shared.mana },
    state: nextState,
  };
}
