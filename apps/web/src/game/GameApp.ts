import { exposeInspection } from "./inspection";
import { FamiliarView } from "./familiarView";
import type { AdventureKit } from "./save/types";
import { Engine, type Scene } from "../render/runtime";
import {
  applyUpgrade,
  clearSlot as clearWandSlot,
  setAlwaysCast as setWandAlwaysCast,
  moveAlwaysCastToSlot as moveWandAlwaysToSlot,
  moveSlotToAlwaysCast as moveWandSlotToAlways,
  createCombatState,
  drainEvents,
  pendingTelegraphs,
  moveFromInventory,
  resolveCastIntent,
  PLAYER_DEFAULTS,
  type CastIntent,
  type ControlMode,
  pauseRun,
  resumeRun,
  spawnEnemy,
  skillCooldownSnapshot,
  swapSlots,
  type CombatEvent,
  type CombatState,
  type WeaponContext,
  equipWandFromStash,
  storeWand as storeWandToStash,
  type WandInstance,
} from "@spellweft/combat-core";
import { keeperStatus } from "./keeper";
import { creatureKey, noteSightings, type EncounterNotes } from "./encounterNotes";
import { biomeEnemyLabels, enemyDrops, keeperForBiome, rosterForBiome, stagesForBiome } from "./biomeContent";
import { registerSpawnHook, runSpawnHooks } from "./r43Hooks";
import { bossSpawnHook } from "./boss/index";
import { beginExpedition, expedition, recordedVoyage, seals } from "./expedition/progress";
import { ordinary, type AscentChoice, type VoyageFacts } from "./expedition/ascent";
import { enduranceDescription } from "./expedition/endurance";
import { refineDrops } from "./expedition/salvage";
import { startSigil } from "./expedition/startSigil";
import { resumeEclipse, eclipseStatus } from "./expedition/eclipse";
import { EclipseView } from "./expedition/eclipse/view";
import { currentVigil, earnedBeats, guarding } from "./expedition/vigilJourney";
import { VigilArt } from "./expedition/vigilArt";
import { FinaleSequence, lastLook } from "./finale/sequence";
import { FinaleArt } from "./finale/art";
import { resumeVigil } from "./expedition/vigil";
import { AscentMarks } from "./expedition/ascentMarks";
import { canCross, curtainStep, waitingForWorld } from "./passage/route";
import { RealmClimate } from "./passage/climate";
import { guideMode, spellFlair, spellLight, type GuideMode, type SpellFlair } from "./fieldPreferences";
import { afterRelicSkill, afterRelicStep, attachRelic, clearRelicScene, readRelic } from "./relics";
import { RelicView } from "./relics/view";
import type { EquippedRelic } from "./relics/catalog";
import { reserveSites } from "./expedition/reservations";
import { hasOpenChest, nearSite, beforeJourneyStep, recordHunt, useSite, type JourneyPort } from "./expedition/runtime";
import { readJourney, routePois, sceneFrame, type VigilChart } from "./expedition/readout";
import { expeditionWaves } from "./expedition/waves";
import { ExpeditionScenery } from "./expedition/scenery";
import { TrailFeedback } from "./expedition/feedback";
import { WardView } from "./expedition/wards/view";
import { guardReadout,wardFrame } from "./expedition/wards/director";
import { BattleResponse } from "./battleResponse";
import { bossDevApplyPlayer, bossDevApplySpawn, bossDevEnabled, bossProbe, bossProbeInstall } from "./boss/devBoss";
import { runWandRewards, type RunWandReward, type WandBootSnapshot, type WandRun } from "../hub/data/wandCollection";
import { VfxManager } from "../vfx/VfxManager";
import { criticalProfile } from "@spellweft/combat-core";
import { HitLabels } from "./critical/HitLabels";
import { ImpactFeedback } from "./feedback/impact";
import { Riposte, ripostePlan } from "./draft/riposte";
import { battleRate, type BattleRate } from "./fieldPreferences";
import { toVfxEvents } from "../vfx/combatCompat";
import {
  APPRENTICE_WAND,
  ENEMY_ROSTER,
  RUN_SETTINGS,
  SPAWN_CONFIG,
  SPELL_ENGINE_BUILDS,
  WAND_PRESETS,
  WAND_VARIANTS,
  WANDS,
  archetypeLabel,
  generateWandLoot,
  rarityLabel,
  type WandLoot,
  type WandLootOptions,
} from "@spellweft/game-data";
import {
  computeSkillRuntime,
  EMBERWRIGHT_TREE,
  type CharacterProgressState,
  type CharacterSkillTreeDefinition,
} from "@spellweft/progression-core";
import { createWandState, diffPreviews, previewWandCycle, type ProjectileDiff, type WandBuild, type WandDefinition, type WandPreview, type WandRuntimeState } from "@spellweft/spell-core";
import { freezeCharacter, treeForWeaver } from "./characterSnapshot";
import { upgradeForecast } from "./rewards";
import { castAdventureSkill, onRewardInterruption, stepAdventure, traitsFor } from "./draft/adventure";
import { gifts } from "./draft/gifts";
import { knownSpells, licensedLoot, licensedWand, STARTER_SPELL_IDS } from "./draft/known";
import { adventureRewards, limitOldRun } from "./draft/library";
import { battleRecord, COMBO_WINDOW, liveCombo, recordLoot, recordStep, startLedger } from "./records/ledger";
import { fired } from "./draft/resonance/beat";
import { currentScore, forecastLinks, latestCue, paintResonance, resonanceView } from "./draft/resonance/score";
import { PLAY_SPELLS } from "./draft/pacedSpells";
import { adventureSpawn, localWaves, wavePressure } from "./draft/waves";
import { readNearbyTerrain } from "./nearbyTerrain";
import { buildSkillSpec, skillNameOf, type SkillHudEntry } from "./characterSkills";
import {
  WorldRuntime,
  altarOffer,
  bearingTo,
  biomeExplorationInfo,
  nestClearHarvest,
  objectiveState,
  objectivesForWorld,
  outcomeFor,
  PLAYER_TERRAIN_FOOTPRINT,
  type LocationProgress,
  type ObjectiveDef,
  type RuntimeLocation,
} from "@spellweft/world-runtime";
import type { SaveSummary } from "@spellweft/save-core";
import { AdventureScratchStore } from "./save/chunkStore";
import {
  AdventureSaveService,
  SessionChunkStore,
  SimulationGate,
  emptyScratch,
  runIdFor,
  type RestoredRuntime,
  type SaveTarget,
} from "./save/index";
import {
  clearAutosaveStatus,
  createAutosaveController,
  createSerialSaveChain,
  describeAutosaveStatus,
  shouldAutosave,
  type AutosaveController,
  type SerialSaveChain,
} from "./save/autosave";
import {
  hud,
  type HudMapPoi,
  type HudMapState,
  type HudObjective,
  type HudPreview,
  type HudWandListItem,
  type HudWandOfferView,
  type HudWandStat,
} from "../ui/hud";
import { distinguishSites, objectiveWords } from "../ui/battleHud/siteNames";
import { coachVisible, TipTracker, type TipId } from "../ui/tips";
import { AimRig } from "./aim";
import { createArenaScene } from "./arenaScene";
import { CombatAudioBinding } from "../audio/combatAudio";
import { gameAudio, type GameAudioService } from "../audio/GameAudioService";
import { bridge, type GameActions } from "./bridge";
import { CameraRig } from "./cameraRig";
import { EffectSystem } from "./effects";
import { Input } from "./input";
import { LocationMarkers } from "./locationMarkers";
import { ExplorationLedger } from "./explorationRuntime";
import { encounterCleared } from "./encounterRule";
import { readTerrainCell } from "./terrainProbe";
import { encounterPositions } from "./encounterPlacement";
import { tagEncounterEnemy } from "./encounterBook";
import { FrameCadence, frameTiming, visualTime } from "./frameTiming";
import { PerfMonitor } from "./perf";
import { SceneViews, ELEMENT_COLORS } from "./views";
import { ArtLibrary } from "./artAssets";
import { CharacterSprites } from "./characterSprites";
import { guidePassage } from "./passageInput";
import { BossView } from "./bossView";
import { EnemyTelegraphView } from "./enemyTelegraphView";
import { ContactShadows, type ShadowTarget } from "./contactShadows";
import { Airborne } from "./airborne";
import { LivingVerge } from "./biomes/livingVerge";
import { SurfaceView } from "./visual/surfaces/SurfaceView";
import { ForestMaterials } from "./forestMaterials";
import { CharacterAnimLibrary } from "./visual/assets/characterAnimAssets";
import { CharacterVisuals } from "./visual/characters/characterVisuals";
import { FolioActors } from "./visual/folio/actors";
import { PropScatter } from "./propScatter";
import { equipmentDisplay, previewDisplay, slotViews, spellViews } from "./presentation/loadout";
import { WorldTerrainView } from "./worldScene";
import { biomeOfChunk } from "./terrainArt";
import { WorldBridge } from "./worldBridge";

/** 固定时间步长：逻辑永远以 1/60 秒推进，渲染帧率不影响模拟结果 */
const FIXED_DT = 1 / 60;
/** 单帧最多补算的步数，避免低帧率时出现「追帧雪崩」 */
const MAX_STEPS_PER_FRAME = 5;

/**
 * 游玩中的自动存档间隔（秒）。
 * 此前只有「保存并退出」会写局内存档，玩家直接刷新页面就丢进度，
 * 大厅「继续冒险」随之不可用（ISSUE-20261102-002 / 027）。
 */
const AUTOSAVE_INTERVAL_SECONDS = 10;
/** 受伤红闪每秒衰减速度 */
const HURT_FLASH_DECAY = 2.4;
/** 教学提示自动收起的秒数 */
const TIP_DURATION = 5.5;
/**
 * 玩家周围预加载的区块半径（区块）。
 * 2 → 5×5 = 25 个区块（160×160 世界单位）。这个半径必须大于「玩家一帧能走多远 +
 * 相机视野」，否则玩家会走到未加载边界被当成墙挡住。
 */
const STREAM_RADIUS_CHUNKS = 2;
/** 每帧最多生成几个新区块：单区块生成+烘焙 4~8ms，一次补多了会掉帧 */
const STREAM_BUDGET_PER_FRAME = 1;
/**
 * 逐出半径（区块）：只有超出它的区块才释放内存。
 *
 * 必须明显大于预加载半径（2），两者之间就是**滞回带**：
 * 玩家在区块边界来回走时，区块不会「刚卸载就要重新加载」。
 * 取 6 是因为一屏大约看到 3 个区块，6 个区块（384 世界单位）足够让回头的玩家
 * 在还没看到空白之前就把它重新拉回来。
 */
const EVICT_RADIUS_CHUNKS = 6;
/** 常驻区块硬上限：超过它就按最远优先逐出（内存兜底，防止玩家绕圈探索时无上限增长） */
const MAX_RESIDENT_CHUNKS = 96;
const STREAK_SECONDS = COMBO_WINDOW;

/**
 * 数字键切换的调试构筑。
 * 1–5 是 P0 的五个验收构筑（A–E），6–9 是 P-1 的调试预设：
 * 把验收构筑放在最前面，是因为「按 3 就能看到多重施法」比翻文档更快。
 */
const DEBUG_PRESETS: { id: string; label: string; wandId: string; slots: (string | null)[] }[] = [
  ...SPELL_ENGINE_BUILDS.map((build) => ({
    id: build.id,
    label: build.label,
    wandId: build.wandId,
    slots: build.slots,
  })),
  ...WAND_PRESETS.map((preset) => ({
    id: preset.id,
    label: preset.label,
    wandId: preset.build.wandId,
    slots: preset.build.slots,
  })),
];

/**
 * 法杖特性的人话说明（HUD 标签）。
 *
 * spell-core 里两套语义都已实现，这里只是把它们翻译成玩家看得见的两三个字——
 * 少了这一层，洗牌与 Always Cast 在游戏里就永远是「代码里有、体验里没有」。
 */
