import type { SpellKind, WandDefinition } from "@spellweft/spell-core";
import type { DodgeAxis, DodgeWindow, RiposteCue, RipostePlan } from "../game/draft/riposte";
import type { LinkHint, ResonanceView } from "../game/draft/resonance/types";
import { reactive } from "vue";
import type { RunPhase } from "@spellweft/combat-core";

/** HUD 里一个槽位的展示数据（UI 只读，改动必须走 bridge 动作） */
export interface HudSlotView {
  index: number;
  spellId: string | null;
  name: string;
  /** 投射物/修正器/触发器/多播分开标色，方便一眼看出这张卡在构筑里的角色 */
  kind: SpellKind | "empty";
  manaCost: number;
  /** 法术图标 URL（Art-1.0 UI 皮肤）；空槽位或图标缺失时为 undefined，UI 退回纯色 */
  icon?: string;
}

export interface HudSpellView {
  spellId: string;
  name: string;
  manaCost: number;
  kind: Exclude<HudSlotView["kind"], "empty">;
  /** 法术图标 URL（Art-1.0 UI 皮肤）；缺失时 UI 退回纯色 */
  icon?: string;
}

export interface HudTraitView {
  family: "hero" | "wand" | "potion" | "talent" | "skill" | "evolution";
  motif: string;
  element: "fire" | "ice" | "lightning" | "arcane" | "poison";
  subject?: string;
  spellId?: string;
}

export interface HudRunTrait {
  id: string;
  name: string;
  description: string;
  trait: HudTraitView;
  forecast: string;
  status: string;
  active: boolean;
}

export interface HudOfferView {
  links?: LinkHint[];
  hint?: string;
  future?: LinkHint;
  /** 仅新法术。0 基实际槽位，满杖时为 -1，放入背包。 */
  spellSlot?: number;
  trait?: HudTraitView;
  /** 强化前后的真实数值对照，仅在具有可比较项时提供。 */
  forecast?: string;
  id: string;
  name: string;
  description: string;
}

export interface HudStatsView {
  kills: number;
  level: number;
  survivedSeconds: number;
  finalWand: HudSlotView[];
  /** 赛后试配只读副本，试法庭绝不持有正式武器对象。 */
  wand?: WandDefinition;
}

/** 顺序预览：由 spell-core 的真实解释器展开，UI 只负责显示 */
export interface HudPreviewProjectile {
  spellId: string;
  effects: string[];
  name: string;
  /** 元素：预览树按元素上色，玩家一眼看出这发是火/冰/雷/毒 */
  element: string;
  damage: number;
  speed: number;
  homing: boolean;
  modifiers: string[];
  /** 触发弹携带的载荷与实际释放条件 */
  trigger: HudPreviewPayload | null;
  /** 命中/存活结束时产生的爆炸（半径与中心伤害），null 表示不爆炸 */
  explosion: { radius: number; damage: number } | null;
}

export interface HudPreviewPayload {
  condition: string;
  depth: number;
  manaCost: number;
  projectiles: HudPreviewProjectile[];
  wasted: string[];
}

export interface HudPreviewCast {
  index: number;
  projectiles: HudPreviewProjectile[];
  manaCost: number;
  castDelay: number;
  notes: string[];
  /** 多重施法：这一轮被哪些多播法术加了抽取数 */
  multicasts: string[];
  /** 这一轮实际抽到几个攻击法术 */
  drawTotal: number;
  /** 被跳过 / 未实现的槽位说明 */
  skipped: string[];
  /** 预算耗尽原因（中文）；null 表示没触顶 */
  budget: string | null;
  /** 逐项法力账单：来自执行轨迹，含层级，UI 不自己算 */
  bill: { slotIndex: number; slotLabel: string; name: string; manaCost: number; depth: number }[];
}

export interface HudPreview {
  casts: HudPreviewCast[];
  cycleSeconds: number;
  manaPerCycle: number;
  warnings: string[];
}

export interface HudTip {
  title: string;
  text: string;
}

/** Boss 血条：只在场上有 Boss 时非 null */
export interface HudBossView {
  /** 只有胸核不在镜头内时才给方向。 */
  bearing?: { degrees: number; distance: number };
  name: string;
  hp: number;
  maxHp: number;
  /** 1 / 2：阶段 2 会换色并展示在血条旁边 */
  phase: number;
}

