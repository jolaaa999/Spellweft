import type { EnemyAiParams, EnemyAiState, EnemyArchetype, EnemyAttackKind, EnemyAttackShape, EnemyAttackSpec } from "./ai/types";
import type { TerrainService } from "./terrain";
import type {
  ElementId,
  ExplosionSpec,
  PlannedTriggerPayload,
  ProjectileWeave,
  SpellMedium,
  SpellCatalog,
  WandBuild,
  WandDefinition,
  WandRuntimeState,
} from "@spellweft/spell-core";
import type { Vec3 } from "./math";

/** 敌人行为原型：近战贴身 / 远程拉开距离射击 */
export type EnemyBehavior = "melee" | "ranged";

export interface EnemyProjectileSpec {
  damage: number;
  speed: number;
  radius: number;
  lifetime: number;
}

export interface EnemyDefinition {
  id: string;
  name: string;
  maxHp: number;
  speed: number;
  radius: number;
  attackDamage: number;
  /** 进入这个距离就会发起攻击（远程怪同时也是开火距离） */
  attackRange: number;
  attackCooldown: number;
  color: string;
  /** 缺省为 melee，老数据不需要改 */
  behavior?: EnemyBehavior;
  /** 出手前的预警时间（秒）：给玩家反应窗口，避免无法理解的瞬间掉血 */
  windup?: number;
  /** 远程怪希望保持的交战距离 */
  preferredRange?: number;
  /** behavior 为 ranged 时的投射物参数 */
  projectile?: EnemyProjectileSpec;
  /** 击杀获得的经验 */
  xp?: number;

  // ---- Enemy AI 0.1 追加（全部可选：旧数据不需要改） ----

  /**
   * 行为原型。省略时按 behavior 推导成旧原型（melee / ranged），
   * 保证 P0 的敌人定义、单测与节奏分析完全不受影响。
   */
  archetype?: EnemyArchetype;
  /** 攻击表：同种敌人换数值即可，不需要复制状态机 */
  attacks?: EnemyAttackSpec[];
  /** 行为参数覆盖（只写想改的项） */
  ai?: Partial<EnemyAiParams>;
  /** Boss 标记：决定是否广播阶段/击败事件、渲染是否走 Boss 专用形象 */
  isBoss?: boolean;
}

import type { EnemyStatus } from "./statusEffects";

export interface EnemyState {
  /** 当前蓄力或突进锁定的暴击标记。 */
  critical?: boolean;
  id: number;
  definitionId: string;
  position: Vec3;
  velocity: Vec3;
  hp: number;
  maxHp: number;
  radius: number;
  speed: number;
  attackDamage: number;
  attackRange: number;
  attackCooldown: number;
  /** 距离下次可以发起攻击的剩余时间 */
  attackTimer: number;
  /** 大于 0 表示正在蓄力，蓄力结束时才真正造成伤害/开火 */
  windupTimer: number;
  windupDuration: number;
  behavior: EnemyBehavior;
  preferredRange: number;
  projectile: EnemyProjectileSpec | null;
  color: string;
  /** 显示名（Boss 阶段/击败事件、HUD Boss 血条都直接读它） */
  name: string;
  xp: number;
  alive: boolean;

  // ---- Enemy AI 0.1 ----
  /** 行为原型（决定走位与技能节奏） */
  archetype: EnemyArchetype;
  /** 解析后的攻击表（与 ai.cooldowns 一一对应） */
  attacks: EnemyAttackSpec[];
  /** 状态机内部状态 */
  ai: EnemyAiState;
  /** 解析后的行为参数（创建时定好，运行期只读；避免每 Tick 合并对象） */
  params: EnemyAiParams;
  /** Boss 实体（渲染层与事件层都靠它区分） */
  isBoss: boolean;
  /** 受击击退速度（世界单位/秒）与剩余时间 */
  knockbackX: number;
  knockbackZ: number;
  knockbackLeft: number;
  /**
   * 元素状态（燃烧/潮湿/反应冷却）。
   * 可选字段是刻意的：0.1 及更早的存档里没有它，恢复时按「无状态」处理，
   * 不需要 schemaVersion 升级，也不会把老档判成坏档。
   */
  status?: EnemyStatus;
}

