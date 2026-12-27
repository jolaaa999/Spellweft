import { licensedWand, STARTER_SPELL_IDS } from "../../game/draft/known";
import { carriedRecord } from "../records";
import { PLAY_SPELLS as SPELLS } from "../../game/draft/pacedSpells";
/**
 * 遗迹大厅的内容数据层。
 *
 * 这里只做三件事：
 * 1. 把 game-data / progression-core 的权威数据整理成 UI 可直接消费的视图；
 * 2. 定义「核心尚未提供」的内容表（研究项目、任务、成就）——每张表都写明上游依赖；
 * 3. 提供新档初始值（明确标注为初始值，不冒充既有玩家进度）。
 *
 * 严禁在这里新造战斗/法术规则：法术数值一律来自 SPELLS，天赋/技能树来自 progression-core。
 */
import { manaLabel, weaveNotes } from "../../game/spellReadout";
export { manaLabel } from "../../game/spellReadout";
import type { SpellDefinition } from "@spellweft/spell-core";
import { PLAYER_DEFAULTS } from "@spellweft/combat-core";
import {
  lootTemplate, newWandInstanceId, ownedSlots, slotsSignature, type RunWandReward,
  type WandCollectionSave, type WandInstance,
} from "./wandCollection";
import {
  APPRENTICE_WAND,
  WANDS,
} from "@spellweft/game-data";
import {
  EMBERWRIGHT_TREE,
  FROSTBELL_TREE,
  STORMCALLER_TREE,
  ITEM_CATALOG,
  TALENT_TREE,
  addItem,
  createCharacterProgress,
  createInventory,
  createMetaProgressionState,
  createSpellLibrary,
  createSettlementState,
  createTalentState,
  type CharacterSkillTreeDefinition,
  type MetaProgressionState,
  type ResourceId,
  type ResourceWallet,
} from "@spellweft/progression-core";

export { ITEM_CATALOG, TALENT_TREE, EMBERWRIGHT_TREE, FROSTBELL_TREE, STORMCALLER_TREE };
export type { MetaProgressionState };

// ---------------------------------------------------------------------------
// 角色
// ---------------------------------------------------------------------------

export interface CharacterProfile {
  id: string;
  name: string;
  title: string;
  description: string;
  element: ElementId;
  role: string;
  portrait: string;
  tree: CharacterSkillTreeDefinition;
  /** 基础属性展示（来自 Combat Core 的初始玩家数值，不在这里改规则） */
  base: { health: number; mana: number; moveSpeed: string };
}

/** 所有起始角色免费开放。基础属性相同，元素、技能组合和成长路线各自独立。 */
export const CHARACTERS: CharacterProfile[] = [
  {
    id: EMBERWRIGHT_TREE.characterId,
    name: "织火者",
    title: "余烬的织者",
    description:
      "从焚毁的塔楼里走出的年轻织者。她以余烬为线、以熔核为结，习惯用一场小规模爆炸结束争论。",
    element: "fire",
    role: "近身爆发",
    portrait: "/assets/art/library/characters/silver-hair-wizard-portrait.png",
    tree: EMBERWRIGHT_TREE,
    base: { health: PLAYER_DEFAULTS.maxHp, mana: APPRENTICE_WAND.manaMax, moveSpeed: "标准" },
  },
  {
    id: FROSTBELL_TREE.characterId,
    name: "霜铃客",
    title: "雪线引路人",
    description: "雪路上的旅人一听见铃声就会停步。铃声过后，整片沼泽都会凝成冰面。",
    element: "ice",
    role: "控场减速",
    portrait: "/assets/art/library/characters/frostbell-portrait.png",
    tree: FROSTBELL_TREE,
    base: { health: PLAYER_DEFAULTS.maxHp, mana: APPRENTICE_WAND.manaMax, moveSpeed: "标准" },
  },
  {
    id: STORMCALLER_TREE.characterId,
    name: "引雷师",
    title: "风暴调律师",
    description: "她把旧观星台的引雷针改成了音叉。每次敲响，天边就有一声闷雷应和。",
    element: "lightning",
    role: "连锁清群",
    portrait: "/assets/art/library/characters/stormcaller-portrait.png",
    tree: STORMCALLER_TREE,
    base: { health: PLAYER_DEFAULTS.maxHp, mana: APPRENTICE_WAND.manaMax, moveSpeed: "标准" },
  },
];

export const DEFAULT_CHARACTER_ID = CHARACTERS[0].id;

export function isPlayableCharacter(id: string | undefined): id is string {
  return CHARACTERS.some((character) => character.id === id);
}

export function characterById(id: string): CharacterProfile {
  return CHARACTERS.find((character) => character.id === id) ?? CHARACTERS[0];
}

// ---------------------------------------------------------------------------
// 法术视图
// ---------------------------------------------------------------------------

export type ElementId = "fire" | "ice" | "lightning" | "arcane" | "poison";

export interface ElementView {
  id: ElementId;
  name: string;
  color: string;
  glow: string;
  description: string;
}

