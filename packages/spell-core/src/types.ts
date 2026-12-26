/**
 * 法术核心的数据契约。
 *
 * 这里刻意只描述「规则层」：法术是什么、法杖有什么属性、一次施法应该产生什么。
 * 不出现任何 3D / 渲染 / 引擎概念，保证 Spell Core 可以被单独测试和被 UI 复用。
 * 详细规则见仓库根目录的 SPELL_SEMANTICS.md。
 */

/** 元素类型：目前只用于表现与后续元素反应的衔接，暂不参与数值计算 */
/**
 * 元素表。
 *
 * 第五个 "poison"（毒/自然）是 Art-Vfx 这轮新增的：Noita 没有独立的毒元素，
 * 但自然系需要"液滴下沉 + 气泡上浮 + 残留毒雾"才立得住，所以单独成一个元素。
 * 逻辑层只把它当元数据（伤害公式不按元素分支），加值不改变任何战斗规则。
 */
export type ElementId = "arcane" | "fire" | "ice" | "lightning" | "poison";

/** 附着于弹体的落点介质。与伤害元素、持续场各自独立。 */
export const SPELL_MEDIA = Object.freeze(["water", "oil", "venom", "resin"] as const);
export type SpellMedium = (typeof SPELL_MEDIA)[number];

/**
 * 法术大类。
 * P0 实现 projectile / modifier / multicast / trigger；
 * material / utility 先留在类型层，执行器会把它们记为 unsupported 而不是崩溃。
 */
export type SpellKind =
  | "projectile"
  | "modifier"
  | "multicast"
  | "trigger"
  | "material"
  | "utility";

/**
 * 载体的运动和命中行为。解释器负责叠加和限幅，运行时只消费展开结果。
 * 数量都是额外次数（split 是末端碎片总数）。偏角相对当前瞄准方向，侧移相对其法向。
 */
export interface ProjectileWeave {
  motion?: "wave" | "helix" | "return" | "orbit" | "accelerate" | "mine" | "beam";
  bounces?: number; // 1–6
  pierce?: number; // 1–9
  chain?: number; // 1–5
  split?: number; // 2–8
  field?: "burn" | "frost" | "venom" | "storm" | "gravity" | "mend";
  medium?: SpellMedium;
  dig?: number; // 1–4
  leech?: number; // 0–0.3
  push?: number; // 0–4
  angleOffset?: number; // 弧度
  lateralOffset?: number; // 世界单位
}

/** 只编排本层余下的投射物。扇形按弧度、平行按世界单位设置相邻间隔。 */
export type CastFormation =
  | { kind: "fan" | "parallel"; spacing: number }
  | { kind: "ring" };

export interface SpellDefinitionBase {
  /** 效果短句，供图鉴、升级和工坊显示。 */
  description?: string;
  id: string;
  /** 展示名（中文） */
  name: string;
  kind: SpellKind;
  /**
   * 法力花费：正数 = 消耗，负数 = **给法力**（原版 Add Mana 就是负值）。
   * 作为 Always Cast 时收费规则不同，见 evaluator 里的 always-cast 分支与 WAND_SEMANTICS.md 第 4 节。
   */
  manaCost: number;
  /**
   * 原版 max_uses：这张卡还能用几次，undefined = 无限。
   * 本轮只落「契约」，解释器还不消耗次数（要配合按卡的运行时计数，属于后续任务）。
   * 已确定的规则只有一条：**作为 Always Cast 时视为无限**（原版 wiki：Spells which normally
   * have limited charges will be unlimited as an Always Cast）。
   */
  maxUses?: number;
  /** 施法后附加的施法延迟（秒），用于修正器影响节奏 */
  castDelayDelta: number;
  /** 施法后附加的充能时间（秒） */
  rechargeDelta: number;
}

/** 可选编排数据。只对最终运动形态选一行基础数值，其余沿用法术定义。 */
export type MotionTiming = Partial<Record<NonNullable<ProjectileWeave["motion"]>, {
  speed: number;
  lifetime: number;
}>>;