export interface PlayerState {
  position: Vec3;
  velocity: Vec3;
  hp: number;
  maxHp: number;
  radius: number;
  /** 朝向角（绕 Y 轴，弧度），渲染层用来转角色模型 */
  yaw: number;
  dashTimer: number;
  dashCooldown: number;
  /** 受击后的短暂无敌，避免被多只怪同帧叠死 */
  invulnerableTimer: number;
  alive: boolean;
}

export type ProjectileOwner = "player" | "enemy";

export interface ProjectileState {
  /** 敌方射击继承发射时的预警属性。 */
  critical?: boolean;
  id: number;
  spellId: string;
  element: ElementId;
  owner: ProjectileOwner;
  position: Vec3;
  velocity: Vec3;
  damage: number;
  radius: number;
  lifetime: number;
  age: number;
  alive: boolean;
  /** 法杖计划的副本。运行时仅递减剩余的弹跳和穿透次数，不写回牌库。 */
  weave?: ProjectileWeave;
  /** 每枚贯穿弹在一段飞行中不会对同一目标重复结算。 */
  struckEnemyIds?: number[];
  /** 留置后速度为零，保留停驻前的水平朝向给无目标载荷。 */
  restingYaw?: number;
  /** 是否具有追踪能力（由追踪修正器写入计划） */
  homing: boolean;
  /** 命中后要释放的载荷：施法阶段展开好的纯数据，运行时不重跑解释器 */
  payload: PlannedTriggerPayload | null;
  /** 是否已经触发过：默认每个触发弹只激活一次 */
  triggered: boolean;
  /** 触发链长度（0 = 不是触发弹） */
  chain: number;
  /** 命中/存活结束时产生的爆炸（施法阶段已定好，运行时不重算规则） */
  explosion: ExplosionSpec | null;
}

export type SurfaceProduct = "current" | "rime" | "steam" | "blaze" | "fume" | "crystal";
export type SurfaceKind = SpellMedium | SurfaceProduct;

/** 地面的一份有穷物质。x/z 为整数小格编号，时间全部相对于战斗时钟。 */
export interface SurfaceCell {
  x: number;
  z: number;
  kind: SurfaceKind;
  volume: number;
  power: number;
  bornAt: number;
  expiresAt: number;
  id: number;
  spellId: string;
}

export interface SurfaceStrike {
  surface: SurfaceKind;
  element: ElementId;
  id: number;
  spellId: string;
}

/** 持续场与母弹共用来源编号，只有弹体终止时才会留下一个场。 */
export interface SpellField {
  id: number;
  spellId: string;
  kind: NonNullable<ProjectileWeave["field"]>;
  element: ElementId;
  position: Vec3;
  radius: number;
  damage: number;
  age: number;
  lifetime: number;
  nextPulse: number;
}

/** 待激活的触发载荷：命中时入队，本步末尾按顺序激活，避免命中回调里重入修改实体数组 */
export interface PendingTrigger {
  /** 来源投射物 id，用于事件去重与调试 */
  sourceProjectileId: number;
  payload: PlannedTriggerPayload;
  position: Vec3;
  /** 没有可瞄准目标时沿原方向继续飞行 */
  fallbackDirection: Vec3;
}

/** 经验球：拾取后进入玩家经验池 */
export interface XpOrbState {
  /** 旧档首次更新从静止启动。拾光者只牵引，不跳过拾取。 */
  vx?: number;
  vz?: number;
  magnet?: boolean;
  id: number;
  position: Vec3;
  value: number;
  age: number;
  alive: boolean;
}

export type RunPhase = "playing" | "paused" | "levelup" | "victory" | "gameover";

export interface RunStats {
  kills: number;
  level: number;
  survivedSeconds: number;
  /** 结算时的法杖法术序列，供结算界面回看 */
  finalWand: (string | null)[];
  /** 本局是否击杀了 Boss（Boss 结算事件的数据落点） */
  bossDefeated: boolean;
  /** 被击杀的 Boss 名称；没有 Boss 时为 null */
  bossName: string | null;
}

