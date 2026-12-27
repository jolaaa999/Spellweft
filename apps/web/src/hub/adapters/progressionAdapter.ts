import { addEncounterNotes, type EncounterNotes } from "../../game/encounterNotes";
import type { VoyageFacts } from "../../game/expedition/ascent";
import { scoreVoyage } from "../growth/campaign";
import { unlockStudy } from "../growth/grants";
import { addRecord, totalsOf, type BattleRecord } from "../records";
import { advanceDailies } from "../daily/book";
import { dayKey } from "../daily/tasks";
import { registerRelicRun, type RelicUse } from "../relics/collection";
/**
 * 成长适配层：把 progression-core 的纯函数接到遗迹大厅的状态上。
 *
 * 这里不复制任何核心规则：
 * - 天赋、技能树、法术库、结算全部调用 progression-core；
 * - 只有「核心尚未提供」的部分（研究项目树、冒险奖励换算、等级成长）是本层的
 *   明确标注规则，函数名与注释都会写清楚，最终报告里也会列为跨模块依赖。
 */
import {
  ACHIEVEMENTS,
  ITEM_CATALOG,
  RESEARCH_PROJECTS,
  TALENT_TREE,
  characterById,
  completedCharacterRuns,
  isPlayableCharacter,
  normalizeCharacterFields,
  type AdventureRecord,
  type HubProfile,
  type ResearchProject,
} from "../data/content";
import {
  addItem,
  claimPermanentReward,
  permanentClaimKey,
  allocateTalent,
  availableSkillPoints,
  ensureCharacterProgress,
  setCharacterLevel,
  grantResearch,
  removeItem,
  settleRun,
  unlockSkillNode,
  type ResourceWallet,
  type SettlementReceipt,
} from "@spellweft/progression-core";

export interface MutationResult {
  ok: boolean;
  profile?: HubProfile;
  message?: string;
}

/** 可以从全局天赋读到、并真正应用的战斗初始值（其余属性暂无运行时接入点） */
export interface PermanentBonuses {
  maxHealth: number;
  maxMana: number;
  manaRegen: number;
}

export function permanentBonuses(profile: HubProfile): PermanentBonuses {
  const result: PermanentBonuses = { maxHealth: 0, maxMana: 0, manaRegen: 0 };
  for (const node of TALENT_TREE.nodes) {
    const rank = profile.meta.talents.ranks[node.id] ?? 0;
    if (rank <= 0) continue;
    for (const effect of node.effects) {
      if (effect.channel !== "stat") continue;
      if (effect.op !== "add") continue;
      if (effect.stat === "maxHealth") result.maxHealth += effect.value * rank;
      if (effect.stat === "maxMana") result.maxMana += effect.value * rank;
      if (effect.stat === "manaRegen") result.manaRegen += effect.value * rank;
    }
  }
  return result;
}

/**
 * 把全局天赋里「战斗公式真正能用到」的修正算成一份纯数据，交给战斗层。
 *
 * 为什么单独一个函数而不是塞进 permanentBonuses：
 * permanentBonuses 只处理 `add` 型生命/法力/回蓝（进局时加到上限），
 * 而这里处理的是 `mul` 型与半径/速度类，语义不同、消费位置也不同；
 * 混在一起会让"已经加过一遍没有"变得不可判断。
 *
 * 只映射 combat-core 现有公式能表达的通道：
 * - stat.damageMultiplier（mul）   → 玩家造成伤害倍率
 * - stat.damageReduction（mul）    → 玩家受到伤害倍率
 * - stat.moveSpeed（mul）          → 移动速度倍率
 * - stat.pickupRadius（add）       → 拾取半径增量
 * 其余（luck / relicSlots 等）当前战斗层没有对应系统，明确不接（见报告）。
 */
export interface CombatModifiers {
  damageMultiplier: number;
  damageTakenMultiplier: number;
  moveSpeedMultiplier: number;
  pickupRadiusBonus: number;
}

export function combatModifiers(profile: HubProfile): CombatModifiers {
  const result: CombatModifiers = {
    damageMultiplier: 1,
    damageTakenMultiplier: 1,
    moveSpeedMultiplier: 1,
    pickupRadiusBonus: 0,
  };
  for (const node of TALENT_TREE.nodes) {
    const rank = profile.meta.talents.ranks[node.id] ?? 0;
    if (rank <= 0) continue;
    for (const effect of node.effects) {
      if (effect.channel !== "stat") continue;
      const times = effect.op === "mul" ? Math.pow(effect.value, rank) : effect.value * rank;
      if (effect.stat === "damageMultiplier" && effect.op === "mul") result.damageMultiplier *= times;
      if (effect.stat === "damageReduction" && effect.op === "mul") result.damageTakenMultiplier *= times;
      if (effect.stat === "moveSpeed" && effect.op === "mul") result.moveSpeedMultiplier *= times;
      if (effect.stat === "pickupRadius" && effect.op === "add") result.pickupRadiusBonus += times;
    }
  }
  return result;
}