export const ELEMENTS: ElementView[] = [
  { id: "fire", name: "火", color: "#ff8a5c", glow: "rgba(255,110,70,0.55)", description: "灼烧、爆炸与持续燃烧。" },
  { id: "ice", name: "冰", color: "#8fd8ff", glow: "rgba(110,200,255,0.5)", description: "凝滞、穿透与低温碎裂。" },
  { id: "lightning", name: "雷", color: "#ffe083", glow: "rgba(255,220,120,0.5)", description: "高速、连锁与瞬时命中。" },
  { id: "arcane", name: "奥术", color: "#c29bff", glow: "rgba(170,120,255,0.55)", description: "纯粹的法力塑形，构筑的核心。" },
  { id: "poison", name: "自然", color: "#9be08a", glow: "rgba(140,220,130,0.45)", description: "荆棘、孢子与缓慢侵蚀。" },
];

export function elementOf(id: ElementId | undefined): ElementView {
  return ELEMENTS.find((element) => element.id === id) ?? ELEMENTS[3];
}

export type SpellKind = "projectile" | "modifier" | "multicast" | "trigger";

export const SPELL_KIND_NAMES: Record<SpellKind, string> = {
  projectile: "投射物",
  modifier: "修正器",
  multicast: "多重施法",
  trigger: "触发器",
};

export interface SpellView {
  id: string;
  name: string;
  kind: SpellKind;
  element: ElementView;
  manaCost: number;
  damage: number | null;
  speed: number | null;
  radius: number | null;
  lifetime: number | null;
  explosion: { radius: number; damage: number; falloff: number } | null;
  /** 修正器/多重施法/触发器的行为描述（全部由真实字段推导） */
  behavior: string[];
  summary: string;
}

function spellBehavior(spell: SpellDefinition): string[] {
  const notes: string[] = [];
  if (spell.kind === "modifier") {
    if (spell.damageMultiplier !== undefined) notes.push("伤害 ×" + spell.damageMultiplier);
    if (spell.speedMultiplier !== undefined) notes.push("速度 ×" + spell.speedMultiplier);
    if (spell.radiusMultiplier !== undefined) notes.push("体积 ×" + spell.radiusMultiplier);
    if (spell.lifetimeMultiplier !== undefined) notes.push("寿命 ×" + spell.lifetimeMultiplier);
    if (spell.homing) notes.push("追踪最近的敌人");
    if (spell.elementOverride) notes.push("转为" + elementOf(spell.elementOverride).name + "系");
  }
  if (spell.kind === "multicast") {
    const pattern = spell.formation;
    if (pattern) notes.push(({ fan: "扇形", ring: "环形", parallel: "平行" })[pattern.kind] + "编队");
    notes.push("额外抽取 " + spell.drawCount + " 张法术");
  }
  if (spell.kind === "trigger") {
    if (spell.hook === "on-hit") notes.push("命中敌人或地形时触发");
    if (spell.hook === "on-timer") {
      const delay = Math.min((spell.timerFrames ?? 0) / 60, spell.lifetime);
      notes.push("定时 " + Number(delay.toFixed(3)) + " 秒，提前命中则立即触发");
    }
    if (spell.hook === "on-death") notes.push("载体消散时触发，反弹途中保留载荷");
    notes.push("装入后续 " + spell.payloadDraws + " 发，施法时扣费");
  }
  const weave = "weave" in spell ? spell.weave : undefined;
  notes.push(...weaveNotes(weave));
  for (const [label, delta] of [["施法间隔", spell.castDelayDelta], ["充能时间", spell.rechargeDelta]] as const) {
    if (delta) notes.push(label + " " + (delta > 0 ? "+" : "") + Math.round(delta * 1000) + " 毫秒");
  }
  return notes;
}

export const SPELL_VIEWS: SpellView[] = Object.values(SPELLS).map(spell => {
  const projectile = spell.kind === "projectile" || spell.kind === "trigger" ? spell : undefined;
  const conversion = spell.kind === "modifier" ? spell.elementOverride : undefined;
  return {
    id: spell.id, name: spell.name, kind: spell.kind as SpellKind,
    element: elementOf(projectile?.element ?? conversion),
    manaCost: spell.manaCost,
    damage: projectile?.damage ?? null,
    speed: projectile ? Math.round(projectile.speed * 1000) / 1000 : null,
    radius: projectile?.radius ?? null,
    lifetime: projectile ? Math.round(projectile.lifetime * 1000) / 1000 : null,
    explosion: projectile?.explosion ?? null,
    behavior: spellBehavior(spell),
    summary: spell.description ?? spell.name,
  };
});

const spellIndex = new Map(SPELL_VIEWS.map(view => [view.id, view]));
const keywords = new Map(SPELL_VIEWS.map(s => [s.id, [
  s.id, s.name, s.element.name, SPELL_KIND_NAMES[s.kind], s.summary, ...s.behavior, manaLabel(s.manaCost),
].join(" ").toLowerCase()]));

export function matchesSpell(spell: SpellView, input: string) {
  const text = keywords.get(spell.id) ?? "";
  return input.trim().toLowerCase().split(/\s+/).every(part => text.includes(part));
}

export function spellView(id: string): SpellView | undefined {
  return spellIndex.get(id);
}

// ---------------------------------------------------------------------------
// 研究项目
// ---------------------------------------------------------------------------

/**
 * 研究项目：核心（progression-core）只提供「研究点 + 永久法术库」，
 * 没有项目树。这里的内容表是明确标注的**应用层内容**，
 * 不改变 library 的解锁规则：完成项目 = 扣材料与研究点 + 写入永久法术库。
 */