/** 单个技能在 HUD 上要显示的东西：名字、解锁、冷却、可用 */
export interface SkillHudState {
  /** 对应角色在本局实际装备的技能，用于选择技能图标。 */
  id?: string;
  /** 按键名（E / Q）。HUD 用它标按键，name 才是技能显示名 */
  slot: string;
  name: string;
  unlocked: boolean;
  ready: boolean;
  readyIn: number;
  cooldown: number;
}

/** 探索地图的一格（一个世界区域） */
export interface HudRegionCell {
  /** 宏观格坐标 */
  gx: number;
  gz: number;
  label: string;
  biome: string;
  /** 是否已经踏进过 */
  visited: boolean;
  /** 是否是玩家当前所在 */
  current: boolean;
  /** 该区域已发现的地点数量 */
  discovered: number;
  /** 该区域里已采集/已清理的地点数量 */
  cleared: number;
}

/** 探索地图上的一个地点（已发现的才会出现） */
/** 秘库/祭坛的两种选择提示 */
export interface HudAltarPrompt {
  locationId: string;
  title: string;
  safe: string;
  risk: string;
}

/** 地图的世界原点在左上角。每个字符对应一整格，从正 Z 向负 Z 排行。 */
export interface HudTerrainLayer {
  readonly left: number;
  readonly top: number;
  /** ? 未加载，# 实墙，% 有缺口的墙，. 空地，+ 旧路。只包含附近局部。 */
  readonly rows: readonly string[];
}

export interface HudTerrainMap {
  readonly x: number;
  readonly z: number;
  /** 与游戏一致的朝向弧度，正 Z 朝上。 */
  readonly yaw: number;
  readonly layer: HudTerrainLayer;
}

export interface HudMapPoi {
  /** 只有已发现的地点才附带真实落点。不可从区域图上裁过边的百分比反推坐标。 */
  worldX?: number;
  worldZ?: number;
  id: string;
  /** 地点种类：ore_vein / arcane_ruin / hidden_vault / elite_nest / boss_lair / extraction … */
  kind: string;
  label: string;
  regionId: string;
  /** 所属区域的宏观格坐标 */
  gx: number;
  gz: number;
  /** 在区域格内的相对位置（0~1） */
  fx: number;
  fz: number;
  /** 是否已完成（清理过或已领奖） */
  done: boolean;
  /**
   * 是否已探明。
   *
   * false 只出现在「玩家已经进过这个区域」的格子里：
   * 位置给出来当方向感，但类型与名称全部隐藏（灰色问号点）。
   */
  known: boolean;
  /** 与玩家的距离（世界单位，仅用于"最近目标"列表） */
  distance: number;
}

/** 探索地图整体状态 */
/** 一条冒险目标在 HUD 里的样子 */
export interface HudObjective {
  id: string;
  kind: string;
  title: string;
  /** 完整标题开头的动作词，HUD 仅将其着色一次。 */
  action?: string;
  /** open = 可做（含进行中）；done = 已完成；unknown = 还没发现对应地点 */
  state: "open" | "done" | "unknown";
  main: boolean;
  /** 只有已发现且被追踪时才有方位，其余为 null（不泄露坐标） */
  compass: string | null;
  degrees: number | null;
  distance: number | null;
  regionLabel: string | null;
}

/** 当前群系的探索概况（全部从既有真相算出来） */
export interface HudRegionStats {
  discovered: number;
  done: number;
  resources: string[];
  /** 已发现但还没完成的目标数 */
  openObjectives: number;
}

export interface HudMapState {
  open: boolean;
  pois: HudMapPoi[];
  /** 最近的几个已发现地点，给"下一步去哪"用 */
  nearest: HudMapPoi[];
  currentRegionId: string | null;
  currentBiome: string;
  /** 当前群系的特产材料名（让"这里值不值得挖"一眼可见） */
  currentResources: string[];
  /** 当前群系真实会出现的地点类型（来自地点目录，不是手填） */
  currentPoiKinds: string[];
  /** 当前群系会刷出的敌人类型（来自刷怪表，是玩家能直接感知的"这里有什么怪"） */
  currentEnemies: string[];
  /** 已探明（看得到类型）的地点数量 */
  discoveredCount: number;
  /** 已探明里已经做完的 */
  doneCount: number;
  /** 已访问区域里还没探明的点（只给方向，不给内容） */
  unknownCount: number;
  /** 被追踪的目标 id（地图上高亮） */
  trackedId: string | null;
  /**
   * UI → GameApp 的一次性请求：玩家点了某个 POI 想追踪它。
   * HUD 只写这个字段，由 GameApp 在下一帧消费并清空（UI 不改游戏状态）。
   */
  trackRequest: string | null;
  cellCount: number;
}

