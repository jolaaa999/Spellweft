import { evaluateCast, MAX_ALWAYS_CAST_SLOTS } from "./evaluator";
import { createWandState } from "./wand";
import type {
  CastBudgetReport,
  ManaBillEntry,
  PlannedProjectile,
  ProjectileWeave,
  SpellCatalog,
  TraceEntry,
  TriggerCondition,
  TriggerHook,
  WandBuild,
  WandDefinition,
  WandRuntimeState,
} from "./types";

/**
 * 法杖「执行顺序」预览。
 *
 * 这一层只做两件事：反复调用真实的 evaluateCast、把它的输出翻译成人能读的结构。
 * **不复制、也不修改任何施法语义**——预览与实战永远是同一个解释器，
 * 这样 UI 说什么、战斗就真的是什么，不会出现「预览一套、打出来另一套」。
 */

export interface PreviewModifierRef {
  spellId: string;
  name: string;
  /** 修正器所在的槽位下标（从 0 开始）；嵌套来源无法精确对应时为 -1 */
  slotIndex: number;
}

/** 触发弹的载荷预览：层级关系靠 depth 表达，UI 用它做缩进 */
export interface PreviewPayload {
  depth: number;
  manaCost: number;
  /** 触发时机：命中 / 定时 / 消亡 */
  hook: TriggerHook;
  /**
   * 触发条件（按「先到者生效」）：
   * 定时触发会同时给出 hit 与 timer，因为原版中途命中会提前释放（wiki Timer）。
   */
  conditions: TriggerCondition[];
  projectiles: PreviewProjectile[];
  /** 载荷里被浪费的修正器 */
  wastedModifiers: PreviewModifierRef[];
}

export interface PreviewProjectile {
  weave?: ProjectileWeave;
  lifetime: number;
  spellId: string;
  name: string;
  element: string;
  slotIndex: number;
  damage: number;
  speed: number;
  radius: number;
  homing: boolean;
  /** 本次施法里实际作用在它身上的修正器（顺序即生效顺序） */
  modifiers: PreviewModifierRef[];
  /** 命中后释放的载荷（只有触发弹才有） */
  trigger?: PreviewPayload;
  /** 命中/存活结束时产生的爆炸；null 表示不爆炸 */
  explosion: { radius: number; damage: number; falloff: number } | null;
}

export interface PreviewModifier {
  spellId: string;
  name: string;
  slotIndex: number;
  /** 受它影响的投射物在 PreviewCast.projectiles 里的下标 */
  affectsProjectiles: number[];
  /** 其后没有任何投射物 → 这次施法里它被浪费 */
  wasted: boolean;
}

export interface PreviewMulticast {
  spellId: string;
  name: string;
  slotIndex: number;
  extraDraws: number;
}

export interface PreviewSkipped {
  slotIndex: number;
  spellId: string;
  reason: string;
}

export interface PreviewCast {
  index: number;
  projectiles: PreviewProjectile[];
  modifiers: PreviewModifier[];
  /** 多重施法法术及其作用：这一轮实际抽了几个攻击法术 */
  multicasts: PreviewMulticast[];
  drawTotal: number;
  /** 被跳过的槽位（未知法术 / 未实现类型） */
  skipped: PreviewSkipped[];
  /** 因为使用次数耗尽被弃置的卡（原版会跳过并继续抽下一张） */
  depleted: PreviewSkipped[];
  manaCost: number;
  /** 本次施法到下一次施法之间的间隔（含法术自带的延迟修正） */
  castDelay: number;
  /** 本次施法读到了牌尾，因此施法后进入充能、游标归零 */
  endsCycle: boolean;
  /** 本次施法使用的抽取顺序（槽位下标）；洗牌法杖每一轮不同 */
  drawOrder: number[];
  /** 本次施法之后是否执行了装填洗牌（洗牌法杖抽空牌组时为 true） */
  shuffleApplied: boolean;
  /** 本次施法先读的 Always Cast 卡（不占抽取额度） */
  alwaysCast: PreviewModifierRef[];
  /** 预算使用情况：触顶时 UI 要显示原因 */
  budget: CastBudgetReport;
  /** 逐项法力账单（与 manaCost 同源，sum 相等） */
  manaBill: ManaBillEntry[];
}