/** 投射物法术：真正产生攻击实体的法术 */
export interface ProjectileSpellDefinition extends SpellDefinitionBase {
  kind: "projectile";
  timingByMotion?: MotionTiming;
  weave?: ProjectileWeave;
  element: ElementId;
  damage: number;
  /** 基础飞行速度（世界单位 / 秒） */
  speed: number;
  /** 命中判定半径 */
  radius: number;
  /** 存活时间（秒） */
  lifetime: number;
  /** 命中或存活结束时产生的爆炸；不给就不爆炸 */
  explosion?: ExplosionSpec;
}

/**
 * 修正器法术：不自己产生投射物，而是修改「当前施法上下文」。
 * 这正是 Noita 式构筑的核心——排列顺序会改变最终效果。
 */
export interface ModifierSpellDefinition extends SpellDefinitionBase {
  kind: "modifier";
  weave?: ProjectileWeave;
  lifetimeMultiplier?: number;
  /** 本层后续载体的元素转化。 */
  elementOverride?: ElementId;
  speedMultiplier?: number;
  damageMultiplier?: number;
  radiusMultiplier?: number;
  /**
   * 追踪：投射物会朝最近的敌人缓慢转向。
   * 与其它修正器一样，只作用于「本上下文里它之后抽取」的投射物。
   */
  homing?: boolean;
}

/** 多重施法：提高本次施法可抽取的攻击法术数量 */
export interface MulticastSpellDefinition extends SpellDefinitionBase {
  kind: "multicast";
  formation?: CastFormation;
  /** 本次施法额外增加的抽取数量 */
  drawCount: number;
}

/**
 * 触发时机。原版有三种（wiki Trigger：「There are three types of trigger」）：
 * - on-hit：命中地形或实体；
 * - on-timer：「with Timer」变体，固定时长后释放（期间命中会先触发，等同于 on-hit）；
 * - on-death：原版界面叫 Death Trigger，wiki 叫 Expiration Trigger，投射物消亡时释放。
 */
export type TriggerHook = "on-hit" | "on-timer" | "on-death";

/**
 * 载荷的一个触发条件。运行时按「先到者生效」处理，释放后该载荷即失效（最多一次）。
 */
export interface TriggerCondition {
  kind: "hit" | "timer" | "expire";
  /** 相对投射物生成的触发时刻（秒）；hit 没有时刻 */
  atSeconds?: number;
}

/**
 * 触发弹：自己是一枚投射物，命中/到点/消亡时释放一段「在施法阶段就展开好的」子载荷。
 * 载荷是纯数据，战斗运行时不会重新执行法杖解释器（见 SPELL_SEMANTICS.md 第 5 节）。
 */
export interface TriggerSpellDefinition extends SpellDefinitionBase {
  kind: "trigger";
  timingByMotion?: MotionTiming;
  weave?: ProjectileWeave;
  element: ElementId;
  /** 触发弹自身命中造成的伤害（可以很低，它的价值在载荷） */
  damage: number;
  speed: number;
  radius: number;
  lifetime: number;
  /** 触发时机（三种都支持，见 TriggerHook） */
  hook: TriggerHook;
  /**
   * 定时触发的帧数，只在 hook === "on-timer" 时有意义。
   * 原版固定 60 帧/秒，所以秒数 = timerFrames / 60；本地数据里 light_bullet 定时弹是 10 帧、
   * spitter 定时弹是 40 帧、tentacle 定时弹是 20 帧（见 NOITA_SPELL_PORTING_MATRIX.md）。
   */
  timerFrames?: number;
  /** 载荷要抽取的法术数量（占的是后续槽位，不是凭空生成） */
  payloadDraws: number;
  /** 载体自身命中/存活结束时也可以爆炸（原版就有「带触发的爆炸弹」这种组合） */
  explosion?: ExplosionSpec;
}

/** 尚未实现的法术类型占位：执行器会记录到执行轨迹中，而不是直接崩溃 */
export interface ReservedSpellDefinition extends SpellDefinitionBase {
  kind: "material" | "utility";
}

export type SpellDefinition =
  | ProjectileSpellDefinition
  | ModifierSpellDefinition
  | MulticastSpellDefinition
  | TriggerSpellDefinition
  | ReservedSpellDefinition;