/** 差值保留真实正负。延时、充能越短越好，收益方向独立提供。 */
export interface HudWandStat {
  label: string;
  value: string;
  delta: number;
  benefit: "up" | "down" | "same";
}

/** 世界掉落法杖的提示视图（拾取前后都靠它驱动 UI，UI 不自己算属性） */
export interface HudWandOfferView {
  name: string;
  rarity: string;
  archetype: string;
  /** 地图上的已发现地点名称。种子和内部键只留在战利品配方中。 */
  source: string;
  spells: HudSpellView[];
  shuffle: boolean;
  stats: HudWandStat[];
  stashInfo: string;
}

/** 法杖切换列表的一项（手上那把 equipped = true） */
export interface HudWandListItem {
  id: string;
  name: string;
  rarity: string;
  archetype: string;
  equipped: boolean;
  /** 已装法术 / 槽位，例如 "2/5" */
  slots: string;
  mana: string;
}

export interface HudCriticalLabel {
  key: number;
  x: number;
  y: number;
  damage: number;
  incoming: boolean;
  age: number;
  lifetime: number;
  count: number;
}
export interface HudCritical {
  /** 概率 0..1，倍率为伤害倍数。 */
  chance: number;
  multiplier: number;
  enemyChance: number;
  enemyMultiplier: number;
  /** 实际造成暴击的伤害段数、受暴击次数、单次最高暴击伤害。 */
  outgoing: number;
  incoming: number;
  peak: number;
  labels: HudCriticalLabel[];
}

