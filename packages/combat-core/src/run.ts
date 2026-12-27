import { MAX_ALWAYS_CAST_SLOTS } from "@spellweft/spell-core";
import { observations } from "./observations";
import { weightedIndex } from "./random";
import type {
  CombatState,
  RunSetup,
  RunState,
  SpawnStage,
  UpgradeDefinition,
  WandInstance,
} from "./types";

/** 法杖容量上限：超过它 UI 与难度都会失控 */
export const MAX_WAND_CAPACITY = 8;
/** 施法间隔下限，防止出现「零延迟无限连发」 */
export const MIN_CAST_DELAY = 0.12;

export interface ActionResult {
  ok: boolean;
  reason?: string;
}

/** 可选的局内成长。只在指定对局启用，快照仍只持有奖励 ID 和数据。 */
export interface UpgradePolicy {
  eligible(state: CombatState, upgrade: UpgradeDefinition): boolean;
  candidates(
    state: CombatState, remaining: readonly UpgradeDefinition[], picked: readonly UpgradeDefinition[],
  ): readonly UpgradeDefinition[];
  onTraitTaken(state: CombatState, upgrade: UpgradeDefinition): void;
}
const policies = new WeakMap<CombatState, UpgradePolicy>();

export function registerUpgradePolicy(state: CombatState, policy: UpgradePolicy): void {
  policies.set(state, policy);
}

const OK: ActionResult = { ok: true };

/** 升到下一级所需经验：随等级平滑增长 */
export function xpForNextLevel(level: number): number {
  // 实测开局 30 秒内会连升 4 级，频繁打断战斗；
  // 抬高初始门槛、压低增长率后，节奏变成「开局 2 级，之后每 20~40 秒一级」
  return Math.round(26 * Math.pow(1.3, Math.max(0, level - 1)));
}

export function createRunState(setup: RunSetup = {}): RunState {
  const durationSeconds = setup.durationSeconds ?? 300;
  const seed = setup.seed ?? 1;
  return {
    phase: "playing",
    durationSeconds,
    seed,
    progressionEnabled: setup.progressionEnabled ?? false,
    elapsed: 0,
    tick: 0,
    kills: 0,
    level: 1,
    xp: 0,
    xpToNext: xpForNextLevel(1),
    pendingLevelUps: 0,
    offer: null,
    inventory: [],
    takenUpgrades: [],
    rng: seed >>> 0,
    spawnTimer: 0,
    bossDefeated: false,
    bossName: null,
    stats: null,
  };
}

/** 当前难度阶段：取第一个已开始且 from 最大的阶段 */
export function currentStage(stages: SpawnStage[], elapsed: number): SpawnStage {
  let stage = stages[0];
  for (const candidate of stages) {
    if (elapsed >= candidate.from) stage = candidate;
  }
  return stage as SpawnStage;
}

function spellExists(state: CombatState, spellId: string): boolean {
  return Boolean(state.weapon.catalog[spellId]);
}

/** 是否可以出现在本次三选一里（把已经点满的选项过滤掉，避免给出无效果的奖励） */
export function canOffer(state: CombatState, upgrade: UpgradeDefinition): boolean {
  const run = state.run;
  if (!upgrade.repeatable && run.takenUpgrades.includes(upgrade.id)) return false;

  const policy = policies.get(state);
  if (policy && !policy.eligible(state, upgrade)) return false;
  switch (upgrade.effect.kind) {
    case "run-trait": return !!policy;
    case "grant-spell": {
      return spellExists(state, upgrade.effect.spellId);
    }
    case "wand-capacity": {
      return state.weapon.wand.capacity < MAX_WAND_CAPACITY;
    }
    case "wand-cast-delay": {
      return state.weapon.wand.castDelay > MIN_CAST_DELAY;
    }
    default: {
      return true;
    }
  }
}

/**
 * 生成三选一。
 * 只用规则 + 权重 + 种子随机，不涉及任何模型调用，结果完全可复现。
 */
export function buildOffer(state: CombatState): UpgradeDefinition[] {
  const remaining = state.upgradePool.filter((upgrade) => canOffer(state, upgrade));
  const picks: UpgradeDefinition[] = [];

  const policy = policies.get(state);
  while (picks.length < 3 && remaining.length > 0) {
    const group = policy?.candidates(state, remaining, picks);
    const candidates = group?.length ? group : remaining;
    const picked = candidates[weightedIndex(state.run, candidates.map((upgrade) => upgrade.weight))];
    if (!picked) break;
    const index = remaining.indexOf(picked);
    if (index < 0) throw new Error("奖励候选不属于本次抽取");
    picks.push(picked);
    remaining.splice(index, 1);
  }

  return picks;
}