/** 法术目录：按 id 索引的全部法术定义 */
export type SpellCatalog = Record<string, SpellDefinition>;

export interface WandDefinition {
  id: string;
  name: string;
  /** 槽位数量 */
  capacity: number;
  /**
   * 洗牌法杖：牌组抽空进入装填时，用确定性 RNG 重排抽取顺序（见 WAND_SEMANTICS.md 第 3 节）。
   * 洗牌只改变「下一步读哪个槽位」，不改变抽取额度、修正器作用域、预算与法力规则。
   */
  shuffle: boolean;
  /**
   * Always Cast 卡：每次施法都会先读一遍的顺序列表，与普通牌组物理隔离。
   * 依据：原版把 always cast 卡放在法杖能力组件子实体的最前面，且 EntityGetWandCapacity()
   * 返回的容量**不含**它们（见 WAND_SEMANTICS.md 第 4 节的证据与待核查项）。
   * 省略表示没有 Always Cast；上限见 evaluator 的 MAX_ALWAYS_CAST_SLOTS。
   */
  alwaysCast?: (string | null)[];
  /** 每次施法抽取的攻击性法术数量（基础抽取数） */
  spellsPerCast: number;
  /** 两次施法之间的最小间隔（秒） */
  castDelay: number;
  /** 一轮法术用尽后的充能时间（秒） */
  rechargeTime: number;
  manaMax: number;
  /** 每秒恢复法力 */
  manaRegen: number;
  /** 散布角（弧度），尚未接入战斗，仅记录 */
  spread: number;
}

/** 玩家的法杖配置：法杖本体 + 法术序列（null 表示空槽） */
export interface WandBuild {
  wandId: string;
  slots: (string | null)[];
}

/**
 * 牌组运行时状态（Deck / Discard）。
 *
 * 为什么要把它和「槽位」分开：槽位是玩家编辑的物理面板，牌组是**本轮抽取顺序**。
 * 洗牌法杖每轮装填时只重排 drawPile，槽位顺序一点没变——这样洗牌不会牵动
 * 修正器作用域、预算、法力规则，也不会让「执行顺序预览」失去意义。
 */
export interface WandDeckState {
  /** 本轮抽取顺序（元素是槽位下标） */
  drawPile: number[];
  /** 下一个要读的 drawPile 位置 */
  drawIndex: number;
  /** 本轮已经抽出去的槽位下标（装填时清空，牌回牌组） */
  discard: number[];
  /** 生成 drawPile 时的槽位数；与当前槽位数不一致就说明构筑被改过，需要重整 */
  slotCount: number;
  /** 确定性随机状态（mulberry32），写回状态即可让洗牌序列跟着存档走 */
  rngSeed: number;
  /**
   * 已经执行过几次洗牌：首次装备（== 牌组首次生成）、构筑变化后重建、每次装填各算一次。
   * 之所以要计数：存档恢复时靠它判断「这一轮的顺序是不是已经随机过了」。
   */
  shuffleCount: number;
}

/**
 * 一张有限次数法术卡的剩余次数。
 *
 * 为什么按槽位而不是按法术 id：原版的次数记在**卡**上，
 * 同一根法杖放两张火球，它们各自有 15 次，而不是共用一个池子。
 * spellId 一起存是为了检测「这个槽位换了别的法术」——换过就重新按定义初始化，
 * 否则会出现「新卡一上来就已经用了几次」的怪事。
 */
export interface WandUsesEntry {
  /** 槽位下标 */
  slot: number;
  /** 记录时该槽位上的法术 id */
  spellId: string;
  /** 剩余使用次数，0 表示已耗尽 */
  remaining: number;
}

/**
 * 法杖运行时状态。
 * deckCursor 保留为「下一次要读的槽位下标」，供 UI 与旧存档兼容；
 * 牌组的真实结构在 deck 里（缺省时由 evaluateCast 用槽位顺序补齐）。
 */