export interface ResearchCost {
  resources: Partial<ResourceWallet>;
  researchPoints: number;
}

export interface ResearchProject {
  id: string;
  spellId: string;
  name: string;
  element: ElementView;
  tier: number;
  cost: ResearchCost;
  requires: string[];
  description: string;
}

interface ProjectSeed {
  spellId: string;
  tier: number;
  requires: string[];
}

const PROJECT_SEEDS: ProjectSeed[] = [
  { spellId: "spell.spark_bolt", tier: 1, requires: [] },
  { spellId: "spell.spark", tier: 2, requires: ["research.spell.spark_bolt"] },
  { spellId: "spell.fireball", tier: 1, requires: [] },
  { spellId: "spell.quarry", tier: 1, requires: [] },
  { spellId: "spell.icicle", tier: 1, requires: [] },
  { spellId: "spell.spitter", tier: 1, requires: [] },
  { spellId: "spell.rubber", tier: 2, requires: ["research.spell.spitter"] },
  { spellId: "spell.bolt", tier: 2, requires: ["research.spell.spitter"] },
  { spellId: "spell.heavy", tier: 3, requires: ["research.spell.bolt"] },
  { spellId: "spell.trigger", tier: 2, requires: ["research.spell.spitter"] },
  { spellId: "spell.homing", tier: 2, requires: ["research.spell.spitter"] },
  { spellId: "spell.haste", tier: 2, requires: ["research.spell.spitter"] },
  { spellId: "spell.sharpen", tier: 1, requires: [] },
  { spellId: "spell.double", tier: 1, requires: [] },
  { spellId: "spell.triple", tier: 2, requires: ["research.spell.double"] },
  { spellId: "spell.thorn", tier: 1, requires: [] },
  { spellId: "spell.spore", tier: 2, requires: ["research.spell.thorn"] },
];

/** 按层级递增的材料/研究点表（初始研究点 3，第一项研究约 1 点即可完成） */
const TIER_COST: Record<number, ResearchCost> = {
  1: { resources: { ore: 3, "mana-crystal": 1 }, researchPoints: 1 },
  2: { resources: { ore: 13, "mana-crystal": 6 }, researchPoints: 3 },
  3: { resources: { ore: 25, "mana-crystal": 13, "special-crystal": 4 }, researchPoints: 5 },
};

/** 新分支沿用旧项目和费用。只引用原有的前置，旧档可直接沿已完成节点继续。 */
const branchRoots = {
  fire: "fireball", ice: "icicle", lightning: "spark", arcane: "spark_bolt", poison: "thorn",
} as const;

function extendResearch(view: SpellView): ProjectSeed {
  const spell = SPELLS[view.id];
  let tier = 1;
  let parent: string = branchRoots[view.element.id];
  if (spell.kind === "trigger") {
    tier = spell.payloadDraws > 1 ? 3 : 2;
    parent = "trigger";
  } else if (spell.kind === "multicast") {
    tier = spell.drawCount >= 4 ? 3 : spell.drawCount >= 2 ? 2 : 1;
    parent = tier === 3 ? "triple" : "double";
  } else if (spell.kind === "modifier") {
    tier = spell.manaCost >= 22 ? 3 : spell.manaCost > 9 || spell.manaCost < 0 ? 2 : 1;
    if (!spell.elementOverride) parent = spell.homing ? "homing" : "sharpen";
  } else {
    tier = view.manaCost >= 33 ? 3 : view.manaCost >= 15 ? 2 : 1;
  }
  return { spellId: view.id, tier, requires: tier > 1 ? ["research.spell." + parent] : [] };
}

const legacySeeds = new Set(PROJECT_SEEDS.map(s => s.spellId));
const studyPaths = PROJECT_SEEDS.concat(SPELL_VIEWS.filter(s => !legacySeeds.has(s.id)).map(extendResearch));

export const RESEARCH_PROJECTS: ResearchProject[] = studyPaths.map((seed) => {
  const view = spellView(seed.spellId);
  return {
    id: "research." + seed.spellId,
    spellId: seed.spellId,
    name: view ? view.name : seed.spellId,
    element: view ? view.element : elementOf("arcane"),
    tier: seed.tier,
    cost: TIER_COST[seed.tier] ?? TIER_COST[1],
    requires: seed.requires,
    description: view?.summary ?? "解析未知法术。",
  };
});

export function researchProject(id: string): ResearchProject | undefined {
  return RESEARCH_PROJECTS.find((project) => project.id === id || project.spellId === id);
}

export function projectForSpell(spellId: string): ResearchProject | undefined {
  return RESEARCH_PROJECTS.find((project) => project.spellId === spellId);
}

/**
 * 新档自带的织式。
 *
 * 第 43 轮可达性修复：原来只有两张纯电系弹，而元素反应里唯一的「湿润」来源是冰系，
 * 于是「雷打潮湿 → 导电连锁」这条协同在第一局**根本摸不到**，构筑差异退化成出手频率与单发权重。
 * 加入冰锥（8 法力 / 11 伤害，与火花弹同量级）后，玩家开局就同时握着「制造潮湿」与「引爆潮湿」两只手，
 * 反应链从第一次施法起就可达成——不需要先抽到某张随机升级、也不需要额外货币。
 */