/** 升级奖励的效果描述：全部是声明式数据，具体应用逻辑在 run.ts 中统一实现 */
export type UpgradeEffect =
  | { kind: "run-trait" }
  | { kind: "grant-spell"; spellId: string }
  | { kind: "wand-capacity"; amount: number }
  | { kind: "wand-mana"; amount: number }
  | { kind: "wand-mana-regen"; amount: number }
  | { kind: "wand-cast-delay"; amount: number };

export interface UpgradeDefinition {
  id: string;
  name: string;
  description: string;
  effect: UpgradeEffect;
  /** 抽取权重 */
  weight: number;
  /** 是否允许重复出现（法杖强化可以，具体法术不行） */
  repeatable: boolean;
}

export interface RunSetup {
  /** 单局时长（秒），默认 300 */
  durationSeconds?: number;
  /** 随机种子，保证同种子可复现 */
  seed?: number;
  /** 是否启用经验/升级（单测默认关闭，实际游戏开启） */
  progressionEnabled?: boolean;
}

export interface RunState {
  phase: RunPhase;
  durationSeconds: number;
  seed: number;
  progressionEnabled: boolean;
  /** 局内已进行时间（受暂停/升级暂停影响的模拟时间） */
  elapsed: number;
  /**
   * 固定步长的整数 Tick：每执行一次 stepCombat +1。
   *
   * 为什么不用 elapsed 换算：elapsed 是浮点累加，长时间累积会有微小漂移，
   * 而存档的一致性窗口必须以「整数且单调递增」为坐标（Save Core 的 SimulationGate 也这么要求）。
   * 这个字段是存档的唯一 Tick 权威，不由帧数或墙钟推导。
   */
  tick: number;
  kills: number;
  level: number;
  xp: number;
  xpToNext: number;
  /** 待处理的升级次数（一次可能连升多级） */
  pendingLevelUps: number;
  /** 当前展示的三选一，phase 为 levelup 时非空 */
  offer: UpgradeDefinition[] | null;
  /** 已获得但尚未装入法杖的法术 */
  inventory: string[];
  takenUpgrades: string[];
  /** 可复现随机数状态 */
  rng: number;
  spawnTimer: number;
  /** 本局是否已经击败 Boss（结算事件的数据落点） */
  bossDefeated: boolean;
  /** 被击败的 Boss 名称；没打过 Boss 时为 null */
  bossName: string | null;
  stats: RunStats | null;
}