export interface WandRuntimeState {
  mana: number;
  /** 下一次要读的槽位下标（洗牌法杖里它是洗牌后的位置，不等于「下一张牌在牌组里的序号」） */
  deckCursor: number;
  /** 下一次允许施法的模拟时间 */
  nextCastAt: number;
  /** 充能结束的模拟时间 */
  rechargeUntil: number;
  castCount: number;
  /** 牌组状态；省略时按槽位顺序重建（兼容旧存档与手工构造的状态） */
  deck?: WandDeckState;
  /**
   * 有限次数法术卡的剩余次数（只记录「有 maxUses 的卡」）。
   * 缺省 = 全部按定义满次数；Always Cast 卡不记也不扣（原版：作为 Always Cast 时无限）。
   */
  uses?: WandUsesEntry[];
}

/** 执行预算：一次施法（含全部嵌套上下文）的上限，防止构筑配置出无界计算 */
export interface CastBudget {
  /** 一次施法最多读取多少个法术（空槽不计入） */
  maxSpellReads: number;
  /** 嵌套层级上限（含外层：外层为 0，因此载荷最深到 maxNestingDepth - 1） */
  maxNestingDepth: number;
  /** 一次施法最多规划多少个投射物（含载荷） */
  maxProjectiles: number;
  /** 一次施法里最多允许几级连锁触发 */
  maxTriggerChains: number;
}

/** 预算触顶原因；null 表示没有触顶 */
export type CastBudgetExhausted = null | "reads" | "projectiles" | "depth" | "chains";

export interface CastBudgetReport {
  /** 实际读取的法术数量 */
  reads: number;
  /** 实际规划的投射物数量 */
  projectiles: number;
  /** 达到过的最深嵌套层级（外层为 0） */
  maxDepth: number;
  exhausted: CastBudgetExhausted;
}

/**
 * 触发弹的载荷：施法阶段展开好的纯数据。
 * 战斗运行时命中时按这份数据生成投射物，不重跑解释器。
 */
export interface PlannedTriggerPayload {
  /** 触发时机的原始声明（on-hit / on-timer / on-death） */
  hook: TriggerHook;
  /**
   * 实际生效的触发条件，运行时按「先到者生效」处理：
   * - on-hit  → [{ kind: "hit" }]
   * - on-timer → [{ kind: "hit" }, { kind: "timer", atSeconds }]（命中会提前释放）
   * - on-death → [{ kind: "expire", atSeconds }]
   * 之所以给数组而不是单个枚举：定时触发天然有两个「谁先到」的条件，写死成枚举会让运行时
   * 没法区分「命中就放」和「只等时间到」。
   */
  conditions: TriggerCondition[];
  projectiles: PlannedProjectile[];
  /** 这段载荷自身的法力开销（发射时已一次性结算，这里仅用于展示与校验） */
  manaCost: number;
  /** 载荷所在层级（1 = 触发弹的直接子级） */
  depth: number;
  /** 触发链长度，运行时限流用 */
  chain: number;
}

/**
 * 爆炸规则。
 * 原版火球在 projectile XML 里用 `on_collision_die` + `explosion_radius` 声明爆炸，
 * 但爆炸伤害由引擎结算，Lua 里查不到。所以这里的数值分两类来源：
 * radius 是 Spellweft 按竞技场尺度标定的，damage/falloff 也是标定值（见 NOITA_REFERENCE.md）。
 */
export interface ExplosionSpec {
  /** 爆炸半径（Spellweft 世界单位） */
  radius: number;
  /** 中心伤害 */
  damage: number;
  /** 边缘伤害占中心伤害的比例（0–1，线性衰减） */
  falloff: number;
}

/** 施法计划中的单个投射物：只描述「应该发生什么」，不含位置与朝向 */
export interface PlannedProjectile {
  weave?: ProjectileWeave;
  spellId: string;
  element: ElementId;
  damage: number;
  speed: number;
  radius: number;
  lifetime: number;
  /** 生效的修正器 id 列表（顺序即生效顺序），供调试面板与表现层使用 */
  appliedModifiers: string[];
  /** 是否具有追踪能力 */
  homing: boolean;
  /** 命中后要释放的载荷；没有就是普通投射物 */
  onHit?: PlannedTriggerPayload;
  /** 命中/存活结束时是否产生爆炸；null 表示不爆炸 */
  explosion: ExplosionSpec | null;
}