export { STARTER_SPELL_IDS };
export const STARTER_PROJECT_IDS = STARTER_SPELL_IDS.map((id) => "research." + id);
export const INITIAL_LIBRARY = [...STARTER_SPELL_IDS];
export const INITIAL_RESEARCH_POINTS = 3;

/** 初始资源：新档初始值，明确不是从概念图抄来的数字 */
export const INITIAL_WALLET: Partial<ResourceWallet> = {
  ore: 8,
  "mana-crystal": 6,
  "special-crystal": 0,
};

export const RESOURCE_META: Record<ResourceId, { name: string; icon: string; description: string }> = {
  "mana-crystal": { name: "魔晶", icon: "crystal", description: "凝结的法力残渣，用于研究与解锁。" },
  ore: { name: "矿石", icon: "ore", description: "最常见的遗迹材料，几乎所有构筑都需要它。" },
  "special-crystal": { name: "特殊结晶", icon: "shard", description: "深层与 Boss 区才有的稀有结晶。" },
};

// ---------------------------------------------------------------------------
// 初始档案
// ---------------------------------------------------------------------------

export interface GameSettings {
  spellFlair?: import("../../game/fieldPreferences").SpellFlair;
  battleRate?: import("../../game/fieldPreferences").BattleRate;
  guideMode?: import("../../game/fieldPreferences").GuideMode;
  masterVolume: number;
  sfxVolume?: number;
  musicVolume?: number;
  quality: "low" | "medium" | "high";
  uiScale: number;
}

export const DEFAULT_SETTINGS: GameSettings = {
  masterVolume: 0.7,
  quality: "high",
  uiScale: 1,
};

export interface AdventureRecord {
  relic?: import("../relics/collection").RelicUse;
  battle?: import("../records").BattleTotals;
  /** 发行版 0.1 RC19 起记录，不从旧战绩反推路线。 */
  voyage?: import("../../game/expedition/ascent").VoyageResult;
  runId: string;
  characterId: string;
  characterName: string;
  startedAt: number;
  endedAt: number;
  survivedSeconds: number;
  kills: number;
  level: number;
  outcome: "victory" | "gameover" | "abandoned";
  bossDefeated: boolean;
  granted: ResourceWallet;
  lost: ResourceWallet;
  researchPoints: number;
  note: string;
}

export interface ExplorationRecord {
  firstSeenAt: number;
  count: number;
}

export interface HubProfile {
  version: 1;
  nickname: string;
  accountId: string | null;
  accountMode: "cloud" | "local";
  createdAt: number;
  selectedCharacterId: string;
  /** 每位织者独立计算完成的冒险。历史只保留最近 50 条，不能用历史长度代替。 */
  characterRuns?: Record<string, number>;
  bestiary?: import("../../game/encounterNotes").Bestiary;
  selectedFamiliarId?: string;
  /**
   * 已拥有的法杖 id（第 43 轮：法杖构筑深度）。
   *
   * 为什么是**可选**字段：
   * - 老档没有它，读档时按 `ownedWandIdsOf()` 兜底成默认池，不能因为缺字段开不了局；
   * - 也不 bump `version`、不走迁移——为一份"可选装备列表"改存档格式不值当，
   *   新写入的档自然带上该字段，旧档读出来再写回就补齐了。
   */
  ownedWandIds?: string[];
  /** 出发前选中的法杖；缺失或指向未拥有的 id 时回退 STARTING_WAND */
  selectedWandId?: string;
  selectedWandInstanceId?: string;
  wandCollection?: WandCollectionSave;
  meta: MetaProgressionState;
  research: { completed: string[]; target?: string };
  campaign?: import("../growth/campaign").Campaign;
  daily?: import("../daily").DailyBook;
  records?: import("../records").Career;
  relics?: import("../relics/collection").RelicCollection;
  achievements: Record<string, number>;
  history: AdventureRecord[];
  /** 已结束的真实冒险槽。删档失败或浏览器禁用 localStorage 时同样挡住旧局。 */
  closedAdventureSlots?: string[];
  /** 在只有一份大厅档案的浏览器里，成功接管过的无后缀旧槽。 */
  adoptedAdventureSlots?: string[];
  exploration: Record<string, ExplorationRecord>;
  lastRegion: { label: string; biomeId: string; discoveredAt: number } | null;
  settings: GameSettings;
  facilityUpgrades: number;
  stats: { runs: number; victories: number; totalKills: number; bestSurvival: number };
}

function initialStash() {
  const stash = createInventory(16);
  let next = addItem(stash, ITEM_CATALOG["item.heal-potion"], 2).inventory;
  next = addItem(next, ITEM_CATALOG["item.relic-case"], 1).inventory;
  return next;
}