function startLevelUp(state: CombatState): void {
  const offer = buildOffer(state);
  if (offer.length === 0) {
    // 没有可选奖励时直接回到战斗，避免卡在升级界面
    state.run.pendingLevelUps = 0;
    state.run.offer = null;
    return;
  }
  state.run.offer = offer;
  state.run.phase = "levelup";
}

/** 加经验；可能触发连升多级，因此按 while 处理 */
export function grantXp(state: CombatState, amount: number): void {
  const run = state.run;
  if (!run.progressionEnabled || amount <= 0) return;

  run.xp += amount;
  observations(state)?.experience(amount);
  let leveled = false;
  while (run.xp >= run.xpToNext) {
    run.xp -= run.xpToNext;
    run.level += 1;
    run.xpToNext = xpForNextLevel(run.level);
    run.pendingLevelUps += 1;
    leveled = true;
  }

  if (!leveled) return;

  state.events.push({ type: "level-up", level: run.level });
  if (run.phase === "playing") startLevelUp(state);
}

function growSlotsToCapacity(state: CombatState): void {
  const capacity = state.weapon.wand.capacity;
  const slots = state.weapon.build.slots;
  while (slots.length < capacity) slots.push(null);
}

/** 把法术装进第一个空槽；没有空槽则进入背包 */
function autoEquipSpell(state: CombatState, spellId: string): boolean {
  const slots = state.weapon.build.slots;
  const emptyIndex = slots.findIndex((slot) => slot === null);
  if (emptyIndex < 0) {
    state.run.inventory.push(spellId);
    return false;
  }
  slots[emptyIndex] = spellId;
  return true;
}

function executeUpgrade(state: CombatState, upgrade: UpgradeDefinition): ActionResult {
  const wand = state.weapon.wand;

  switch (upgrade.effect.kind) {
    case "run-trait": return OK; // canOffer 已检查策略，在统一记账后生效
    case "grant-spell": {
      autoEquipSpell(state, upgrade.effect.spellId);
      return OK;
    }
    case "wand-capacity": {
      wand.capacity = Math.min(MAX_WAND_CAPACITY, wand.capacity + upgrade.effect.amount);
      growSlotsToCapacity(state);
      return OK;
    }
    case "wand-mana": {
      wand.manaMax += upgrade.effect.amount;
      state.weapon.state.mana = Math.min(wand.manaMax, state.weapon.state.mana + upgrade.effect.amount);
      return OK;
    }
    case "wand-mana-regen": {
      wand.manaRegen += upgrade.effect.amount;
      return OK;
    }
    case "wand-cast-delay": {
      wand.castDelay = Math.max(MIN_CAST_DELAY, wand.castDelay - upgrade.effect.amount);
      return OK;
    }
    default: {
      return { ok: false, reason: "未知的奖励类型" };
    }
  }
}

/** 选择一项升级：校验 → 应用 → 处理连升 → 回到战斗 */
export function applyUpgrade(state: CombatState, upgradeId: string): ActionResult {
  const run = state.run;
  if (run.phase !== "levelup") return { ok: false, reason: "当前不在升级选择阶段" };

  const upgrade = run.offer?.find((item) => item.id === upgradeId);
  if (!upgrade) return { ok: false, reason: "该奖励不在当前选项中" };
  if (!canOffer(state, upgrade)) return { ok: false, reason: "该奖励当前不可用" };

  const result = executeUpgrade(state, upgrade);
  if (!result.ok) return result;

  run.takenUpgrades.push(upgrade.id);
  if (upgrade.effect.kind === "run-trait") policies.get(state)!.onTraitTaken(state, upgrade);
  run.pendingLevelUps = Math.max(0, run.pendingLevelUps - 1);
  // 升级顺带恢复少量生命，避免整局都在残血边缘挣扎
  state.player.hp = Math.min(state.player.maxHp, state.player.hp + Math.round(state.player.maxHp * 0.18));
  state.events.push({ type: "upgrade-applied", upgradeId: upgrade.id });
  observations(state)?.upgrade(upgrade);

  if (run.pendingLevelUps > 0) {
    const offer = buildOffer(state);
    if (offer.length > 0) {
      run.offer = offer;
      run.phase = "levelup";
      return OK;
    }
    run.pendingLevelUps = 0;
  }

  run.offer = null;
  run.phase = "playing";
  return OK;
}