/**
 * 逐项法力账单：每次施法都应该能说清「钱花在哪」。
 * 数据来源是执行轨迹里的真实扣费，UI 不允许自己推算。
 */
export interface ManaBillEntry {
  /** 牌组卡是槽位下标；Always Cast 卡没有槽位，用 -(序号+1) 表示（-1 是第 1 张） */
  slotIndex: number;
  spellId: string;
  /** 这张卡**实际**扣掉的法力：正数 = 消耗，负数 = 给法力（Always Cast 的正费用被免除时为 0） */
  manaCost: number;
  /** 0 = 外层法杖，1+ = 触发载荷层级 */
  depth: number;
  /** 这张卡是牌组抽出来的，还是 Always Cast 每次施法都读的（缺省视为 deck） */
  origin?: SpellOrigin;
  /**
   * 被免除的法力（只在 Always Cast 上出现）：原版对 Always Cast 的收费是「不超过 0」，
   * 所以正费用卡实际扣 0。这里把「本来要扣多少」记下来，UI 才能解释清楚为什么总价比法术面值低。
   */
  waivedMana?: number;
}

/**
 * 施法计划：解释器的唯一输出。
 * 位置、朝向、命中判定由战斗运行时决定，因此这里没有 origin，也不含任何渲染对象。
 */
export interface CastPlan {
  wandId: string;
  projectiles: PlannedProjectile[];
  /** 整棵计划树（含载荷）的法力总和，发射时一次性扣除 */
  manaCost: number;
  /** 逐项法力账单，逐条来自执行轨迹，sum(manaCost) 必须等于 manaCost */
  manaBill: ManaBillEntry[];
  /** 本次施法的施法间隔（含修正器附加） */
  castDelay: number;
  /** 本次施法的预算使用情况 */
  budget: CastBudgetReport;
  /** 本次施法是否读到了牌尾（施法后进入装填、游标归零） */
  endsCycle: boolean;
  /** 本次施法使用的抽取顺序（槽位下标）；非洗牌法杖就是槽位原顺序 */
  drawOrder: number[];
  /** 本次施法之后是否执行了装填洗牌（只有洗牌法杖且牌组抽空时为 true） */
  shuffleApplied: boolean;
  /** 本次施法实际读取的 Always Cast 法术 id（按读取顺序） */
  alwaysCastSpells: string[];
  /**
   * 本次施法因为「使用次数耗尽」被跳过的卡。
   * 原版行为：这类卡直接进弃牌堆、不占抽取额度，后面的牌继续抽（wiki Expert Guide: Draw）。
   */
  depletedSpells: { slotIndex: number; spellId: string }[];
}

/** 一张法术卡是被谁读到的：牌组抽取，还是 Always Cast 固定序列 */
export type SpellOrigin = "deck" | "always-cast";

export type TraceAction =
  | "read-modifier"
  | "wasted-modifier"
  | "spawn-projectile"
  | "read-trigger"
  | "trigger-payload"
  /** Always Cast 的触发弹不展开载荷（原版规则），记录一步便于排查 */
  | "trigger-disabled"
  /** 使用次数耗尽，被跳过并弃置 */
  | "depleted"
  | "multicast"
  | "skipped"
  | "unsupported"
  | "budget-exhausted"
  | "mana-blocked";

export interface TraceEntry {
  step: number;
  /** 嵌套层级：0 = 外层法杖读取，1 = 触发弹载荷，以此类推 */
  depth: number;
  /** 牌组卡是槽位下标；Always Cast 卡为 -(序号+1)；预算/法力等整体条目用当前读取位置 */
  slotIndex: number;
  spellId: string;
  action: TraceAction;
  detail?: string;
  /** 这张卡的来源；预算与法力条目没有具体某张卡，留空 */
  origin?: SpellOrigin;
}

/** 执行轨迹：把「法杖像程序一样执行」这件事变成可读、可测的数据 */
export interface CastTrace {
  entries: TraceEntry[];
  totalMana: number;
}