export function createInitialProfile(nickname: string, accountId: string | null, mode: "cloud" | "local"): HubProfile {
  const meta = createMetaProgressionState({
    talents: createTalentState(1),
    library: createSpellLibrary(INITIAL_LIBRARY, INITIAL_RESEARCH_POINTS),
    characters: Object.fromEntries(CHARACTERS.map(({ id, tree }) => [id, createCharacterProgress(tree, 1)])),
    stashCapacity: 16,
    resources: createSettlementState(INITIAL_WALLET),
  });
  meta.stash = initialStash();
  return normalizeProfile({
    version: 1,
    nickname,
    accountId,
    accountMode: mode,
    createdAt: Date.now(),
    selectedCharacterId: DEFAULT_CHARACTER_ID,
    characterRuns: Object.fromEntries(CHARACTERS.map(({ id }) => [id, 0])),
    meta,
    research: { completed: [...STARTER_PROJECT_IDS] },
    achievements: {},
    history: [],
    exploration: {},
    lastRegion: null,
    settings: { ...DEFAULT_SETTINGS },
    facilityUpgrades: 0,
    stats: { runs: 0, victories: 0, totalKills: 0, bestSurvival: 0 },
    // 新档就带着两把杖：不给选择，「选杖」这个决策对新号根本不存在。
    // 两把杖的差异必须是"结构性的"：学徒 5 槽无 Always Cast，圣咏 3 槽带 Always Cast，
    // 只差一个洗牌标记的杖不构成决策，玩家不会为它改构筑。
    ownedWandIds: [...DEFAULT_OWNED_WAND_IDS],
    selectedWandId: STARTING_WAND.id,
  });
}

// ---------------------------------------------------------------------------
// 任务与成就（应用层目标，全部基于真实进度计算）
// ---------------------------------------------------------------------------

export interface QuestView {
  id: string;
  title: string;
  description: string;
  target: number;
  progress: number;
  unit: string;
  link: string;
}

function talentRanks(profile: HubProfile): number {
  return Object.values(profile.meta.talents.ranks).reduce((sum, rank) => sum + rank, 0);
}

function skillPoints(profile: HubProfile): number {
  return Object.values(profile.meta.characters).reduce((sum, progress) => sum + progress.unlocked.length, 0);
}

export function questsFor(profile: HubProfile): QuestView[] {
  return [
    {
      id: "quest.talent",
      title: "点亮第一个天赋",
      description: "在「全局天赋」里点出一级，所有角色都会共享这份成长。",
      target: 1,
      progress: talentRanks(profile),
      unit: "级",
      link: "/talents",
    },
    {
      id: "quest.research",
      title: "完成第一项法术研究",
      description: "在魔法工坊解析一个新的织式，让永久法术库多一张牌。",
      target: 1,
      progress: Math.max(0, profile.research.completed.length - STARTER_PROJECT_IDS.length),
      unit: "项",
      link: "/workshop/research",
    },
    {
      id: "quest.adventure",
      title: "完成一次冒险",
      description: "进入遗迹，完成一次冒险并返回大厅。",
      target: 1,
      progress: profile.stats.runs,
      unit: "次",
      link: "/adventure/prepare",
    },
    {
      id: "quest.skill",
      title: "解锁一个角色技能",
      description: "选择一名织者，在技能树里强化 E 或 Q。",
      target: 1,
      progress: skillPoints(profile),
      unit: "个",
      link: "/characters/" + characterById(profile.selectedCharacterId).id + "/skills",
    },
    {
      id: "quest.stash",
      title: "扩建仓库",
      description: "在魔法工坊消耗矿石，扩充一次仓库容量。",
      target: 1,
      progress: profile.facilityUpgrades > 0 ? 1 : 0,
      unit: "次",
      link: "/workshop/facilities",
    },
  ];
}

export interface AchievementView {
  id: string;
  title: string;
  description: string;
  target: number;
  unit: string;
  progress: (profile: HubProfile) => number;
}

export const ACHIEVEMENTS: AchievementView[] = [
  {
    id: "achievement.first-run",
    title: "初次踏入",
    description: "完成第一次冒险并返回遗迹大厅。",
    target: 1,
    unit: "次",
    progress: (profile) => profile.stats.runs,
  },
  {
    id: "achievement.survivor",
    title: "风暴幸存者",
    description: "单局存活 180 秒以上。",
    target: 180,
    unit: "秒",
    progress: (profile) => Math.floor(profile.stats.bestSurvival),
  },
  {
    id: "achievement.hunter",
    title: "遗迹清道夫",
    description: "累计击杀 50 个敌人。",
    target: 50,
    unit: "个",
    progress: (profile) => profile.stats.totalKills,
  },
  {
    id: "achievement.scholar",
    title: "织式学者",
    description: "解锁 5 个永久法术。",
    target: 5,
    unit: "个",
    progress: (profile) => profile.meta.library.unlocked.length,
  },
  {
    id: "achievement.talented",
    title: "天赋织者",
    description: "全局天赋累计点亮 5 级。",
    target: 5,
    unit: "级",
    progress: (profile) => talentRanks(profile),
  },
  {
    id: "achievement.victory",
    title: "凯旋",
    description: "完成一次胜利撤离。",
    target: 1,
    unit: "次",
    progress: (profile) => profile.stats.victories,
  },
];

/** 供界面展示的已解锁探查记录（真实地点类型来自 worldgen-core） */
export const EXPLORATION_NAMES: Record<string, string> = {
  spawn: "旅者营地",
  boss_lair: "最终 Boss 巢穴",
  extraction: "撤离信标",
  hidden_vault: "封印宝库",
  arcane_ruin: "魔法遗迹",
  ore_vein: "专属矿脉",
  elite_nest: "精英巢穴",
};

export const WAND_CATALOG = WANDS;
export const STARTING_WAND = APPRENTICE_WAND;