/** 战斗中禁止编辑法杖：只能在暂停或升级界面调整 */
function canEditWand(state: CombatState): ActionResult {
  if (state.run.phase === "playing") {
    return { ok: false, reason: "战斗中不能编辑法杖，按 Esc 暂停后再改" };
  }
  if (state.run.phase === "victory" || state.run.phase === "gameover") {
    return { ok: false, reason: "对局已结束" };
  }
  return OK;
}

/**
 * 把一张法术装到指定槽位。
 * 校验槽位范围、法术是否存在、法力消耗是否超过法杖上限。
 */
export function equipSpell(state: CombatState, spellId: string, slotIndex: number): ActionResult {
  const editing = canEditWand(state);
  if (!editing.ok) return editing;

  const wand = state.weapon.wand;
  const build = state.weapon.build;
  const spell = state.weapon.catalog[spellId];
  if (!spell) return { ok: false, reason: "未知法术" };
  if (!Number.isInteger(slotIndex) || slotIndex < 0 || slotIndex >= build.slots.length || slotIndex >= wand.capacity) {
    return { ok: false, reason: "槽位越界" };
  }
  if (spell.manaCost > wand.manaMax) return { ok: false, reason: "该法术法力消耗超过法杖法力上限" };

  const existingIndex = build.slots.indexOf(spellId);
  if (existingIndex >= 0 && existingIndex !== slotIndex) {
    return { ok: false, reason: "该法术已经在法杖的其他槽位中" };
  }

  const previous = build.slots[slotIndex] ?? null;
  const inventoryIndex = state.run.inventory.indexOf(spellId);
  if (inventoryIndex >= 0) state.run.inventory.splice(inventoryIndex, 1);

  build.slots[slotIndex] = spellId;
  if (previous && previous !== spellId) state.run.inventory.push(previous);
  return OK;
}

/** 交换两个槽位：这是最低限度的「排列顺序」操作，直接改变 Spell Core 的执行结果 */
export function swapSlots(state: CombatState, a: number, b: number): ActionResult {
  const editing = canEditWand(state);
  if (!editing.ok) return editing;

  const slots = state.weapon.build.slots;
  if (![a, b].every((index) => Number.isInteger(index) && index >= 0 && index < slots.length)) {
    return { ok: false, reason: "槽位越界" };
  }
  const left = slots[a] ?? null;
  slots[a] = slots[b] ?? null;
  slots[b] = left;
  return OK;
}

/** 清空槽位：法术回到背包，不会凭空消失 */
export function clearSlot(state: CombatState, index: number): ActionResult {
  const editing = canEditWand(state);
  if (!editing.ok) return editing;

  const slots = state.weapon.build.slots;
  if (!Number.isInteger(index) || index < 0 || index >= slots.length) return { ok: false, reason: "槽位越界" };

  const spellId = slots[index];
  if (spellId) state.run.inventory.push(spellId);
  slots[index] = null;
  return OK;
}

/**
 * 编辑「常驻施法」(Always Cast) 槽位。
 *
 * 为什么单独一个动作而不是塞进 equipSpell：常驻卡不在 build.slots 里，
 * 它挂在法杖定义上（每轮施法先读，不占抽取额度）。两者混在一起会让
 * 「清空槽位 = 把卡退回背包」的既有语义被打破。
 *
 * @param index 常驻槽下标（0..MAX_ALWAYS_CAST_SLOTS-1）
 * @param spellId 要常驻的法术 id；null = 清空该常驻槽
 */
export function setAlwaysCast(state: CombatState, index: number, spellId: string | null): ActionResult {
  const editing = canEditWand(state);
  if (!editing.ok) return editing;

  if (!Number.isInteger(index) || index < 0 || index >= MAX_ALWAYS_CAST_SLOTS) {
    return { ok: false, reason: "常驻槽位越界（最多 " + String(MAX_ALWAYS_CAST_SLOTS) + " 个）" };
  }
  if (spellId !== null) {
    const spell = state.weapon.catalog[spellId];
    if (!spell) return { ok: false, reason: "没有这张法术：" + spellId };
  }

  const wand = state.weapon.wand;
  // 与其它编辑动作一致：不动原始定义对象，复制一份再改
  const next: (string | null)[] = [...(wand.alwaysCast ?? [])];
  while (next.length < MAX_ALWAYS_CAST_SLOTS) next.push(null);
  const removed = next[index] ?? null;
  next[index] = spellId ?? null;
  // 被换下来的常驻卡退回背包，避免凭空消失
  if (removed && removed !== spellId) state.run.inventory.push(removed);
  wand.alwaysCast = next;
  return OK;
}