export function totalTalentRanks(profile: HubProfile): number {
  return Object.values(profile.meta.talents.ranks).reduce((sum, rank) => sum + rank, 0);
}

export const TOTAL_TALENT_RANKS = TALENT_TREE.nodes.reduce((sum, node) => sum + node.maxRank, 0);

export function allocateTalentNode(profile: HubProfile, nodeId: string): MutationResult {
  const outcome = allocateTalent(profile.meta.talents, TALENT_TREE, nodeId);
  if (!outcome.ok) {
    const messages: Record<string, string> = {
      "unknown-node": "找不到这个天赋节点",
      "max-rank": "该节点已经点满",
      "not-enough-points": "天赋点不足",
      prerequisite: "尚未满足前置天赋",
      "level-requirement": "账号等级不足",
    };
    return { ok: false, message: messages[outcome.reason] ?? "无法点亮该天赋" };
  }
  return {
    ok: true,
    profile: { ...profile, meta: { ...profile.meta, talents: outcome.state } },
  };
}

export function characterAvailablePoints(profile: HubProfile, id = profile.selectedCharacterId): number {
  const tree = characterById(id).tree;
  return availableSkillPoints(ensureCharacterProgress(profile.meta.characters, tree), tree);
}

export function unlockCharacterNode(profile: HubProfile, nodeId: string, id = profile.selectedCharacterId): MutationResult {
  if (!isPlayableCharacter(id)) return { ok: false, message: "请选择可出战的织者" };
  const outcome = unlockSkillNode(profile.meta.characters, characterById(id).tree, nodeId);
  if (!outcome.ok) {
    const messages: Record<string, string> = {
      "unknown-node": "找不到这个技能节点",
      "already-unlocked": "该节点已解锁",
      prerequisite: "尚未满足前置节点",
      exclusive: "与已解锁节点互斥",
      "not-enough-points": "技能点不足",
    };
    return { ok: false, message: messages[outcome.reason] ?? "无法解锁该技能" };
  }
  return {
    ok: true,
    profile: { ...profile, meta: { ...profile.meta, characters: outcome.book } },
  };
}

// ---------------------------------------------------------------------------
// 研究（核心未提供的研究项目树 → 本层内容规则）
// ---------------------------------------------------------------------------

export interface ResearchCheck {
  project: ResearchProject;
  completed: boolean;
  prereqMet: boolean;
  missingPrereqs: string[];
  affordable: boolean;
  missingResources: string[];
}

function canAfford(profile: HubProfile, project: ResearchProject): { ok: boolean; missing: string[] } {
  const missing: string[] = [];
  for (const [id, count] of Object.entries(project.cost.resources)) {
    const have = profile.meta.resources.wallet[id as keyof ResourceWallet] ?? 0;
    if (have < (count ?? 0)) missing.push(id);
  }
  if (profile.meta.library.researchPoints < project.cost.researchPoints) missing.push("research-points");
  return { ok: missing.length === 0, missing };
}

export function researchCheck(profile: HubProfile, project: ResearchProject): ResearchCheck {
  const completed = profile.research.completed.includes(project.id) ||
    profile.meta.library.unlocked.includes(project.spellId);
  const missingPrereqs = project.requires.filter((id) => !profile.research.completed.includes(id));
  const afford = canAfford(profile, project);
  return {
    project,
    completed,
    prereqMet: missingPrereqs.length === 0,
    missingPrereqs,
    affordable: afford.ok,
    missingResources: afford.missing,
  };
}

/**
 * 费用在本层扣，但解锁动作仍走 core 的 unlockSpell：
 * 库结构（unlocked / researchPoints）只有 core 一份权威。
 */
function spend(profile: HubProfile, project: ResearchProject): HubProfile {
  const wallet = { ...profile.meta.resources.wallet };
  for (const [id, count] of Object.entries(project.cost.resources)) {
    wallet[id as keyof ResourceWallet] = Math.max(0, (wallet[id as keyof ResourceWallet] ?? 0) - (count ?? 0));
  }
  const charged = {
    ...profile.meta.library,
    researchPoints: Math.max(0, profile.meta.library.researchPoints - project.cost.researchPoints),
  };
  return {
    ...profile,
    meta: {
      ...profile.meta,
      library: charged,
      resources: { ...profile.meta.resources, wallet },
    },
  };
}