/** 战斗事件：渲染层用它触发音效、特效和 UI，逻辑层不关心表现 */
export type CombatEvent =
| {
    type: "surface-reaction";
    kind: SurfaceProduct;
    position: Vec3;
    projectileId: number;
  }
  | {
    type: "element-reaction";
    kind: "steam-burst" | "conductive-chain" | "thermal-shock";
    /** 反应中心，特效按它定位 */
    position: Vec3;
    /** 影响半径（单体反应为 0） */
    radius: number;
    /** 造成反应的元素（发起方，不是目标身上的状态） */
    element: string;
    /** 本次反应的总伤害，用于特效强度与调试读数 */
    damage: number;
    /** 被打到的敌人 id（含连锁目标） */
    enemyIds: number[];
  }
  | {
      type: "cast";
      /** 施法时实际读过的槽位，负数为常驻位。技能事件不占杖位。 */
      drawnSlots?: number[];
      projectileCount: number;
      manaCost: number;
      position: Vec3;
      /**
       * 本次施法首个投射物的元素（没有投射物时为 null）。
       * 纯表现字段：音效/A-VFX 靠它区分火/冰/雷/奥术的施放音色，不参与任何规则判定。
       */
      element: ElementId | null;
      /** 这次施法由哪种模式、哪种瞄准来源触发（两种模式费用必须一致，靠它对比） */
      mode: ControlMode;
      aimSource: AimSource;
      targetId: number | null;
    }
  | {
      type: "projectile-hit";
      critical?: boolean;
      /** 暴击时保留受击中心，命中点仍给弹迹使用。 */
      targetPosition?: Vec3;
      projectileId: number;
      enemyId: number;
      damage: number;
      position: Vec3;
      element: ElementId;
      /** 造成这次伤害的法术 id（爆炸继承母弹的法术 id） */
      spellId: string;
      source: "direct" | "explosion" | "chain" | "field" | "surface";
      /** 连锁上一跳的中心。 */
      from?: Vec3;
    }
  | {
      type: "weave-beam";
      from: Vec3;
      position: Vec3;
      element: ElementId;
      projectileId: number;
    }
  | {
      type: "explosion";
      projectileId: number;
      position: Vec3;
      radius: number;
      affected: number;
      /** 继承母弹元素：爆炸音不能所有法术共用一个（纯表现字段） */
      element: ElementId;
    }
  | {
      type: "terrain-hit";
      projectileId: number;
      position: Vec3;
      normalX: number;
      normalZ: number;
      owner: ProjectileOwner;
      /** 弹丸是被「未知区域」挡下的：说明地形还没加载，不要当成墙去打 */
      blockedByUnloaded: boolean;
    }
  | {
      type: "terrain-explosion";
      projectileId: number;
      position: Vec3;
      radius: number;
      /** 继承母弹元素（纯表现字段） */
      element: ElementId;
      /** 被摧毁的地形单元数（与敌人受伤是两件独立的事） */
      cellsRemoved: number;
      /** 爆炸覆盖到未加载区块，加载后需要补算 */
      incomplete: boolean;
    }
  | { type: "trigger-activated"; projectileId: number; position: Vec3; projectileCount: number }
  | { type: "enemy-died"; enemyId: number; position: Vec3; xp: number; definitionId: string }
  | {
      type: "enemy-telegraph";
      critical?: boolean;
      enemyId: number;
      /** 预警中心：圆/环是落点，直线/扇形是敌人位置 */
      position: Vec3;
      kind: EnemyBehavior;
      radius: number;
      duration: number;
      /** 攻击类型与预警形状（AI 0.1 追加，表现层据此画扇形/直线/环） */
      attack?: EnemyAttackKind;
      shape?: EnemyAttackShape;
      /** 预警方向（扇形/直线用；圆/环为 0） */
      aimX?: number;
      aimZ?: number;
      /** 敌人自身位置（范围预警的落点和它常常不在一处） */
      originX?: number;
      originZ?: number;
      /** 扇形弹幕的发数与张角（表现层画扇面用） */
      count?: number;
      spread?: number;
    }
  | { type: "enemy-fired"; enemyId: number; position: Vec3; critical?: boolean }
  | { type: "enemy-attack-missed"; enemyId: number; position: Vec3 }
  /** 冲刺开始的瞬间（纯表现事件：让音效/残影能对上真实的冲刺动作） */
  | { type: "player-dash"; position: Vec3 }
  | {
      /** 范围攻击真正落地（预警结束、伤害结算完毕） */
      type: "enemy-aoe";
      /** 判定当步的角色坐标，渲染批次随后移动不会改变擦边反馈。 */
      listenerAt?: Vec3;
      critical?: boolean;
      enemyId: number;
      position: Vec3;
      radius: number;
      damage: number;
      /** 是否命中了玩家 */
      hit: boolean;
    }
  | {
      /** Boss 进场：表现层用来播横幅/音效，也让玩家知道「这一只不一样」 */
      type: "boss-spawned";
      enemyId: number;
      name: string;
      position: Vec3;
      phase: number;
    }
  | {
      /** Boss 阶段切换：表现层用来播换形态提示 */
      type: "boss-phase";
      enemyId: number;
      phase: number;
      name: string;
      position: Vec3;
    }
  | {
      /** Boss 结算事件：击败瞬间的权威记录（结算界面/成就/掉落都以它为准） */
      type: "boss-defeated";
      enemyId: number;
      name: string;
      position: Vec3;
      /** 被击败时所处的阶段 */
      phase: number;
      /** 击败时的局内时间（秒） */
      elapsed: number;
      kills: number;
      level: number;
    }
  | { type: "player-hit"; sourceId: number; damage: number; critical?: boolean; position?: Vec3; sourceKind: "melee" | "projectile" | "area" }
  | { type: "xp-picked"; amount: number; position: Vec3 }
  | { type: "level-up"; level: number }
  | { type: "upgrade-applied"; upgradeId: string }
  | { type: "player-died" }
  | { type: "victory"; elapsed: number; kills: number; level: number };