export interface WandPreview {
  casts: PreviewCast[];
  /** 法杖是否洗牌（洗牌法杖每一轮的抽取顺序由 RNG 决定，重开一局/换种子才变） */
  shuffle: boolean;
  /** 循环中下一次出手的最早理论时刻。装填与最后一发的施法间隔并行。 */
  cycleSeconds: number;
  manaPerCycle: number;
  warnings: string[];
}

export interface PreviewParams {
  build: WandBuild;
  wand: WandDefinition;
  catalog: SpellCatalog;
  /** 预览最多展开几次施法，防止异常构筑打出无限序列 */
  maxCasts?: number;
  /** 判断组合是否可用时，允许两次施法之间等到回满法力。正常时序预览保持连续读牌。 */
  refillBeforeCast?: boolean;
  /** 不消耗真实用量；以当前记录过滤已耗尽的槽位。 */
  uses?: WandRuntimeState["uses"];
  /** 只读查看本轮完整抽序。使用副本从当轮首位重放，槽数改变时沿用真实种子重新求值。 */
  cycleDeck?: WandRuntimeState["deck"];
}

const BUDGET_REASON_TEXT: Record<string, string> = {
  reads: "法术读取数达到上限",
  projectiles: "投射物数量达到上限",
  depth: "嵌套深度达到上限（载荷被丢弃）",
  chains: "连锁触发次数达到上限（载荷被丢弃）",
};

function spellName(catalog: SpellCatalog, spellId: string): string {
  return catalog[spellId]?.name ?? spellId;
}

function round(value: number, digits = 2): number {
  const factor = Math.pow(10, digits);
  return Math.round(value * factor) / factor;
}

/**
 * 把某深度的计划投射物翻译成预览结构。
 *
 * 槽位信息来自同深度轨迹里的 spawn-projectile / read-trigger 条目（顺序一致），
 * 因此界面上「这一发是从哪个槽位来的」是真实执行结果，而不是猜的。
 */
function buildProjectileViews(
  planned: PlannedProjectile[],
  entries: TraceEntry[],
  depth: number,
  catalog: SpellCatalog,
): PreviewProjectile[] {
  // 解释器按深度优先顺序写入轨迹。相邻同层载体之间的记录只属于前者，
  // 两个触发弹的载荷即使深度相同也不能共用一个从头开始的槽位队列。
  const starts = entries.flatMap((entry, index) =>
    entry.depth === depth && (entry.action === "spawn-projectile" || entry.action === "read-trigger") ? [index] : [],
  );

  // 本层按读取顺序累积修正，每发都持有截至发射时的前缀。同名修正须分别保留其槽位。
  const reads = entries.filter(entry => entry.depth === depth && entry.action === "read-modifier");

  return planned.map((projectile, index) => {
    const slotIndex = entries[starts[index]]?.slotIndex ?? -1;
    const modifiers: PreviewModifierRef[] = projectile.appliedModifiers.map((spellId, order) => ({
      spellId,
      name: spellName(catalog, spellId),
      slotIndex: reads[order]?.slotIndex ?? -1,
    }));

    const view: PreviewProjectile = {
      spellId: projectile.spellId,
      name: spellName(catalog, projectile.spellId),
      element: projectile.element,
      slotIndex,
      damage: round(projectile.damage),
      speed: round(projectile.speed),
      radius: round(projectile.radius),
      homing: projectile.homing,
      lifetime: projectile.lifetime,
      ...(projectile.weave ? { weave: { ...projectile.weave } } : {}),
      modifiers,
      explosion: projectile.explosion ? { ...projectile.explosion } : null,
    };

    if (projectile.onHit) {
      const payload = projectile.onHit;
      const branch = entries.slice(starts[index] + 1, starts[index + 1]);
      const payloadWasted = branch
        .filter((entry) => entry.depth === payload.depth && entry.action === "wasted-modifier")
        .map((entry) => ({
          spellId: entry.spellId,
          name: spellName(catalog, entry.spellId),
          slotIndex: entry.slotIndex,
        }));
      view.trigger = {
        depth: payload.depth,
        manaCost: payload.manaCost,
        hook: payload.hook,
        conditions: payload.conditions.map((condition) => ({ ...condition })),
        projectiles: buildProjectileViews(payload.projectiles, branch, payload.depth, catalog),
        wastedModifiers: payloadWasted,
      };
    }

    return view;
  });
}

/**
 * 展开一整轮法杖循环（从游标 0 开始，直到读回牌尾）。
 * 法力按「整根法杖满蓝」起算且不恢复，法力不够就停下来并给出警告。
 */