/* ------------------------------------------------------------------ *
 * 法杖拥有与解锁（第 43 轮 · 法杖构筑深度）
 *
 * 设计边界：
 * - 静态 id 来自 WANDS，动态掉落只按玩家自己的生成参数还原；
 * - 解锁条件只读已有的 `stats.victories`，不引入新货币、不改结算公式；
 * - wand.sandbox 是调试杖（回蓝 120），**不进玩家池**，否则它会变成无脑最优解。
 * ------------------------------------------------------------------ */

/** 玩家可以真正持有的法杖（调试杖排除在外） */
export const PLAYER_WAND_IDS = [
  "wand.apprentice",
  "wand.gambler",
  "wand.chantry",
  "wand.croupier",
] as const;

/**
 * 新档默认拥有的法杖。
 *
 * 不能只给初始杖：那样「选杖」这件事对新号根本不存在。
 * 这里给一把手感完全不同的赌徒杖（洗牌 + 法力池更大），
 * 让玩家第一局就能感知「洗牌 vs 顺序」的差别。
 */
export const DEFAULT_OWNED_WAND_IDS: readonly string[] = ["wand.apprentice", "wand.chantry"];

/** 结算时按胜利次数补发的法杖（唯一真源；UI 直接读它展示"还差几次"） */
export interface WandUnlockRule {
  wandId: string;
  victories: number;
  note: string;
}

export const WAND_UNLOCK_RULES: readonly WandUnlockRule[] = [
  { wandId: "wand.gambler", victories: 1, note: "首次通关后解锁（洗牌杖：同一套法术、不同的出手顺序）" },
  { wandId: "wand.croupier", victories: 3, note: "累计 3 次通关后解锁（洗牌 + Always Cast）" },
];

/**
 * 读档兜底：把任意来源的档案收敛成「合法的已拥有法杖列表」。
 *
 * 必须同时满足：至少含 STARTING_WAND、过滤掉不存在的 id、过滤掉调试杖。
 * 老档（没有该字段）与脏档（手改过存档）都会走这里，不允许抛错。
 */
export function ownedWandIdsOf(
  profile: (Pick<HubProfile, "ownedWandIds"> & { stats?: { victories?: number } }) | undefined,
): string[] {
  const valid = new Set<string>(PLAYER_WAND_IDS);
  const raw = profile?.ownedWandIds;
  // **并集**语义：已有字段里的合法 id 一律保留，绝不能"重建列表"把玩家手里的杖洗掉。
  // 曾经这里用 PLAYER_WAND_IDS 重新过滤，等于把"字段里有什么"降级成"默认池有什么"，
  // 玩家的常驻法杖会在一进一出之间静默消失——方向是反的。
  const owned = new Set<string>(
    Array.isArray(raw) ? raw.filter((id): id is string => typeof id === "string" && valid.has(id)) : [],
  );
  // 按战绩应得的也并进来：字段缺失的老档不会因此丢掉已经打出来的解锁
  const victories = profile?.stats?.victories ?? 0;
  for (const rule of WAND_UNLOCK_RULES) {
    if (victories >= rule.victories) owned.add(rule.wandId);
  }
  // 初始杖永远保底，保证任何档都至少有一把能开局的杖
  owned.add(STARTING_WAND.id);
  // 输出顺序固定按玩家池声明顺序，保证 UI 不因读档顺序抖动
  return PLAYER_WAND_IDS.filter((id) => owned.has(id));
}

/** 结算补发：按 stats.victories 解锁法杖；没有新解锁时**原样返回**，避免无意义重渲染/重存档 */
export function withWandUnlocks(profile: HubProfile): HubProfile {
  const owned = ownedWandIdsOf(profile);
  const earned = WAND_UNLOCK_RULES.filter(
    (rule) => profile.stats.victories >= rule.victories && !owned.includes(rule.wandId),
  ).map((rule) => rule.wandId);
  if (earned.length === 0) return profile;
  return { ...profile, ownedWandIds: [...owned, ...earned] };
}

/**
 * 把任意档案收敛成「法杖字段合法」的档案（单一收口点）。
 *
 * 为什么放在 setProfile 里而不是每个读档分支各写一遍：
 * 档案进入内存的路径不止一条（新档、普通读档、续玩存档覆盖），
 * 少补一条就会出现"进得了大厅、进不了准备界面"的半坏档。
 * 已合法时**原样返回**，不制造无意义的新对象（否则每次 setProfile 都会触发重存）。
 */
export function normalizeWandFields(profile: HubProfile): HubProfile {
  const owned = ownedWandIdsOf(profile);
  const picked = wandById(profile.selectedWandId, profile).id;
  const selected = owned.includes(picked) || picked.startsWith("wand.loot.") ? picked : owned[0];
  const sameOwned =
    profile.ownedWandIds?.length === owned.length &&
    profile.ownedWandIds.every((id, index) => id === owned[index]);
  if (sameOwned && profile.selectedWandId === selected) return profile;
  return { ...profile, ownedWandIds: owned, selectedWandId: selected };
}