export function completeResearch(profile: HubProfile, projectId: string): MutationResult {
  const project = RESEARCH_PROJECTS.find((entry) => entry.id === projectId);
  if (!project) return { ok: false, message: "找不到研究项目" };
  const check = researchCheck(profile, project);
  if (check.completed) return { ok: false, message: "该项目已经完成" };
  if (!check.prereqMet) return { ok: false, message: "前置研究尚未完成" };
  if (!check.affordable) return { ok: false, message: "材料或研究点不足" };
  const unlocked = unlockStudy(profile, project.id);
  if (unlocked === profile) return { ok: false, message: "未能将法术写入永久库" };
  return { ok: true, profile: spend(unlocked, project) };
}

// ---------------------------------------------------------------------------
// 仓库与设施（核心未提供设施升级 → 本层明确规则）
// ---------------------------------------------------------------------------

export const STASH_EXPAND_BASE_COST = 6;

export function stashExpandCost(profile: HubProfile): Partial<ResourceWallet> {
  return { ore: STASH_EXPAND_BASE_COST + profile.facilityUpgrades * 4 };
}

export function expandStash(profile: HubProfile): MutationResult {
  const costs = stashExpandCost(profile);
  const ore = costs.ore ?? 0;
  if (profile.meta.resources.wallet.ore < ore) return { ok: false, message: "矿石不足" };
  return {
    ok: true,
    profile: {
      ...profile,
      meta: {
        ...profile.meta,
        stash: { ...profile.meta.stash, capacity: profile.meta.stash.capacity + 4 },
        resources: {
          ...profile.meta.resources,
          wallet: { ...profile.meta.resources.wallet, ore: profile.meta.resources.wallet.ore - ore },
        },
      },
      facilityUpgrades: profile.facilityUpgrades + 1,
    },
  };
}

// ---------------------------------------------------------------------------
// 结算（核心提供结算规则；奖励换算为本层临时规则）
// ---------------------------------------------------------------------------

export interface AdventureResultInput {
  relic?: RelicUse;
  battle?: BattleRecord;
  voyage?: VoyageFacts;
  sightings?: EncounterNotes;
  runId: string;
  outcome: "victory" | "gameover" | "abandoned";
  survivedSeconds: number;
  kills: number;
  level: number;
  characterId: string;
  startedAt: number;
  unusedPotions: number;
  /**
   * 本局探索采集（矿脉/遗迹/宝箱）。
   *
   * 刻意走和击杀产出同一条 haul：同一次结算、同一套保留率，
   * 所以"探索拿到的材料"和"打怪拿到的材料"在结算口径上完全一致。
   */
  harvested?: { itemId: string; count: number }[];
}

export interface AdventureSettlement {
  profile: HubProfile;
  record: AdventureRecord;
  receipt: SettlementReceipt | null;
  researchPoints: number;
  accountLevelGained: number;
  characterLevelGained: number;
}

/**
 * 本层奖励换算（progression-core 未定义「击杀 → 战利品」的映射）：
 * - 新远征只使用采集账，老对局无采集记录时按原规则换算矿石；
 * - 局内等级每级折算 1 魔晶；
 * - 胜利额外 1 特殊结晶；
 * - 研究点来自战斗里程碑、猎印、探索、守卫和进阶。材料保留率仍由核心决定。
 */
function haulFor(input: AdventureResultInput): { itemId: string; count: number }[] {
  const haul: { itemId: string; count: number }[] = [];
  // 掉落、矿脉和事件已经在同一份采集账中，即使只采到魔晶也不能补发矿石。
  const ore = input.voyage || input.harvested?.length ? 0 : Math.floor(input.kills / 2);
  if (ore > 0) haul.push({ itemId: "item.ore", count: ore });
  const crystals = Math.max(0, input.level - 1);
  if (crystals > 0) haul.push({ itemId: "item.mana-crystal", count: crystals });
  // 探索采集：直接并入同一份 haul（保留率在 progression-core 统一处理）
  for (const item of input.harvested ?? []) {
    const count = Math.max(0, Math.floor(item.count));
    if (count > 0) haul.push({ itemId: item.itemId, count });
  }
  if (input.outcome === "victory") haul.push({ itemId: "item.special-crystal", count: 1 });
  return haul;
}

function achievementsAfter(profile: HubProfile, now: number): Record<string, number> {
  const next = { ...profile.achievements };
  for (const achievement of ACHIEVEMENTS) {
    if (next[achievement.id] !== undefined) continue;
    if (achievement.progress(profile) >= achievement.target) next[achievement.id] = now;
  }
  return next;
}