/** 控制模式：自动锁敌 / 手动瞄准 */
export type ControlMode = "auto" | "manual";

/** 瞄准来源：HUD 显示与调试归因都用它 */
export type AimSource = "none" | "auto" | "manual";

/**
 * 一次施法意图：控制层（鼠标、键盘、策略）的唯一产物。
 *
 * Combat Runtime 只消费它——不认识鼠标、键盘和摄像机。
 * 这样「手动瞄准」和「自动锁敌」走的是同一条施法管线，规则不可能分叉。
 */
export interface CastIntent {
  /** 是否希望开火（由 FirePolicy 算好，运行时不再二次判断） */
  wantsToFire: boolean;
  /** 指定施法方向（世界空间，已归一化）；null = 交给自动锁敌 */
  aimDirection: Vec3 | null;
  /** 期望目标 id：自动模式给出，用于归因与调试；手动模式为 null */
  targetId: number | null;
  aimSource: AimSource;
  mode: ControlMode;
}

/** 玩家输入：moveX / moveZ 已经是世界空间方向，由应用层根据相机换算 */
export interface InputCommand {
  moveX: number;
  moveZ: number;
  dash: boolean;
  /**
   * 施法意图。不传则退回「有目标就自动开火」的旧行为，
   * 这样既有测试、脚本与节奏分析不需要关心控制层。
   */
  cast?: CastIntent;
}

/** 玩家当前装备的法杖上下文 */
export interface WeaponContext {
  catalog: SpellCatalog;
  wand: WandDefinition;
  build: WandBuild;
  state: WandRuntimeState;
}
/**
 * 局内持有一把法杖所需的全部状态（Wand & Spell 0.3）。
 *
 * 为什么要把 wand / build / state 三件套打包：三者必须**同生共死**。
 * 只要把它们绑在同一个实例里，「切法杖不重置冷却、不复制法术、法力不凭空回满」
 * 就是结构性保证，而不是靠调用方记得手工同步。
 */
export interface WandInstance {
  /** 稳定实例 id：掉落生成时确定，存档、拾取锁、UI 比较都用它 */
  id: string;
  wand: WandDefinition;
  build: WandBuild;
  /** 每把法杖独立的抽牌游标、法力、冷却与槽位 */
  state: WandRuntimeState;
}


/** 敌人刷新阶段：随局内时间推进而升级压力 */
export interface SpawnStage {
  /** 从第几秒开始生效 */
  from: number;
  /** 场上目标敌人数 */
  target: number;
  /** 补充间隔（秒） */
  interval: number;
  /** 远程怪占比 0..1 */
  rangedRatio: number;
  /** 单次补充最多生成几只 */
  batch: number;
}

export interface SpawnConfig {
  melee: EnemyDefinition;
  ranged: EnemyDefinition;
  stages: SpawnStage[];
  /** 生成点与玩家之间的最小距离 */
  minDistance: number;
  /**
   * 生成点与玩家之间的最大距离（可选）。
   * 省略时退化成「在整个场地里均匀采样」的旧行为；
   * 世界被放大到几百单位后必须给定上界，否则刷怪会散落到视野之外。
   */
  maxDistance?: number;
  /** 场上敌人硬上限 */
  maxAlive: number;
  /**
   * 刷怪名册：给了它之后按权重抽敌人，忽略 melee / ranged / rangedRatio。
   * 没给时退回旧行为（按远处/近战二元抽），保证旧配置与单测不受影响。
   */
  roster?: { definition: EnemyDefinition; weight: number }[];
  /**
   * Boss 刷新：到点生成一只，全局限一次。
   * 省略表示这一局没有 Boss（单测/沙盒默认没有）。
   */
  boss?: {
    definition: EnemyDefinition;
    /** 局内经过多少秒后生成 */
    atSeconds: number;
    /** 生成时与玩家的最小距离 */
    minDistance: number;
  };
}

/** Boss 运行时状态：只有 spawn.boss 配置或调试生成才会被点亮 */
export interface BossRuntime {
  spawned: boolean;
  defeated: boolean;
  /** 当前存活 Boss 的实体 id；未生成时为 null */
  enemyId: number | null;
  /** 当前阶段（未生成时 1） */
  phase: number;
}