export function previewWandCycle(params: PreviewParams): WandPreview {
  const { build, wand, catalog } = params;
  const maxCasts = Math.max(1, params.maxCasts ?? 12);
  const warnings: string[] = [];
  const casts: PreviewCast[] = [];

  const emptySlots = build.slots.every((slot) => slot === null);
  if (emptySlots) {
    return { casts, shuffle: wand.shuffle, cycleSeconds: 0, manaPerCycle: 0, warnings: ["法杖是空的"] };
  }

  if (wand.shuffle) {
    warnings.push(
      "洗牌法杖：首次装备和每次装填都会按确定性 RNG 重排抽取顺序，所以逐次施法的顺序不是槽位顺序",
    );
  }

  // Always Cast 上限属于构筑校验，不在这里截断：只把「超了」这件事说清楚
  const alwaysCastCount = (wand.alwaysCast ?? []).filter((spellId) => spellId !== null).length;
  if (alwaysCastCount > MAX_ALWAYS_CAST_SLOTS) {
    warnings.push(
      "Always Cast 卡有 " + String(alwaysCastCount) + " 张，超过原版上限 " + String(MAX_ALWAYS_CAST_SLOTS) + " 张",
    );
  }

  let state: WandRuntimeState = createWandState(wand);
  if (wand.shuffle && params.cycleDeck) {
    const deck=params.cycleDeck;
    state.deck={...deck,drawIndex:0,drawPile:[...deck.drawPile],discard:[]};
    state.deckCursor=deck.drawPile[0] ?? 0;
  }
  // 预览用满蓝起算：关心的是「顺序带来什么结果」，不是「蓝够不够连打」
  state = { ...state, mana: wand.manaMax, ...(params.uses && { uses: params.uses.map(entry=>({...entry})) }) };
  let time = 0;
  let manaPerCycle = 0;
  let cycleSeconds = 0;

  for (let index = 0; index < maxCasts; index += 1) {
    if (params.refillBeforeCast && wand.manaRegen > 0) state.mana = wand.manaMax;
    const evaluation = evaluateCast({ build, wand, catalog, state, time });

    if (!evaluation.ok) {
      if (evaluation.reason === "no-mana") {
        warnings.push("法力不足：这一轮打到第 " + String(index + 1) + " 次施法就断了");
      } else if (evaluation.reason === "empty-wand") {
        warnings.push("法杖是空的");
      } else {
        warnings.push("预览中断：" + String(evaluation.reason));
      }
      break;
    }

    const entries = evaluation.trace.entries;
    const outerEntries = entries.filter((entry) => entry.depth === 0);

    // 外层的修正器（嵌套里的修正器由载荷自己展示，不能混进来）
    const modifiers: PreviewModifier[] = [];
    for (const entry of outerEntries) {
      if (entry.action !== "read-modifier") continue;
      modifiers.push({
        spellId: entry.spellId,
        name: spellName(catalog, entry.spellId),
        slotIndex: entry.slotIndex,
        affectsProjectiles: [],
        wasted: false,
      });
    }

    const projectiles = buildProjectileViews(evaluation.plan.projectiles, entries, 0, catalog);

    // 同名修正可以在常驻与牌组中重复出现，按本层读取位置逐张配对。
    for (const [projectileIndex, projectile] of projectiles.entries()) {
      for (const [order, applied] of projectile.modifiers.entries()) {
        const matched = modifiers[order];
        if (matched?.slotIndex === applied.slotIndex) matched.affectsProjectiles.push(projectileIndex);
      }
    }
    for (const modifier of modifiers) modifier.wasted = modifier.affectsProjectiles.length === 0;

    const multicasts: PreviewMulticast[] = outerEntries
      .filter((entry) => entry.action === "multicast")
      .map((entry) => ({
        spellId: entry.spellId,
        name: spellName(catalog, entry.spellId),
        slotIndex: entry.slotIndex,
        extraDraws: catalog[entry.spellId]?.kind === "multicast"
          ? (catalog[entry.spellId] as { drawCount: number }).drawCount
          : 1,
      }));

    const skipped: PreviewSkipped[] = outerEntries
      .filter((entry) => entry.action === "skipped" || entry.action === "unsupported")
      .map((entry) => ({
        slotIndex: entry.slotIndex,
        spellId: entry.spellId,
        reason: entry.detail ?? "无法执行",
      }));

    // 使用次数耗尽的卡：解释器已经给出结论（含载荷里耗尽的），不用再从轨迹里猜
    const depleted: PreviewSkipped[] = evaluation.plan.depletedSpells.map((entry) => ({
      slotIndex: entry.slotIndex,
      spellId: entry.spellId,
      reason: "使用次数耗尽，已弃置",
    }));
    if (depleted.length > 0) {
      warnings.push(
        "第 " + String(index + 1) + " 次施法跳过了 " + String(depleted.length) + " 张使用次数耗尽的法术",
      );
    }

    const attackSpells = projectiles.length;
    // 直接用解释器给出的「本轮是否结束」：洗牌法杖的 deckCursor 不再等于 0，
    // 靠游标猜牌尾会在洗牌法杖上给出错误的循环结构
    const endsCycle = evaluation.plan.endsCycle;

    if (projectiles.length === 0) {
      warnings.push(
        modifiers.length > 0
          ? "第 " + String(index + 1) + " 次施法只有修正器、没有投射物，这次施法被浪费"
          : "第 " + String(index + 1) + " 次施法没有产出投射物",
      );
    }
    const exhausted = evaluation.plan.budget.exhausted;
    if (exhausted) {
      warnings.push(
        "第 " + String(index + 1) + " 次施法执行预算耗尽：" + (BUDGET_REASON_TEXT[exhausted] ?? exhausted),
      );
    }

    casts.push({
      index: index + 1,
      projectiles,
      modifiers,
      multicasts,
      drawTotal: attackSpells,
      skipped,
      depleted,
      manaCost: round(evaluation.plan.manaCost),
      castDelay: round(evaluation.plan.castDelay),
      endsCycle,
      budget: evaluation.plan.budget,
      manaBill: evaluation.plan.manaBill,
      drawOrder: evaluation.plan.drawOrder.slice(),
      shuffleApplied: evaluation.plan.shuffleApplied,
      alwaysCast: evaluation.plan.alwaysCastSpells.map((spellId) => ({
        spellId,
        name: spellName(catalog, spellId),
        slotIndex: -1,
      })),
    });


    manaPerCycle += evaluation.plan.manaCost;
    state = evaluation.state;
    // 两个时钟由解释器推进，覆盖快速装填、延长装填和子载荷的充能变化。
    time = Math.max(state.nextCastAt, state.rechargeUntil);
    cycleSeconds = time;
    if (endsCycle) break;
  }

  return { casts, shuffle: wand.shuffle, cycleSeconds: round(cycleSeconds), manaPerCycle: round(manaPerCycle), warnings };
}