// 放弃不属于死亡或撤离，使用资源账本已有的空领取凭据，不模拟奖励或引入另一条发放路径。
const ABANDON_ID = "adventure-abandoned";
export function wasAbandoned(profile: HubProfile, runId: string): boolean {
  return !!profile.meta.resources.claims?.[permanentClaimKey(runId, ABANDON_ID)] ||
    profile.history.some(entry => entry.runId === runId && entry.outcome === "abandoned");
}

export function settleAdventure(profile: HubProfile, input: AdventureResultInput): AdventureSettlement {
  const now = Date.now();

  // 幂等：同一 runId 已经有结算凭据时，不再重复发资源/写历史
  if (profile.meta.resources.receipts[input.runId] || wasAbandoned(profile, input.runId)) {
    const existing = profile.history.find((entry) => entry.runId === input.runId);
    return {
      profile,
      record: existing ?? buildRecord(profile, input, { granted: emptyWalletValue(), lost: emptyWalletValue() }, 0, now),
      receipt: profile.meta.resources.receipts[input.runId] ?? null,
      researchPoints: 0,
      accountLevelGained: 0,
      characterLevelGained: 0,
    };
  }

  const score = scoreVoyage(profile, input);
  let next = normalizeCharacterFields(profile);
  let receipt: SettlementReceipt | null = null;

  if (input.outcome !== "abandoned") {
    const settlementOutcome = input.outcome === "victory" ? "extracted" : "death";
    const result = settleRun(
      next.meta.resources,
      { runId: input.runId, outcome: settlementOutcome, haul: haulFor(input) },
      { catalog: ITEM_CATALOG, now },
    );
    if (!result.ok) throw new Error("本局材料尚未完成核算，请重试。");
    receipt = result.receipt;
    next = { ...next, meta: { ...next.meta, resources: result.state } };
  } else {
    const claim = claimPermanentReward(next.meta.resources, { runId: input.runId, rewardId: ABANDON_ID, now });
    next = { ...next, meta: { ...next.meta, resources: claim.state } };
  }

  const gainedResearch = score.researchPoints;
  if (gainedResearch > 0) {
    next = {
      ...next,
      meta: { ...next.meta, library: grantResearch(next.meta.library, gainedResearch) },
    };
  }

  // 未使用的药剂放回仓库（携带不等于消耗）
  if (input.unusedPotions > 0) {
    const added = addItem(next.meta.stash, ITEM_CATALOG["item.heal-potion"], input.unusedPotions);
    next = { ...next, meta: { ...next.meta, stash: added.inventory } };
  }

  /*
   * 等级成长（progression-core 尚无 XP 规则，本层临时规则）：
   * - 账号等级：每次完整冒险 +1（天赋点来源）；
   * - 角色等级：同一角色每完成两次冒险 +1，其他织者的战绩不会增加该角色等级。
   * 放弃冒险不涨等级，避免「进局即退」刷点。
   */
  let accountLevelGained = 0;
  let characterLevelGained = 0;
  if (input.outcome !== "abandoned") {
    accountLevelGained = 1;
    const charId = input.characterId;
    if (isPlayableCharacter(charId)) {
      const completed = completedCharacterRuns(next, charId) + 1;
      next = { ...next, characterRuns: { ...next.characterRuns, [charId]: completed } };
      if (completed % 2 === 0) {
        const tree = characterById(charId).tree;
        const current = ensureCharacterProgress(next.meta.characters, tree);
        characterLevelGained = 1;
        next = {
          ...next,
          meta: {
            ...next.meta,
            characters: setCharacterLevel(next.meta.characters, tree, current.level + characterLevelGained),
          },
        };
      }
    }
  }

  const record = buildRecord(profile, input, receipt ?? { granted: emptyWalletValue(), lost: emptyWalletValue() }, gainedResearch, now);
  if (score.voyage) record.voyage = score.voyage;
  if (input.relic) {
    next = { ...next, relics: registerRelicRun(profile, input.relic, input.survivedSeconds) };
    const { id, rank, count } = input.relic;
    record.relic = { id, rank, count };
  }
  if (input.battle) {
    record.battle = totalsOf(input.battle);
    if (input.outcome !== "abandoned") {
      for (const day of Object.keys(input.battle.days).sort()) {
        next = advanceDailies(next, day, input.battle.days[day], dayKey(now));
      }
    }
  }

  next = {
    ...next,
    ...(input.outcome === "victory" && { campaign: score.campaign }),
    records: addRecord(profile, input, input.battle),
    history: [record, ...next.history].slice(0, 50),
    ...(input.sightings && { bestiary: addEncounterNotes(next.bestiary, input.sightings, input.kills) }),
    stats: {
      runs: next.stats.runs + (input.outcome === "abandoned" ? 0 : 1),
      victories: next.stats.victories + (input.outcome === "victory" ? 1 : 0),
      totalKills: next.stats.totalKills + Math.max(0, Math.floor(input.kills)),
      bestSurvival: Math.max(next.stats.bestSurvival, input.survivedSeconds),
    },
    meta: {
      ...next.meta,
      talents: { ...next.meta.talents, level: next.meta.talents.level + accountLevelGained },
    },
  };
  next = { ...next, achievements: achievementsAfter(next, now) };

  return { profile: next, record, receipt, researchPoints: gainedResearch, accountLevelGained, characterLevelGained };
}