/**
 * 初始法术的**只增不减**迁移（第 43 轮收尾）。
 *
 * 背景：`INITIAL_LIBRARY` 后来扩进了冰锥（没有它，元素反应在真实对局里不可达）。
 * 但新档走 `createSpellLibrary(INITIAL_LIBRARY, …)` 才拿得到，**既有档案的 `library.unlocked` 是一份旧快照**，
 * 老玩家永远补不上——Tester 复验时老档首局槽位仍只有两张电系弹，一个反应都打不出来。
 *
 * 规则：
 * - **只增不减**：已有的解锁一个都不删，顺序原样保留，缺的只往**末尾**追加；
 * - **幂等**：没有缺失时返回同一个对象引用，避免每次读档都触发一次重存；
 * - 不碰 `version`、不碰槽位、不碰研究点。
 */
export function normalizeStarterSpells(profile: HubProfile): HubProfile {
  const unlocked = profile.meta?.library?.unlocked;
  if (!Array.isArray(unlocked)) return profile;
  const known = new Set(unlocked);
  const missing = INITIAL_LIBRARY.filter((id) => !known.has(id));
  const next = missing.length ? [...unlocked, ...missing] : unlocked;
  const done = Array.isArray(profile.research?.completed) ? profile.research.completed : [];
  const recorded = new Set(done);
  const add: string[] = [];
  // 已在永久库里的法术不能因旧研究表缺项而再次收费。只补记录，不解锁任何额外内容。
  for (const id of next) {
    const project = projectForSpell(id);
    if (project && !recorded.has(project.id)) {
      add.push(project.id);
      recorded.add(project.id);
    }
  }
  if (!missing.length && !add.length && done === profile.research?.completed) return profile;
  return {
    ...profile,
    research: { ...profile.research, completed: [...done, ...add] },
    meta: {
      ...profile.meta,
      library: { ...profile.meta.library, unlocked: next },
    },
  };
}

/** 单角色旧档的总战绩属于织火者。多角色档缺少计数时，只认有明确归属的战绩。 */
export function completedCharacterRuns(profile: HubProfile, id: string): number {
  const saved = profile.characterRuns?.[id];
  if (saved !== undefined && Number.isSafeInteger(saved) && saved >= 0) return saved;
  const finish = (profile.history ?? []).filter(entry => entry.outcome === "victory" || entry.outcome === "gameover");
  if (id === DEFAULT_CHARACTER_ID && !profile.characterRuns &&
      Object.keys(profile.meta.characters ?? {}).every(key => key === DEFAULT_CHARACTER_ID) &&
      finish.every(entry => !entry.characterId || entry.characterId === DEFAULT_CHARACTER_ID) &&
      Number.isSafeInteger(profile.stats?.runs) && profile.stats.runs >= 0) return profile.stats.runs;
  return new Set(finish.filter(entry => entry.characterId === id).map(entry => entry.runId)).size;
}

/** 仅补缺失的角色、独立局数和无效选择，已有等级、节点顺序和其他旧条目保持原样。 */
export function normalizeCharacterFields(profile: HubProfile): HubProfile {
  let book = profile.meta.characters ?? {};
  let counts = profile.characterRuns;
  for (const { id, tree } of CHARACTERS) {
    if (!book[id]) book = { ...book, [id]: createCharacterProgress(tree, 1) };
    const runs = completedCharacterRuns(profile, id);
    if (counts?.[id] !== runs) counts = { ...counts, [id]: runs };
  }
  const selectedCharacterId = characterById(profile.selectedCharacterId).id;
  if (book === profile.meta.characters && counts === profile.characterRuns &&
      selectedCharacterId === profile.selectedCharacterId) return profile;
  return {
    ...profile, selectedCharacterId, characterRuns: counts,
    meta: book === profile.meta.characters ? profile.meta : { ...profile.meta, characters: book },
  };
}

/** 新档、普通读取、续玩恢复统一收口，所有补全都必须幂等。 */
export function normalizeProfile(profile: HubProfile): HubProfile {
  let base = normalizeCharacterFields(normalizeStarterSpells(normalizeWandFields(profile)));
  const target = base.research?.target;
  if (target !== undefined && (!RESEARCH_PROJECTS.some(p => p.id === target) ||
      base.research.completed.includes(target))) {
    const research = { ...base.research };
    delete research.target;
    base = { ...base, research };
  }
  const saved = base.wandCollection;
  const instances: WandInstance[] = [];
  const ids = new Set<string>();
  let unchanged = saved?.version === 1 && Array.isArray(saved.instances);
  for (const item of unchanged ? saved!.instances : []) {
    if (!item || typeof item.instanceId !== "string" || !item.instanceId ||
        ids.has(item.instanceId) || typeof item.templateId !== "string" || !Array.isArray(item.slots)) {
      unchanged = false;
      continue;
    }
    const template = wandById(item.templateId, base);
    if (template.id !== item.templateId) {
      unchanged = false;
      continue;
    }
    ids.add(item.instanceId);
    const slots = ownedSlots(item.slots, template.capacity, base.meta.library.unlocked);
    if (sameSlots(item.slots, slots)) instances.push(item);
    else {
      unchanged = false;
      instances.push({ ...item, slots });
    }
  }
  // 新建/旧档迁移/战绩解锁都走这里，玩家主动保存的空杖不能被重填。
  for (const id of base.ownedWandIds ?? []) {
    if (instances.some((item) => item.templateId === id)) continue;
    const slots = ownedSlots(STARTER_SPELL_IDS, WANDS[id].capacity, base.meta.library.unlocked);
    instances.push(makeInstance(instances, id, slots, "start", base.createdAt ?? 0));
    unchanged = false;
  }
  const selected = instances.find((item) => item.instanceId === base.selectedWandInstanceId)
    ?? instances.find((item) => item.templateId === base.selectedWandId) ?? instances[0];
  const unlockedTemplates = [...new Set(instances.map((item) => item.templateId))];
  // 旧档可缺此表。损坏字段不能让胜利结算在 new Set 时抛错，也不能丢掉仍有效的领取记录。
  const rawGrants = saved?.grantedRunWandIds;
  const grantedRunWandIds = Array.isArray(rawGrants)
    ? rawGrants.filter((id) => typeof id === "string" && id.length > 0) : [];
  if (rawGrants !== undefined && (!Array.isArray(rawGrants) || rawGrants.length !== grantedRunWandIds.length)) {
    unchanged = false;
  }
  if (unchanged && selected.instanceId === base.selectedWandInstanceId &&
      selected.templateId === base.selectedWandId && Array.isArray(saved?.unlockedTemplates) &&
      sameSlots(saved.unlockedTemplates, unlockedTemplates)) return base;
  return {
    ...base,
    selectedWandInstanceId: selected.instanceId,
    selectedWandId: selected.templateId,
    wandCollection: { ...saved, version: 1, instances, unlockedTemplates, grantedRunWandIds },
  };
}