/**
 * 局外永久成长对本局玩家的修正。
 *
 * 为什么放在 CombatState 而不是每次读档再算一遍：
 * 它必须跟着这一局的快照走 —— 中途读档不能重算（否则换装备/改天赋会让
 * 同一局的数值凭空变化），而下一局才按最新永久进度重新生成。
 * 数值由 progression-core 算好再传进来，combat-core 不认识天赋树。
 * 全部可选：缺省 = 无修正，旧存档与手工构造的状态行为不变。
 */
export interface PlayerModifiers {
  /** 玩家造成伤害的倍率（天赋 damageMultiplier 累积） */
  damageMultiplier?: number;
  /** 玩家受到伤害的倍率（<1 即减伤） */
  damageTakenMultiplier?: number;
  /** 移动速度倍率 */
  moveSpeedMultiplier?: number;
  /** 拾取半径的绝对值增量（世界单位） */
  pickupRadiusBonus?: number;
}

export interface CombatState {
  /** 只有启用了暴击的对局才带有统计。旧冒险保留原语义。 */
  critical?: import("./critical").CriticalStats;
  /** 统一模拟时间（秒） */
  time: number;
  /** 局外永久成长带来的玩家修正；缺省视为全部无修正 */
  playerMods?: PlayerModifiers;
  /**
   * 固定步长计数。
   * 行为层只用它表示「现在几点」，不用 performance.now() 之类的真实时间，
   * 所以暂停/快进/回放都不会让 AI 的节奏漂移。
   */
  tick: number;
  /** Boss 运行时状态 */
  boss: BossRuntime;
  player: PlayerState;
  enemies: EnemyState[];
  projectiles: ProjectileState[];
  fields: SpellField[];
  surfaces: Map<string, SurfaceCell>;
  /** 组装或恢复时从零开始，每次固定步清零。 */
  surfaceDepositsThisStep: number;
  surfaceEventsThisStep: number;
  pickups: XpOrbState[];
  weapon: WeaponContext;
  /**
   * 背包里的其它法杖（不含当前装备的那把——装备中的永远在 weapon 里）。
   * 可选字段：0.2 及更早的存档没有它，恢复后按「只有一把法杖」处理。
   */
  wandStash?: WandInstance[];
  /** 本步产生的事件，由渲染层消费后清空 */
  events: CombatEvent[];
  run: RunState;
  /** 升级奖励池（由内容层注入） */
  upgradePool: UpgradeDefinition[];
  /** 刷怪配置，null 表示不自动刷怪（单测/沙盒） */
  spawn: SpawnConfig | null;
  /** 本步待激活的触发载荷（先进先出，保证同帧顺序稳定） */
  pendingTriggers: PendingTrigger[];
  /**
   * 角色 E / Q 主动技能的运行时冷却。
   *
   * 放这里是刻意的：技能冷却属于「本局战斗状态」，必须跟着同样的模拟时间推进，
   * 暂停时不走、读档时能一起恢复；放在整合层会让暂停/恢复语义分裂成两套。
   * readyAt 用 CombatState.time（秒）表示，不用帧数，避免受渲染帧率影响。
   * 可选字段：旧存档没有这一节时按「全部就绪」处理。
   */
  skills?: Record<"E" | "Q", { readyAt: number }>;

  /** 本步已结算的爆炸次数：爆炸是范围伤害，必须给它单独的上限 */
  explosionsThisStep: number;
  /** 本步已结算的元素反应次数（每步清零，用来给反应做预算上限） */
  reactionsThisStep: number;
  /** 单步爆炸上限（默认取 combat.ts 的 MAX_EXPLOSIONS_PER_STEP，测试与沙盒可下调） */
  maxExplosionsPerStep: number;
  /** 因为超预算被丢弃的爆炸总数（诊断用，不参与规则） */
  explosionsDropped: number;
  nextProjectileId: number;
  nextEnemyId: number;
  nextOrbId: number;
  arenaHalfSize: number;
  /**
   * 地形服务；null 表示「这一局没有地形」（单测、沙盒、旧行为）。
   * 战斗核心只通过这个接口问地形问题，不 import 任何具体实现。
   */
  terrain: TerrainService | null;
}