function emptyWalletValue(): ResourceWallet {
  return { "mana-crystal": 0, ore: 0, "special-crystal": 0 };
}

function buildRecord(
  profile: HubProfile,
  input: AdventureResultInput,
  receipt: { granted: ResourceWallet; lost: ResourceWallet },
  researchPoints: number,
  now: number,
): AdventureRecord {
  const character = profile.meta.characters[input.characterId];
  return {
    runId: input.runId,
    characterId: input.characterId,
    characterName: character ? characterById(input.characterId).name : input.characterId,
    startedAt: input.startedAt,
    endedAt: now,
    survivedSeconds: input.survivedSeconds,
    kills: input.kills,
    level: input.level,
    outcome: input.outcome,
    bossDefeated: input.outcome === "victory",
    granted: receipt.granted,
    lost: receipt.lost,
    researchPoints,
    note:
      input.outcome === "victory"
        ? "击败遗迹守护者，完整带回本局材料。"
        : input.outcome === "gameover"
          ? "在遗迹中倒下，半数材料遗失。"
          : "主动放弃，只记录实战数据。",
  };
}

// ---------------------------------------------------------------------------
// 探索记录
// ---------------------------------------------------------------------------

export function recordExploration(
  profile: HubProfile,
  region: { regionLabel: string; biomeId: string; locations: { kind: string; displayName: string; hidden: boolean }[] },
  now = Date.now(),
): HubProfile {
  const exploration = { ...profile.exploration };
  const touch = (key: string) => {
    const existing = exploration[key];
    exploration[key] = { firstSeenAt: existing?.firstSeenAt ?? now, count: (existing?.count ?? 0) + 1 };
  };
  touch("region:" + region.regionLabel);
  touch("biome:" + region.biomeId);
  const spawn = region.locations.find((location) => location.kind === "spawn");
  if (spawn) touch("location:" + spawn.displayName);
  return {
    ...profile,
    exploration,
    lastRegion: { label: region.regionLabel, biomeId: region.biomeId, discoveredAt: now },
  };
}

export function explorationEntries(profile: HubProfile): { key: string; label: string; kind: string; firstSeenAt: number; count: number }[] {
  return Object.entries(profile.exploration).map(([key, value]) => {
    const [kind, ...rest] = key.split(":");
    const raw = rest.join(":");
    const label =
      kind === "region" ? raw : kind === "biome" ? biomeLabel(raw) : raw;
    return { key, label, kind, firstSeenAt: value.firstSeenAt, count: value.count };
  });
}

const BIOME_LABELS: Record<string, string> = {
  forest: "低语森林",
  mine: "深凿矿脉",
  fungal: "菌潮秘境",
  ice: "霜寂冰域",
  abyss: "深渊裂隙",
  frontier: "荒野边界",
  swamp: "腐沼",
  ruins: "残响遗迹",
  cave: "洞窟",
  ash: "灰烬荒原",
};

export function biomeLabel(id: string): string {
  return BIOME_LABELS[id] ?? id;
}

export function takePotionsFromStash(profile: HubProfile, count: number): MutationResult {
  const wanted = Math.max(0, Math.min(5, Math.floor(count)));
  const result = removeItem(profile.meta.stash, "item.heal-potion", wanted);
  if (!result.ok) return { ok: false, message: "仓库中的治疗药剂不足" };
  return { ok: true, profile: { ...profile, meta: { ...profile.meta, stash: result.inventory } } };
}

export function returnPotionsToStash(profile: HubProfile, count: number): HubProfile {
  if (count <= 0) return profile;
  const result = addItem(profile.meta.stash, ITEM_CATALOG["item.heal-potion"], count);
  return { ...profile, meta: { ...profile.meta, stash: result.inventory } };
}

export { characterById };