function sameSlots(a: readonly (string | null)[], b: readonly (string | null)[]): boolean {
  return a.length === b.length && a.every((id, index) => id === b[index]);
}

function makeInstance(
  instances: WandInstance[], templateId: string, slots: (string | null)[],
  source: WandInstance["source"], now: number,
): WandInstance {
  // 同一批发放可能在同一毫秒执行，尾码碰撞时向前取一个未占用的标识。
  let stamp = now;
  let instanceId = newWandInstanceId(stamp);
  while (instances.some((item) => item.instanceId === instanceId)) instanceId = newWandInstanceId(++stamp);
  return { instanceId, templateId, slots, source, acquiredAt: now, updatedAt: now };
}

/** 只消费同一份胜利凭据，不增加材料、研究点、战绩或解锁未研究的法术。 */
export function grantRunWands(profile: HubProfile, runId: string, drops: readonly RunWandReward[]): HubProfile {
  const receipt = profile.meta.resources.receipts[runId];
  if (!receipt || receipt.runId !== runId || receipt.outcome !== "extracted" || !drops.length) return profile;
  const base = normalizeProfile(profile);
  const saved = base.wandCollection!;
  const instances = [...saved.instances];
  const recipes = { ...saved.recipes };
  const granted = new Set(saved.grantedRunWandIds);
  const before = granted.size;
  let records = base.records;
  const signatures = new Set(instances.map((item) => slotsSignature(item.templateId, item.slots)));
  for (const { runWandId, templateId, recipe, slots } of drops) {
    if (runWandId !== runId + ":" + templateId || granted.has(runWandId)) continue;
    const template = lootTemplate(templateId, recipe);
    if (!template) continue;
    granted.add(runWandId);
    recipes[templateId] = { ...recipe };
    const owned = ownedSlots(slots, template.capacity, base.meta.library.unlocked);
    const signature = slotsSignature(templateId, owned);
    if (signatures.has(signature)) continue;
    signatures.add(signature);
    const carried = makeInstance(instances, templateId, owned, "loot", receipt.settledAt);
    instances.push(carried);
    records = carriedRecord(records, runWandId, carried.instanceId);
  }
  if (granted.size === before) return profile;
  return normalizeProfile({
    ...base,
    ...(records && { records }),
    wandCollection: { ...saved, instances, recipes, grantedRunWandIds: [...granted] },
  });
}

/** 按 id 取法杖；非法 id 返回 STARTING_WAND（UI 与读档共用同一兜底） */
export function wandById(id: string | null | undefined, profile?: HubProfile | null) {
  const template = id && (PLAYER_WAND_IDS as readonly string[]).includes(id)
    ? WANDS[id] : (id && lootTemplate(id, profile?.wandCollection?.recipes?.[id])) || STARTING_WAND;
  return profile ? licensedWand(template, profile.meta.library.unlocked) : template;
}

/** 准备界面用的法杖差异摘要：至少露出 容量 / 法力 / 冷却 / 洗牌 / Always Cast 五项 */
export function wandTraitSummary(wand: (typeof WANDS)[string]): string[] {
  const traits = [
    "容量 " + String(wand.capacity),
    "法力 " + String(wand.manaMax),
    "冷却 " + wand.castDelay.toFixed(2) + "s",
  ];
  traits.push(wand.shuffle ? "洗牌" : "顺序固定");
  const alwaysCast = (wand.alwaysCast ?? []).filter((id) => id !== null).length;
  traits.push(alwaysCast > 0 ? "Always Cast ×" + String(alwaysCast) : "无 Always Cast");
  return traits;
}

export const DIFFICULTY_LABELS: Record<string, string> = {
  low: "低",
  medium: "中",
  high: "高",
  ultra: "极高",
};

export function formatSeconds(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  const minutes = Math.floor(total / 60);
  const rest = total % 60;
  return String(minutes).padStart(2, "0") + ":" + String(rest).padStart(2, "0");
}