export interface HudState {
  relic?: import("../game/relics").RelicStatus;
  critical?: HudCritical;
  impact?: import("../game/feedback/impact").ImpactReadout;
  journey?: import("../game/expedition/readout").JourneyReadout;
  voyage?: import("../game/expedition/ascent").VoyageFacts;
  battle?: { tick: number; record: import("../hub/records").BattleRecord };
  eclipse?: ReturnType<typeof import("../game/expedition/eclipse").eclipseStatus>;
  resonance?: ResonanceView;
  pauseTarget?: "inventory";
  entering: boolean;
  arrivalStage?: "terrain" | "spells";
  /** 只影响战果页的呈现。结算监听的一直是原始 phase。 */
  finale?: "victory" | "gameover";
  transfer?: import("../game/passage/route").Crossing;
  phase: RunPhase;
  /** 剩余时间（秒） */
  elapsedSeconds: number;
  timeRemaining: number;
  duration: number;
  kills: number;
  level: number;
  xp: number;
  xpToNext: number;
  hp: number;
  maxHp: number;
  mana: number;
  manaMax: number;
  enemies: number;
  projectiles: number;
  orbs: number;
  cameraLabel: string;
  /** 已加载的地形区块数量（流式加载进度，性能面板/HUD 都要能看出来） */
  terrainChunks: number;
  /** 当前攻击模式（自动锁敌 / 手动瞄准） */
  attackMode: string;
  /** 角色 E 技能（小技能）显示状态 */
  skillE: SkillHudState;
  /** 角色 Q 技能（大招）显示状态 */
  skillQ: SkillHudState;
  /** 当前瞄准来源（自动目标 / 鼠标 / -） */
  aimSource: string;
  /** 鼠标准星（视口像素坐标）；cursorVisible=false 时不画 */
  cursorX: number;
  cursorY: number;
  cursorVisible: boolean;
  castSlots?: readonly number[];
  dash?: { ready:boolean; active:boolean; wait:string; charge:number; signal?:DodgeWindow; axis?:DodgeAxis; reply?:RiposteCue; plan?:RipostePlan };
  reticle?: { ready:boolean; gauge:number; flash:boolean; impact:boolean; gold:boolean };
  presetLabel: string;
  wandName: string;
  /** 世界掉落法杖提示（Wand & Spell 0.3）；null = 当前没有掉落可拾取 */
  wandOffer: HudWandOfferView | null;
  /** 手上 + 背包里的法杖列表；切换界面渲染它 */
  wandStash: HudWandListItem[];
  /**
   * 法杖特性标记（洗牌 / Always Cast）。
   *
   * 为什么必须显示：这两套语义在 Spell Core 里早就实现了，但游戏里一直没接，
   * 玩家没法判断「洗牌到底生效没有」。HUD 上直接写出来，才谈得上「真的生效」。
   */
  wandTags: string[];
  /** 法杖上常驻（Always Cast）的法术：每次施法都会先读一遍 */
  alwaysCast: HudSpellView[];
  /**
   * 常驻槽位的**带位置**视图（固定 MAX_ALWAYS_CAST_SLOTS 长，空槽 spellId 为 null）。
   * 与 alwaysCast 的区别：alwaysCast 是给 HUD 图标条用的紧凑列表，编辑器需要知道
   * 「哪一张卡在第几个常驻槽」，否则拖放落点无法表达。
   */
  alwaysCastSlots: HudSlotView[];
  /** 最近的特殊地点（含距离），没有则显示 "-" */
  nearestLocation: string;
  // ---- 探索（World Exploration 0.1）----
  /** 当前所在区域名（来自 worldgen 的区域标签，不是写死的） */
  regionLabel: string;
  /** 当前生物群系 id（HUD 用英文 id 更省空间，玩家看区域名） */
  biomeLabel: string;
  /** 可调查提示（G 键），不在交互范围内时为空串 */
  interactPrompt: string;
  /** 本局已采集的材料（局内账，结算按既有规则带出） */
  harvest: { label: string; count: number }[];
  /** 本局已进入过的区域数 */
  visitedRegions: number;
  /** 轻量探索地图：按 worldgen 的宏观格网排布，visited/current 全部来自真实状态 */
  regionMap: HudRegionCell[];
  regionMapWidth: number;
  nearbyTerrain: HudTerrainMap | null;
  /** 探索地图（0.2）：真实 POI 标记与状态 */
  map: HudMapState;
  /** 冒险目标（0.3）：世界里的真实地点推导，未发现的目标不带方位 */
  tracked: HudObjective | null;
  /** 已发现的目标（按距离/深度排序，最多几条，给"接下来去哪"用） */
  objectives: HudObjective[];
  /** 主线目标：击败最终 Boss（永远显示，未定位时不给坐标） */
  bossObjective: HudObjective | null;
  /** 当前群系的探索概况 */
  regionStats: HudRegionStats;
  /** 秘库/祭坛的选择提示（有值时 HUD 显示 Z/X 两个选项） */
  altarPrompt: HudAltarPrompt | null;
  /** UI → GameApp 的一次性祭坛选择请求（"safe" | "risk" | null） */
  altarChoice: "safe" | "risk" | null;
  slots: HudSlotView[];
  inventory: HudSpellView[];
  offer: HudOfferView[];
  traits: HudRunTrait[];
  streak: number;
  streakLife: number;
  stats: HudStatsView | null;
  volume: number;
  /** 开发模式性能面板 */
  perfVisible: boolean;
  fps: number;
  /** 玩家受伤时的全屏红闪强度 0..1 */
  hurtFlash: number;
  /** 一次性的操作提示 */
  toast: string;
  /** 教学提示：只在该机制第一次出现时展示 */
  tip: HudTip | null;
  tipsMuted: boolean;
  /** 暂停/升级界面的法杖执行顺序预览 */
  preview: HudPreview | null;
  /** 上一次编辑（换顺序/装填/清空）带来的数值变化说明 */
  previewDiff: string[];
  /** Boss 血条（没有 Boss 时为 null） */
  boss: HudBossView | null;
  keeper: import("../game/keeper").KeeperStatus | null;
  enemyGuard?: import("../game/expedition/wards/types").GuardReadout;