/**
 * 暂停编辑器的背包转移。直接配置法杖的接口仍可用于初始化和载入。
 * 普通槽由 equipSpell 自己扣卡，常驻槽由 setAlwaysCast 退还旧卡，成功后再取走一张。
 */
export function moveFromInventory(
  state: CombatState, spellId: string, target: "slot" | "always", index: number,
): ActionResult {
  const editing = canEditWand(state);
  if (!editing.ok) return editing;
  const source = state.run.inventory.indexOf(spellId);
  if (source < 0) return { ok: false, reason: "背包中没有这张法术" };
  if (target === "slot") {
    if (state.weapon.build.slots[index] === spellId) return OK;
    return equipSpell(state, spellId, index);
  }
  if (state.weapon.wand.alwaysCast?.[index] === spellId) return OK;
  const result = setAlwaysCast(state, index, spellId);
  if (result.ok) state.run.inventory.splice(source, 1);
  return result;
}

/**
 * 把某个槽位上的法术拖到常驻槽。
 *
 * 为什么要专门一个动作：法术只能存在于一个位置。分两步做（先 setAlwaysCast
 * 再 clearSlot）会让这张卡同时出现在槽位与常驻行，或者被退回背包凭空多一张。
 * 这里一次性完成「移走 + 清空来源槽」，被顶掉的常驻卡退回背包。
 */
export function moveSlotToAlwaysCast(
  state: CombatState,
  slotIndex: number,
  alwaysIndex: number,
): ActionResult {
  const editing = canEditWand(state);
  if (!editing.ok) return editing;

  const slots = state.weapon.build.slots;
  if (!Number.isInteger(slotIndex) || slotIndex < 0 || slotIndex >= slots.length) {
    return { ok: false, reason: "槽位越界" };
  }
  if (!Number.isInteger(alwaysIndex) || alwaysIndex < 0 || alwaysIndex >= MAX_ALWAYS_CAST_SLOTS) {
    return { ok: false, reason: "常驻槽位越界（最多 " + String(MAX_ALWAYS_CAST_SLOTS) + " 个）" };
  }
  const spellId = slots[slotIndex];
  if (!spellId) return { ok: false, reason: "这个槽位是空的" };

  const wand = state.weapon.wand;
  const next: (string | null)[] = [...(wand.alwaysCast ?? [])];
  while (next.length < MAX_ALWAYS_CAST_SLOTS) next.push(null);
  const displaced = next[alwaysIndex] ?? null;
  next[alwaysIndex] = spellId;
  if (displaced) state.run.inventory.push(displaced);
  wand.alwaysCast = next;
  slots[slotIndex] = null;
  return OK;
}

/**
 * 把常驻槽里的卡拖回普通槽位（反向操作，理由同上）。
 * 目标槽原有的卡退回背包，常驻槽清空。
 */
export function moveAlwaysCastToSlot(
  state: CombatState,
  alwaysIndex: number,
  slotIndex: number,
): ActionResult {
  const editing = canEditWand(state);
  if (!editing.ok) return editing;

  const slots = state.weapon.build.slots;
  if (!Number.isInteger(slotIndex) || slotIndex < 0 || slotIndex >= slots.length) {
    return { ok: false, reason: "槽位越界" };
  }
  const wand = state.weapon.wand;
  const always = [...(wand.alwaysCast ?? [])];
  if (!Number.isInteger(alwaysIndex) || alwaysIndex < 0 || alwaysIndex >= MAX_ALWAYS_CAST_SLOTS) {
    return { ok: false, reason: "常驻槽位越界（最多 " + String(MAX_ALWAYS_CAST_SLOTS) + " 个）" };
  }
  const spellId = always[alwaysIndex] ?? null;
  if (!spellId) return { ok: false, reason: "这个常驻槽是空的" };

  const displaced = slots[slotIndex];
  if (displaced) state.run.inventory.push(displaced);
  slots[slotIndex] = spellId;
  always[alwaysIndex] = null;
  wand.alwaysCast = always;
  return OK;
}