export interface ProjectileDiff {
  castIndex: number;
  projectileIndex: number;
  spellId: string;
  name: string;
  field: "damage" | "speed" | "radius";
  before: number;
  after: number;
}

/**
 * 比较两次预览的数值差异，用来回答「我刚才调换顺序，到底改变了什么」。
 * 只比较同一位置上同一个法术的数值，法术本身换了位置就当作位置无关的变化。
 */
export function diffPreviews(before: WandPreview, after: WandPreview): ProjectileDiff[] {
  const diffs: ProjectileDiff[] = [];
  const castCount = Math.max(before.casts.length, after.casts.length);

  for (let castIndex = 0; castIndex < castCount; castIndex += 1) {
    const beforeCast = before.casts[castIndex];
    const afterCast = after.casts[castIndex];
    if (!beforeCast || !afterCast) continue;

    const projectileCount = Math.min(beforeCast.projectiles.length, afterCast.projectiles.length);
    for (let projectileIndex = 0; projectileIndex < projectileCount; projectileIndex += 1) {
      const left = beforeCast.projectiles[projectileIndex];
      const right = afterCast.projectiles[projectileIndex];
      if (!left || !right || left.spellId !== right.spellId) continue;

      for (const field of ["damage", "speed", "radius"] as const) {
        if (left[field] === right[field]) continue;
        diffs.push({
          castIndex: castIndex + 1,
          projectileIndex: projectileIndex + 1,
          spellId: left.spellId,
          name: left.name,
          field,
          before: left[field],
          after: right[field],
        });
      }
    }
  }

  return diffs;
}

/** 该修正在第几次施法里被浪费（用于界面提示「这个修正器现在没用」） */
export function wastedModifierSlots(preview: WandPreview): number[] {
  const slots: number[] = [];
  for (const cast of preview.casts) {
    for (const modifier of cast.modifiers) {
      if (modifier.wasted) slots.push(modifier.slotIndex);
    }
  }
  return slots;
}