  // ---- 存档与主菜单（Integration-0.4A）----
  /**
   * 当前覆盖层：none = 在游戏里；main = 主菜单（此时模拟必须停着）。
   * 用独立字段而不是复用 phase，是为了让「暂停菜单」与「主菜单」互不干扰：
   * 主菜单里不该弹出构筑编辑界面，构筑编辑里也不该出现「开始新冒险」。
   */
  menu: "none" | "main";
  /** 是否存在可继续的存档（false 时「继续冒险」必须不可用） */
  menuHasSave: boolean;
  /** 主菜单里的存档摘要文案 */
  menuSaveInfo: string;
  /** 主菜单里的错误（加载失败原因等） */
  menuError: string;
  /** 保存/恢复进行中：按钮必须禁用，避免并发提交两次 */
  menuBusy: boolean;
  /** 暂停菜单里的保存状态（保存中 / 保存失败原因） */
  saveStatus: string;

  // ---- 性能统计：区分帧间隔、逻辑耗时与渲染提交耗时 ----
  frameAvg: number;
  frameP95: number;
  simAvg: number;
  simP95: number;
  renderAvg: number;
  renderP95: number;
  enemiesMax: number;
  effects: number;
  effectsMax: number;
  activeMeshes: number;
}

export function createHudState(): HudState {
  return {
    phase: "playing",
    entering: false,
    elapsedSeconds: 0,
    timeRemaining: 300,
    duration: 300,
    kills: 0,
    level: 1,
    xp: 0,
    xpToNext: 20,
    hp: 100,
    maxHp: 100,
    mana: 0,
    manaMax: 0,
    enemies: 0,
    projectiles: 0,
    orbs: 0,
    cameraLabel: "第三人称",
    terrainChunks: 0,
    attackMode: "自动锁敌",
  skillE: { slot: "E", name: "E", unlocked: false, ready: false, readyIn: 0, cooldown: 0 },
  skillQ: { slot: "Q", name: "Q", unlocked: false, ready: false, readyIn: 0, cooldown: 0 },
    aimSource: "-",
    cursorX: 0,
    cursorY: 0,
    cursorVisible: false,
    presetLabel: "起始构筑",
    wandName: "法杖",
  wandOffer: null,
  wandStash: [],
    wandTags: [],
    alwaysCast: [],
    alwaysCastSlots: [],
    nearestLocation: "-",
  regionMap: [],
  regionMapWidth: 0,
  nearbyTerrain: null,
  tracked: null,
  objectives: [],
  bossObjective: null,
  regionStats: { discovered: 0, done: 0, resources: [], openObjectives: 0 },
  altarPrompt: null,
  altarChoice: null,
  map: {
    open: false,
    pois: [],
    nearest: [],
    currentRegionId: null,
    currentBiome: "-",
    currentResources: [],
    currentPoiKinds: [],
    currentEnemies: [],
    discoveredCount: 0,
    doneCount: 0,
    unknownCount: 0,
    cellCount: 0,
    trackedId: null,
    trackRequest: null,
  },
  regionLabel: "未知区域",
  biomeLabel: "-",
  interactPrompt: "",
  harvest: [],
  visitedRegions: 0,
    slots: [],
    inventory: [],
    offer: [],
    traits: [],
    streak: 0,
    streakLife: 0,
    stats: null,
    volume: 0.45,
    perfVisible: false,
    fps: 0,
    hurtFlash: 0,
    toast: "",
    tip: null,
    tipsMuted: false,
    preview: null,
    previewDiff: [],
  menu: "none",
  menuHasSave: false,
  menuSaveInfo: "",
  menuError: "",
  menuBusy: false,
  saveStatus: "",
  /** Boss 当前状态快照（未进 Boss 战时为 null），HUD 用它显示血条 */
  boss: null,
  keeper: null,
    frameAvg: 0,
    frameP95: 0,
    simAvg: 0,
    simP95: 0,
    renderAvg: 0,
    renderP95: 0,
    enemiesMax: 0,
    effects: 0,
    effectsMax: 0,
    activeMeshes: 0,
  };
}

/** 全局唯一的 HUD 状态：由 GameApp 每帧写入，Vue 组件只读 */
export const hud = reactive<HudState>(createHudState());

/** 秒 → m:ss */
export function formatTime(seconds: number): string {
  const clamped = Math.max(0, Math.floor(seconds));
  const minutes = Math.floor(clamped / 60);
  const rest = clamped % 60;
  return String(minutes) + ":" + (rest < 10 ? "0" : "") + String(rest);
}