export function pauseRun(state: CombatState): ActionResult {
  if (state.run.phase !== "playing") return { ok: false, reason: "当前无法暂停" };
  state.run.phase = "paused";
  return OK;
}

export function resumeRun(state: CombatState): ActionResult {
  if (state.run.phase !== "paused") return { ok: false, reason: "当前无法继续" };
  state.run.phase = "playing";
  return OK;
}

/** 结束对局并固化结算数据；重复调用不会重复结算 */
export function finishRun(state: CombatState, phase: "victory" | "gameover"): void {
  const run = state.run;
  if (run.phase === "victory" || run.phase === "gameover") return;

  run.phase = phase;
  run.offer = null;
  run.stats = {
    kills: run.kills,
    level: run.level,
    survivedSeconds: Math.min(run.elapsed, run.durationSeconds),
    finalWand: [...state.weapon.build.slots],
    // Boss 结算必须跟着整局结算一起固化：结算界面/成就/掉落都读这一份
    bossDefeated: run.bossDefeated,
    bossName: run.bossName,
  };

  if (phase === "victory") {
    state.events.push({ type: "victory", elapsed: run.elapsed, kills: run.kills, level: run.level });
  } else {
    state.events.push({ type: "player-died" });
  }
}

/* ============================ 局内多法杖（Wand & Spell 0.3） ============================ */

/** 背包里最多能再带几把法杖（不含手上那把）。上限存在的意义：避免无限囤积把存档撑爆 */
export const MAX_STASHED_WANDS = 3;

/** 背包里的法杖列表（永远不返回 undefined，调用方不必到处写 ?? []） */
export function stashedWands(state: CombatState): WandInstance[] {
  state.wandStash ??= [];
  return state.wandStash;
}

/**
 * 把一把在地上捡到的法杖收进背包。
 *
 * 与「编辑法杖」不同，拾取发生在**战斗中**，因此这里**不**用 canEditWand 拦截；
 * 但必须拦重复 id：同一把奖励不能因为交互连按而被复制两份。
 */
export function storeWand(state: CombatState, instance: WandInstance): ActionResult {
  // 结算后（stats 已生成）不再接受拾取，避免结算界面上还能刷出战利品
  if (state.run.stats !== null) {
    return { ok: false, reason: "对局已结束" };
  }
  if (!instance || !instance.wand) return { ok: false, reason: "无效的法杖" };
  if (instance.wand.id === state.weapon.wand.id) {
    return { ok: false, reason: "这把法杖已经在手上" };
  }
  const stash = stashedWands(state);
  if (stash.some((held) => held.id === instance.id)) {
    return { ok: false, reason: "这把法杖已经在背包里" };
  }
  if (stash.length >= MAX_STASHED_WANDS) {
    return { ok: false, reason: "背包已满（最多再带 " + MAX_STASHED_WANDS + " 把）" };
  }
  stash.push(instance);
  return OK;
}

/**
 * 在背包与手上之间切换法杖。
 *
 * 关键不变式（改这里之前先读）：
 * - 换走的那把**连同它自己的 WandRuntimeState**（槽位/游标/法力/冷却）一起放回背包，
 *   换上的那把带着它自己的状态进来 → 冷却不会被重置、法术不会复制、资源不会凭空回满。
 * - 只交换 weapon 里的三个引用，不重算任何数值。
 * - 切换与编辑同样只在非战斗中进行（canEditWand），避免战斗中瞬切规避冷却。
 */
export function equipWandFromStash(state: CombatState, instanceId: string): ActionResult {
  const editing = canEditWand(state);
  if (!editing.ok) return editing;
  const stash = stashedWands(state);
  const index = stash.findIndex((held) => held.id === instanceId);
  if (index < 0) return { ok: false, reason: "背包里没有这把法杖" };
  const incoming = stash[index];
  const current = state.weapon;
  if (incoming.id === current.wand.id) {
    // 同一把法杖不该同时出现在两边；防御性拒绝，避免复制
    return { ok: false, reason: "这把法杖已经在手上" };
  }
  stash[index] = {
    id: current.wand.id,
    wand: current.wand,
    build: current.build,
    state: current.state,
  };
  state.weapon = {
    catalog: current.catalog,
    wand: incoming.wand,
    build: incoming.build,
    state: incoming.state,
  };
  return OK;
}