/** 任意异常 → 一句能给玩家看的话（存档链路上的 catch 都用它） */
function messageOf(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

/** 存档体积的人话描述：分片按压缩后算，信封单独标出来 */
function formatBytes(report: { envelopeBytes?: number; storedChunkBytes?: number }): string {
  const envelope = report.envelopeBytes ?? 0;
  const chunks = report.storedChunkBytes ?? 0;
  return "存档 " + String(Math.round((envelope + chunks) / 102.4) / 10) + "KB（世界 " + String(chunks) + "B）";
}

/** 主菜单里的存档摘要：玩家关心的是「第几次保存、玩到哪、多大」 */
function describeSaveSummary(summary: SaveSummary): string {
  const savedAt = new Date(summary.savedAt);
  const stamp = Number.isNaN(savedAt.getTime())
    ? summary.savedAt
    : savedAt.toLocaleString("zh-CN", { hour12: false });
  return (
    "第 " + String(summary.revision) + " 次保存 · Tick " + String(summary.simulationTick) +
    " · " + String(Math.round(summary.sizeBytes / 102.4) / 10) + "KB · " + stamp
  );
}

/**

 * 进局装载（由大厅的 GameSessionAdapter 传入）。
 * 这些是「应用层装配参数」，不改变任何战斗/法术规则：
 * 只决定开局法杖、初始槽位、永久成长带来的生命/法力上限与携带药剂。
 */
export type GameQuality = "low" | "medium" | "high";
const SPELL_QUALITY = { low: 0.3, medium: 0.65, high: 1 } as const;

export interface GameBootOptions {
  relic?: EquippedRelic;
  acceptRelic?: (gear: EquippedRelic) => boolean;
  ascent?: AscentChoice;
  acceptAscent?: (value: AscentChoice) => boolean;
  vigilChart?: VigilChart;
  /** 会话结算 id 不等于由地图种子派生的存档槽 id。 */
  adventureRunId?: string;
  profileKey?: string;
  legacySlot?: string;
  worldIndex?: number;
  familiar?: AdventureKit["familiar"];
  onPotion?: () => void;
  startingWand?: WandBootSnapshot;
  characterId?: string;
  startingWandId?: string;
  startingSlots?: readonly (string | null)[];
  availableSpells?: readonly string[];
  /** 全局天赋等永久成长带来的生命上限加成 */
  maxHealthBonus?: number;
  /** 永久成长带来的法杖法力上限加成 */
  maxManaBonus?: number;
  /** 永久成长带来的法力回复加成 */
  manaRegenBonus?: number;
  /** 天赋「玩家造成伤害」倍率（1 = 无修正） */
  damageMultiplier?: number;
  /** 天赋「玩家受到伤害」倍率（<1 = 减伤） */
  damageTakenMultiplier?: number;
  /** 天赋移动速度倍率 */
  moveSpeedMultiplier?: number;
  /** 天赋拾取半径增量（世界单位） */
  pickupRadiusBonus?: number;
  /** 从局外仓库带入的治疗药剂数量 */
  carryPotions?: number;
  quality?: GameQuality;
  guideMode?: GuideMode;
  battleRate?: BattleRate;
  spellFlair?: SpellFlair;
  /**
   * 从最近一次存档接管一局。
   *
   * 大厅的「继续冒险」在页面刷新后没有活的 GameApp，只能新建实例再读档；
   * 这个开关让构造结束后自动走 refreshSaveInfo → continueRun，
   * 恢复出来的是真实 RunState（玩家/法杖/敌人/世界微单元），不是新开一局。
   */
  resumeFromSave?: boolean;
  resumeRunId?: string;
  /**
   * 角色技能树的当前解锁进度（局外永久进度）。
   *
   * 传的是「进度」而不是算好的数值：技能树随时可能在大厅被改，
   * 由 GameApp 用 progression-core 的 computeSkillRuntime 现算，
   * 避免大厅与战斗各存一份可能过期的结果。
   */
  characterSkillProgress?: CharacterProgressState;
}

/** 一局结束/返回大厅时交给大厅的真实结算数据（只读汇总，不参与规则） */
export interface RunSummary {
  relic?: import("../hub/relics/collection").RelicUse;
  battle?: import("../hub/records").BattleRecord;
  voyage?: VoyageFacts;
  sightings?: EncounterNotes;
  adventureRunId?: string;
  startingWand?: WandBootSnapshot;
  wandRewards?: RunWandReward[];
  phase: "playing" | "paused" | "levelup" | "victory" | "gameover";
  elapsed: number;
  kills: number;
  level: number;
  survivedSeconds: number;
  characterId: string;
  wandId: string;
  potionsLeft: number;
  /**
   * 本局探索采集到的材料（itemId + 数量）。
   *
   * 探索奖励走**同一条材料经济**：结算时和击杀产出一起过 haulFor/保留率，
   * 不另建"探索专用货币"，也不绕过保留率规则。
   */
  harvest?: { itemId: string; count: number }[];
}

const FIELD_LABELS: Record<ProjectileDiff["field"], string> = {
  damage: "伤害",
  speed: "速度",
  radius: "体积",
};

/**
 * 应用层编排器：把输入、模拟、渲染、音效和 UI 串起来。
 * 它自己不含任何规则——规则在 spell-core / combat-core，
 * 状态唯一来源是 CombatState，UI 想改状态只能通过 bridge 动作。
 */
/** 材料 id → 中文名（地图/图例统一口径） */
function harvestLabel(id: string): string {
  if (id === "ore") return "矿石";
  if (id === "mana-crystal") return "魔晶";
  if (id === "special-crystal") return "结晶";
  return id;
}

/** 地点类型 → 中文名（与地点目录里的 kind 一一对应） */
const POI_KIND_LABEL: Record<string, string> = {
  ore_vein: "矿脉",
  arcane_ruin: "魔力遗迹",
  hidden_vault: "隐藏宝库",
  elite_nest: "精英巢穴",
  boss_lair: "Boss 巢穴",
  extraction: "撤离点",
  spawn: "出生点",
};

/** 走到这个距离内就算「已发现」（世界单位） */
const DISCOVER_RADIUS = 26;
const ENCOUNTER_RETRY = "这里太挤，挪到空处或凿开通道，再按 G 挑战";

/**
 * 生物群系 → 遭遇战敌人（World Exploration 0.1）。
 *
 * 只用 ENEMY_ROSTER 里已存在的敌人 id，不新增敌人定义；
 * 表的意义是「不同区域的敌人组成不同」，这是生物群系差异的一部分。
 */
const ENCOUNTER_TABLE: Record<string, string[]> = {
  forest: ["enemy.slime"],
  ruins: ["enemy.archer", "enemy.slime"],
  mine: ["enemy.chaser", "enemy.archer"],
  fungal: ["enemy.slime", "enemy.mage"],
  ice: ["enemy.archer", "enemy.mage"],
  // abyss 原本写的是 enemy.guardian，但守卫是 Boss（isBoss）：环境遭遇再刷一只
  // 会和 Boss 阶段战同场，违反「同场只有一只、由专属生成器产出」的约定。
  abyss: ["enemy.mage", "enemy.hexer"],
};

/**
 * 会掉落法杖的地点种类（Wand & Spell 0.3 的两种获取途径）。
 * - hidden_vault / arcane_ruin：探索即得（宝库、遗迹）
 * - elite_nest：清巢后由战斗奖励给出
 */
const WAND_LOOT_KINDS = new Set<string>(["hidden_vault", "arcane_ruin", "elite_nest"]);

/**
 * 法杖领取锁的 rewardKey。
 * 复用 LocationProgress 的通用领取锁，就自动获得了「同地点不可重复、刷新不重置」的持久化能力，
 * 不新增一套战利品存档字段。
 */
const WAND_LOOT_REWARD_KEY = "loot.wand";

export class GameApp {
  private detachInspection?:()=>void;
  private readonly engine: Engine;
  private readonly scene: Scene;
  /** 进局装载参数（大厅注入，游戏层只读） */
  private readonly boot: GameBootOptions;
  private wandRun: WandRun;

  /** 携带的治疗药剂剩余数量 */
  private potions: number;
  private renderRunning = true;
  private readonly cameraRig: CameraRig;
  private readonly input: Input;
  private readonly views: SceneViews;
  private readonly effects: EffectSystem;
  /** 统一音频服务（全应用单例，生命周期比单局长） */
  private readonly audio: GameAudioService;
  /** CombatEvent → 音效 的唯一翻译层：同一事件只会响一次 */
  private readonly audioBinding: CombatAudioBinding;
  private readonly cadence = new FrameCadence();
  private readonly perf = new PerfMonitor();
  private readonly tips = new TipTracker();
  private readonly aimRig: AimRig;
  /** 接触阴影层：让角色与地面之间有一层「踩住」的关系 */
  private readonly contactShadows: ContactShadows;
  private readonly surfaceView: SurfaceView;
  private readonly air: Airborne;
  private readonly verge: LivingVerge;
  private readonly climate: RealmClimate;
  private navigation?: import("./expedition/readout").JourneyReadout;
  private surfaceQuality: number;
  /** 敌人预警标记（直线/扇形/环形）：补齐「持续性 + 方向性」的威胁可读性 */
  private readonly telegraphs: EnemyTelegraphView;
  private readonly expeditionScenery: ExpeditionScenery;
  private readonly trailFeedback: TrailFeedback;
  private readonly wards: WardView;
  private readonly eclipse: EclipseView;
  private vigilArt?: VigilArt;
  private readonly ascentMarks: AscentMarks;
  private readonly relicView: RelicView;
  private initialRelic?: EquippedRelic;
  private readonly response=new BattleResponse();
  /** Boss 专属形象：不依赖美术资源，素材缺失时也有清晰轮廓 */
  private readonly bossView: BossView;
  private readonly finale = new FinaleSequence();
  private finaleArt?: FinaleArt;
  private familiar?: AdventureKit["familiar"];
  private familiarView?: FamiliarView;

  private setFamiliar(familiar: AdventureKit["familiar"]): void {
    this.familiarView?.dispose();
    this.familiar = familiar;
    this.familiarView = familiar ? new FamiliarView(this.scene, familiar.id, familiar.level) : undefined;
  }
  /** 容器尺寸监听：window.resize 管不到"布局变化但窗口没变"的情况 */
  private resizeObserver: ResizeObserver | null = null;

  /**
   * 美术层。全部可为 null：资源加载失败或还没加载完时，游戏继续用几何体/纯色渲染。
   * 这是降级路径，不是临时状态——表现层不该有「加载不到就玩不了」的权力。
   */
  private art: ArtLibrary | null = null;
  /** 森林材质包（Art-0.3）：null 表示没装，地形退回 Art-0.2 的 atlas 路径 */
  private materials: ForestMaterials | null = null;
  /** 首选有骨架的立体模型，旧精灵与几何体仅作设备降级。 */
  private characters: CharacterSprites | CharacterVisuals | FolioActors | null = null;
  private props: PropScatter | null = null;
  /** 玩家弹体、施法、命中、触发、场与飞溅统一由数值渲染。 */
  private vfx: VfxManager | null = null;
  private readonly critLabels=new HitLabels();
  private readonly impact = new ImpactFeedback();
  private readonly riposte = new Riposte();
  private rate: BattleRate = .9;
  /** 构造失败原因：DEV 诊断用，正常路径应为 null */
  private vfxError: string | null = null;
  /**
   * 加载中标志：只用来做**幂等**，避免首局与换局各触发一次、把几十 MB 纹理下载两遍。
   * 加载完成后一律按「当前」的 world / terrainView 挂载（applyArt 内部只读 this.*），
   * 因此换世界不需要作废进行中的加载——作废反而会让美术永久缺失（ISSUE-20261029-035）。
   */
  private artLoading = false;
  private firstFrameAt = 0;
  private openingAt?: number;
  private readonly motionPreference = typeof window !== "undefined"
    ? window.matchMedia?.("(prefers-reduced-motion: reduce)") : undefined;
  private get stillPassage(): boolean { return !!this.motionPreference?.matches; }
  private readyFrames = 0;

  /** 世界运行时：随机世界 + 可破坏地形（地形唯一权威在这里的 WorldGrid 里） */
  private world: WorldRuntime;
  private terrainView: WorldTerrainView;
  /** 地点可见标记：只为已烘焙区块里的地点建网格，重开一局时整体重建 */
  private markers: LocationMarkers;
  /**
   * World → VFX 的桥：把 World 的逐格修改事件聚合成碎石/扬尘。
   * 它只读世界、只调表现层，不参与任何规则判定（见 worldBridge.ts 顶部说明）。
   */
  private worldBridge: WorldBridge;

  private combat: CombatState;
  /**
   * 特殊地点进度账本（发现/清理/奖励去重）。
   * 它是**权威状态**的一部分，必须跟着存档走：否则重开一次就能把已领过的奖励再领一遍。
   */
  private locationProgress: LocationProgress;
  /** 探索账本：区域足迹、已触发事件、本局采集到的材料 */
  private explore: ExplorationLedger | null = null;
  /**
   * 上一次套用过刷怪表的群系 id。
   *
   * 环境刷怪只在「玩家换群系」时换表，不是每帧重算：
   * 每帧重建 roster 等于每帧分配新数组，白白制造 GC 压力。
   */
  private spawnBiomeId: string | null = null;
  private crowdBand = -1;
  private sightings: EncounterNotes = {};
  /** 世界里的冒险目标（真实地点推导，一次算好） */
  private objectives: ObjectiveDef[] = [];
  /** 站在秘库/祭坛前等待选择（Z 稳妥 / X 冒险） */
  private pendingAltar: string | null = null;
  private accumulator = 0;
  private runIndex = 0;
  /** null 表示当前使用起始构筑，而不是 1-4 调试预设 */
  private presetIndex: number | null = null;
  /** 当前法杖变体下标（V 键循环）：洗牌 / Always Cast 靠它进到真实对局里 */
  private wandVariantIndex = 0;

  private fps = 0;
  private fpsAccumulator = 0;
  private fpsFrames = 0;
  private perfVisible = false;
  private hurtFlash = 0;
  private toastTimer = 0;
  private tipTimer = 0;
  private introPending = false;
  private streak = 0;
  private lastClear = -Infinity;
  private traitFrame = -1;
  private displayedCue?: object;
  private lastPhase: CombatState["run"]["phase"] = "playing";

  /** 当前攻击模式：默认沿用 P0.1 的自动锁敌 */
  private controlMode: ControlMode = "auto";
  /**
   * 自动存档定时器与串行锁。
   * 用真实定时器而不是帧 delta：升级弹窗/暂停期间帧不推进模拟，
   * 按 delta 计时会让存档无限期推迟（实测卡在 9 秒不再增长）。
   */
  private autosaveInFlight = false;
  /** dispose 之后禁止再写盘：残留定时器会把已卸载场景的"假世界"写进存档（ISSUE-061） */
  private disposed = false;
  /** 继续冒险创建的占位局没有写盘权。读档失败时也不归还给占位局。 */
  private awaitingResume = false;
  /** 所有落盘共用一条链，避免自动存档与「保存并退出」并发写同一 runId */
  private saveChain: SerialSaveChain = createSerialSaveChain();
  /** 定时器 + 页面监听的唯一所有者，dispose 时 stop() 即可全释放 */
  private autosave: AutosaveController | null = null;
  /** 最近一帧的施法意图（HUD 显示瞄准来源，调试钩子也读它） */
  private lastIntent: CastIntent | null = null;
  private wandBeat=-Infinity;
  private printedSlots:number[]=[];
  private contactBeat=-Infinity;
  private goldBeat=-Infinity;
  /** 本局出发时的角色与技能。读取旧档时可切换回当时的织者。 */
  private skillTree: CharacterSkillTreeDefinition;
  /** 局外永久进度：只读，战斗里不修改 */
  private skillProgress: CharacterProgressState;
  /** 最近一次 E/Q 施放的结果，供 HUD 与验收读取 */
  private lastSkillResult: { slot: "E" | "Q"; ok: boolean; reason: string | null; at: number } | null = null;
  /** 最近一个有效的世界瞄准点：光标无效时不至于突然没有方向 */
  private lastAimPoint: { x: number; y: number; z: number } | null = null;
  /** 自动化验证用的「按住左键」开关（真实操作走 input 的鼠标状态） */
  private debugFireHeld = false;

  /** 最近一批战斗事件（DEV 验收脚本要能读到「到底发生了哪些事件」） */
  private readonly recentEvents: CombatEvent[] = [];

  /** 顺序预览缓存：键变化才重新展开，避免每帧都跑解释器 */
  private previewCacheKey = "";
  private previewCache: WandPreview | null = null;
  private previewCatalog?: WeaponContext["catalog"];

  /**
   * 存档门控：保存期间冻结模拟。
   * getTick 直接读战斗状态的整数 Tick —— 存档一致性窗口的唯一坐标。
   */
  private readonly saveGate = new SimulationGate(() => this.combat.run.tick);
  /** 存档层看到的「当前运行时现场」；换局/恢复后由 rebindSaveTarget 重新指向 */
  private saveTarget!: SaveTarget;
  private saveService!: AdventureSaveService;
  /**
   * 恢复期间持有的门控释放函数。
   * 恢复是异步的（读库 + 重建世界 ~600ms），这段时间模拟必须停住：
   * 否则「恢复出来的状态」在玩家看到之前就已经往前走了几帧，对照就永远差几 Tick。
   */
  private restoreHold: (() => void) | null = null;
  private readonly delayedInputs: Array<() => void> = [];

  /** 自动保存可能恰在按键与点击之间跨过一个 await。缓存输入，不能在两个快照中间写入。 */
  private deferInput(apply: () => void): boolean {
    if (!this.saveGate?.capturesState) return false;
    if (this.saveGate.reasons.some(reason => reason === "restore" || reason === "settlement" || reason === "quit")) {
      return true;
    }
    const state = this.combat, phase = state.run.phase;
    const altar = this.pendingAltar, loot = this.wandOffer, choices = state.run.offer;
    const mapVisible = hud.map.open, revision=this.input?.revision;
    if (this.delayedInputs.length < 12) {
      this.delayedInputs.push(() => {
        if (this.input?.revision!==revision||this.combat !== state || state.run.phase !== phase || !this.renderRunning || hud.entering) return;
        if (this.pendingAltar !== altar || this.wandOffer !== loot || choices !== state.run.offer || hud.map.open !== mapVisible) return;
        apply();
      });
    }
    return true;
  }

  /** 档案写入期保留实际战绩，不再产生新的自动存档。若失败，允许原局重试。 */
  holdForSettlement(): () => void {
    this.delayedInputs.length = 0;
    const release = this.saveGate.pause("settlement");
    const wasSaving = this.autosave !== null;
    this.disposeAutosave();
    return () => {
      release();
      if (wasSaving && !this.disposed) this.startAutosave();
    };
  }

  /**
   * 会话区块存储（逐出 → IndexedDB 暂存 → 走回来时同步恢复）。
   * runId 变化（重开一局 / 读另一局存档）时必须换一个实例，否则会写进上一张地图的暂存区。
   */
  private chunkStore: SessionChunkStore | null = null;
  /**
   * 按 runId 缓存的会话区块存储。
   *
   * 为什么不是「换局就换一个实例、旧的立刻清空」：恢复别人存档时，新世界要先建出来才能校验，
   * 校验失败就继续用当前世界——那时当前世界的已逐出区块**只能**靠旧 store 恢复。
   * 所以旧 store 必须活到「新世界真的被采纳」那一刻（见 adoptChunkStore）。
   */
  private readonly chunkStores = new Map<string, SessionChunkStore>();
  /** 跨会话暂存库：构造本身不碰磁盘，真正写入发生在逐出时 */
  private scratchStore: AdventureScratchStore | null = null;
  /** 传送目标区块：在预热完成前必须保护它不被逐出（阶段六的要求） */
  private teleportTarget: { x: number; z: number } | null = null;

  constructor(canvas: HTMLCanvasElement, boot: GameBootOptions = {}) {
    this.boot = boot;
    // 在创建任何绘制资源之前确定读档归属，失败时占位场景不会留下异步编译任务。
    this.awaitingResume = boot.resumeFromSave === true;
    this.runIndex = boot.worldIndex ?? 0;
    this.wandRun = {
      runId: boot.adventureRunId ?? "run." + crypto.randomUUID(),
      start: boot.startingWand,
      library: knownSpells(boot.availableSpells),
      pickups: [],
    };
    // 第 43 轮：Boss 阶段战斗钩子。只注册一次（registerSpawnHook 按 id 去重），
    // 每帧由固定步长循环里的 runSpawnHooks 驱动；它不生成 Boss，只接管已出场的 Boss。
    registerSpawnHook(bossSpawnHook);
    // 仅 ?boss= 下挂载：暴露 window.__r43Boss() 给浏览器验收脚本采样（生产构建不存在）
    bossProbeInstall();
    // 角色技能：树是内容（静态），进度是局外永久成长（只读传入）
    this.skillProgress = freezeCharacter(boot.characterId, boot.characterSkillProgress);
    this.skillTree = treeForWeaver(this.skillProgress.characterId);
    this.potions = Math.max(0, Math.floor(boot.carryPotions ?? 0));
    this.engine = new Engine(canvas, true, { preserveDrawingBuffer: true, stencil: true });
    // 高 DPI 屏上默认只按 CSS 像素渲染，画面会糊；按设备像素比升采样，
    // 但封顶 1.5 倍 —— 再高就只是白烧 GPU 填充率，对这种 2.5D 手绘风没有收益。
    this.engine.setHardwareScalingLevel(1 / this.qualityPixelRatio(boot.quality ?? "high"));
    // 世界必须先于场景：场景的地面/边框尺寸来自世界范围，战斗层的场地边界也来自世界范围
    this.world = this.createWorld();
    const arena = createArenaScene(this.engine, this.world.halfExtent(), []);
    this.scene = arena.scene;
    this.climate = new RealmClimate(arena.scene,arena.sky,arena.sun);

    this.cameraRig = new CameraRig(this.scene);
    this.input = new Input();
    this.views = new SceneViews(this.scene);
    this.effects = new EffectSystem(this.scene);
    // 仅开发时保留基本几何对照开关，发行版总是启用程序化光流。
    if (!import.meta.env.DEV || new URLSearchParams(window.location.search).get("vfx-hit") !== "off") {
      try {
        this.vfx = new VfxManager(this.scene, {
          quality: SPELL_QUALITY[boot.quality ?? "high"],
          // 读当前世界而不是开局时的对象。固定细步的碎屑不触发区块生成。
          solid: (x, z) => this.world.terrain.solidityAt(x, z) !== "empty",
        });
        this.prepareMagic(false);
      } catch (error) {
        // 构造失败不能让整局游戏起不来：记录原因并回落到程序化特效。
        this.vfxError = String(error);
      }
    }
    // 预警与 Boss 形象都不依赖美术资源：构造期建好，素材缺失也能玩、也能看清威胁
    this.surfaceView = new SurfaceView(this.scene);
    this.air = new Airborne(this.scene);
    this.verge = new LivingVerge(this.scene,this.stillPassage);
    this.surfaceQuality = SPELL_QUALITY[boot.quality ?? "high"];
    this.telegraphs = new EnemyTelegraphView(this.scene);
    this.expeditionScenery=new ExpeditionScenery(this.scene);
    this.trailFeedback=new TrailFeedback(this.scene);
    this.wards=new WardView(this.scene);
    this.eclipse=new EclipseView(this.scene);
    this.ascentMarks=new AscentMarks(this.scene);
    this.relicView = new RelicView(this.scene);
    this.bossView = new BossView(this.scene);
    if (!import.meta.env.DEV || new URLSearchParams(window.location.search).get("actors") !== "sprites") {
      try {
        this.characters = new FolioActors(this.scene, this.skillTree.characterId, () => this.world);
        this.characters.setQuality(this.surfaceQuality);
        this.views.setSuppressed(true);
      } catch (error) {
        console.warn("[folio] 改用后备人物", error);
      }
    }
    this.applyVisuals(boot.guideMode, boot.spellFlair);
    this.applyBattleRate(boot.battleRate);
    this.setFamiliar(boot.familiar);
    // 程序化法术特效：不依赖任何贴图，所以放在构造期而不是 applyArt 里——
    // 美术资源加载失败时，法术该有的反馈不能跟着一起消失
    // 世界反馈桥与特效层同时建好：区块重建与反馈播放在同一帧内先后发生，
    // 但两者互不依赖——桥只读 grid 的事件，terrainView 只读 grid 的格子
    this.worldBridge = new WorldBridge(this.world);
    this.aimRig = new AimRig(this.scene);
    this.contactShadows = new ContactShadows(this.scene);
    this.terrainView = new WorldTerrainView(this.scene, this.world);
    // 区块重建（新烘焙 / 被炸开）时同步刷新该区块的植被装饰，否则装饰会和地形对不上
    this.terrainView.setHooks({
      onChunkRebuilt: (chunkX, chunkZ, sameScenery) => {
        if (!sameScenery) this.props?.syncChunk(chunkX, chunkZ);
      },
    });
    // 音频服务是应用单例：它在用户手势前就建好上下文（suspended），
    // 这样首帧的解码/预加载不会卡在第一次点击上
    this.audio = gameAudio;
    this.markers = new LocationMarkers(this.scene, this.world);
    this.audioBinding = new CombatAudioBinding(this.audio);
    void this.audio.initialize();
    this.audio.enterRun();

    hud.volume = this.audio.getMasterVolume();
    hud.tipsMuted = this.tips.isMuted();
    this.locationProgress = this.world.createLocationProgress();
    // 账本必须绑定到同一份地点目录 + 同一个进度账本，否则「已领取」会被记到别人的 id 上
    this.explore = new ExplorationLedger(this.world.world, this.locationProgress, this.world.locations, {
      toTile: (x: number, z: number) => {
        const cell = this.world.worldToCell(x, z);
        return { x: cell.cellX, z: cell.cellZ };
      },
    });
    this.refreshObjectives();
    this.combat = this.createRun();
    this.initSaveService();
    this.syncHud(0);
    // 继续冒险先等待真实档案接管，不能在占位局消费新手提示。
    this.introPending=!boot.resumeFromSave;
    // 贴图可与存档并行读取。等真实世界接管后再创建 SpriteManager，
    // 否则占位世界的精灵管线可能在着色器仍被轮询时销毁。
    void this.loadArt(this.awaitingResume ? this.resumeAtStartup() : undefined);
    // 这里**不能**再进主菜单。
    // 主菜单语义是「模拟必须停住，先让玩家选继续/新开」，那是 hub 0.3 引入自 GameApp 内部
    // 存档菜单时的入口；现在入口已经上移到遗迹大厅（startAdventure → /game → attachGame），
    // 构造函数再调一次 openMainMenu() 会做两件错事：
    //   1) pauseRun()，而 syncHud 已在上一步把 hud.phase 写成 playing，
    //      于是 HUD 与 RunState 从第一帧起就背离，表现为「进局即暂停、tick 恒为 0」；
    //   2) hud.menu = "main"，在大厅里又叠一层主菜单。
    // 新局由 createRun() 直接给出 playing，构造结束即处于可玩状态。

    // 鼠标只绑在画布上：点 HUD / 升级卡 / 暂停菜单都不会被当成开火
    this.input.bindPointer(canvas);
    this.input.onAction = this.handleAction;
    this.input.onAnyKey = () => void this.audio.unlock();
    bridge.actions = this.actions;
    bridge.notify = (message: string) => this.notify(message);

    window.addEventListener("resize", this.handleResize);
    // canvas 撑满父容器：父容器尺寸变化（侧栏折叠等）不会触发 window.resize，
    // 用 ResizeObserver 兜底，保证画布始终覆盖可用视口
    if (typeof ResizeObserver !== "undefined") {
      this.resizeObserver = new ResizeObserver(() => this.engine.resize());
      this.resizeObserver.observe(canvas.parentElement ?? canvas);
    }
    this.beginEntry();
    this.engine.runRenderLoop(this.frame);
    if (!this.awaitingResume) this.startAutosave();

    if(import.meta.env.DEV){
      const game=this;
      this.detachInspection=exposeInspection(this,{
        fixedStep:FIXED_DT,streamRadius:STREAM_RADIUS_CHUNKS,
        engine:this.engine,
        scene:this.scene,
        audio:this.audio,
        bossView:this.bossView,
        telegraphs:this.telegraphs,
        recentEvents:this.recentEvents,
        perf:this.perf,
        saveService:this.saveService,
        saveGate:this.saveGate,
        saveTarget:this.saveTarget,
        get combat(){ return game.combat; },
        get skillTree(){ return game.skillTree; },
        get skillProgress(){ return game.skillProgress; },
        get world(){ return game.world; },
        get terrainView(){ return game.terrainView; },
        get characters(){ return game.characters; },
        get props(){ return game.props; },
        get vfx(){ return game.vfx; },
        get vfxError(){ return game.vfxError; },
        get art(){ return game.art; },
        get materials(){ return game.materials; },
        get markers(){ return game.markers; },
        get explore(){ return game.explore; },
        get locationProgress(){ return game.locationProgress; },
        get worldBridge(){ return game.worldBridge; },
        get controlMode(){ return game.controlMode; },
        get lastAimPoint(){ return game.lastAimPoint; },
        get lastIntent(){ return game.lastIntent; },
        get debugFireHeld(){ return game.debugFireHeld; },
        point:at=>{this.lastAimPoint=at;},
        fire:on=>{this.debugFireHeld=on;},
        freeze:()=>{this.restoreHold=this.saveGate.pause("inspection");},
        getPreview:()=>this.getPreview(),
        setControlMode:(mode)=>this.setControlMode(mode),
        characterSystem:()=>this.characterSystem(),
        cycleWand:()=>this.cycleWand(),
        computeIntent:()=>this.computeIntent(),
        journeyStep:(input)=>this.journeyStep(input),
        handleEvents:(events)=>this.handleEvents(events),
        syncHud:(delta)=>this.syncHud(delta),
        saveAndQuit:()=>this.saveAndQuit(),
        continueRun:(opts)=>this.continueRun(opts),
        releaseRestoreHold:()=>this.releaseRestoreHold(),
        startNewRun:()=>this.startNewRun(),
        advanceTicks:(n)=>this.advanceTicks(n),
        digNear:(radius)=>this.digNear(radius),
        residencyReport:()=>this.residencyReport(),
        notify:(message)=>this.notify(message),
        teleportTo:(x,z)=>this.teleportTo(x,z),
      });
    }
  }

  /**
   * 登记「正在被模拟使用」的区块。
   *
   * 为什么按帧重登记而不是按事件：敌人会移动、投射物会飞，
   * 「哪些区块还需要被读」每一帧都可能变；用覆盖式登记比引用计数更难漏。
   */
  private protectSimulationChunks(playerPosition: { x: number; z: number }): void {
    const chunks: { chunkX: number; chunkZ: number }[] = [];
    const add = (x: number, z: number): void => {
      if (!Number.isFinite(x) || !Number.isFinite(z)) return;
      chunks.push(this.world.chunkOf(x, z));
    };
    add(playerPosition.x, playerPosition.z);
    for (const enemy of this.combat.enemies) {
      if (!enemy.alive) continue;
      add(enemy.position.x, enemy.position.z);
    }
    for (const projectile of this.combat.projectiles) add(projectile.position.x, projectile.position.z);
    for (const pickup of this.combat.pickups) add(pickup.position.x, pickup.position.z);
    // 传送目标：预热期间必须钉住，否则刚加载完就被逐出，等于传送进未知地形
    if (this.teleportTarget) add(this.teleportTarget.x, this.teleportTarget.z);
    this.world.residency.protect("simulation", chunks);
  }

  /** 把区块恢复失败的消息送到 HUD（加载失败绝不静默） */
  private reportLoadFailures(): void {
    const errors = this.world.drainLoadErrors();
    if (errors.length === 0) return;
    const first = errors[0]!;
    const message = "区块恢复失败（" + String(first.chunkX) + "," + String(first.chunkZ) + "）：" + first.message;
    hud.saveStatus = message;
    this.notify(message);
    console.error("[residency] " + message);
  }

  /**
   * 传送（合法的测试入口，不是完整的传送法术）。
   *
   * 顺序严格按「先准备、后提交」：
   * 1. 目标必须在世界范围内；
   * 2. 请求目标区块与 3×3 邻近区块加载（未加载区域不允许直接落进去）；
   * 3. 用**加载后的真实碰撞**验证落脚点；
   * 4. 只有前两步都成功才改玩家位置。
   * 任一步失败都不动玩家位置——宁可传送失败，也不要把角色塞进未知地形里。
   */
  private teleportTo(
    worldX: number,
    worldZ: number,
  ): { ok: boolean; reason: string | null; tick: number; chunk: { chunkX: number; chunkZ: number } } {
    const chunk = this.world.chunkOf(worldX, worldZ);
    if (!this.world.isInsideWorld(chunk.chunkX, chunk.chunkZ)) {
      return { ok: false, reason: "outside-world", tick: this.combat.run.tick, chunk };
    }
    this.teleportTarget = { x: worldX, z: worldZ };
    try {
      for (let dx = -1; dx <= 1; dx += 1) {
        for (let dz = -1; dz <= 1; dz += 1) {
          const outcome = this.world.loadChunkNow(chunk.chunkX + dx, chunk.chunkZ + dz);
          if (outcome === "blocked") {
            return { ok: false, reason: "chunk-load-failed", tick: this.combat.run.tick, chunk };
          }
        }
      }
      const query = this.world.terrain.queryCircle(worldX, worldZ, PLAYER_TERRAIN_FOOTPRINT);
      if (query.touchesUnloaded) {
        return { ok: false, reason: "unloaded", tick: this.combat.run.tick, chunk };
      }
      if (query.blocked) {
        return { ok: false, reason: "blocked", tick: this.combat.run.tick, chunk };
      }
      this.combat.player.position.x = worldX;
      this.combat.player.position.z = worldZ;
      this.riposte?.clear();
      this.verge?.reset();
      clearRelicScene(this.combat);
      this.relicView?.reset();
      // 传送是瞬时的：把新位置周围一次性补齐，避免落地后立刻撞上未加载边界
      this.world.ensureAround(worldX, worldZ, STREAM_RADIUS_CHUNKS);
      // 位置是瞬变的：精灵层的平滑插值必须清零，否则会看到角色从旧位置一路飞过来
      // （Art-Fix-0.4 遗留 P0：冲刺/传送/重生/存档恢复的位置突变场景，ISSUE-20261029-047）。
      this.characters?.reset();
      this.terrainView.rebuildAll();
      // 只补一次：重建队列是 2 块/帧，剩下的交给后续帧慢慢补上。
      // 这里**不能**循环排空——一次调用里连建上百个网格会把当帧卡死（实测画面抓成暗帧），
      // 地形空洞是渐进的、可接受的，卡帧不是。
      this.terrainView.sync({ x: worldX, z: worldZ });
      return { ok: true, reason: null, tick: this.combat.run.tick, chunk };
    } finally {
      this.teleportTarget = null;
    }
  }

  /** 驻留/内存/存储的真实数字（验收脚本直接读，不让报告靠猜） */
  private residencyReport(): unknown {
    const stats = this.world.residencyStats();
    const usage = this.world.memoryUsage();
    const store = this.chunkStore?.metrics() ?? null;
    return {
      stats,
      memory: usage,
      store,
      chunks: {
        resident: usage.residentChunkCount,
        evicted: usage.evictedChunkCount,
        known: this.world.knownChunks().length,
        modified: this.world
          .knownChunks()
          .filter((chunk) => !this.world.isChunkPristine(chunk.chunkX, chunk.chunkZ)).length,
      },
      meshes: this.terrainView.stats,
      markers: this.markers.stats,
      config: this.world.residency.config,
    };
  }

  /** 按 Tick 推进：升级阶段自动选 offer[0]，保证对照组与实验组走同一条路径 */
  private advanceTicks(targetTicks: number): number {
    const start = this.combat.run.tick;
    let guard = 0;
    while (this.combat.run.tick - start < targetTicks) {
      guard += 1;
      if (guard > targetTicks * 20 + 100) throw new Error("推进停滞");
      const state = this.combat;
      if (state.run.phase === "levelup") {
        const offer = state.run.offer;
        if (!offer || offer.length === 0) throw new Error("升级阶段没有候选奖励");
        const result = applyUpgrade(state, offer[0].id);
        if (!result.ok) throw new Error("自动选择升级失败：" + String(result.reason));
        continue;
      }
      if (state.run.phase !== "playing") break;
      if (guard % 10 === 0) {
        const position = state.player.position;
        this.world.ensureAround(position.x, position.z, STREAM_RADIUS_CHUNKS, 2);
      }
      this.journeyStep({ moveX: 0, moveZ: 0, dash: false, cast: this.computeIntent() });
    }
    this.terrainView.sync();
    this.handleEvents(drainEvents(this.combat));
    // 验收停帧时，模拟可以由工具显式快进。仅在抵达新战斗步后重画当前快照，
    // 不推进粒子时钟，也不提前消费与升级、暂停同帧的光束。
    if (import.meta.env.DEV && this.vfx && this.combat.run.tick !== start &&
        this.combat.run.phase === "playing" && this.saveGate.paused && !this.saveGate.capturesState) {
      this.vfx.syncFields(this.combat.fields);
      this.vfx.syncProjectiles(this.combat.projectiles);
      paintResonance(this.combat,this.vfx);
      this.vfx.update(0);
      this.vfx.setPaused(true);
    }
    this.syncHud(0);
    return this.combat.run.tick - start;
  }

  /** 挖掉玩家附近一格实心地形：验收「地形破坏能否被保存与恢复」 */
  private digNear(
    radius: number,
  ): { cellX: number; cellZ: number; worldX: number; worldZ: number; before: string; after: string } {
    const player = this.combat.player.position;
    const origin = this.world.worldToCell(player.x, player.z);
    for (let ring = 1; ring <= 16; ring += 1) {
      for (let dz = -ring; dz <= ring; dz += 1) {
        for (let dx = -ring; dx <= ring; dx += 1) {
          const cellX = origin.cellX + dx * radius;
          const cellZ = origin.cellZ + dz * radius;
          if (this.world.grid.getCellStatus(cellX, cellZ) !== "solid") continue;
          const grid = this.world.grid;
          const before = grid.getCellStatus(cellX, cellZ);
          const worldX = this.world.cellToWorldX(cellX), worldZ = this.world.cellToWorldZ(cellZ);
          if (grid.isMicroRefinedAtCell(cellX,cellZ)) {
            // 验收工具只清空指定格。细化后逐个命中微单元，避免整格写入与剩余岩面分离。
            const n = grid.micro.layout.microPerCell;
            const width = grid.layout.cellSize;
            for (let j=0; j<n; j++) for (let i=0; i<n; i++) {
              grid.damageMicroCell((cellX+(i+.5)/n)*width, (cellZ+(j+.5)/n)*width, 9999);
            }
          } else {
            grid.setMaterial((cellX+.5)*grid.layout.cellSize, (cellZ+.5)*grid.layout.cellSize, 0);
          }
          const cell = readTerrainCell(this.world,worldX,worldZ);
          if (cell.remaining || cell.coarse!=="empty" || cell.point!=="empty") continue;
          this.terrainView.sync();
          return {
            cellX,
            cellZ,
            worldX,
            worldZ,
            before,
            after: this.world.grid.getCellStatus(cellX, cellZ),
          };
        }
      }
    }
    throw new Error("附近找不到实心地形");
  }

  /** 新建一根法杖：必须复制定义对象，因为升级会改 capacity / castDelay / manaMax */
  private createWeapon(
    slots: readonly (string | null)[], wandId: string = APPRENTICE_WAND.id, snapshot?: WandBootSnapshot,
    catalog: WeaponContext["catalog"] = PLAY_SPELLS,
  ): WeaponContext {
    // 局内编辑与升级只能修改自己的工作副本，禁止回写永久模板或出发快照。
    const library = this.wandRun.library ?? knownSpells(this.boot.availableSpells);
    const definition = licensedWand(snapshot?.definition ?? WANDS[wandId] ?? APPRENTICE_WAND, library);
    const wand = { ...definition, alwaysCast: definition.alwaysCast ? [...definition.alwaysCast] : undefined };
    // 槽位数组长度必须等于容量：否则「扩容」得到的槽位既看不见也点不到
    const padded = slots.slice(0, wand.capacity).map(id => id && library.includes(id) ? id : null);
    if (!padded.some(Boolean)) padded.splice(0, wand.capacity, ...STARTER_SPELL_IDS.slice(0, wand.capacity));
    while (padded.length < wand.capacity) padded.push(null);
    const build = { wandId: wand.id, slots: padded };
    return { catalog, wand, build, state: createWandState(wand) };
  }

  /**
   * 建一个随机世界（同种子可复现）。
   * 世界种子与战斗种子分开：战斗种子决定刷怪/经验随机，世界种子决定地形，
   * 但两者都从 runIndex 派生，所以重开一局仍然是「另一张地图 + 另一套随机」。
   */
  /**
   * 异步装入美术资源。
   *
   * 失败就保持几何体渲染——美术属于表现层，加载不到不能让游戏玩不了。
   */
  private async loadArt(adoption?: Promise<void>): Promise<void> {
    // 幂等：已经开始/已经完成就不再发起，否则换局会重复加载同一批纹理
    if (this.disposed || this.artLoading || this.art) return;
    this.artLoading = true;
    try {
      // 各加载器独立降级。一个入口拒绝时，其他入口返回的纹理仍有明确的释放方。
      const unavailable = (error: unknown) => {
        if (!this.disposed) console.warn("[art] 资源加载异常", error);
        return null;
      };
      const [library, materials, characterAnim] = await Promise.all([
        ArtLibrary.load(this.scene).catch(unavailable),
        ForestMaterials.load(this.scene).catch(unavailable),
        this.characters instanceof FolioActors ? null : CharacterAnimLibrary.load().catch(unavailable),
        adoption?.catch(error => {
          if (!this.disposed && this.awaitingResume) this.failResume(messageOf(error));
        }),
      ]);
      if (this.disposed || this.awaitingResume) {
        materials?.dispose();
        library?.dispose();
        return;
      }
      if (!library) {
        materials?.dispose();
        this.notify("美术资源加载失败：已退回基础渲染");
        return;
      }
      this.materials?.dispose();
      this.materials = materials;
      if (!materials) console.warn("[art] 森林材质包缺失，地形退回 Art-0.2 atlas 路径");
      try {
        this.applyArt(library, characterAnim);
      } catch (error) {
        // 接入失败必须**回滚**：否则 this.art 非空（不再重试）、角色层可能已被抑制，
        // 「已退回基础渲染」就成了假话（ISSUE-20261029-041）。
        console.error("[art] 接入失败，退回基础渲染", error);
        // 回滚要**跨层**：地形材质也必须一起退回，否则会出现
        // art() 报 loaded:false、画面却还贴着图集的自相矛盾状态（ISSUE-20261029-045）。
        if (!(this.characters instanceof FolioActors)) {
          this.views.setSuppressed(false);
          this.characters?.dispose();
          this.characters = null;
        }
        this.props?.dispose();
        this.props = null;
        this.art = null;
        this.terrainView.setArt(null);
        this.terrainView.setForestMaterials(null);
        // 材质包也一起放掉：否则下次重试会重复加载同一批纹理（独立 Tester 的 P3 建议）
        this.materials?.dispose();
        this.materials = null;
        library.dispose();
        this.notify("美术资源接入失败：已退回基础渲染");
      }
    } finally {
      // 无论成功、失败还是提前 return，都必须复位：否则幂等标志永久锁死、永不重试
      this.artLoading = false;
    }
  }

  /**
   * 把美术资源挂到各渲染层（首次加载与换世界都会走这里）。
   *
   * setArt 与 setForestMaterials 都会触发整体重建，顺序不能反：
   * 材质包必须在 atlas 之后注入，否则最终生效的是 atlas 那次重建。
   */
  private applyArt(library: ArtLibrary, characterAnim: CharacterAnimLibrary | null = null): void {
    this.art = library;
    this.terrainView.setArt(library);
    this.terrainView.setForestMaterials(this.materials);
    // 先把新精灵层建好，成功后再释放旧的：
    // 反过来「先 dispose 旧 → 再 new」，一旦 new 抛错，字段就指向已 dispose 的旧实例，
    // 回滚时二次 dispose 会在 Babylon 里误删别的 SpriteManager（ISSUE-20261029-045）。
    // 同时抑制几何体角色放在最后：构造失败就不会出现「胶囊已隐藏、精灵没建好」。
    // 有逐帧动画资源就用新层；没有就退回静态四向精灵
    const characters = this.characters instanceof FolioActors ? this.characters : characterAnim
      ? new CharacterVisuals(this.scene, characterAnim, this.skillTree.characterId)
      : new CharacterSprites(this.scene, library, this.skillTree.characterId);
    let props: PropScatter;
    try {
      props = new PropScatter(this.scene, this.world, library, this.materials);
    } catch (error) {
      if (characters !== this.characters) characters.dispose();
      throw error;
    }
    if (characters !== this.characters) this.characters?.dispose();
    this.characters = characters;
    this.props?.dispose();
    this.props = props;
    this.views.setSuppressed(true);
  }

  /**
   * 收集接触阴影目标：玩家 + 活着的敌人。
   * 尺寸跟碰撞半径走而不是精灵尺寸——阴影表示「踩在地上的占位」，
   * 用碰撞半径才和实际能站的地方对得上。
   */
  private shadowTargets(): ShadowTarget[] {
    // 精灵层做了渲染插值：接触阴影必须跟渲染位置，否则会明显跑在角色前面
    const anchors = this.characters?.getShadowAnchors();
    if (anchors && anchors.length > 0) return anchors;
    const targets: ShadowTarget[] = [];
    const player = this.combat.player;
    if (player.alive) {
      targets.push({ x: player.position.x, z: player.position.z, size: 2.4, strength: 0.9 });
    }
    for (const enemy of this.combat.enemies) {
      // 守卫铠甲、双足与它的投影由 BossView 统一绑定，后备角色也不重复叠影。
      if (enemy.isBoss || !enemy.alive) continue;
      targets.push({
        x: enemy.position.x,
        z: enemy.position.z,
        size: Math.max(0.85, enemy.radius * 4.4),
        strength: 0.72,
      });
    }
    return targets;
  }

  private slotFor(seed: string): string {
    return runIdFor(seed, this.boot?.profileKey, this.boot?.legacySlot);
  }

  private createWorld(): WorldRuntime {
    const worldSeed = "spellweft-" + String(RUN_SETTINGS.baseSeed + this.runIndex * 7919);
    const store = this.ensureChunkStore(this.slotFor(worldSeed));
    this.adoptChunkStore(store);
    const world = new WorldRuntime({
      seedInput: worldSeed,
      // 两条恢复路径都接上：pristine 靠生成器重建（零存储），被改过的必须落盘
      chunkStore: store,
      persistence: store,
      residency: {
        activeRadius: STREAM_RADIUS_CHUNKS,
        prefetchRadius: STREAM_RADIUS_CHUNKS + 1,
        evictRadius: EVICT_RADIUS_CHUNKS,
        maxResidentChunks: MAX_RESIDENT_CHUNKS,
        loadBudgetPerFrame: STREAM_BUDGET_PER_FRAME,
      },
    });
    const spawn = world.findSpawnPoint();
    // 出生点周围先加载好：否则玩家一开局就被「未加载 = 墙」卡住。
    // 这里是开局的一次性成本，不受分帧预算限制。
    world.ensureAround(spawn.x, spawn.z, STREAM_RADIUS_CHUNKS);
    return world;
  }

  /**
   * 按 runId 取会话区块存储。同一局复用（逐出的载荷还要靠它恢复），
   * 换局则换实例：暂存记录按 runId 隔离，绝不能让 A 局的地形写进 B 局的槽位。
   */
  private ensureChunkStore(runId: string): SessionChunkStore {
    const cached = this.chunkStores.get(runId);
    if (cached) return cached;
    if (!this.scratchStore && typeof indexedDB !== "undefined") {
      this.scratchStore = new AdventureScratchStore();
    }
    const store = new SessionChunkStore({ runId, scratch: this.scratchStore });
    this.chunkStores.set(runId, store);
    return store;
  }

  /**
   * 把某个 runId 的会话存储设为「当前局」，并清理已经用不到的其它局。
   * 只在新世界真正被采纳（createWorld / adoptRestored）时调用——恢复失败时绝不能走到这里。
   */
  private adoptChunkStore(store: SessionChunkStore): void {
    this.chunkStore = store;
    for (const [runId, other] of this.chunkStores) {
      if (runId === store.runId) continue;
      other.clear();
      this.chunkStores.delete(runId);
    }
  }

  private createRun(): CombatState {
    // 种子按重开次数偏移：每局可复现，但不会每局完全一样
    const seed = RUN_SETTINGS.baseSeed + this.runIndex * 7919;
    const spawn = this.world.findSpawnPoint();
    const state = createCombatState({
      weapon: this.createWeapon(
        this.wandRun.start?.slots ?? this.boot.startingSlots ?? STARTER_SPELL_IDS,
        this.boot.startingWandId ?? APPRENTICE_WAND.id,
        this.wandRun.start,
      ),
      // 场地边界 = 世界范围：世界之外的区块永远未加载，天然成为不可穿越的边界
      arenaHalfSize: this.world.halfExtent(),
      playerPosition: { x: spawn.x, y: 0, z: spawn.z },
      run: {
        durationSeconds: RUN_SETTINGS.durationSeconds,
        seed,
        progressionEnabled: true,
      },
      // 刷怪必须围着玩家：世界有几百单位见方，沿用「全场均匀采样」会刷到视野外
      // 显式开发样本独立验证守卫；正式新局由下方远征开启终战。
      spawn: bossDevApplySpawn(adventureSpawn()),
      upgradePool: adventureRewards(this.wandRun.library ?? knownSpells(this.boot.availableSpells)),
      critical: true,
      terrain: this.world.terrain,
    });
    // 永久成长：只改进局时的基础上限，不参与任何战斗判定公式
    this.spawnBiomeId = null;
    this.crowdBand = -1;
    this.streak = 0; this.lastClear = -Infinity; this.traitFrame = -1;
    hud.pauseTarget = undefined;
    const choice = bossDevEnabled() ? ordinary() : this.boot.ascent ?? ordinary();
    if (this.boot.acceptAscent && !this.boot.acceptAscent(choice)) throw Error("当前档案尚未取得所选星印或阶位");
    startSigil(state, this.skillTree.characterId, choice);
    if (!bossDevEnabled()) reserveSites(this.world,beginExpedition(state,this.world,choice).camp);
    const hpBonus = Math.max(0, Math.floor(this.boot.maxHealthBonus ?? 0));
    if (hpBonus > 0) {
      state.player.maxHp += hpBonus;
      state.player.hp = state.player.maxHp;
    }
    // 天赋倍率型修正写进本局快照：恢复同一局时读的是快照里的值，
    // 不会因为玩家在大厅又点了天赋就把手头这局改掉
    state.playerMods = {
      damageMultiplier: this.boot.damageMultiplier ?? 1,
      damageTakenMultiplier: this.boot.damageTakenMultiplier ?? 1,
      moveSpeedMultiplier: this.boot.moveSpeedMultiplier ?? 1,
      pickupRadiusBonus: this.boot.pickupRadiusBonus ?? 0,
    };
    // 仅 ?boss= 验收模式：补足"150 秒时玩家已有永久成长"的血量，其余数值不动
    bossDevApplyPlayer(state);
    const manaBonus = Math.max(0, Math.floor(this.boot.maxManaBonus ?? 0));
    if (manaBonus > 0) {
      state.weapon.wand.manaMax += manaBonus;
      state.weapon.state.mana = state.weapon.wand.manaMax;
    }
    const regenBonus = Math.max(0, this.boot.manaRegenBonus ?? 0);
    if (regenBonus > 0) state.weapon.wand.manaRegen += regenBonus;
    if (!bossDevEnabled()) {
      this.initialRelic = undefined;
      const relic = this.boot.relic;
      if (relic) {
        if (!this.boot.acceptRelic?.(relic)) throw Error("这件遗物尚未铸成");
        this.initialRelic = { id: relic.id, rank: relic.rank };
        attachRelic(state, { ...this.initialRelic });
      }
      startLedger(state, this.wandRun);
    }
    return state;
  }

  // ---------------------------------------------------------------- 顺序预览

  private getPreview(): WandPreview {
    const build = this.combat.weapon.build;
    const wand = this.combat.weapon.wand;
    // 只动常驻、洗牌和回蓝也会改变展开结果。两份定义都很小且可原地修改。
    // 进化/反弹会替换整份目录。预览只依赖实际的法杖、槽位和该目录，不依赖冒险 UI。
    const catalog = this.combat.weapon.catalog ?? PLAY_SPELLS;
    const runtime=this.combat.weapon.state;
    const cycleDeck=wand.shuffle ? runtime?.deck : undefined;
    const key = JSON.stringify([build,wand,runtime?.uses,cycleDeck?.drawPile,cycleDeck?.rngSeed,cycleDeck?.slotCount]);
    if (key === this.previewCacheKey && this.previewCatalog === catalog && this.previewCache) return this.previewCache;
    this.previewCacheKey = key;
    this.previewCatalog = catalog;
    this.previewCache = previewWandCycle({ build, wand, catalog, cycleDeck, uses:runtime?.uses });
    return this.previewCache;
  }

  /** 编辑前后各取一次预览，告诉玩家「改动到底改变了什么」 */
  private captureDiff(before: WandPreview): void {
    const after = this.getPreview();
    const diffs = diffPreviews(before, after);
    const changes: string[] = [];
    if (before.casts.length !== after.casts.length) {
      changes.push("每轮施法 " + before.casts.length + " → " + after.casts.length + " 次");
    }
    if (before.manaPerCycle !== after.manaPerCycle) {
      changes.push("每轮法力 " + before.manaPerCycle + " → " + after.manaPerCycle);
    }
    if (before.cycleSeconds !== after.cycleSeconds) {
      changes.push("每轮用时 " + before.cycleSeconds.toFixed(2) + " → " + after.cycleSeconds.toFixed(2) + " 秒");
    }
    for (const d of diffs) {
      changes.push("第 " + d.castIndex + " 次施法 · " + d.name + " " + FIELD_LABELS[d.field] + " " + d.before + " → " + d.after);
    }
    hud.previewDiff = changes;
  }

  // -------------------------------------------------------------------- 桥梁

  private readonly actions: GameActions = {
    skipFinale: () => this.finishFinale(),
    pickUpgrade: (upgradeId: string) => {
      if (this.deferInput(() => this.actions.pickUpgrade(upgradeId))) return;
      const expected = this.combat.run.offer?.find(u=>u.id===upgradeId);
      const before = expected && forecastLinks(this.combat,expected);
      const result = applyUpgrade(this.combat, upgradeId);
      if (!result.ok) {
        this.notify(result.reason ?? "无法选择该奖励");
        return;
      }
      // 三选一是玩家最在意的一次点击，给独立的确认音；法术类另有拾取音
      this.audio.playSfx("ui.select");
      const chosen = gifts.get(upgradeId);
      if (chosen) {
        hud.traits = traitsFor(this.combat);
        this.notify(chosen.definition.name + "  ·  " + chosen.forecast);
      }
      this.traitFrame = -1;
      hud.resonance = resonanceView(this.combat);
      const enabled = before?.links?.filter(l=>hud.resonance?.links.some(x=>x.id===l.id));
      if (enabled?.length) {
        this.notify("共鸣点亮　"+enabled[0].name+(enabled.length>1 ? " ＋"+(enabled.length-1) : ""));
      }
      if (upgradeId.startsWith("upgrade.spell.")) this.audio.playSfx("loot.spell");
    },
    equipSpell: (spellId: string, slotIndex: number) => {
      if (this.deferInput(() => this.actions.equipSpell(spellId, slotIndex))) return;
      const before = this.getPreview();
      const result = moveFromInventory(this.combat, spellId, "slot", slotIndex);
      if (!result.ok) {
        this.notify(result.reason ?? "无法装备该法术");
        return;
      }
      this.audio.playSfx("loot.slot-change");
      this.captureDiff(before);
    },
    equipWand: (wandId: string) => {
      if (this.deferInput(() => this.actions.equipWand(wandId))) return;
      const result = equipWandFromStash(this.combat, wandId);
      if (!result.ok) {
        this.notify(result.reason ?? "无法切换法杖");
        return;
      }
      this.notify("已装备 " + this.combat.weapon.wand.name);
      this.syncHud(0);
    },
    takeWandOffer: () => {
      if (this.deferInput(() => this.actions.takeWandOffer())) return;
      this.takeWandOffer();
    },
    declineWandOffer: () => {
      if (this.deferInput(() => this.actions.declineWandOffer())) return;
      this.declineWandOffer();
    },
    swapSlots: (a: number, b: number) => {
      if (this.deferInput(() => this.actions.swapSlots(a, b))) return;
      const before = this.getPreview();
      const result = swapSlots(this.combat, a, b);
      if (!result.ok) {
        this.notify(result.reason ?? "无法交换槽位");
        return;
      }
      this.audio.playSfx("loot.slot-change");
      this.captureDiff(before);
      this.showTip("reorder");
    },
    clearSlot: (slotIndex: number) => {
      if (this.deferInput(() => this.actions.clearSlot(slotIndex))) return;
      const before = this.getPreview();
      const result = clearWandSlot(this.combat, slotIndex);
      if (!result.ok) {
        this.notify(result.reason ?? "无法清空槽位");
        return;
      }
      this.captureDiff(before);
    },
    setAlwaysCast: (index: number, spellId: string | null) => {
      if (this.deferInput(() => this.actions.setAlwaysCast(index, spellId))) return;
      const before = this.getPreview();
      const result = spellId === null
        ? setWandAlwaysCast(this.combat, index, null)
        : moveFromInventory(this.combat, spellId, "always", index);
      if (!result.ok) {
        this.notify(result.reason ?? "无法修改常驻槽位");
        return;
      }
      this.audio.playSfx("loot.slot-change");
      this.captureDiff(before);
      this.showTip("reorder");
    },
    moveSlotToAlways: (slotIndex: number, alwaysIndex: number) => {
      if (this.deferInput(() => this.actions.moveSlotToAlways(slotIndex, alwaysIndex))) return;
      const before = this.getPreview();
      const result = moveWandSlotToAlways(this.combat, slotIndex, alwaysIndex);
      if (!result.ok) {
        this.notify(result.reason ?? "无法移动到常驻槽");
        return;
      }
      this.audio.playSfx("loot.slot-change");
      this.captureDiff(before);
    },
    moveAlwaysToSlot: (alwaysIndex: number, slotIndex: number) => {
      if (this.deferInput(() => this.actions.moveAlwaysToSlot(alwaysIndex, slotIndex))) return;
      const before = this.getPreview();
      const result = moveWandAlwaysToSlot(this.combat, alwaysIndex, slotIndex);
      if (!result.ok) {
        this.notify(result.reason ?? "无法移回槽位");
        return;
      }
      this.audio.playSfx("loot.slot-change");
      this.captureDiff(before);
    },
    togglePause: target => this.togglePause(target),
    restart: () => this.restart(),
    startNewRun: () => this.startNewRun(),
    continueRun: () => void this.continueRun(),
    saveAndQuit: () => void this.saveAndQuit(),
    setVolume: (value: number) => {
      this.audio.setMasterVolume(value);
      hud.volume = this.audio.getMasterVolume();
    },
    togglePerf: () => {
      this.perfVisible = !this.perfVisible;
      hud.perfVisible = this.perfVisible;
      this.perf.reset();
      this.writePerfToHud();
    },
    dismissTip: () => {
      hud.tip = null;
      this.tipTimer = 0;
    },
    muteTips: () => {
      this.tips.mute();
      hud.tipsMuted = true;
      hud.tip = null;
      this.tipTimer = 0;
    },
  };

  private notify(message: string): void {
    hud.toast = message;
    this.toastTimer = 2.2;
  }

  /** 教学提示：同一机制只出现一次，静音后不再出现 */
  private advanceCoach(delta:number): void {
    if (!this.introPending && this.tipTimer<=0) return;
    if (!coachVisible(hud) || globalThis.document?.hidden || this.saveGate?.paused) return;
    if (this.introPending && !hud.tip) {
      this.introPending=false;
      this.showTip("control");
    } else if (this.tipTimer>0) {
      this.tipTimer-=delta;
      if (this.tipTimer<=0) hud.tip=null;
    }
  }

  private showTip(id: TipId): void {
    if (hud.tip || (this.introPending && id!=="control")) return;
    const journey = expedition(this.combat);
    const tip = this.tips.take(id, !!journey && seals(journey) > 0);
    if (!tip) return;
    hud.tip = { title: tip.title, text: tip.text };
    this.tipTimer = TIP_DURATION;
  }


  // -------------------------------------------------------------- 存档（0.4A）

  /** 建立存档协调器：此刻之后「保存/继续冒险」都走同一条链路 */
  private initSaveService(): void {
    this.saveTarget = {
      profileKey: this.boot.profileKey,
      legacySlot: this.boot.legacySlot,
      readKit: () => ({
        ...(this.initialRelic && { relic: { ...this.initialRelic } }),
        sightings: { ...this.sightings },
        character: { ...this.skillProgress, unlocked: [...this.skillProgress.unlocked] },
        potions: this.potions, familiar: this.familiar, mods: { ...this.combat.playerMods },
      }),
      wandRun: this.wandRun,
      runId: this.slotFor(this.world.world.seedInput),
      world: this.world,
      combat: this.combat,
      locationProgress: this.locationProgress,
      explore: this.explore,
      controlMode: this.controlMode,
      wandVariantIndex: this.wandVariantIndex,
      presetIndex: this.presetIndex,
      chunkStore: this.chunkStore ?? undefined,
      resolveChunkStore: (runId: string) => this.ensureChunkStore(runId),
      scratch: emptyScratch(),
    };
    this.saveService = new AdventureSaveService({ target: this.saveTarget, gate: this.saveGate });
  }

  /**
   * 换局/恢复后重新指向新的运行时实例。
   *
   * 为什么改字段而不是重建服务：providers 持有的是同一个 target 对象的引用，
   * 重建服务会丢掉 IndexedDB 连接与已经注册的组件；而 runId 随世界种子变化，
   * 必须改，否则新的一局会写到上一张地图的存档位上。
   */
  private rebindSaveTarget(): void {
    if (!this.saveTarget) return;
    this.saveTarget.runId = this.slotFor(this.world.world.seedInput);
    this.saveTarget.world = this.world;
    this.saveTarget.combat = this.combat;
    this.saveTarget.wandRun = this.wandRun;
    this.saveTarget.locationProgress = this.locationProgress;
    this.saveTarget.explore = this.explore;
    this.saveTarget.controlMode = this.controlMode;
    this.saveTarget.wandVariantIndex = this.wandVariantIndex;
    this.saveTarget.presetIndex = this.presetIndex;
    this.saveTarget.chunkStore = this.chunkStore ?? undefined;
    // 恢复分支会按存档的 runId 重新取一次：换了一张地图的档就必须换 store
    this.saveTarget.resolveChunkStore = (runId: string) => this.ensureChunkStore(runId);
    this.saveTarget.scratch = emptyScratch();
  }

  /** 进入主菜单：模拟必须停住，否则玩家在菜单里「看着角色被打死」 */
  private async openMainMenu(): Promise<void> {
    hud.menu = "main";
    hud.menuError = "";
    hud.saveStatus = "";
    if (this.combat.run.phase === "playing") pauseRun(this.combat);
    this.accumulator = 0;
    this.aimRig.hide();
    await this.refreshSaveInfo();
  }

  /** 从读取摘要起停住占位局。menuBusy 仍只表示真正的载入阶段，供大厅区分进度。 */
  private async resumeAtStartup(): Promise<void> {
    const release = this.saveGate.pause("restore");
    try {
      await this.refreshSaveInfo();
      if (this.disposed) return;
      const restored = await this.continueRun();
      if (this.disposed) return;
      if (!restored) {
        this.failResume(hud.menuError || "存档无法恢复");
        return;
      }
      this.awaitingResume = false;
      this.startAutosave();
    } finally {
      release();
    }
  }

  /** 读一次存档摘要（主菜单「继续冒险」的可用性与说明都靠它） */
  private async refreshSaveInfo(): Promise<void> {
    if (!this.saveService) return;
    try {
      const summary = await this.saveService.latestSummary(this.boot.resumeRunId);
      if (this.disposed) return;
      hud.menuHasSave = summary !== null;
      // 摘要缺失既可能是原槽消失，也可能是记录无法解码。由大厅重查原槽后再定性。
      hud.menuSaveInfo = summary ? describeSaveSummary(summary) : "没有读到这次冒险的可用记录。";
    } catch (error) {
      if (this.disposed) return;
      // 读库失败不等于「没有存档」：明确告诉玩家是读不出来，而不是悄悄禁用继续按钮
      hud.menuHasSave = false;
      console.warn("[save.resume] 摘要读取失败", messageOf(error));
      hud.menuSaveInfo = "暂时无法读取冒险存档，请稍后重试。";
    }
  }

  /** 开始新冒险：永远是一张新地图 + 新的一局，不会复用刚保存的那一局 */
  private startNewRun(): void {
    hud.menu = "none";
    hud.menuError = "";
    hud.saveStatus = "";
    this.restart();
    this.notify("新冒险开始");
  }

  /**
   * 继续冒险：只有完整恢复（requireComplete）成功才允许进游戏。
   * keepFrozen 是给自动化验收用的：恢复完成后不立刻解冻，让调用方能在
   * 「恢复瞬间」这个精确 Tick 上读状态（真实玩家路径不传，恢复完就能玩）。
   */
  private async continueRun(options?: { keepFrozen?: boolean }): Promise<boolean> {
    if (this.disposed || hud.menuBusy) return false;
    if (!hud.menuHasSave) {
      hud.menuError = hud.menuSaveInfo || "暂时无法读取这次冒险，请重新检查存档。";
      return false;
    }
    hud.menuBusy = true;
    hud.menuError = "";
    // 恢复全过程冻结模拟：读库与重建世界都要几百毫秒，跑着恢复就等于「边恢复边推进」
    this.releaseRestoreHold();
    const release = this.saveGate.pause("restore");
    let held = false;
    try {
      const traceId = "resume-" + Date.now().toString(36);
      const report = this.boot.resumeRunId
        ? await this.saveService.loadRun(this.boot.resumeRunId)
        : await this.saveService.loadLatest();
      if (this.disposed) return false;
      if (!report.ok || !report.restored) {
        // 诊断：只打 code/message/耗时，不打玩家存档本体；traceId 用于和保存日志对账
        console.warn("[save.resume] 失败", {
          traceId,
          code: report.code,
          message: report.message,
          runId: report.runId,
          durationMs: report.durationMs,
          warnings: (report.warnings ?? []).slice(0, 6),
        });
        const reason = report.code === "incompatible" ? "这次冒险与当前游戏版本不兼容。"
          : report.code === "no-valid-record" || report.code === "not-found"
            ? "没有读到这次冒险的可用记录，请重新检查存档。"
            : report.message ?? "暂时无法读取这次冒险。";
        hud.menuError = "继续冒险失败：" + reason;
        // 失败时把摘要重新读一遍：可能存档已经被别的标签页改写/删除
        await this.refreshSaveInfo();
        return false;
      }
      this.adoptRestored(report.restored);
      hud.menu = "none";
      this.notify(
        hud.perfVisible ? "已继续冒险 · Tick " + report.tick + " · " + report.durationMs + "ms"
          : "已回到遗迹 · 等级 " + this.combat.run.level + " · 击杀 " + this.combat.run.kills,
      );
      if (options?.keepFrozen === true) {
        this.restoreHold = this.saveGate.pause("inspection");
        release();
        held = true;
      }
      return true;
    } catch (error) {
      if (!this.disposed) hud.menuError = "继续冒险失败：" + messageOf(error);
      return false;
    } finally {
      if (!held) release();
      if (!this.disposed) hud.menuBusy = false;
    }
  }

  /**
   * 存档接管失败的收口：停住模拟，把真实原因交给 hub 退回大厅。
   *
   * 为什么必须显式失败：构造期为让引擎/场景/服务可用，已经跑过一次 createRun()。
   * 若恢复失败后什么都不做，这一局会以「新局的 tick 0」继续跑下去，
   * 玩家看到的是「成功继续了」，但等级/击杀/位置全归零 —— 静默降级成新局，
   * 比直接报错更糟：存档看起来还在，实际从没被用上。
   *
   * 存档本身不动：恢复失败大多是环境/版本/选错记录，删档就再也救不回来了。
   */
  private failResume(reason: string): void {
    if (this.combat.run.phase === "playing") pauseRun(this.combat);
    this.syncHud(0);
    hud.menuError = reason;
    bridge.onResumeFailed?.(reason);
  }

  /** 释放「恢复后保持冻结」的持有权（换局、销毁、或验收脚本显式解冻） */
  private releaseRestoreHold(): void {
    this.restoreHold?.();
    this.restoreHold = null;
  }

  /**
   * 接管恢复出来的运行时。
   *
   * 顺序不能变：先丢掉旧世界的网格（否则会看到两张地图叠在一起），
   * 再换运行时，最后整体重置表现层与 HUD 缓存。
   */
  private adoptRestored(restored: RestoredRuntime): void {
    const loadedGear = readRelic(restored.combat);
    if (loadedGear && !this.boot.acceptRelic?.(loadedGear)) throw Error("存档中的遗物与档案不符");
    const choice = expedition(restored.combat)?.ascent;
    if (choice && this.boot.acceptAscent && !this.boot.acceptAscent(choice)) {
      throw Error("这份存档的星蚀进度与当前档案不匹配");
    }
    // 与 restart 同理：进行中的加载不需要作废，applyArt 会挂到当前世界
    this.terrainView.dispose();
    this.world = restored.world;
    reserveSites(this.world,expedition(restored.combat)?.camp);
    this.worldBridge.rebind(this.world);
    this.terrainView = new WorldTerrainView(this.scene, this.world);
    this.terrainView.setHooks({
      onChunkRebuilt: (chunkX, chunkZ, sameScenery) => {
        if (!sameScenery) this.props?.syncChunk(chunkX, chunkZ);
      },
    });
    // 恢复出来的世界必须重新装回美术：新建的 terrainView 材质还是纯色的，
    // 少了这两步，继续冒险之后整张地图会丢贴图（看起来像「存档把美术弄坏了」）。
    if (this.art) {
      this.terrainView.setArt(this.art);
      this.terrainView.setForestMaterials(this.materials);
    }
    this.markers.setWorld(this.world);
    // 装饰必须**先**建好再全量重建：rebuildAll + sync 会立刻重建几个区块并触发
    // onChunkRebuilt，若此时 props 还指向旧世界，那几个区块的装饰就永久缺失了
    // （它们的 revision 已经更新，之后不会再重建）。
    this.props?.dispose();
    this.props = this.art ? new PropScatter(this.scene, this.world, this.art, this.materials) : null;
    this.characters?.reset();
    // 恢复出来的区块没有脏标记：必须主动入队，否则地形是「看得见空气、撞得到墙」
    this.terrainView.rebuildAll();
    // 冷续局的首批网格由第一帧按实际材质构建，避免先做一遍纯色占位网格。
    if (!this.awaitingResume) this.terrainView.sync(restored.combat.player.position);
    this.locationProgress = restored.locationProgress;
    // 恢复后世界换成了 scratch 里那份，账本必须重新绑到新目录与进度上，
    // 再把存档里的探索快照灌进去（顺序反了就会丢：新账本会盖掉旧数据）
    this.explore = new ExplorationLedger(this.world.world, this.locationProgress, this.world.locations, {
      toTile: (x: number, z: number) => {
        const cell = this.world.worldToCell(x, z);
        return { x: cell.cellX, z: cell.cellZ };
      },
    });
    this.refreshObjectives();
    this.explore.restore(restored.exploration ?? null, restored.combat.enemies);
    this.combat = restored.combat;
    this.introPending=false;
    this.initialRelic = restored.kit?.relic && { ...restored.kit.relic };
    resumeEclipse(expedition(this.combat)?.eclipse);
    resumeVigil(expedition(this.combat)?.vigil);
    this.expeditionScenery?.reset();
    hud.pauseTarget = undefined;
    this.spawnBiomeId = null;
    this.crowdBand = -1;
    this.streak = 0; this.lastClear = -Infinity; this.traitFrame = -1;
    this.beginEntry();
    this.runIndex = Math.max(0, Math.round((this.combat.run.seed - RUN_SETTINGS.baseSeed) / 7919));
    // 旧版出发时世界里只有织火者。恢复不使用刚在大厅选中的新人物。
    const savedCaster = restored.kit?.character;
    this.skillProgress = freezeCharacter(savedCaster?.characterId ?? EMBERWRIGHT_TREE.characterId,
      savedCaster ?? this.boot.characterSkillProgress);
    this.skillTree = treeForWeaver(this.skillProgress.characterId);
    this.lastSkillResult = null;
    this.lastAimPoint = null;
    this.characters?.setCharacter(this.skillTree.characterId);
    this.sightings = { ...restored.kit?.sightings };
    this.potions = restored.kit?.potions ?? 0;
    this.setFamiliar(restored.kit?.familiar);
    this.wandOffer = null;
    this.wandMeta.clear();
    this.wandRun = restored.wandRun ?? this.restoreLegacyWandRun();
    this.wandRun.library ??= knownSpells(this.boot.availableSpells);
    limitOldRun(this.combat, this.wandRun.library);
    startLedger(this.combat, this.wandRun);
    this.controlMode = restored.controlMode;
    this.wandVariantIndex = restored.wandVariantIndex;
    this.presetIndex = restored.presetIndex;
    // 恢复可能来自另一张地图的存档：store 的归属 runId 跟着换，避免逐出写到别人的槽位。
    // 到这里恢复已经成功，才有资格清理旧局的会话暂存（此前它还是旧世界唯一的恢复来源）。
    this.adoptChunkStore(this.ensureChunkStore(restored.runId));
    this.rebindSaveTarget();
    this.accumulator = 0;
    this.hurtFlash = 0;
    this.toastTimer = 0;
    this.tipTimer = 0;
    hud.toast = "";
    hud.tip = null;
    hud.previewDiff = [];
    hud.preview = null;
    this.previewCacheKey = "";
    this.perf.reset();
    this.views.reset();
    this.effects.reset();
    this.vfx?.reset();
    this.critLabels?.reset();
    hud.critical=undefined;
    this.surfaceView.reset();
    this.characters?.reset();
    this.bossView.reset();
    this.telegraphs.reset();
    // 已经消费过的前摇不会再次入队，按锁定落点和剩余时间恢复，静默且只画一遍。
    for (const { event, age, remaining } of pendingTelegraphs(this.combat)) {
      this.showTelegraph(event, age, remaining);
      if (this.combat.critical) this.critLabels?.consume([{...event,duration:remaining}],this.combat.player.position);
    }
    this.telegraphs.update(0, this.combat.enemies);
    if (this.combat.run.phase === "paused") resumeRun(this.combat);
    this.syncHud(0);
  }

  /**
   * 启动游玩中的周期性自动存档。
   *
   * 动机：此前只有「保存并退出」写局内存档，玩家直接刷新页面就丢进度，
   * 大厅「继续冒险」随之不可用（ISSUE-20261102-002 / 027 / 056）。
   * 句柄由 AutosaveController 持有，dispose 时 stop() 一次全释放（ISSUE-061）。
   */
  private startAutosave(): void {
    if (this.disposed || this.awaitingResume || this.autosave) return;
    this.autosave = createAutosaveController({
      intervalMs: AUTOSAVE_INTERVAL_SECONDS * 1000,
      flush: () => this.flushAutosaveNow(),
      // 切后台/关标签时补一次：浏览器可能在写盘前终止，属尽力而为
      subscribeVisibility: typeof document === "undefined"
        ? undefined
        : (onHidden) => {
            const listener = () => {
              if (document.visibilityState === "hidden") onHidden();
            };
            document.addEventListener("visibilitychange", listener);
            return () => document.removeEventListener("visibilitychange", listener);
          },
    });
    this.autosave.start();
  }

  /** 停掉自动存档并摘掉页面监听；dispose 必须调用，否则旧实例会持续写盘。 */
  private disposeAutosave(): void {
    // 大厅读的是同一个 hud 单例：留着上一局的「已自动保存 · Tick N」会让人以为大厅也在存
    hud.saveStatus = clearAutosaveStatus(hud.saveStatus);
    this.autosave?.stop();
    this.autosave = null;
  }

  /**
   * 所有落盘都排进同一条链：自动存档与「保存并退出」共用一个 runId 槽位，
   * 这里负责界面的退出顺序，服务在实际开始写入时统一冻结当前世界的驻留调度。
   */
  private enqueueSave(reason: "auto" | "quit" | "manual"): Promise<Awaited<ReturnType<AdventureSaveService["saveNow"]>> | null> {
    return this.saveChain.run(async () => {
      if (this.disposed || this.awaitingResume || !this.saveService) return null;
      return this.saveService.saveNow(reason);
    });
  }

  /** 立即落一次自动存档（定时器到点与页面隐藏共用），失败只提示不打断战斗。 */
  private flushAutosaveNow(): void {
    if (this.awaitingResume || !this.saveService) return;
    const allowed = shouldAutosave({
      disposed: this.disposed,
      inFlight: this.autosaveInFlight,
      menuBusy: hud.menuBusy,
      phase: this.combat.run.phase,
    });
    if (!allowed) return;
    this.autosaveInFlight = true;
    void (async () => {
      try {
        const report = await this.enqueueSave("auto");
        if (this.disposed || !report) return;
        hud.saveStatus = describeAutosaveStatus(report);
      } catch (error) {
        if (this.disposed) return;
        // 不打断战斗，但把原因留在 HUD 上，避免"以为存上了"
        hud.saveStatus = describeAutosaveStatus({
          ok: false,
          message: String((error as { message?: string })?.message ?? error),
        });
      } finally {
        this.autosaveInFlight = false;
      }
    })();
  }

  private async saveAndQuit(): Promise<void> {
    if (hud.menuBusy) return;
    if (!this.saveService) {
      hud.saveStatus = "保存失败：存档服务尚未就绪";
      return;
    }
    // 先冻结：暂停菜单里点保存时 phase 已经是 paused，这里再兜一层，防止从战斗中触发
    if (this.combat.run.phase === "playing") pauseRun(this.combat);
    hud.menuBusy = true;
    hud.saveStatus = "正在保存…";
    try {
      const report = await this.enqueueSave("quit");
      if (!report) {
        hud.saveStatus = "保存失败：存档服务未就绪";
        return;
      }
      if (!report.ok) {
        hud.saveStatus = "保存失败：" + (report.message ?? String(report.code)) + "（冒险仍在，可重试）";
        this.notify("保存失败：" + (report.message ?? String(report.code)));
        return;
      }
      hud.saveStatus = "";
      await this.openMainMenu();
      this.notify(
        "已保存并退出：第 " + String(report.revision) + " 次保存 · Tick " + String(report.tick) +
          " · " + formatBytes(report),
      );
    } catch (error) {
      hud.saveStatus = "保存失败：" + messageOf(error) + "（冒险仍在，可重试）";
    } finally {
      hud.menuBusy = false;
    }
  }

  private togglePause(target?: "inventory"): void {
    if (target === "inventory" && (this.disposed || !this.renderRunning || hud.entering || hud.map.open ||
        this.combat.run.phase !== "playing")) return;
    if (this.deferInput(() => this.togglePause(target))) return;
    // 主菜单里 Esc 不应该变成「暂停/继续」：那时模拟本来就必须停着
    if (hud.menu === "main") return;

    // 暂停/继续本身是 UI 操作：即使进入暂停后战斗音被压掉，这一下点击仍然要听得见
    if (this.combat.run.phase === "playing") {
      hud.pauseTarget = target;
      this.input?.releaseControls();
      pauseRun(this.combat);
      return;
    }
    if (this.combat.run.phase === "paused") {
      this.input?.releaseControls();
      hud.pauseTarget = undefined;
      resumeRun(this.combat);
      this.accumulator = 0;
      return;
    }
    // 升级与结算界面不允许用暂停键跳过：必须做出选择或重开
    this.notify("当前阶段无法暂停");
  }

  private restart(): void {
    this.sightings = {};
    this.runIndex += 1;
    this.expeditionScenery?.reset();
    this.wandOffer = null;
    this.wandMeta.clear();
    this.wandRun = { runId: "run." + crypto.randomUUID(), start: this.wandRun.start, pickups: [],
      library: knownSpells(this.boot.availableSpells) };
    // 先清掉上一局可能在响的冲刺/爆炸余音与节流记录，再重开模拟
    this.audio.restartRun();
    this.audioBinding.reset();
    this.presetIndex = null;
    // 世界也要换：新的一局是一张新地图，旧的区块网格必须整体丢掉（不释放会越积越多）
    this.releaseRestoreHold();
    this.terrainView.dispose();
    this.world = this.createWorld();
    // 世界换了，反馈桥必须跟着换绑：否则新世界的逐格事件永远没人取走，
    // 「重开之后炸墙没有尘土」会是个很难查的静默 bug
    this.worldBridge.rebind(this.world);
    this.terrainView = new WorldTerrainView(this.scene, this.world);
    this.terrainView.setHooks({
      onChunkRebuilt: (chunkX, chunkZ, sameScenery) => {
        if (!sameScenery) this.props?.syncChunk(chunkX, chunkZ);
      },
    });
    this.markers.setWorld(this.world);
    // 注意：**不能**在这里作废进行中的美术加载——加载完成后 applyArt 用的是
    // this.world / this.terrainView（已是新世界），作废只会让美术永久缺失。
    // 植被是按世界生成的：换世界必须整体丢掉，否则旧地图的花草会浮在新地形上
    this.props?.dispose();
    this.props = null;
    if (this.art) {
      // 贴图与精灵继续复用，只重新绑定到新世界
      this.terrainView.setArt(this.art);
      this.terrainView.setForestMaterials(this.materials);
      this.props = new PropScatter(this.scene, this.world, this.art, this.materials);
    }
    // 图集缺失时也要回收上一局的轨迹与法术场。
    this.vfx?.reset();
    this.critLabels?.reset();
    hud.critical=undefined;
    this.surfaceView.reset();
    this.characters?.reset();
    this.wandVariantIndex = 0;
    // 新的一局 = 新的地点账本：发现/奖励去重必须清零，不能从上一张地图带过来
    this.locationProgress = this.world.createLocationProgress();
    // 探索账本同理：新世界 = 新的区域足迹与事件记录
    this.explore = new ExplorationLedger(this.world.world, this.locationProgress, this.world.locations, {
      toTile: (x: number, z: number) => {
        const cell = this.world.worldToCell(x, z);
        return { x: cell.cellX, z: cell.cellZ };
      },
    });
    this.refreshObjectives();
    this.combat = this.createRun();
    this.introPending=true;
    this.beginEntry();
    // 世界种子变了，runId 也要跟着换，否则新一局会覆盖上一张地图的存档位
    this.rebindSaveTarget();
    this.accumulator = 0;
    this.hurtFlash = 0;
    this.toastTimer = 0;
    this.tipTimer = 0;
    hud.toast = "";
    hud.tip = null;
    hud.previewDiff = [];
    hud.preview = null;
    this.previewCacheKey = "";
    this.perf.reset();
    this.views.reset();
    this.effects.reset();
    this.telegraphs.reset();
    this.bossView.reset();
    this.characters?.reset();
    this.syncHud(0);
  }

  /** 变体和调试预设会整根替换手持杖，无法像背包换杖一样保留已领取的掉落。 */
  private canReplaceWeapon(): boolean {
    if (!runWandRewards(this.wandRun, [this.combat.weapon]).length) return true;
    this.notify("正在使用拾取的法杖，请先暂停并换回出发杖，再切换变体或预设");
    return false;
  }

  /**
   * V 键循环法杖变体：把「洗牌 / Always Cast」变成玩家按一下就能体验到的能力。
   *
   * 只换法杖本体，不动当前槽位内容：槽位超过新法杖容量就截断（本轮不做归还背包），
   * 不足则补空槽。换杖必须新建 WandRuntimeState —— 牌组、游标、法力都归新法杖，
   * 否则上一根法杖的洗牌顺序会被带过去，RNG 与 shuffleCount 就不可解释了。
   */
  private cycleWand(): void {
    if (!this.canReplaceWeapon()) return;
    this.wandVariantIndex = (this.wandVariantIndex + 1) % WAND_VARIANTS.length;
    const variant = WAND_VARIANTS[this.wandVariantIndex];
    if (!variant) return;
    const wand = WANDS[variant.wandId] ?? APPRENTICE_WAND;
    const slots = this.combat.weapon.build.slots.slice(0, wand.capacity);
    // 切到变体后已经不在任何调试预设里了，标签要跟着换
    this.presetIndex = null;
    this.combat.weapon = this.createWeapon(slots, variant.wandId, undefined, this.combat.weapon.catalog);
    this.previewCacheKey = "";
    this.audio.playSfx("loot.wand-equip");
    this.notify("换杖：" + variant.label);
    this.showTip("wand-switch");
  }

  /** 1-9 切换调试预设：只换法杖，不重置当前对局 */
  private applyPreset(index: number): void {
    const preset = DEBUG_PRESETS[index];
    if (!preset || !this.canReplaceWeapon()) return;

    this.presetIndex = index;
    // 预设可能指向洗牌/常驻法杖：把变体下标也对齐，HUD 的说明才不会自相矛盾
    const variantIndex = WAND_VARIANTS.findIndex((variant) => variant.wandId === preset.wandId);
    this.wandVariantIndex = variantIndex >= 0 ? variantIndex : 0;
    this.combat.weapon = this.createWeapon(preset.slots, preset.wandId, undefined, this.combat.weapon.catalog);
    // 清掉飞行中的旧弹丸，避免新旧参数混在一起
    this.combat.projectiles.length = 0;
    hud.previewDiff = [];
    this.audio.playSfx("loot.wand-equip");
    this.notify("调试预设：" + preset.label);
  }

  /**
   * 切换攻击模式。
   * 只改控制层的一个标志——**不重建法杖、不动施法游标、不清冷却**，
   * 所以切换瞬间不会出现「白送一发」或「卡住打不出来」。
   */
  setControlMode(mode: ControlMode): void {
    if (this.controlMode === mode) return;
    this.controlMode = mode;
    if (this.saveTarget) this.saveTarget.controlMode = mode;
    // 切到手动时先把上一帧的「按住」清掉，避免 F 键与鼠标同时操作导致连发
    this.input.clearFiring();
    this.notify(mode === "auto" ? "已切换：自动锁敌（按住左键可临时接管瞄准）" : "已切换：手动瞄准（按住左键施法）");
  }

  getControlMode(): ControlMode {
    return this.controlMode;
  }

  /**
   * 每帧算一次施法意图：把鼠标/键盘状态翻译成世界坐标，再交给统一控制层。
   * 只有「正在战斗 + 指针有效」才算开火，暂停/升级/结算期间一律不开火。
   */
  private computeIntent(): CastIntent {
    const pointer = this.input.readPointer(true);
    const canvas = this.engine.getRenderingCanvas();
    // 只有「正在战斗且指针有效」才可能开火：暂停、升级、结算期间 stepCombat 也不会推进
    const playing = this.combat.run.phase === "playing";
    const canAim = playing && pointer.valid && canvas !== null;

    // 准星只在「能瞄准」时出现：暂停/升级/结算或光标离开画布就隐藏
    hud.cursorX = pointer.clientX;
    hud.cursorY = pointer.clientY;
    hud.cursorVisible = canAim;

    let aimPoint: { x: number; y: number; z: number } | null = null;
    if (canAim && canvas) {
      const solution = this.aimRig.resolve(canvas, pointer.clientX, pointer.clientY);
      if (solution) {
        aimPoint = { x: solution.groundPoint.x, y: solution.groundPoint.y, z: solution.groundPoint.z };
        this.lastAimPoint = aimPoint;
        // 准星环画在地面落点上，开火时换成暖色，方便确认「这一发朝哪打」
        this.aimRig.show(solution.groundPoint, pointer.firing ? 0.6 : 0.45, pointer.firing);
      } else {
        this.aimRig.hide();
      }
    } else {
      this.aimRig.hide();
    }

    const intent = resolveCastIntent(this.combat, {
      mode: this.controlMode,
      fireHeld: playing && (pointer.firing || this.debugFireHeld),
      // 光标指向无效区域时沿用上一帧的有效瞄准点：避免「指到天上突然打不出来」
      pointerAim: aimPoint ?? this.lastAimPoint,
    });
    this.lastIntent = intent;
    if(this.characters instanceof FolioActors)this.characters.setAimIntent?.(intent);
    return intent;
  }

  // ------------------------------------------------------- 角色主动技能（E / Q）

  /**
   * 施放角色技能。
   *
   * 数值来源是 progression-core：先 computeSkillRuntime 按当前解锁节点算出
   * 冷却/伤害/半径/时长倍率，再由 characterSkills 翻译成 combat-core 的 SkillCastSpec。
   * 未解锁的基础技能也会因为 skillLocked 而被拒，避免「没点技能树也能放大招」。
   */
  castCharacterSkill(slot: "E" | "Q"): boolean {
    if (this.deferInput(() => this.castCharacterSkill(slot))) return false;
    const runtime = computeSkillRuntime(this.skillTree, this.skillProgress);
    const spec = buildSkillSpec(this.skillTree, runtime, slot);
    if (spec === null) {
      this.lastSkillResult = { slot, ok: false, reason: "no-spec", at: this.combat.time };
      return false;
    }
    // 左键与技能键可能落在两次画面刷新之间，此时按最新坐标求一次落点。
    const pointer=this.input?.readPointer();
    const canvas=pointer?.valid?this.engine?.getRenderingCanvas():null;
    const ground=canvas&&pointer?this.aimRig.resolve(canvas,pointer.clientX,pointer.clientY)?.groundPoint:null;
    const aimPoint=ground??this.lastAimPoint??null;
    const initialEvents = this.combat.events.length;
    const result = castAdventureSkill(this.combat, spec, {
      point: aimPoint === null ? undefined : { x: aimPoint.x, y: aimPoint.y, z: aimPoint.z },
    });
    this.lastSkillResult = {
      slot,
      ok: result.ok,
      reason: result.reason,
      at: this.combat.time,
    };
    if (result.ok) {
      afterRelicSkill(this.combat, slot, initialEvents);
      // 瞬发击杀在按键回调发生，同帧把实际死亡事件交给掉落与图鉴，再处理巢穴保存。
      if (this.renderRunning) this.handleEvents(drainEvents(this.combat));
      if (this.explore?.activeEncounters.length) this.updatePendingNest();
      // 表现层只负责好看：真实伤害与范围在 tryCastCharacterSkill 里已经结算完
      // Q 的冲击环由同一枚爆炸事件绘制，落点跟随实际瞄准；额外亮芯停在落点上方。
      const center = spec.kind === "nova" && aimPoint ? aimPoint : this.combat.player.position;
      const at = { x: center.x, y: spec.kind === "nova" ? .35 : 1, z: center.z };
      const color = ELEMENT_COLORS[spec.element] ?? "#ffd08a";
      const facing=this.combat.player.yaw;
      this.response?.kick(slot==="Q" ? .73 : .35,Math.sin(facing),Math.cos(facing));
      this.effects.spawnBurst(at, color, slot === "Q" ? 2.25 : 1.34, .26);
      this.notify(skillNameOf(this.skillTree, slot) + " 已释放");
      // 技能施放成功 → 明确通知视觉层播 slot 对应的动作（E: cast / Q: castQ）。
      // 显式事件，不靠冷却变化反推；法杖施法走另一条通道，不受影响。
      if (this.characters instanceof FolioActors) {
        const pos = this.combat.player.position;
        const yaw = aimPoint && Math.hypot(aimPoint.x-pos.x,aimPoint.z-pos.z) > .04
          ? Math.atan2(aimPoint.x-pos.x,aimPoint.z-pos.z) : undefined;
        this.characters.notifySkillCast(slot, yaw);
      } else if (this.characters instanceof CharacterVisuals) {
        this.characters.notifySkillCast(slot);
      }
    } else if (result.reason === "cooldown") {
      this.notify(skillNameOf(this.skillTree, slot) + " 冷却中 " + result.remaining.toFixed(1) + "s");
    } else if (result.reason === "mana") {
      this.notify("法力不足");
    }
    return result.ok;
  }

  /** HUD/验收读取用的技能状态快照 */
  skillHudState(): { entries: SkillHudEntry[]; last: { slot: string; ok: boolean; reason: string | null } | null } {
    const cooldowns = skillCooldownSnapshot(this.combat);
    const runtime = computeSkillRuntime(this.skillTree, this.skillProgress);
    const entries = (["E", "Q"] as const).map((slot) => {
      const spec = buildSkillSpec(this.skillTree, runtime, slot);
      return {
        slot,
        id: this.skillTree.skills[slot]?.id ?? "",
        name: skillNameOf(this.skillTree, slot),
        unlocked: spec !== null,
        readyIn: cooldowns[slot].readyIn,
        ready: cooldowns[slot].ready,
        cooldown: spec?.cooldown ?? 0,
      };
    });
    return { entries, last: this.lastSkillResult };
  }

  /**
   * 调查眼前的地点（G）。
   *
   * 领奖去重完全交给 LocationProgress；这里只负责三件真实副作用：
   * 1. 采集到的材料记进本局探索账 → 结算时按既有规则带出
   * 2. 精英巢穴用真实 spawnEnemy 拉起敌人（不另建战斗）
   * 3. 给玩家一条明确的 HUD 提示
   */
  /**
   * 每帧探索同步（World Exploration 0.1）。
   *
   * 只做三件事，且都建立在「模拟时间」上，不看帧率：
   * 1. 记录玩家进入了哪个区域（首次进入 → 该区域事件才有资格触发）
   * 2. 首次进入非出生区域时，按确定性编排触发一次探索事件
   * 3. 把区域名 / 可调查提示 / 采集账写进 HUD
   *
   * 注意：这里的触发条件是「首次踏入」，不是「站在区域里」，
   * 所以离开再回来、区块卸载再加载都不会重复触发或重复发奖。
   */
  /**
   * 按玩家所在群系切换环境刷怪表。
   *
   * 仅在群系或清群档位发生变化时重建数组，不碰当前敌人、计时器与首领。
   */
  private syncBiomeSpawn(): void {
    const biomeId = this.explore?.region?.biomeId ?? null;
    const spawn = this.combat.spawn;
    if (!spawn) return;
    const run=this.combat.run;
    const tier=currentScore(this.combat)?.tier ?? 0;
    if(expeditionWaves(this.combat,biomeId,tier))return;
    const band=wavePressure(run.elapsed,run.kills,tier);
    if (biomeId === this.spawnBiomeId && this.crowdBand===band) return;
    this.spawnBiomeId = biomeId;
    this.crowdBand=band;
    if (this.combat.upgradePool?.some(u => u.effect.kind === "run-trait")) {
      Object.assign(spawn, localWaves(biomeId,band));
      return;
    }
    const roster = rosterForBiome(biomeId);
    if (!roster) return;
    spawn.roster = roster;
    spawn.stages = stagesForBiome(SPAWN_CONFIG.stages, biomeId);
  }

  /** 死亡事件自带真实定义。只消费从战斗队列取出的事件，不靠帧前快照猜测敌种。 */
  private grantEnemyDrops(enemyId: number, definitionId: string): void {
    const key = creatureKey(definitionId);
    if (key) this.sightings[key] = (this.sightings[key] ?? 0) + 1;
    const explore = this.explore;
    if (!explore) return;
    const rolled = enemyDrops(
      definitionId,
      explore.region?.biomeId ?? null,
      this.combat.run.seed,
      enemyId,
    );
    const grants = refineDrops(expedition(this.combat)?.salvage, definitionId, rolled);
    if (grants.length === 0) return;
    explore.grantHarvestDirect(grants);
    // 只有稀有材料才弹提示：普通掉落每只都弹会把屏幕刷满
    const rare = grants.find((grant) => grant.id === "special-crystal");
    if (rare) hud.toast = "拾获 " + String(rare.count) + " 枚特殊魔晶";
  }

  private updateExploration(x: number, z: number): void {
    const explore = this.explore;
    if (!explore) return;
    this.discoverNearby(x, z);
    const entered = explore.enterRegion(x, z);
    if (entered.firstVisit && entered.region) {
      this.triggerRegionEvent(entered.region.regionId, entered.region.depth);
    }
    this.consumeTrackRequest();
    this.updatePendingNest();
    this.syncExplorationHud();
  }

  /** 地图点击 → 追踪（UI 只写 hud.map.trackRequest，这里消费一次就清空） */
  private consumeTrackRequest(): void {
    // UI 的祭坛按钮和键盘 Z/X 走同一条出口，保证两条路径行为一致
    const altarChoice = hud.altarChoice;
    if (altarChoice && this.pendingAltar) {
      hud.altarChoice = null;
      this.resolveAltar(altarChoice);
    } else if (altarChoice) {
      hud.altarChoice = null;
      if(hasOpenChest(this.combat))this.routeInput(altarChoice);
    }

    const request = hud.map.trackRequest;
    if (!request) return;
    hud.map.trackRequest = null;
    const journey=expedition(this.combat);
    if (request === "cancel") {
      if(journey)journey.tracker=null;
      this.explore?.track(null);
      hud.toast = "已取消追踪";
      return;
    }
    const poi = hud.map.pois.find((item) => item.id === request);
    if (!poi || !poi.known) return;
    if(journey){
      if(journey.camp.sites.some(t=>t.id===poi.id)){
        this.explore?.track(null);
        journey.tracker=journey.tracker===poi.id?null:poi.id;
        hud.toast=journey.tracker?"追踪 · "+poi.label:"已取消追踪";
        return;
      }
      journey.tracker=null;
    }
    this.toggleTrack("obj." + poi.id, poi.id);
  }

  /** 区域事件：遭遇战拉起真实敌人，宝箱给确定性材料 */
  private triggerRegionEvent(regionId: string, regionDepth: number): void {
    void regionDepth;
    const explore = this.explore;
    if (!explore) return;
    const pending = explore.pendingEvent(regionId);
    if (!pending) return;
    // 只有真正在玩时才允许事件落地，避免结算/升级界面里凭空冒出敌人
    if (this.combat.run.phase !== "playing") return;
    if (pending.kind === "encounter") {
      const player = this.combat.player.position;
      const spawned = this.spawnEncounter(pending.count, player.x + 4, player.z + 4);
      if (spawned.length === 0) return;
      explore.completeEvent(pending.eventId, pending.kind, pending.message);
      hud.toast = pending.message;
      return;
    }
    // forage / cache：材料由世界层按种子 + 群系算好，这里只负责记账
    explore.grantEventLoot(pending);
    explore.completeEvent(pending.eventId, pending.kind, pending.message);
    hud.toast = pending.message;
  }

  /**
   * 走到附近就记「已发现」。
   *
   * 为什么不是交互时才发现：地图要能引导玩家找东西，
   * 必须"看见了就算发现"，否则地图永远是空的。
   * 发现是持久状态（LocationProgress.discover 已在存档里），
   * 所以读档后地图不会把这些点又变回未知。
   */
  private discoverNearby(x: number, z: number): void {
    const explore = this.explore;
    if (!explore) return;
    for (const location of this.world.locations.all()) {
      if (this.locationProgress.isDiscovered(location.locationId)) continue;
      const dx = location.anchorWorld.x - x;
      const dz = location.anchorWorld.z - z;
      if (Math.hypot(dx, dz) > DISCOVER_RADIUS) continue;
      if (this.locationProgress.discover(location.locationId)) {
        hud.toast = "发现地点：" + location.displayName;
      }
    }
  }

  /** 把探索状态写进 HUD（区域名 / 可调查提示 / 采集账） */
  private syncExplorationHud(): void {
    const explore = this.explore;
    if (!explore) return;
    const region = explore.region;
    const player = this.combat.player.position;
    const chunk = region ? null : this.world.chunkOf(player.x, player.z);
    const fringe = chunk && biomeOfChunk(this.world.world.regions, chunk.chunkX, chunk.chunkZ, this.world) === "frontier";
    hud.regionLabel = region?.label ?? (fringe ? "荒野边界" : "未知区域");
    hud.biomeLabel = region?.biomeId ?? (fringe ? "frontier" : "-");
    // 本轮先发布地图，地点编号和发现数与新目标在同一帧生效。
    this.navigation = readJourney(this.combat,this.world,this.boot?.vigilChart);
    hud.journey = this.navigation;
    const active = expedition(this.combat);
    const prior = hud.voyage;
    if (!active) hud.voyage = undefined;
    else if (!prior || prior.tier !== (active.ascent?.tier ?? 0) || prior.oath !== (active.ascent?.oath ?? null) ||
        prior.sigil !== active.ascent?.sigil || prior.dual !== active.ascent?.dual ||
        prior.vigil !== active.ascent?.vigil || prior.vigilBeats !== earnedBeats(active) ||
        prior.seals !== hud.journey?.seals ||
        prior.trials !== active.trials || prior.opened !== active.opened || prior.risks !== active.risks ||
        prior.route.length !== active.route.length || prior.route.at(-1) !== active.camp.biome) {
      hud.voyage = recordedVoyage(this.combat);
    }
    hud.eclipse = active?.eclipse ? eclipseStatus(active.eclipse) : undefined;
    this.syncRegionMap(region?.regionId ?? null);
    hud.nearbyTerrain = readNearbyTerrain(this.world,
      { ...player, yaw: this.combat.player.yaw }, hud.nearbyTerrain);
    // 目标面板：全部从真实地点 + 真实进度推导，未发现的目标只有 unknown
    const described = this.objectives
      .filter(o=>!hud.journey || !region || o.main || o.regionId===region.regionId || o.id===explore.trackedId)
      .map((objective) => this.describeObjective(objective));
    const trackedId = explore.trackedId;
    hud.tracked = described.find((item) => item.id === trackedId) ?? null;
    hud.bossObjective = described.find((item) => item.main) ?? null;
    hud.objectives = described
      .filter((item) => !item.main && item.state !== "unknown")
      .sort((a, b) => {
        if (a.state !== b.state) return a.state === "open" ? -1 : 1;
        const da = a.distance ?? Number.MAX_SAFE_INTEGER;
        const db = b.distance ?? Number.MAX_SAFE_INTEGER;
        return da - db;
      })
      // 目标列表的「显示前 N 条 + 提示剩余」由 HUD 负责，这里只留安全上限
      .slice(0, 12);
    // 区域概况：数量全部来自 LocationProgress，不另存一份
    const regionPoIs = (hud.map.pois ?? []).filter((poi) => poi.known && poi.regionId === (region?.regionId ?? ""));
    hud.regionStats = {
      discovered: regionPoIs.length,
      done: regionPoIs.filter((poi) => poi.done).length,
      resources: hud.map.currentResources,
      openObjectives: regionPoIs.filter(
        (poi) => !poi.done && this.objectives.some((objective) => objective.locationId === poi.id),
      ).length,
    };
    const target = explore.interactableAt(player.x, player.z);
    const knownTarget = target && hud.map.pois.find(poi => poi.known && poi.id === target.locationId);
    const action = target && described.find(item => item.id === "obj." + target.locationId)?.action;
    hud.interactPrompt = target ? this.sitePrompt(target, knownTarget?.label ?? target.displayName, action ?? "调查") : "";
    if(hud.journey?.prompt&&!this.wandOffer&&!this.pendingAltar)hud.interactPrompt=hud.journey.prompt;
    const totals = explore.harvestTotals;
    hud.harvest = [
      { label: "矿石", count: totals.ore },
      { label: "魔晶", count: totals["mana-crystal"] },
      { label: "结晶", count: totals["special-crystal"] },
    ];
    hud.visitedRegions = explore.visitedRegionIds.length;
  }

  /**
   * 轻量探索地图：直接用 worldgen 的宏观格网（layout.placements），
   * 不自己再造一套坐标。visited 来自本局真实足迹，discovered/cleared
   * 来自 LocationProgress（存档里那份），所以刷新/读档后地图不会"重置"。
   */
  private syncRegionMap(currentRegionId: string | null): void {
    const layout = this.world.world.layout;
    const visited = new Set(this.explore?.visitedRegionIds ?? []);
    const progress = this.locationProgress;
    const cells = layout.placements.map((placement) => {
      const inRegion = this.world.locations.all().filter((l) => l.regionId === placement.regionId);
      const discovered = inRegion.filter((l) => progress.isDiscovered(l.locationId)).length;
      const cleared = inRegion.filter((l) => progress.isCleared(l.locationId)).length;
      const node = this.world.world.graph.nodes.find((n) => n.id === placement.regionId);
      return {
        gx: placement.cell.gx,
        gz: placement.cell.gz,
        label: node?.label ?? placement.regionId,
        biome: placement.biomeId,
        visited: visited.has(placement.regionId),
        current: placement.regionId === currentRegionId,
        discovered,
        cleared,
      };
    });
    hud.regionMap = cells;
    hud.regionMapWidth = layout.grid.width;
    hud.map = this.buildMapState();
  }

  /**
   * 探索地图数据（World Exploration 0.2）。
   *
   * 全部来自真实世界与真实账本：
   * - 地点坐标取 RuntimeLocation.anchor（worldgen 生成的位置），按区域 tileBounds 归一化到 0~1
   * - 状态取 LocationProgress（discovered / cleared / claimed），已进存档
   * - 未发现的点**根本不发给 UI**，所以前端无法"提前泄露"未探索内容
   */
  private buildMapState(): HudMapState {
    const layout = this.world.world.layout;
    const progress = this.locationProgress;
    const player = this.combat.player.position;
    const cells = hud.regionMap;
    const visited = new Set(this.explore?.visitedRegionIds ?? []);
    const byLocation = new Map(this.objectives.map(o => [o.locationId, o]));
    const pois: HudMapPoi[] = [];
    for (const location of this.world.locations.all()) {
      const known = progress.isDiscovered(location.locationId);
      // 未探明的点只在「玩家进过的区域」里露一个灰点：给方向，不剧透类型
      if (!known && !visited.has(location.regionId)) continue;
      const objective = byLocation.get(location.locationId);
      const placement = layout.placements.find((p) => p.regionId === location.regionId);
      if (!placement) continue;
      const spanX = Math.max(1, placement.tileBounds.maxX - placement.tileBounds.minX);
      const spanZ = Math.max(1, placement.tileBounds.maxZ - placement.tileBounds.minZ);
      const fx = (location.anchor.x - placement.tileBounds.minX) / spanX;
      const fz = (location.anchor.z - placement.tileBounds.minZ) / spanZ;
      pois.push({
        // 未探明点不带上真实 id / 类型 / 名字，UI 拿不到就没法剧透
        ...(known ? { worldX: location.anchorWorld.x, worldZ: location.anchorWorld.z } : {}),
        id: known ? location.locationId : "unknown." + location.regionId + "." + String(pois.length),
        kind: known ? location.kind : "unknown",
        label: known ? location.displayName : "未探明",
        regionId: location.regionId,
        gx: placement.cell.gx,
        gz: placement.cell.gz,
        fx: Math.max(0.06, Math.min(0.94, fx)),
        fz: Math.max(0.06, Math.min(0.94, fz)),
        done: known && (objective ? objectiveState(objective, progress) === "done" : progress.isCleared(location.locationId)),
        known,
        distance: Math.round(Math.hypot(location.anchorWorld.x - player.x, location.anchorWorld.z - player.z)),
      });
    }
    distinguishSites(pois);
    pois.push(...routePois(this.combat,this.world));
    pois.sort((a, b) => a.distance - b.distance);
    const current = this.explore?.region ?? null;
    const known = pois.filter((poi) => poi.known);
    // 群系画像直接问世界层：地点类型来自真实地点目录，特产来自群系材料表
    const biomeInfo = current ? biomeExplorationInfo(this.world.world, current.biomeId) : null;
    return {
      open: hud.map.open,
      pois,
      // 「最近的目标」只列已探明的，避免让玩家按灰点盲走
      nearest: known.slice(0, 4),
      currentRegionId: current ? current.regionId : null,
      currentBiome: current?.biomeId ?? hud.biomeLabel,
      currentResources: biomeInfo ? biomeInfo.resources.map((id) => harvestLabel(id)) : [],
      currentPoiKinds: biomeInfo ? biomeInfo.poiKinds.map((kind) => POI_KIND_LABEL[kind] ?? kind) : [],
      // 当前群系会刷什么怪：直接把刷怪表翻成名字，玩家看地图就知道该带什么构筑
      currentEnemies: biomeEnemyLabels(current ? current.biomeId : null),
      trackedId: hud.journey?.tracker ? "obj."+hud.journey.tracker : this.explore?.trackedId ?? null,
      // 保留 UI 写入的待处理请求（HUD 是同一个对象，这里只是补类型）
      trackRequest: hud.map.trackRequest,
      discoveredCount: known.length,
      doneCount: known.filter((poi) => poi.done).length,
      unknownCount: pois.length - known.length,
      cellCount: cells.length,
    };
  }

  /** 从真实世界重新推导目标列表（世界只在开局/读档时构建，所以只在那时调用） */
  private refreshObjectives(): void {
    this.objectives = objectivesForWorld(this.world.world);
    this.pendingAltar = null;
    hud.altarPrompt = null;
  }

  /** 玩家点了地图上的 POI：切换追踪（同一目标再点一次＝取消） */
  private toggleTrack(objectiveId: string, locationId: string): void {
    const explore = this.explore;
    if (!explore) return;
    if (explore.trackedId === objectiveId) {
      explore.track(null);
      hud.toast = "已取消追踪";
    } else if (explore.track(objectiveId, locationId)) {
      hud.toast = "开始追踪：" + this.objectiveTitle(objectiveId);
    } else {
      hud.toast = "还没发现这个地点，无法追踪";
    }
    this.syncExplorationHud();
  }

  /** 只读当前帧已公开的地点，保留同区编号，区域名已由上方显示。 */
  private syncNearestLocation(x: number, z: number): void {
    const nearest = this.markers.nearest(x, z);
    const site = nearest && hud.map.pois.find(p => p.known && p.id === nearest.location.locationId);
    hud.nearestLocation = nearest && site ? site.label.split(" · ")[0] + " · " + Math.round(nearest.distance) + "m" : "-";
  }

  private objectiveTitle(objectiveId: string): string {
    const found = this.objectives.find((item) => item.id === objectiveId);
    // 探索账本也允许追踪未被主线收录的地点，只从已公开的同一枚 POI 读名字。
    const site = hud.map.pois.find((poi) => poi.known && "obj." + poi.id === objectiveId);
    return found ? objectiveWords(found.title, site?.label).title : site?.label ?? "目标";
  }

  /**
   * 把"真实地点 + 真实进度"翻译成 HUD 用的目标条目。
   *
   * 未发现的目标只给 unknown，不带方位/名字之外的任何信息；
   * 方位只有"已发现且正在追踪"时才计算，避免用追踪绕开探索。
   */
  private describeObjective(objective: ObjectiveDef): HudObjective {
    const progress = this.locationProgress;
    const state = objectiveState(objective, progress);
    const known = state !== "unknown";
    const location = known ? this.world.locations.byId(objective.locationId) : null;
    const node = this.world.world.graph.nodes.find((n) => n.id === objective.regionId);
    let compass: string | null = null;
    let degrees: number | null = null;
    let distance: number | null = null;
    if (location && this.explore?.trackedId === objective.id) {
      const player = this.combat.player.position;
      const bearing = bearingTo(player.x, player.z, location.anchorWorld.x, location.anchorWorld.z);
      compass = bearing.compass;
      degrees = bearing.degrees;
      distance = bearing.distance;
    }
    return {
      id: objective.id,
      kind: objective.kind,
      ...objectiveWords(objective.title, location ?
        hud.map.pois.find(poi => poi.known && poi.id === location.locationId)?.label ?? location.displayName : undefined),
      state,
      main: objective.main,
      compass,
      degrees,
      distance,
      regionLabel: known && node ? node.label : null,
    };
  }

  /** 旧宝库的奖励键可能早于选择记录存在。已发过材料就不再引战或重新开启。 */
  private siteSettled(location: RuntimeLocation): boolean {
    const id = location.locationId;
    return this.locationProgress.isCleared(id) || (location.kind === "hidden_vault" &&
      ["vault.open", "altar.safe", "altar.risk"].some(key => this.locationProgress.hasClaimed(id, key)));
  }

  /** 一处未清理且已唤醒的地点，没有完整的存活守卫记录时必须重新交战。 */
  private needsChallenge(location: RuntimeLocation): boolean {
    const id = location.locationId;
    if (this.siteSettled(location) || this.explore?.hasEncounter(id)) return false;
    if (location.kind === "elite_nest") {
      return this.locationProgress.hasClaimed(id, "nest.wake") && !this.locationProgress.hasClaimed(id, "nest.clear");
    }
    return location.kind === "hidden_vault" && this.explore?.choiceOf(id) === "risk";
  }

  /** 地图标记、交互文案和实际 G 键共用相同的地点与领取锁。 */
  private sitePrompt(target: RuntimeLocation, label: string, action: string): string {
    if (this.pendingAltar || this.wandOffer) return "";
    const id = target.locationId;
    const suffix = " · " + label;
    if (this.explore?.hasEncounter(id)) return "击败守卫" + suffix;
    if (this.needsChallenge(target)) return "G 重新挑战" + suffix;
    if (this.canOfferWand(target)) return "G 查看法杖" + suffix;
    if (this.siteSettled(target)) return "";
    return "G " + action + suffix;
  }

  /** 先结清真实击杀再允许升级选牌和暂停存档。终局不能再发奖。 */
  private updatePendingNest(): void {
    const explore = this.explore;
    const phase = this.combat.run.phase;
    if (!explore?.activeEncounters.length || phase === "gameover" || phase === "victory") return;
    const living = this.combat.enemies.filter(enemy => enemy.alive);
    for (const { locationId, enemyIds } of explore.activeEncounters) {
      if (!encounterCleared(enemyIds, living)) continue;
      if (!explore.endEncounter(locationId)) continue;
      const location = this.world.locations.byId(locationId);
      if (!location || !this.needsChallenge(location)) continue;
      const nest = location.kind === "elite_nest";
      if (!this.locationProgress.claimReward(locationId, nest ? "nest.clear" : "altar.risk")) continue;
      const reward = nest ? nestClearHarvest(location) : altarOffer(location).risk;
      explore.grantHarvestDirect(reward);
      this.locationProgress.markCleared(locationId);
      hud.toast = (nest ? "巢穴已清剿：" : "祭坛守卫已清除：") + this.rewardText(reward);
      this.offerWandFor(locationId);
    }
  }

  /** 材料列表 → "矿石 3 / 结晶 1" */
  private rewardText(
    reward: readonly { id: "ore" | "mana-crystal" | "special-crystal"; count: number }[],
  ): string {
    return reward.map((item) => harvestLabel(item.id) + " " + String(item.count)).join(" / ");
  }

  /**
   * 秘库/祭坛：一次性的风险与收益选择。
   *
   * 稳妥直接拿资源；冒险先拉起真实敌人，清完再拿更多。
   * 选择本身写进探索账本（跟着存档走），所以刷新后不会重选、也不会重复发奖。
   */
  private resolveAltar(choice: "safe" | "risk"): void {
    const locationId = this.pendingAltar;
    const explore = this.explore;
    if (!locationId || !explore || this.combat.run.phase !== "playing" || hud.map.open) return;
    const location = this.world.locations.byId(locationId);
    if (!location) {
      this.pendingAltar = null;
      hud.altarPrompt = null;
      return;
    }
    if (!explore.recordChoice(locationId, choice)) {
      hud.toast = "这里已经做过选择了";
      this.pendingAltar = null;
      hud.altarPrompt = null;
      return;
    }
    const offer = altarOffer(location);
    this.pendingAltar = null;
    hud.altarPrompt = null;
    if (choice === "safe") {
      if (this.locationProgress.claimReward(locationId, "altar.safe")) {
        explore.grantHarvestDirect(offer.safe);
        this.locationProgress.markCleared(locationId);
        hud.toast = "稳妥收下：" + this.rewardText(offer.safe);
        // 宝库/遗迹的探索奖励途径：领完祭坛奖励额外出现一把法杖（战斗巢穴走另一条分支）
        this.offerWandFor(locationId);
      }
    } else {
      // 冒险分支：先把守卫真的放出来，清完才结算（拿命换收益，风险必须真实）
      const player = this.combat.player.position;
      const spawned = this.spawnEncounter(offer.riskEnemies, player.x + 3, player.z + 3, locationId);
      hud.toast = explore.beginEncounter(locationId, spawned)
        ? "祭坛被惊动：击败 " + String(spawned.length) + " 个守卫才能带走 " + this.rewardText(offer.risk)
        : ENCOUNTER_RETRY;
    }
    this.syncExplorationHud();
  }

  /** 区域交互的唯一宿主，保留原采集账本、存档门和活跃地点守卫。 */
  private routePort?: JourneyPort;
  private crossing?:{ state:CombatState; id:string; frames:number };
  private journeyPort(): JourneyPort {
    if(this.routePort?.world===this.world && this.routePort)return this.routePort;
    return this.routePort={
      world:this.world,
      interacting: () => !!(this.pendingAltar || this.wandOffer || hud.entering),
      loot:g=>this.explore?.grantHarvestDirect(g),
      message:note=>this.notify(note),
      effect:(kind,at)=>{
        this.trailFeedback?.signal(kind,at);
        if (kind === "arrive") {
          const j=expedition(this.combat);
          if (j) this.air?.arrival?.({x:at.x,z:at.z,time:this.combat.time,area:j.camp.biome,from:j.route.at(-2)});
        }
        this.audioBinding?.signal?.(kind,at);
        if(kind==="seal"||kind==="arrive")this.response?.kick(.69);
        if(kind==="reward"||kind==="trial")this.response?.kick(.33);
      },
      ambush:(n,x,z)=>this.spawnEncounter(n,x,z).length,
      keepEnemies:()=>new Set(this.explore?.activeEncounters.flatMap(group=>[...group.enemyIds])??[]),
      arrive:camp=>{
        const previous=expedition(this.combat)?.camp;
        reserveSites(this.world,camp);
        const result=this.teleportTo(camp.landing.x,camp.landing.z);
        if(!result.ok){reserveSites(this.world,previous);return false;}
        this.explore?.track(null);
        this.lastAimPoint=null;
        this.input.clearFiring();
        this.spawnBiomeId=null;
        this.crowdBand=-1;
        this.accumulator=0;
        this.views.reset();
        this.effects.reset();
        this.surfaceView.reset();
        this.vfx?.reset();
        this.critLabels?.reset();
        this.telegraphs.reset();
        this.expeditionScenery?.reset();
        this.beginEntry(true);
        return true;
      },
    };
  }

  private checkRiposte(s:CombatState, start:number):void {
    if (!this.riposte.advance(s,start)) return;
    const cue=this.riposte.cue;
    if (cue) this.vfx?.riposte(s.player.position,cue.element,cue.count);
    this.audio.playSfx("combat.near-miss");
    this.response?.kick(.21);
  }

  private journeyStep(input:Parameters<typeof stepAdventure>[1]):void {
    const s=this.combat;
    if (!expedition(s)) {
      const start=s.events.length;
      if (input.dash) this.riposte.prepare(s);
      stepAdventure(s,input,FIXED_DT);
      this.checkRiposte(s,start);
      recordStep(s);
      return;
    }
    const before=s.events.length;
    beforeJourneyStep(s,FIXED_DT,this.journeyPort());
    // 机关可以在本步结束本局或触发升级。进入选择界面后不得继续推进。
    if (s.run.phase !== "playing") {
      onRewardInterruption(s, before);
      recordStep(s);
      return;
    }
    if (input.dash) this.riposte.prepare(s);
    stepAdventure(s,input,FIXED_DT,undefined,before);
    afterRelicStep(s, before);
    this.checkRiposte(s,before);
    for(let i=before;i<s.events.length;i++){
      const event=s.events[i];
      if(event.type==="enemy-died")recordHunt(s,event,this.journeyPort());
    }
    recordStep(s);
  }

  private routeInput(action:"use"|"risk"|"safe"){
    if(!expedition(this.combat)||this.pendingAltar||this.wandOffer||hud.map.open||
        hud.entering||this.saveGate?.paused||this.combat.run.phase!=="playing")return false;
    const active=expedition(this.combat)!;
    const gate=nearSite(this.combat,active);
    if(action==="use"&&gate?.destination&&active.secured&&!active.summoned&&!guarding(active)&&
       !active.devices.some(d=>d.kind==="cache"&&d.remaining>0)){
      // 等遮罩真正绘制后再同步生成，读写门持有期间既不移动，也不提前算作抵达。
      this.beginEntry();
      hud.transfer = { area: gate.destination, rank: active.camp.rank + 1, from: active.camp.biome,
        ...(active.ascent?.dual && { dual: true }) };
      this.crossing={state:this.combat,id:gate.id,frames:0};
      return true;
    }
    const taken=useSite(this.combat,action,this.journeyPort());
    if(taken){recordStep(this.combat);this.syncExplorationHud();}
    return taken;
  }

  private interactWithLocation(): void {
    const explore = this.explore;
    if (!explore || this.pendingAltar || this.combat.run.phase !== "playing" || hud.map.open) return;
    if (this.wandOffer) {
      this.takeWandOffer();
      return;
    }
    if(this.routeInput("use"))return;
    const player = this.combat.player.position;
    const target = explore.interactableAt(player.x, player.z);
    if (!target) {
      hud.toast = "附近没有可调查的地点";
      return;
    }
    const id = target.locationId;
    this.locationProgress.discover(id);
    // 已完成的地点只允许取走未领的那一把法杖，不能重新打开旧档里的宝库。
    if (this.siteSettled(target)) {
      if (!this.offerWandFor(id)) hud.toast = "这里已经探索完了";
      return;
    }
    if (explore.hasEncounter(id)) {
      hud.toast = "击败剩余守卫后才能领取奖励";
      return;
    }
    if (this.needsChallenge(target)) {
      const nest = target.kind === "elite_nest";
      const count = nest ? outcomeFor(target).encounters : altarOffer(target).riskEnemies;
      const origin = nest ? target.anchorWorld : { x: player.x + 3, z: player.z + 3 };
      const ids = this.spawnEncounter(count, origin.x, origin.z, id);
      hud.toast = explore.beginEncounter(id, ids) ? "再次挑战：击败全部守卫" : ENCOUNTER_RETRY;
      this.syncExplorationHud();
      return;
    }
    const altar = explore.altarAt(player.x, player.z);
    if (altar) {
      this.openAltar(altar.location);
      return;
    }
    const result = explore.interact(player.x, player.z);
    if (result.message) hud.toast = result.message;
    if (!result.ok) return;
    if (result.encounters) {
      const { count, x, z } = result.encounters;
      const ids = this.spawnEncounter(count, x, z, id);
      if (!explore.beginEncounter(id, ids)) hud.toast = ENCOUNTER_RETRY;
      else {
        const leader = keeperForBiome(target.biomeId);
        if (leader) this.notify(leader.name + "已苏醒 · 击败全部守卫");
      }
    } else {
      this.offerWandFor(id);
    }
    this.syncExplorationHud();
  }

  /** 打开秘库/祭坛的选择提示（不改任何状态，等玩家按 Z 或 X） */
  private openAltar(location: { locationId: string; displayName: string }): void {
    if (this.explore?.choiceOf(location.locationId)) {
      hud.toast = "这里已经做过选择了";
      return;
    }
    const runtime = this.world.locations.byId(location.locationId);
    if (!runtime) return;
    const offer = altarOffer(runtime);
    const leader = keeperForBiome(runtime.biomeId);
    this.pendingAltar = location.locationId;
    hud.altarPrompt = {
      locationId: location.locationId,
      title: location.displayName,
      safe: "稳妥领取：" + this.rewardText(offer.safe),
      risk: (leader ? "挑战" + leader.name : "冒险引战") + "（" + offer.riskEnemies + " 敌） " + this.rewardText(offer.risk),
    };
    hud.interactPrompt = "";
  }

  /** 区域事件和守卫共用一套实体及地形校验。只有地点挑战跟踪守卫身份。 */
  private spawnEncounter(count: number, x: number, z: number, locationId?: string): number[] {
    const biome = this.explore?.region?.biomeId ?? "forest";
    const ids = ENCOUNTER_TABLE[biome] ?? ENCOUNTER_TABLE.forest;
    const leader = locationId ? keeperForBiome(this.world.locations.byId(locationId)?.biomeId ?? biome) : null;
    const group = Array.from({ length: count }, (_, i) =>
      i === 0 && leader ? leader : ENEMY_ROSTER[ids[i % ids.length]]);
    if (group.some(definition => !definition || definition.isBoss)) return [];
    const spots = encounterPositions(this.world, this.combat, group, { x, z });
    return spots.map((spot, i) => {
      const enemy = spawnEnemy(this.combat, group[i], spot);
      if (locationId) tagEncounterEnemy(enemy, locationId);
      return enemy.id;
    });
  }

  private readonly handleAction = (code: string): void => {
    if (this.disposed || !this.renderRunning || hud.entering) return;
    const investigate = code === "KeyG" || code === "KeyZ" || code === "KeyX";
    if (investigate && (hud.map.open || this.combat.run.phase !== "playing")) return;
    if ((code === "KeyZ" || code === "KeyX") && !this.pendingAltar && !hasOpenChest(this.combat)) return;
    if (code !== "KeyC" && code !== "F3" && code !== "KeyM" &&
        this.deferInput(() => this.handleAction(code))) return;
    if (code === "Escape") {
      this.togglePause();
      return;
    }
    if (code === "F3") {
      this.actions.togglePerf();
      return;
    }
    if (code === "KeyC") {
      this.cameraRig.toggle();
      return;
    }
    if (code === "KeyF") {
      this.setControlMode(this.controlMode === "auto" ? "manual" : "auto");
      return;
    }
    if (code === "KeyE") {
      // 只有真正在战斗中才响应：暂停/升级/菜单期间按 E 不应放技能
      if (this.combat.run.phase === "playing"&&!this.input.queueSkill("E",(this.combat.skills?.E.readyAt??0)-this.combat.time)) this.castCharacterSkill("E");
      return;
    }
    if (code === "KeyQ") {
      if (this.combat.run.phase === "playing"&&!this.input.queueSkill("Q",(this.combat.skills?.Q.readyAt??0)-this.combat.time)) this.castCharacterSkill("Q");
      return;
    }
    if (code === "KeyH") {
      if (this.combat.run.phase === "playing" || this.combat.run.phase === "paused") this.boot.onPotion?.();
      return;
    }
    if (import.meta.env.DEV && code === "KeyR") {
      this.restart();
      return;
    }
    if (import.meta.env.DEV && code === "KeyV") {
      this.cycleWand();
      return;
    }
    if (code === "KeyZ") {
      // Z：稳妥领取（只在祭坛选择提示期间有效）
      if (this.pendingAltar) this.resolveAltar("safe");
      else this.routeInput("safe");
      return;
    }
    if (code === "KeyX") {
      // X：冒险引战（只在祭坛选择提示期间有效）
      if (this.pendingAltar) this.resolveAltar("risk");
      else this.routeInput("risk");
      return;
    }
    if (code === "KeyM") {
      // 地图不暂停战斗，不能遮住升级、暂停或结算交互。
      if (this.combat.run.phase !== "playing") return;
      hud.map = { ...this.buildMapState(), open: !hud.map.open };
      return;
    }
    if (code === "KeyG") {
      // 只在真正在玩的时候允许交互：升级/暂停/结算时按 G 不消耗任何领奖机会
      if (this.combat.run.phase === "playing") this.interactWithLocation();
      return;
    }
    if (code.startsWith("Digit")) {
      const digit = Number(code.slice(5));
      if (this.combat.run.phase === "levelup") {
        if (hud.map.open) return;
        // 升级界面里 1-3 表示三选一，优先于预设切换
        const offer = this.combat.run.offer ?? [];
        const picked = offer[digit - 1];
        if (picked) this.actions.pickUpgrade(picked.id);
        return;
      }
      // 0 键 = 第 10 个预设：预设已经超过 9 个，不留这条路最后一条会永远选不到
      if (import.meta.env.DEV) this.applyPreset(digit === 0 ? 9 : digit - 1);
    }
  };

  private showTelegraph(event: Extract<CombatEvent, { type: "enemy-telegraph" }>, age = 0, remaining = event.duration) {
    if (!this.telegraphs.add(event, age)) {
      this.effects.spawnRing(event.position, event.radius, event.kind === "ranged" ? "#f472b6" : "#fb923c", remaining);
    }
  }

  private handleEvents(events: CombatEvent[], frozen = this.combat.run.phase === "paused" || this.combat.run.phase === "levelup"): void {
    // 首帧光束和命中由事件驱动，在派发前同步暂停状态，避免沿用上一帧的冻结标记。
    this.vfx?.setPaused(frozen);
    // 仅 ?boss= 验收模式：按事件类型计数（boss-spawned/boss-phase/boss-defeated/terrain-explosion/victory）
    bossProbe.observe(events, this.combat.time, this.combat);
    // 同一批战斗事件输入弹体、能量脉冲和微粒。地表状态仍以战斗侧为准。
    this.vfx?.consumeEvents(toVfxEvents(events));
    this.impact?.consume(events, this.combat);
    if(this.combat.critical) this.critLabels?.consume(events,this.combat.player.position);
    this.trailFeedback?.consume(events,this.combat.player.position);
    this.response?.consume(events,this.combat);
    // 程序化特效层先吃一遍事件：位置/半径/元素都来自规则层，表现层只负责画。
    // 放在 switch 之前是为了让"事件只播一次"这条约定只有一个入口。
    // 音频走同一条数组、同一个调用点：VFX 与音频是并列消费者，不是各自的监听器，
    // 所以不存在"两边都收到同一事件 → 响两次"的可能。
    this.audioBinding.handleEvents(events);
    const ending = this.combat.run.phase;
    if ((ending === "victory" || ending === "gameover") &&
        this.finale?.observe(this.combat, events, expedition(this.combat)?.route ?? [],
          performance.now(), hud.entering || this.stillPassage || document.hidden)) {
      hud.finale = ending;
      this.telegraphs.reset();
      this.critLabels.reset();
    }
    // 角色动画层吃同一份事件：施法/受击/冲刺/死亡全部由真实战斗事件驱动，
    // 不做"每隔几秒自己循环播一次攻击"的假动画。
    if (this.characters instanceof CharacterVisuals || this.characters instanceof FolioActors) {
      this.characters.handleEvents(events);
    }

    if (import.meta.env.DEV) {
      for (const event of events) {
        this.recentEvents.push(event);
        // 环形缓冲：验收脚本按需回看最近 600 条，超出就把最旧的丢掉，避免内存无界增长
        if (this.recentEvents.length > 600) this.recentEvents.shift();
      }
    }
    for (const event of events) {
      switch (event.type) {
        case "cast": {
          if(event.drawnSlots){
            this.wandBeat=this.combat.time;
            this.printedSlots=event.drawnSlots;
          }
          this.familiarView?.pulse();
          if (!this.vfx) this.effects.spawnBurst(event.position, "#fde68a", 1.1, 0.16);
          if (event.mode === "auto" && event.aimSource === "auto") this.showTip("auto-attack");
          break;
        }
        case "weave-beam": {
          if (!this.vfx) this.effects.spawnBurst(event.position, ELEMENT_COLORS[event.element] ?? "#fff2bb", 1, 0.2);
          break;
        }
        case "projectile-hit": {
          if(event.source==="direct" && this.lastIntent?.aimSource==="manual" && event.damage>0){
            this.contactBeat=this.combat.time;
            if(event.critical)this.goldBeat=this.combat.time;
          }
          if (this.vfx) break;
          const color = ELEMENT_COLORS[event.element] ?? "#ffffff";
          this.effects.spawnBurst(event.position, color, 1.3, 0.2);
          break;
        }
        case "explosion": {
          if (this.vfx) break;
          const radius = event.radius;
          // 地面冲击环 + 火星/碎片 + 闪光：环的大小由规则层给的 radius 换算，
          // 玩家看到的范围就是实际波及范围
          const light = ELEMENT_COLORS[event.element] ?? "#fbbf24";
          this.effects.spawnShockwave(event.position, radius, light, 0.3);
          this.effects.spawnBurst(event.position, light, radius * 1.6, 0.22);
          this.effects.spawnBurst(event.position, "#fef3c7", radius * 0.9, 0.12);
          break;
        }
        case "element-reaction": {
          // 元素反应特效：三种反应给三种形状/配色，让玩家一眼区分发生了什么。
          // 注意：这里只做表现，伤害早已由 Combat Core 结算完毕 —— 特效绝不改数值。
          if (event.kind === "steam-burst") {
            // 蒸汽：白色冲击环 + 两层雾团，直径 = 规则层给的波及半径
            this.effects.spawnShockwave(event.position, event.radius, "#e0f2fe", 0.28);
            this.effects.spawnBurst(event.position, "#f8fafc", event.radius * 2.2, 0.4);
            this.effects.spawnBurst(event.position, "#bae6fd", event.radius * 1.4, 0.3);
          } else if (event.kind === "conductive-chain") {
            // 导电：紫色电环 + 快速衰减的亮点，范围就是连锁半径
            this.effects.spawnRing(event.position, event.radius, "#a78bfa", 0.22);
            this.effects.spawnBurst(event.position, "#c4b5fd", event.radius * 1.2, 0.16);
          } else {
            // 温差冲击（淬火）：橙蓝双闪，单体反应没有范围环
            this.effects.spawnBurst(event.position, "#fb923c", 1.6, 0.2);
            this.effects.spawnBurst(event.position, "#67e8f9", 1.1, 0.14);
          }
          break;
        }
        case "enemy-died": {
          if (!liveCombo(this.combat)) {
            this.streak = this.combat.time - this.lastClear < STREAK_SECONDS ? this.streak+1 : 1;
            this.lastClear = this.combat.time;
          }
          if (!this.vfx) this.effects.spawnBurst({ x: event.position.x, y: 0.8, z: event.position.z }, "#f97316", 2.6, 0.36);
          this.grantEnemyDrops(event.enemyId, event.definitionId);
          // 背包外主动技能也可能在两次固定步间直接击杀猎物。已领取会在此处早退。
          if(expedition(this.combat))recordHunt(this.combat,event,this.journeyPort());
          break;
        }
        case "enemy-telegraph": {
          // 圆形预警沿用既有扩散环（P0 手感不变）；
          // 直线/扇形/环形交给 telegraphs：它们要「持续到出手为止」，一次性扩散环做不到
          this.showTelegraph(event);
          break;
        }
        case "enemy-aoe": {
          // 范围落地：冲击环 + 中心闪光。hit=false 说明玩家已经走出去了
          this.effects.spawnShockwave(event.position, event.radius, event.hit ? "#c084fc" : "#64748b", 0.32);
          this.effects.spawnBurst({ x: event.position.x, y: 0.6, z: event.position.z }, "#c4b5fd", event.radius * 1.2, 0.26);
          break;
        }
        case "boss-spawned": {
          this.notify("遗迹守卫苏醒：注意它的预警，先躲再打");
          this.effects.spawnBurst({ x: event.position.x, y: 1.6, z: event.position.z }, "#a855f7", 5.2, 0.5);
          break;
        }
        case "boss-phase": {
          this.notify(event.phase === 3 ? "长夜星冠 · 冲锋后穿过扇形弹隙" :
            "遗迹守卫进入第 " + String(event.phase) + " 阶段：出手间隔缩短");
          this.effects.spawnBurst({ x: event.position.x, y: 1.6, z: event.position.z }, "#f43f5e", 5.6, 0.45);
          this.effects.spawnShockwave({ x: event.position.x, y: 0, z: event.position.z }, 6, "#f43f5e", 0.4);
          break;
        }
        case "boss-defeated": {
          this.notify("击败 " + event.name + "！用时 " + event.elapsed.toFixed(1) + " 秒");
          this.effects.spawnBurst({ x: event.position.x, y: 1.6, z: event.position.z }, "#fbbf24", 7.5, 0.8);
          this.effects.spawnShockwave({ x: event.position.x, y: 0, z: event.position.z }, 8, "#fbbf24", 0.6);
          break;
        }
        case "enemy-fired": {
          this.effects.spawnBurst({ x: event.position.x, y: 1, z: event.position.z }, "#fb7185", 0.9, 0.15);
          break;
        }
        case "trigger-activated": {
          if (this.vfx) break;
          // 触发弹放载荷：用一圈快速扩散的环让「弹开花」这件事看得见
          this.effects.spawnRing(event.position, 2.2, "#a78bfa", 0.28);
          this.effects.spawnBurst(event.position, "#c4b5fd", 1.6, 0.22);
          break;
        }
        case "terrain-hit": {
          // 打在墙上：未加载地形挡下的弹丸不画——那会误导玩家"那儿有墙"
          break;
        }
        case "terrain-explosion": {
          // 地形被炸开：与打到敌人的爆炸分开表现，避免混成一片
          break;
        }
        case "enemy-attack-missed": {
          // 落空给一点地面反馈，让「躲开了」这件事可见
          this.effects.spawnRing({ x: event.position.x, y: 0, z: event.position.z }, 1.1, "#64748b", 0.25);
          break;
        }
        case "player-hit": {
          if (event.critical) this.vfx?.incomingCritical(event.position ?? this.combat.player.position,event.damage);
          this.hurtFlash = 1;
          break;
        }
        case "xp-picked": {
          if(!this.trailFeedback)this.effects.spawnBurst({ x: event.position.x, y: 0.8, z: event.position.z }, "#4ade80", 0.8, 0.16);
          this.showTip("xp");
          break;
        }
        // 升级 / 奖励 / 胜负音统一由 CombatAudioBinding 翻译，
        // switch 里再 play 一次就会变成"同一事件响两遍"
        case "level-up":
        case "upgrade-applied":
        case "victory":
        case "player-died":
        case "player-dash": {
          break;
        }
        default: {
          break;
        }
      }
    }
  }

  private readonly handleResize = (): void => {
    this.cadence.invalidate();
    this.engine.resize();
  };

  private describePreview():HudPreview {
    return previewDisplay(this.getPreview());
  }

  private writePerfToHud(): void {
    const stats = this.perf.snapshot();
    hud.fps = this.fps;
    hud.frameAvg = stats.frameAvg;
    hud.frameP95 = stats.frameP95;
    hud.simAvg = stats.simAvg;
    hud.simP95 = stats.simP95;
    hud.renderAvg = stats.renderAvg;
    hud.renderP95 = stats.renderP95;
    hud.enemiesMax = stats.enemiesMax;
    hud.effectsMax = stats.effectsMax;
    hud.activeMeshes = stats.activeMeshesMax;
  }

  private resultSource?: CombatState["run"]["stats"];

  /** 已停步的战果界面复用最后一份装备和加持快照。回执和保存状态仍由界面实时校验。 */
  private syncLoadout(state: CombatState): void {
    const run=state.run;
    const final=(run.phase==="victory" || run.phase==="gameover") ? run.stats : undefined;
    if (final && final===this.resultSource && hud.stats?.kills===run.kills &&
        hud.stats.survivedSeconds===run.elapsed) return;
    hud.wandName = state.weapon.wand.name;
    Object.assign(hud,equipmentDisplay(state));
    hud.wandStash = this.describeWandStash();
    hud.wandOffer = this.describeWandOffer();
    const traitFrame = Math.floor(state.time * 4);
    const cue=latestCue(state);
    if (this.resultSource || run.phase !== "playing" || this.traitFrame !== traitFrame) {
      this.traitFrame = traitFrame;
      hud.relic = readRelic(state);
      hud.traits = traitsFor(state);
      hud.resonance = resonanceView(state);
    } else if (cue!==this.displayedCue || (hud.resonance?.goal && hud.resonance.beat!==fired(state)%hud.resonance.goal)) {
      // 高频杖在一次面板采样间可连出两发，节拍随本帧实际出弹同步。
      hud.resonance = resonanceView(state);
    }
    this.displayedCue=cue;
    if (run.offer || hud.offer.length) hud.offer = (run.offer ?? []).map((upgrade) => {
      const gift = gifts.get(upgrade.id);
      return {
        id: upgrade.id, name: upgrade.name,
        description: enduranceDescription(expedition(state)?.ascent?.tier ?? 0, upgrade.id, upgrade.description),
        forecast: gift?.forecast ?? upgradeForecast(state.weapon, upgrade),
        ...forecastLinks(state,upgrade),
        ...(upgrade.effect.kind === "grant-spell" && { spellSlot: state.weapon.build.slots.indexOf(null) }),
        ...(gift && { trait: gift.face }),
      };
    });
    hud.stats = run.stats
      ? {
          // 获胜判定可能发生在当步弹幕中途，与结算适配器统一使用步末击杀数。
          kills: run.kills,
          level: run.stats.level,
          survivedSeconds: run.elapsed,
          finalWand: slotViews(run.stats.finalWand,state.weapon.wand.capacity),
          wand: { ...state.weapon.wand, alwaysCast: state.weapon.wand.alwaysCast?.slice() },
        }
      : null;
    this.resultSource=final;
  }

  private syncHud(delta: number): void {
    const state = this.combat;
    const run = state.run;

    if (run.phase !== "playing" && hud.map.open) hud.map = { ...hud.map, open: false };
    hud.phase = run.phase;
    if (state.critical) {
      const policy=criticalProfile(state);
      if (!hud.critical) hud.critical={...state.critical,...policy,labels:[]};
      else Object.assign(hud.critical,state.critical,policy);
    } else hud.critical=undefined;
    hud.duration = run.durationSeconds;
    hud.elapsedSeconds = run.elapsed;
    hud.timeRemaining = Math.max(0, run.durationSeconds - run.elapsed);
    hud.kills = run.kills;
    hud.level = run.level;
    hud.xp = run.xp;
    hud.xpToNext = run.xpToNext;
    hud.hp = state.player.hp>0 ? Math.max(.1,Math.round(state.player.hp*10)/10) : 0;
    hud.maxHp = state.player.maxHp;
    const dash=state.player.dashCooldown;
    const dashReady=dash<=0;
    hud.dash={ready:dashReady,active:state.player.dashTimer>0,
      signal:this.riposte?.signal,axis:this.riposte?.axis,reply:this.riposte?.cue,
      plan:run.phase==="paused" ? ripostePlan(state) : undefined,
      wait:dashReady?"":(Math.ceil(dash*10)/10).toFixed(1),
      charge:Math.round(100*Math.max(0,1-dash/PLAYER_DEFAULTS.dashCooldown))};
    const w=state.weapon.state;
    hud.castSlots=state.time-this.wandBeat<.16&&state.run.phase==="playing"?this.printedSlots:undefined;
    const when=Math.max(w.nextCastAt,w.rechargeUntil);
    const remain=Math.max(0,when-state.time);
    hud.reticle={
      ready:remain<=0,
      gauge:remain===0?100:Math.round(100*Math.max(0,1-remain/Math.max(.01,when-(Number.isFinite(this.wandBeat)?this.wandBeat:0)))),
      flash:state.time-this.wandBeat<.087,
      impact:state.time-this.contactBeat<.14,
      gold:state.time-this.goldBeat<.16,
    };
    hud.mana = Math.round(state.weapon.state.mana);
    hud.manaMax = state.weapon.wand.manaMax;
    hud.enemies = state.enemies.length;
    hud.projectiles = state.projectiles.length;
    hud.orbs = state.pickups.length;
    hud.effects = this.effects.getActiveCount();
    hud.terrainChunks = this.world.bakedChunkCount;
    hud.attackMode = this.controlMode === "auto" ? "自动锁敌" : "手动瞄准";
    // 技能状态每帧同步：冷却来自 CombatState.time，暂停时不推进，HUD 自然停住
    {
      const skills = this.skillHudState();
      for (const entry of skills.entries) {
        const target = entry.slot === "E" ? hud.skillE : hud.skillQ;
        target.id = entry.id;
        target.name = entry.name;
        target.unlocked = entry.unlocked;
        target.ready = entry.ready;
        target.readyIn = entry.readyIn;
        target.cooldown = entry.cooldown;
      }
    }
    // 瞄准来源来自上一帧真实意图：没有意图时显示「-」，避免 UI 自己猜
    hud.aimSource =
      this.lastIntent === null || this.lastIntent.aimSource === "none"
        ? "-"
        : this.lastIntent.aimSource === "auto"
          ? "自动目标"
          : "鼠标";
    // 暂停面板只在打开或改变装配时读取快照，不把高频计数器放进 Vue 的依赖图。
    if (run.phase !== "paused") hud.battle = undefined;
    else if (!hud.battle || hud.battle.tick !== state.tick) {
      const record = battleRecord(state);
      if (record) hud.battle = { tick: state.tick, record };
    }
    this.syncLoadout(state);
    const chain = liveCombo(state);
    const span = Math.max(0, 1 - (state.time - (chain?.lastKill ?? this.lastClear)) / STREAK_SECONDS);
    hud.streak = span > 0 ? (chain?.streak ?? this.streak) : 0;
    hud.streakLife = span;
    // Boss 血条：直接读场上唯一的 Boss 实体（没有就清空，不留上一帧的残影）
    const boss = state.enemies.find((enemy) => enemy.isBoss && enemy.alive);
    hud.keeper = boss ? null : keeperStatus(state);
    hud.enemyGuard=guardReadout(state,boss?.id??hud.keeper?.id);
    hud.boss = boss
      ? {
          name: boss.name,
          hp: Math.max(0, Math.round(boss.hp)),
          maxHp: boss.maxHp,
          phase: boss.ai.phase,
          bearing: this.cameraRig.isBossInFrame(boss.position) ? undefined :
            bearingTo(state.player.position.x, state.player.position.z, boss.position.x, boss.position.z),
        }
      : null;

    hud.perfVisible = this.perfVisible;
    hud.cameraLabel = this.cameraRig.getMode() === "third-person" ? "第三人称" : "倾斜俯视";
    hud.presetLabel =
      this.presetIndex !== null
        ? (DEBUG_PRESETS[this.presetIndex]?.label ?? "起始构筑")
        : (WAND_VARIANTS[this.wandVariantIndex]?.label ?? "起始构筑");
    // 同步探索后再查最近地点，本帧刚发现的同名地点也有正确编号。
    if (this.saveGate?.capturesState) this.syncExplorationHud();
    else this.updateExploration(state.player.position.x, state.player.position.z);
    this.syncNearestLocation(state.player.position.x, state.player.position.z);
    // 换群系 ⇒ 换刷怪表（敌人组成 / 压力曲线 / 精英概率），见 biomeContent.ts
    this.syncBiomeSpawn();

    // 顺序预览只在暂停/升级界面需要，战斗时不算，省掉每帧的解释器展开
    hud.preview = run.phase === "paused" || run.phase === "levelup" ? this.describePreview() : null;

    if (run.phase !== this.lastPhase) {
      // 选择页自己提供快捷键和暂停说明。关闭选择页后不再补弹过期教程。
      if (run.phase === "levelup") { this.tipTimer = 0; hud.tip = null; }
      if (run.phase === "paused") this.showTip("pause-edit");
      if (run.phase === "playing") {
        hud.previewDiff = [];
        if (this.lastPhase === "paused") { this.tipTimer = 0; hud.tip = null; }
      }
      this.lastPhase = run.phase;
    }

    this.hurtFlash = Math.max(0, this.hurtFlash - delta * HURT_FLASH_DECAY);
    hud.hurtFlash = this.hurtFlash;

    if (this.toastTimer > 0) {
      this.toastTimer -= delta;
      if (this.toastTimer <= 0) hud.toast = "";
    }
    this.advanceCoach(delta);
  }


  /** 返回 true 表示可以进入，包含程序着色成功和明确切换到原有几何后备两种情况。 */
  private prepareMagic(timedOut:boolean): boolean {
    // 恢复成功后的入场帧会再次调用这里。占位期不能启动 GPU 编译或消费超时回退。
    if (this.disposed || this.awaitingResume) return false;
    const renderer=this.vfx;
    if (!renderer) return true;
    try {
      if (renderer.ready()) return true;
      if (!timedOut) return false;
      this.vfxError="法术着色器准备超时，已切换基础效果";
    } catch(error) {
      this.vfxError=String(error);
    }
    this.vfx=null;
    try { renderer.dispose(); }
    catch(error) { this.vfxError+=" · "+String(error); }
    return true;
  }

  private finishFinale(): void {
    if (!this.finale?.active) return;
    this.finale.skip();
    hud.finale = undefined;
    this.finaleArt?.reset();
    this.cadence.invalidate();
  }

  private beginEntry(transit=false): void {
    this.riposte?.clear();
    this.finale?.enter(this.combat);
    this.impact?.reset();
    hud.impact = undefined;
    this.finaleArt?.reset();
    hud.finale = undefined;
    if(!transit){this.crossing=undefined;hud.transfer=undefined;}
    this.input?.releaseControls();
    this.lastAimPoint=null;
    this.lastIntent=null;
    this.debugFireHeld=false;
    this.printedSlots=[];
    this.wandBeat=this.contactBeat=this.goldBeat=-Infinity;
    this.response?.reset();
    this.trailFeedback?.reset();
    this.wards?.reset();
    this.eclipse?.reset();
    this.vigilArt?.reset();
    this.ascentMarks?.reset();
    this.relicView?.reset();
    hud.relic = undefined;
    hud.eclipse = undefined;
    hud.voyage = undefined;
    hud.enemyGuard=undefined;
    this.cameraRig?.resetFraming();
    if (this.delayedInputs) this.delayedInputs.length = 0;
    this.air?.arrival?.();
    this.resultSource=undefined;
    this.traitFrame=-1;
    this.verge?.reset();
    this.navigation = undefined;
    this.climate?.reset();
    this.openingAt = undefined;
    this.firstFrameAt = performance.now();
    this.readyFrames = 0;
    hud.arrivalStage="terrain";
    hud.entering = true;
  }

  private readonly frame = (): void => this.frameWhenReady();

  private frameWhenReady(): void {
    if (this.disposed) return;
    if ((this.awaitingResume || this.artLoading) &&
        waitingForWorld(this.awaitingResume, this.artLoading && hud.entering, performance.now() - this.firstFrameAt)) {
      // 不触发场景编译、占位区块驻留或下一局的输入。加载页由 Vue 独立绘制。
      this.accumulator = 0;
      this.input.clearBuffer();
      return;
    }
    this.renderWorld();
  }

  private renderWorld(): void {
    const { delta, frameMs } = frameTiming(this.engine.getDeltaTime());

    // 大型物件遮挡渐隐需要玩家位置：每帧只写一次坐标，真正扫描在 PropScatter 内部节流。
    if (this.props) {
      const focus = this.combat.player.position;
      this.props.setFocus(focus.x, focus.z);
    }

    this.fpsAccumulator += frameMs / 1000;
    this.fpsFrames += 1;
    if (this.fpsAccumulator >= 0.5) {
      this.fps = Math.round(this.fpsFrames / this.fpsAccumulator);
      this.fpsAccumulator = 0;
      this.fpsFrames = 0;
      // 每 0.5 秒汇总一次性能统计，避免每帧都做排序/分位数计算
      this.writePerfToHud();
    }

    const simStart = performance.now();
    const next=this.crossing;
    if(next && !this.saveGate.paused && canCross(++next.frames, performance.now()-this.firstFrameAt, this.stillPassage)){
      this.crossing=undefined;
      const active=expedition(this.combat);
      if(active&&this.combat===next.state&&nearSite(this.combat,active)?.id===next.id){
        useSite(this.combat,"use",this.journeyPort());
      }
      if(expedition(this.combat)===active)hud.transfer=undefined;
    }
    if (!this.saveGate.capturesState && this.delayedInputs.length) {
      const batch = this.delayedInputs.splice(0);
      for (const apply of batch) apply();
    }

    // 存档期间（saveGate 持有）绝不推进模拟：这是「快照来自同一个 Tick」的前提
    if (this.combat.run.phase === "playing" && !this.saveGate.paused && !hud.entering) {
      const command = this.input.readCommand(false);
      // 意图每帧算一次；固定步长内多次补算复用同一份意图，避免同一帧内模式/瞄准抖动
      const cast = this.computeIntent();
      if (command.moveX !== 0 || command.moveZ !== 0) this.showTip("move");
      let activeCast=cast;
      // 只改变每秒送给模拟的时间份额。固定步、选牌、镜头响应和输入轮询仍按原接口。
      this.accumulator += delta * this.rate;
      let steps = 0;
      while (this.accumulator >= FIXED_DT && steps < MAX_STEPS_PER_FRAME) {
        const s=this.combat, count=s.weapon.state.castCount;
        const slot=this.input.readySkill(s.time,s.skills);
        if(slot)this.castCharacterSkill(slot);
        if(s.run.phase!=="playing")break;
        const step=this.input.forStep(s.player.dashCooldown,s.player.dashTimer,FIXED_DT);
        const input=guidePassage(s,{...step,cast:activeCast},FIXED_DT);
        this.journeyStep(input);
        if(s.weapon.state.castCount!==count){
          this.input.confirmShot();
          if(!this.input.isFiring()&&!this.debugFireHeld&&activeCast.aimSource==="manual"){
            activeCast={...activeCast,wantsToFire:false};
          }
        }
        this.accumulator -= FIXED_DT;
        steps += 1;
        // 升级或结算发生后立即停止补算，保证暂停期间模拟时间不推进
        if (this.combat.run.phase !== "playing") break;
      }
      // 外部刷怪扩展点（Boss 等）：每帧一次；数组为空时这里是纯空转，零行为变化
      runSpawnHooks({
        state: this.combat,
        elapsed: this.combat.run.elapsed,
        biomeId: this.explore?.region?.biomeId ?? null,
      });
      // 仅 ?boss= 验收模式：0.25s 一次采样（阶段/血量/距离/破坏次数），供浏览器脚本导出 JSON
      bossProbe.sample(this.combat);
      if (this.combat.player.dashTimer > 0) this.showTip("dash");
      // 补算不到就丢帧时间，宁可慢一点也不要「债务」累积
      if (this.accumulator > FIXED_DT * MAX_STEPS_PER_FRAME) this.accumulator = 0;
    } else {
      this.accumulator = 0;
      // 非战斗阶段仍然读一次输入，清掉排队中的冲刺标记，并把准星收起来
      this.input.clearBuffer();
      this.aimRig.hide();
    }

    const playerPosition = this.combat.player.position;
    // 1) 先登记保护：正在被模拟使用的区块（玩家/敌人/投射物/传送目标）绝不逐出。
    //    战斗热路径只读内存，因此这一步必须在加载与逐出之前。
    this.protectSimulationChunks(playerPosition);
    // 2) 驻留调度：加载玩家周围（带预算，近 → 远）→ 逐出远处（远 → 近，先落盘确认再释放）
    const residencyTick = this.world.tickResidency(playerPosition.x, playerPosition.z, performance.now());
    // 3) 逐出通知：释放该区块的地形网格与地点标记。共享材质/纹理不动，否则其它区块会一起变白。
    for (const chunk of this.world.drainEvictedChunks()) {
      this.terrainView.releaseChunk(chunk.x, chunk.z);
      this.markers.releaseChunk(chunk.x, chunk.z);
      // 植被装饰按区块存在：区块被逐出后不能留一片悬空的草
      this.props?.releaseChunk(chunk.x, chunk.z);
    }
    // 4) 地点发现：区块一落地就把它包含的地点记进进度账本（这份账本会被存档带走）
    for (const loaded of residencyTick.loaded) {
      const activated = this.locationProgress.onChunkLoaded(loaded.chunkX, loaded.chunkZ);
      if (activated.length > 0) {
        this.notify("发现地点：" + activated.map((location) => location.displayName).join("、"));
      }
    }
    // 5) 渲染：先地形（逻辑已就绪），再未知板，最后地点标记
    const camera = this.scene.activeCamera;
    const aspect = camera ? this.engine.getAspectRatio(camera) : undefined;
    this.terrainView.sync(playerPosition, aspect, !!this.combat.boss.spawned || !!this.finale?.active);
    this.terrainView.syncUnknown(playerPosition.x, playerPosition.z, STREAM_RADIUS_CHUNKS + 1);
    this.markers.sync({
      progress: this.locationProgress,
      player: playerPosition,
      bossDefeated: this.combat.run.bossDefeated,
      inEncounter: id => this.explore?.hasEncounter(id) ?? false,
    });
    // 6) 区块恢复失败必须让玩家看见：静默换一张地形比崩掉更糟
    this.reportLoadFailures();

    // 听者位置 = 玩家位置：只影响声明了 distance 的音效（敌人/地形/爆炸），
    // 玩家自己的施法音不做距离衰减
    this.audioBinding.setListener(this.combat.player.position.x, this.combat.player.position.z,this.combat.player.radius);
    // 阶段同步（暂停/升级/结算）只驱动总线衰减，不产生一次性声音
    this.audioBinding.handlePhase(this.combat.run.phase);
    if (!this.saveGate.capturesState) noteSightings(this.sightings, this.combat);
    const phase = this.combat.run.phase;
    const hold = phase === "paused" || phase === "levelup";
    const worldDelta = phase === "playing" ? delta * this.rate : delta;
    const effectDt = visualTime(phase, this.saveGate.paused || hud.entering, worldDelta);
    const pauseEffects = effectDt === 0;
    if (this.saveGate.capturesState) this.vfx?.setPaused(true);
    else this.handleEvents(drainEvents(this.combat), pauseEffects);
    // 地形改动必须每帧取走一次：World 的事件队列是有界的，
    // 不 drain 会一直涨到上限再静默丢弃（表现层从此少尘土，而且没人会发现）
    this.worldBridge.pump(this.combat);
    const terminal = phase === "victory" || phase === "gameover";
    const finale = this.finale.sample(this.combat, performance.now(), document.hidden || this.stillPassage);
    if (!finale && hud.finale) {
      hud.finale = undefined;
      this.finaleArt?.reset();
      this.cadence.invalidate();
    }
    const draw = this.cadence.draw((hold || (terminal && !finale)) && !hud.entering && !this.artLoading, performance.now());
    if (!pauseEffects) this.effects.update(worldDelta);
    // 胜负已经判定。停止补画悬在原地的弹丸，保留末击余辉自行衰减。
    this.vfx?.syncFields(terminal ? [] : this.combat.fields);
    this.vfx?.syncProjectiles(terminal ? [] : this.combat.projectiles);
    if (draw) {
      this.surfaceView.update(this.combat.surfaces, this.combat.time, this.surfaceQuality);
      const field=sceneFrame(this.combat,this.world);
      if(field)this.expeditionScenery?.update(field,effectDt,this.surfaceQuality);
      this.trailFeedback?.update(this.combat,effectDt,this.surfaceQuality,this.explore?.region?.biomeId??hud.biomeLabel);
      if(effectDt>0&&this.trailFeedback?.contact)this.audioBinding?.contact?.(this.trailFeedback.contact,playerPosition);
      if (!terminal) this.telegraphs.update(effectDt, this.combat.enemies);
      if (finale?.kind === "victory") this.bossView.defeat(finale.progress);
      else this.bossView.update(this.combat, effectDt);
      this.familiarView?.update(playerPosition, effectDt);
      // 手动单步和载入时允许位置同步，静止菜单保留动作与预警。
      this.characters?.update(this.combat, hold || this.saveGate.capturesState ? 0 : worldDelta);
      this.views.update(this.combat, hold ? 0 : worldDelta, this.vfx !== null, this.characters, this.surfaceQuality);
      this.contactShadows.update(this.shadowTargets());
      const boss = this.combat.enemies.find(enemy => enemy.isBoss && enemy.alive);
      const close = this.cameraRig.getMode() === "third-person";
      const shot = finale && lastLook(finale, close);
      this.cameraRig.update(this.characters?.isPlayerReady() ? this.characters.getPlayerPosition() : this.views.getPlayerPosition(),
        shot ? shot.focus : boss?.position, shot ? delta : effectDt,
        shot?.response ?? this.response?.frame(this.combat, effectDt, close, this.input.isFiring()));
      if (finale) {
        this.finaleArt ??= new FinaleArt(this.scene);
        this.finaleArt.update(finale, this.surfaceQuality);
        const impact = this.finale.landing();
        if (impact) this.audioBinding.notifyBoss({ kind: "defeat", position: impact });
      }
      this.characters?.alignPlayerToCamera();
      const guards = wardFrame(this.combat);
      this.wards?.update(guards, effectDt, this.surfaceQuality);
      this.ascentMarks?.update(this.combat, effectDt);
      this.relicView?.update(this.combat, effectDt, this.surfaceQuality);
      const expeditionState = expedition(this.combat);
      this.eclipse?.update(expeditionState?.eclipse, this.combat, effectDt, this.surfaceQuality);
      const vigil = expeditionState?.vigil && currentVigil(expeditionState, this.combat);
      if (vigil && !this.vigilArt) this.vigilArt = new VigilArt(this.scene);
      this.vigilArt?.update(vigil, this.combat.time, this.surfaceQuality);
      this.audioBinding?.wards?.(guards, effectDt > 0 && !hold && !this.saveGate.capturesState);
      this.climate?.update(this.world, playerPosition, effectDt);
      if (this.verge) {
        this.verge.reducedMotion=this.stillPassage;
        this.verge.update(this.combat,this.world,effectDt,this.surfaceQuality);
      }
      const obscured = terminal || hud.entering || hud.map.open || !!expeditionState?.eclipse?.pulse || !!vigil?.omens.length || !!this.explore?.trackedId ||
        this.combat.enemies.some(e => e.alive && e.windupTimer > 0 &&
          (e.position.x-playerPosition.x)**2+(e.position.z-playerPosition.z)**2 < 72);
      this.air.update(playerPosition, this.explore?.region?.biomeId ?? hud.biomeLabel, this.combat.time,
        this.surfaceQuality, this.navigation, obscured, field);
    }
    // 杖尖先落到本帧姿势，再用本帧相机朝向写入法术批次。暂停沿用已提交的画面。
    if (this.characters instanceof FolioActors) this.vfx?.syncGesture(this.characters, terminal ? [] : this.combat.projectiles);
    if (!terminal) paintResonance(this.combat,this.vfx);
    this.vfx?.update(effectDt);
    this.syncHud(delta);
    if (terminal || hud.entering) hud.impact = undefined;
    else if (this.scene.activeCamera && !pauseEffects) {
      const canvas = this.engine.getRenderingCanvas();
      if (canvas) hud.impact = this.impact.frame(this.scene.activeCamera, delta, canvas.clientWidth, canvas.clientHeight);
    }
    if (hud.critical && this.scene.activeCamera) {
      const canvas=this.engine.getRenderingCanvas();
      if (canvas && !pauseEffects) {
        const labels=this.critLabels.frame(this.scene.activeCamera, Math.max(effectDt, frameMs / 1000),
          canvas.clientWidth, canvas.clientHeight, bridge.headerZones);
        if (labels.length || hud.critical.labels.length) hud.critical.labels=labels;
      }
    }

    const simMs = performance.now() - simStart;

    const renderStart = performance.now();
    if (draw) this.scene.render();
    // 贴图与着色器准备期间只渲染，避免玩家还看不到地形就被攻击。
    // 连续两帧就绪后再揭开画面。美术下载失败仍有原来的基础渲染兜底。
    if (hud.entering) {
      const now = performance.now();
      const waiting = now - this.firstFrameAt;
      const magicReady=this.prepareMagic(waiting>=15000);
      if (!this.artLoading && !this.awaitingResume) hud.arrivalStage="spells";
      this.readyFrames = magicReady && !this.artLoading && this.scene.isReady() ? this.readyFrames + 1 : 0;
      const phase = curtainStep({ transit: !!hud.transfer, pending: !!this.crossing, waiting,
        magicReady, readyFrames: this.readyFrames, reduced: this.stillPassage,
        openingFor: this.openingAt === undefined ? undefined : now - this.openingAt });
      if (phase === "reveal" && hud.transfer) {
        hud.transfer.unveiling = true;
        this.openingAt = now;
      } else if (phase === "done") {
        hud.entering = false;
        hud.arrivalStage=undefined;
        hud.transfer = undefined;
        this.advanceCoach(0);
        this.openingAt = undefined;
      }
    }
    const renderCpuMs = performance.now() - renderStart;

    // 采样永远开启（只写几个数字），统计汇总才按需计算
    this.perf.push({
      frameMs,
      simMs,
      renderCpuMs,
      enemies: this.combat.enemies.length,
      projectiles: this.combat.projectiles.length,
      effects: this.effects.getActiveCount(),
      pickups: this.combat.pickups.length,
      activeMeshes: this.scene.getActiveMeshes().length,
    });
  }

  /** 供自动化测试/调试读取当前模拟状态 */
  getCombatState(): CombatState {
    return this.combat;
  }

  /** 视口重新挂载时沿用引擎绑定的画布和输入事件。 */
  getRenderingCanvas(): HTMLCanvasElement | null {
    return this.engine.getRenderingCanvas();
  }

  /**
   * 当前 RunState 的真实阶段。
   *
   * 为什么不让外部读 hud.phase：hud 是跨局存活的 UI 单例，返回大厅、结算、重开都不会重置它，
   * 于是它可能还在描述上一局。生命周期判断（要不要恢复模拟、要不要先保存）必须以模拟自身为准，
   * 否则就会出现「拿旧 UI 状态去操作新 RunState」的反向 bug（ISSUE-20261102-001）。
   */
  getRunPhase(): "playing" | "paused" | "levelup" | "victory" | "gameover" {
    return this.combat.run.phase;
  }

  /**
   * 把本局真实写进 IndexedDB，然后停住模拟；不改菜单、不导航。
   *
   * 为什么单独开一个入口而不是复用 saveAndQuit()：那个方法自带「进主菜单」，
   * 那是 GameApp 内部存档菜单时代的语义。现在退出的目标是遗迹大厅，
   * 由 hub 决定后续导航，这里只负责「保存是否真的落盘」这一件事。
   * 调用方必须等它返回 ok 之后再离开游戏，否则会出现「UI 说保存了、实际没写盘」。
   */
  async saveBeforeQuit(): Promise<{ ok: boolean; message?: string; tick?: number }> {
    if (this.disposed || this.awaitingResume || !this.saveService) return { ok: false, message: "存档服务尚未就绪" };
    // 先冻结：保存期间模拟继续跑会读到半移动的世界，字节级恢复会对不上
    if (this.combat.run.phase === "playing") pauseRun(this.combat);
    this.syncHud(0);
    // 与自动存档共用串行链并占住 menuBusy：否则 10 秒定时器会在保存过程中插进来写同一个槽（Reviewer R-02）。
    hud.menuBusy = true;
    try {
      const report = await this.enqueueSave("quit");
      if (!report) return { ok: false, message: "存档服务未就绪" };
      if (!report.ok) return { ok: false, message: report.message ?? String(report.code) };
      return { ok: true, tick: report.tick };
    } catch (error) {
      return { ok: false, message: messageOf(error) };
    } finally {
      if (!this.disposed) hud.menuBusy = false;
    }
  }

  /**
   * 当前存档槽的 runId（只读，ISSUE-062）。
   *
   * 存档槽用 `run.<seed>`（runIdFor 派生），而 hub 的会话 runId 是时间戳；
   * 结算时要把「这份档已结算」记进 settled 名单，必须用存档槽的 runId 才能命中。
   * 即使存档已经被清理，仍返回当前实例的槽号，避免误标其他存档。
   */
  async getSaveRunId(): Promise<string | null> {
    return this.saveTarget?.runId ?? null;
  }

  getRunSummary(): RunSummary {
    const run = this.combat.run;
    const gear = readRelic(this.combat);
    return {
      ...(gear && { relic: { id: gear.id, rank: gear.rank, count: gear.count } }),
      adventureRunId: this.wandRun.runId,
      battle: battleRecord(this.combat),
      voyage: recordedVoyage(this.combat),
      sightings: { ...this.sightings },
      startingWand: this.wandRun.start,
      wandRewards: runWandRewards(this.wandRun, [this.combat.weapon, ...(this.combat.wandStash ?? [])]),
      // 探索采集也是「本局产出」，和击杀一起进同一次结算（不另建货币）
      harvest: this.explore?.harvestHaul() ?? [],
      phase: run.phase,
      elapsed: run.elapsed,
      kills: run.kills,
      level: run.level,
      // 旧统计快照按 durationSeconds 截断。大厅纪录和结算页共用真实战斗时钟。
      survivedSeconds: run.elapsed,
      characterId: this.skillProgress?.characterId ?? this.boot.characterId ?? EMBERWRIGHT_TREE.characterId,
      wandId: this.combat.weapon.wand.id,
      potionsLeft: this.potions,
    };
  }

  /** 当前世界的区域/地点信息（只读，供大厅探索记录使用） */
  getRegionInfo(): {
    regionLabel: string;
    biomeId: string;
    locations: { kind: string; displayName: string; hidden: boolean }[];
  } {
    const generated = this.world.world;
    const start = generated.regions.find((region) => region.id === generated.startRegionId);
    return {
      regionLabel: start?.label ?? "未知区域",
      biomeId: start?.biomeId ?? "unknown",
      locations: generated.locations.map((location) => ({
        kind: location.kind,
        displayName: location.displayName,
        hidden: location.hidden,
      })),
    };
  }

  /** 剩余治疗药剂 */
  getPotions(): number {
    return this.potions;
  }

  /**
   * 结算/放弃后彻底丢弃这一局的存档记录。
   *
   * 为什么必须删：大厅的「已结算」名单按 session runId（run.xxx）记录，
   * 而存档记录用的是档案级 runId（run.spellweft-*），两者对不上，
   * 只标记不删除就会出现"已结算的局刷新后仍显示可继续"（ISSUE-20261104-060）。
   */
  async discardRunSave(): Promise<boolean> {
    if (!this.saveService) return false;
    // 存档是档案级唯一槽位：已 dispose 的实例绝不能再删，否则玩家结算后立刻开新局时，
    // 迟到的删除会把新局的存档抹掉。调用方（hubStore.finalizeRun）必须在 detach 之前 await。
    if (this.disposed) return false;
    // 已排队的自动快照必须先结束，防止删完后又重建旧指针。
    await this.saveChain.run(async () => undefined);
    if (this.disposed) return false;
    // 删除失败就是"已结算局仍可继续"的复发路径：给一次重试，仍失败则如实返回 false，
    // 由调用方决定（不要在这里假装成功）。
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        await this.saveService.deleteSave();
        return true;
      } catch (error) {
        if (attempt === 1) {
          console.warn("[spellweft] 删除存档失败", error);
          return false;
        }
      }
    }
    return false;
  }

  useHealPotion(): boolean {
    if (this.saveGate?.capturesState) return false;
    if (this.potions <= 0) {
      this.notify("没有可用的治疗药剂");
      return false;
    }
    if (this.combat.run.phase !== "playing" && this.combat.run.phase !== "paused") {
      this.notify("当前阶段无法使用药剂");
      return false;
    }
    const player = this.combat.player;
    if (!player.alive) return false;
    if (player.hp >= player.maxHp) {
      this.notify("生命值已满，不需要治疗");
      return false;
    }
    this.potions -= 1;
    const healed = Math.min(35, player.maxHp - player.hp);
    player.hp += healed;
    this.notify("饮下治疗药剂，恢复 " + Number(healed.toFixed(1)) + " 点生命");
    this.syncHud(0);
    return true;
  }

  /** 暂停渲染循环（返回大厅时调用；模拟已暂停，这里只停 GPU 提交） */
  suspendRender(): void {
    if (!this.renderRunning) return;
    this.finishFinale();
    this.delayedInputs.length = 0;
    this.engine.stopRenderLoop();
    this.renderRunning = false;
    this.input.setSuspended(true);
    // 挂起渲染（大厅把游戏留在后台）时同步结束这一局的声音：
    // 停掉仍在响的爆炸/冲刺，压掉 sfx 总线，并平滑切回大厅音乐。
    this.audio.stopAllTransient();
    this.audio.setPhase("menu");
    void this.audio.playMusic("hall", 900);
  }

  /** 恢复渲染循环并把画布尺寸重新对齐容器 */
  resumeRender(): void {
    if (this.renderRunning) return;
    this.input.setSuspended(false);
    this.cadence.invalidate();
    this.engine.resize();
    this.engine.runRenderLoop(this.frame);
    this.renderRunning = true;
    // 从大厅回到（挂起中的）这一局：先把音乐切回战斗，再由真实 run.phase 决定总线衰减
    void this.audio.playMusic("battle", 700);
    this.audio.setPhase(this.combat.run.phase);
  }

  /** 法术反光和路引独立于画质，切换时保留场内实例。 */
  applyBattleRate(value?: BattleRate): void {
    this.rate = battleRate(value);
  }

  applyVisuals(route?: GuideMode, flair?: SpellFlair): void {
    this.air.mode = guideMode(route);
    this.vfx?.setFlair(spellFlair(flair));
    if (this.characters instanceof FolioActors) this.characters.setSpellLight(spellLight(flair));
  }

  applyQuality(quality: GameQuality): void {
    this.cadence.invalidate();
    this.surfaceQuality = SPELL_QUALITY[quality];
    this.vfx?.setQuality(this.surfaceQuality);
    if (this.characters instanceof FolioActors) this.characters.setQuality(this.surfaceQuality);
    this.engine.setHardwareScalingLevel(1 / this.qualityPixelRatio(quality));
    this.engine.resize();
  }

  private qualityPixelRatio(quality: GameQuality): number {
    const dpr = window.devicePixelRatio || 1;
    if (quality === "low") return 1;
    if (quality === "medium") return Math.min(dpr, 1.15);
    return Math.min(dpr, 1.5);
  }

  /** 当前角色呈现系统：逐帧动画层 / 旧静态精灵层 / 几何体占位 */
  /** 当前展示中的世界掉落法杖（还没拾取）；同一时刻只提示一把 */
  private wandOffer: { loot: WandLoot; instance: WandInstance; locationId: string; recipe: WandLootOptions } | null = null;

  /** 旧档只能从已领取地点复原来源，实际持有状态仍以恢复的手持和背包为准。 */
  private restoreLegacyWandRun(): WandRun {
    const runId = this.wandRun.runId;
    const run: WandRun = { runId, pickups: [] };
    for (const location of this.world.locations.all()) {
      const locationId = location.locationId;
      if (!this.locationProgress.hasClaimed(locationId, WAND_LOOT_REWARD_KEY)) continue;
      const recipe = {
        seed: this.combat.run.seed, locationId, kind: location.kind,
        biome: location.biomeId, danger: location.dangerLevel,
      };
      const templateId = generateWandLoot(recipe).id;
      run.pickups.push({ templateId, runWandId: runId + ":" + templateId, recipe });
    }
    return run;
  }

  /** 掉落法杖的稀有度/原型元数据（存档恢复的法杖没有这份记录，UI 显示「—」） */
  private readonly wandMeta = new Map<string, { rarity: string; archetype: string }>();

  /**
   * 掉落数据 → 可入包的法杖实例。
   * 新法杖在这一刻才创建运行时状态（满法力、空抽牌游标）——它是**新物件**而不是切换，
   * 因此不算「凭空回满资源」。
   */
  private makeWandInstance(loot: WandLoot): WandInstance {
    // 运行时以拾取身份换杖，同地点模板从局外带入时，两根法杖也不会互相覆盖。
    const id = this.wandRun.runId + ":" + loot.id;
    this.wandMeta.set(id, { rarity: rarityLabel(loot.rarity), archetype: archetypeLabel(loot.archetype) });
    return {
      id,
      wand: { ...loot.wand, id },
      build: { wandId: id, slots: loot.slots.slice(0, loot.wand.capacity) },
      state: createWandState(loot.wand, { rngSeed: (this.combat.run.seed ^ 0x5f3a) >>> 0 }),
    };
  }

  private canOfferWand(location: RuntimeLocation): boolean {
    return WAND_LOOT_KINDS.has(location.kind) && this.locationProgress.isCleared(location.locationId)
      && !this.locationProgress.hasClaimed(location.locationId, WAND_LOOT_REWARD_KEY);
  }

  /** 同一时间只展示一把。其他未领取的法杖可以回到对应地点再次查看。 */
  private offerWandFor(locationId: string): boolean {
    if (this.wandOffer || this.pendingAltar) return false;
    const location = this.world.locations.byId(locationId);
    if (!location || !this.canOfferWand(location)) return false;
    const recipe: WandLootOptions = {
      seed: this.combat.run.seed,
      locationId,
      kind: location.kind,
      biome: location.biomeId,
      danger: location.dangerLevel,
    };
    const loot = licensedLoot(generateWandLoot(recipe), this.wandRun.library ?? knownSpells(this.boot.availableSpells));
    this.wandOffer = { loot, instance: this.makeWandInstance(loot), locationId, recipe };
    this.notify(
      "发现法杖：" + loot.name + "（" + rarityLabel(loot.rarity) + " · " + archetypeLabel(loot.archetype) + "）按 G 拾取",
    );
    // 从 syncHud 内也会触发清剿。不递归同步整帧，以免结算到一半重入。
    hud.interactPrompt = "";
    hud.wandOffer = this.describeWandOffer();
    return true;
  }

  /** 拾取当前掉落：入背包 + 写领取锁，必须成对成功，否则会出现复制或吞奖励 */
  private takeWandOffer(): void {
    const offer = this.wandOffer;
    if (!offer || this.combat.run.phase !== "playing" || hud.map.open) return;
    const location = this.world.locations.byId(offer.locationId);
    if (!location || !this.canOfferWand(location)) {
      this.wandOffer = null;
      hud.wandOffer = null;
      return;
    }
    const result = storeWandToStash(this.combat, offer.instance);
    if (!result.ok) {
      this.notify(result.reason ?? "无法拾取法杖");
      return;
    }
    this.locationProgress.claimReward(offer.locationId, WAND_LOOT_REWARD_KEY);
    this.wandRun.pickups.push({
      templateId: offer.loot.id, runWandId: offer.instance.id, recipe: offer.recipe,
    });
    this.wandOffer = null;
    recordLoot(this.combat, offer.instance);
    this.notify("拾取 " + offer.loot.name + "，暂停（Esc）后可在法杖列表切换");
    this.syncHud(0);
  }

  /** 放弃当前掉落：不写领取锁；掉落是确定性的，走开再回来还是同一把 */
  private declineWandOffer(): void {
    if (!this.wandOffer || this.combat.run.phase !== "playing" || hud.map.open) return;
    this.wandOffer = null;
    hud.wandOffer = null;
    this.notify("暂不拾取，可回到原地点查看");
    this.syncExplorationHud();
  }

  /** 背包 + 手上法杖的列表视图（暂停层的法杖切换列表直接渲染它） */
  private describeWandStash(): HudWandListItem[] {
    const items: HudWandListItem[] = [];
    const view = (id: string, wand: WandDefinition, build: WandBuild, state: WandRuntimeState, equipped: boolean): HudWandListItem => {
      const meta = this.wandMeta.get(id);
      return {
        id,
        name: wand.name,
        rarity: meta?.rarity ?? "—",
        archetype: meta?.archetype ?? this.guessArchetype(wand),
        equipped,
        slots: build.slots.filter((slot) => slot !== null).length + "/" + wand.capacity,
        mana: Math.round(state.mana) + "/" + wand.manaMax,
      };
    };
    const active = this.combat.weapon;
    items.push(view(active.wand.id, active.wand, active.build, active.state, true));
    for (const held of this.combat.wandStash ?? []) {
      items.push(view(held.id, held.wand, held.build, held.state, false));
    }
    return items;
  }

  /** 没有元数据时按属性反推原型，只为 UI 有个说得通的标签，不影响玩法 */
  private guessArchetype(wand: { castDelay: number; spellsPerCast: number; manaMax: number }): string {
    if (wand.castDelay <= 0.12) return archetypeLabel("rapid");
    if (wand.spellsPerCast >= 2) return archetypeLabel("chain");
    if (wand.manaMax >= 170) return archetypeLabel("demolition");
    return "—";
  }

  /** 掉落比较视图：新法杖 vs 手上法杖，delta = 新 − 旧 */
  private describeWandOffer(): HudWandOfferView | null {
    const offer = this.wandOffer;
    if (!offer) return null;
    const oldWand = this.combat.weapon.wand;
    const next = offer.loot.wand;
    const stat = (label: string, value: string, from: number, to: number, lowerIsBetter = false): HudWandStat => {
      const delta = Math.round((to - from) * 100) / 100;
      const gain = lowerIsBetter ? -delta : delta;
      return { label, value, delta, benefit: gain > 0 ? "up" : gain < 0 ? "down" : "same" };
    };
    const alwaysNext = spellViews(next.alwaysCast??[]);
    const alwaysOld = spellViews(oldWand.alwaysCast??[]);
    const site = hud.map.pois.find(poi => poi.known && poi.id === offer.locationId);
    return {
      name: offer.loot.name,
      rarity: rarityLabel(offer.loot.rarity),
      archetype: archetypeLabel(offer.loot.archetype),
      source: site?.label ?? this.world.locations.byId(offer.locationId)?.displayName ?? "探索所得",
      spells: spellViews(offer.instance.build.slots),
      shuffle: Boolean(next.shuffle),
      stats: [
        stat("槽位", String(next.capacity), oldWand.capacity, next.capacity),
        stat("法力上限", String(next.manaMax), oldWand.manaMax, next.manaMax),
        stat("法力恢复", next.manaRegen + " / 秒", oldWand.manaRegen, next.manaRegen),
        stat("施法延迟", next.castDelay.toFixed(2) + " 秒", oldWand.castDelay, next.castDelay, true),
        stat("充能时间", next.rechargeTime.toFixed(2) + " 秒", oldWand.rechargeTime, next.rechargeTime, true),
        stat("每次施法", String(next.spellsPerCast), oldWand.spellsPerCast, next.spellsPerCast),
        stat("常驻法术", alwaysNext.map(spell => spell.name).join("、") || "无", alwaysOld.length, alwaysNext.length),
      ],
      stashInfo: "背包已有 " + (this.combat.wandStash ?? []).length + " 把",
    };
  }


  private characterSystem(): "sculpted" | "animated" | "static" | "none" {
    if (this.characters instanceof FolioActors) return "sculpted";
    if (this.characters instanceof CharacterVisuals) return "animated";
    return this.characters ? "static" : "none";
  }

  dispose(): void {
    if (this.disposed) return;
    // 先关自动存档：dispose 之后任何写盘都会把已卸载的世界写进存档槽
    this.disposed = true;
    this.detachInspection?.();
    this.detachInspection=undefined;
    this.disposeAutosave();
    // 同步交还共享音频、输入桥与菜单。旧局的磁盘任务可能到下一局才收尾。
    if (bridge.actions === this.actions) {
      this.finishFinale();
      this.impact?.reset();
      hud.impact = undefined;
      bridge.actions = null;
      bridge.notify = () => {};
      hud.menuBusy = false;
      this.audio.returnToMenu();
    }
    this.input.setSuspended(true);
    // 在飞的保存还要读世界状态：销毁排到保存链尾部，等它跑完再拆（Reviewer R-01）
    void this.saveChain.run(async () => { this.teardown(); }).catch(() => {});
  }

  /** 读档也可能刚取得暂存库。等服务的串行队列结束后再回收。 */
  private async closeStorage(): Promise<void> {
    try {
      await this.saveService?.close();
    } finally {
      await this.scratchStore?.close();
      this.scratchStore = null;
      this.chunkStores.clear();
    }
  }

  /** 真正拆引擎/视图。只允许 dispose 通过保存链调用，保证没有保存在读半边世界。 */
  private teardown(): void {
    this.critLabels?.reset();
    if (this.vfx) { this.vfx.dispose(); this.vfx = null; }
    this.verge?.dispose();
    this.air.dispose();
    this.surfaceView.dispose();
    this.expeditionScenery?.dispose();
    this.trailFeedback?.dispose();
    this.wards?.dispose();
    this.eclipse?.dispose();
    this.vigilArt?.dispose();
    this.ascentMarks?.dispose();
    this.relicView?.dispose();
    hud.relic = undefined;
    hud.eclipse = undefined;
    hud.voyage = undefined;
    hud.enemyGuard=undefined;
    hud.journey=undefined;
    this.crossing=undefined;hud.transfer=undefined;
    // 关掉 IndexedDB 连接：不关的话页面卸载后连接会留到下一次打开（多标签页时容易互相阻塞）
    this.releaseRestoreHold();
    // 此处已在保存链尾部执行（dispose 把整个 teardown 排到了链上），在飞的保存不会被打断
    void this.closeStorage().catch(error => console.warn("[save] 未能关闭本局连接", error));
    window.removeEventListener("resize", this.handleResize);
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    this.engine.stopRenderLoop();
    this.input.dispose();
    this.views.dispose();
    this.terrainView.dispose();
    this.effects.dispose();
    this.telegraphs.dispose();
    this.familiarView?.dispose();
    this.finaleArt?.dispose();
    this.bossView.dispose();
    this.characters?.dispose();
    this.props?.dispose();
    this.materials?.dispose();
    this.materials = null;
    this.art?.dispose();
    this.art = null;
    this.contactShadows.dispose();
    this.audioBinding.reset();
    this.engine.dispose();
  }
}
