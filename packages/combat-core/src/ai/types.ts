import type { RngCarrier } from "../random";
import type { TerrainService } from "../terrain";
import type { EnemyProjectileSpec } from "../types";
import type { Vec3 } from "../math";

/**
 * 敌人行为决策层（Enemy AI 0.1）。
 *
 * 设计边界（任务书 §3）：
 * - 这一层只产出「意图」：往哪走、朝哪看、想用哪个技能、当前处于什么状态。
 * - 碰撞、伤害、生命、投射物、技能实际执行、权威事件仍然全部由 Combat Core 结算。
 * - 不读 Math.random、不读 performance.now()、不读浏览器帧率：
 *   随机性只来自传入的 RngCarrier（局内种子），时间只来自固定步长 dt。
 *
 * 为什么不用 Yuka 的 StateMachine / SteeringBehavior 直接跑：
 * Yuka 的 Vehicle + EntityManager 自带位移积分与 Math.random（WanderBehavior），
 * 那会和 Combat Core 的固定 Tick、地形解算、确定性回放形成两套权威。
 * 详见 docs/enemy-ai-0.1/ADR_ENEMY_AI_0.1.md（借用概念、原生实现）。
 */

/** 行为状态机（任务书 §5）。不是每种敌人都用全部状态。 */
export type EnemyBehaviorState =
  | "idle"
  | "patrol"
  | "chase"
  | "reposition"
  | "windup"
  | "attack"
  | "recovery"
  | "hurt"
  | "dead";

/**
 * 攻击类型：每一种都对应 Combat Core 里**既有**的结算路径，
 * 不新增第二套伤害结算。
 * - melee：贴身近战（沿用 applyPlayerDamage）
 * - shoot：远程投射物（沿用 enemy 投射物 + updateProjectiles 命中判定）
 * - rush：短距突进，接触时结算近战伤害
 * - bolt：魔法弹（与 shoot 同一条投射物路径，只在数据上区分表现/参数）
 * - aoe：延迟后落地的范围攻击
 * - barrage：扇形弹幕（多发 shoot）
 * - charge：Boss 冲锋（rush 的长距离版本）
 */
export type EnemyAttackKind = "melee" | "shoot" | "rush" | "bolt" | "aoe" | "barrage" | "charge";

/** 预警形状：表现层据此画圆/直线/扇形/环；规则层只用它做可读性提示 */
export type EnemyAttackShape = "circle" | "line" | "fan" | "ring";

/**
 * 一次攻击的数据定义。
 *
 * 刻意做成纯数据：同种敌人换参数即可，不需要复制状态机代码；
 * game-data 只需要填这张表，不用碰 combat-core。
 */
export interface EnemyAttackSpec {
  /** 同一定义内唯一；用于冷却数组索引与调试/事件归因 */
  id: string;
  kind: EnemyAttackKind;
  damage: number;
  /** 前摇（秒）：玩家反应窗口，必须 > 0，否则预警读不出来 */
  windup: number;
  /** 出手后的冷却（秒） */
  cooldown: number;
  /** 有效距离带（水平距离，世界单位） */
  minRange: number;
  maxRange: number;
  shape: EnemyAttackShape;
  /** 预警尺寸（世界单位）：圆=半径，直线=长度，扇形=半径，环=外半径 */
  telegraphRadius: number;
  /** 实际命中判定半径（近战/范围），或弹丸半径（远程） */
  radius: number;
  projectile?: EnemyProjectileSpec;
  /** 弹幕发数（barrage 用；shoot/bolt 视作 1） */
  count?: number;
  /** 弹幕扇角（弧度） */
  spread?: number;
  /** 突进/冲锋速度与持续时间 */
  dashSpeed?: number;
  dashDuration?: number;
  /** 出手后的硬直；缺省按 0.18 秒 */
  recovery?: number;
  /**
   * 近战落空的判定距离（水平）。
   *
   * P0 的旧近战用 `attackRange * 1.25` 判「玩家有没有在前摇里跑开」，
   * 而新攻击用 `radius + playerRadius + 0.12`；两者差 10% 以上，
   * 所以旧原型必须显式带上旧口径，否则「玩家躲开了却还是被打到」。
   */
  whiffRange?: number;
  /** Boss 阶段门槛：只有 phase >= 该值才可用 */
  minPhase?: number;
  /**
   * 连招后缀：这次攻击出手后，如果阶段满足 followUpMinPhase，
   * 突进/后摇结束时立刻接上一发（Phase 2 的技能组合就靠它）。
   */
  followUpId?: string;
  followUpMinPhase?: number;
}

/**
 * 每种敌人的行为参数。
 * 全部是数字与布尔，方便 game-data 覆盖，也方便单测直接构造极端参数。
 */
export interface EnemyAiParams {
  /** 原型决定「怎么打」：slime 突进 / archer 走位 / mage 中距技能 / guardian 多技能 Boss */
  archetype: EnemyArchetype;
  /** 发现玩家的距离；进入后不会再丢失仇恨（避免反复进出警戒圈） */
  aggroRange: number;
  /** 仇恨状态下的追丢距离：超过就回巡游（避免玩家跑远后敌人永远贴脸追） */
  leashRange: number;
  /** 没有仇恨时是否巡游 */
  patrol: boolean;
  patrolRadius: number;
  /** 希望保持的交战距离 */
  preferredRange: number;
  /** 低于这个距离就后撤（远程/法师） */
  retreatRange: number;
  /** 侧向移动权重（0 = 直线冲脸，1 = 大量绕圈） */
  strafe: number;
  /** 视线/寻路重算间隔（秒）：避免每 Tick 都打地形射线 */
  thinkInterval: number;
  /** 受击硬直（秒）：给玩家「打中了」的反馈，也让连击不至于完全粘死 */
  hurtStagger: number;
  /** 击退抵抗 0..1：1 = 完全不被击退 */
  knockbackResist: number;
  /** 生命比例低于该值时进入狂暴节奏（1 = 不启用） */
  enrageAt: number;
  /** 狂暴后冷却倍率 */
  enrageCooldownScale: number;
  /** 与同伴保持的距离，避免一队敌人完全重叠 */
  separation: number;
}

/**
 * 敌人原型：决定控制器的分支。
 *
 * melee / ranged 是 P0 的旧原型，行为与旧实现完全一致（追击/保持距离 + 蓄力出手），
 * 保留它们是为了让已有敌人定义、单测与节奏分析不受 AI 重构影响。
 */
export type EnemyArchetype = "melee" | "ranged" | "slime" | "archer" | "mage" | "guardian";

/**
 * 每只敌人的行为决策状态。
 *
 * 为什么挂在 EnemyState 上而不是外部 Map：
 * 敌人的行为必须跟着实体一起被创建/销毁/过滤/重开重置，
 * 分成两份状态就一定会出现「实体没了状态还在」的幽灵行为。
 */
export interface EnemyAiState {
  behavior: EnemyBehaviorState;
  /** 当前状态已持续的时间（秒） */
  stateTime: number;
  /** 是否已经发现玩家 */
  aggro: boolean;
  /** 正在前摇/出手的攻击类型（表现层与调试用） */
  attackKind: EnemyAttackKind | null;
  /** 正在前摇/出手的攻击 id */
  attackSpecId: string | null;
  /** 每个攻击的独立冷却，索引与 attacks 数组一致 */
  cooldowns: number[];
  /** 出手后硬直剩余 */
  recoveryLeft: number;
  /** 受击硬直剩余 */
  hurtLeft: number;
  /** 锁定的方向（突进/冲锋/弹幕用；前摇开始时确定，之后不再跟随玩家） */
  aimX: number;
  aimZ: number;
  /** 锁定的落点（范围攻击用；前摇开始时确定，玩家可以走出去躲开） */
  targetX: number;
  targetZ: number;
  /** 突进剩余时间 */
  lungeLeft: number;
  /** 突进速度（前摇结束时定好，中途不改） */
  lungeSpeed: number;
  /** 本次突进是否已经撞到过玩家：一次突进只结算一次接触伤害 */
  lungeHit: boolean;
  /** 本次突进是否已经收尾（命中或落空只播一次），避免每步重复发事件 */
  lungeResolved: boolean;
  /**
   * 这段突进是哪一招启动的（rush/charge）。
   *
   * 不能读 attackKind：二阶段的冲锋结束当帧就会 beginWindup(连招)，
   * attackKind 立刻变成下一次攻击，扑空事件会被吞掉（ISSUE-20261101-022）。
   */
  lungeKind: EnemyAttackKind | null;
  /** 导航记忆：上一次绕行的方向，避免贴墙时左右抖动 */
  navX: number;
  navZ: number;
  navLeft: number;
  navSign: number;
  /** 巡游目标点 */
  wanderX: number;
  wanderZ: number;
  /** 视线缓存剩余时间 */
  thinkLeft: number;
  lineOfSight: boolean;
  /** Boss 阶段（1 或 2；非 Boss 恒为 1） */
  phase: number;
  /** 连招计数：让「弹幕 vs 范围」交替出现，而不是每次抽到同一招 */
  comboStep: number;
  /** 待接的连招攻击 id（Phase 2） */
  pendingFollowUp: string | null;
}

/** 每步交给决策层的世界快照（只读） */
export interface EnemyContext {
  /** 固定 Tick 计数（从开局累计，暂停时不增长） */
  tick: number;
  dt: number;
  player: {
    position: Vec3;
    velocity: Vec3;
    hp: number;
    maxHp: number;
    radius: number;
    alive: boolean;
  };
  /** 与玩家的水平距离 */
  distance: number;
  /** 指向玩家的单位向量（水平） */
  toPlayerX: number;
  toPlayerZ: number;
  /** 是否有直线视线（地形射线，缓存 thinkInterval） */
  lineOfSight: boolean;
  /** 周围同伴的排斥方向（已归一化，长度 0..1） */
  separationX: number;
  separationZ: number;
  /** 地形；null = 这一局没有地形（单测/沙盒） */
  terrain: TerrainService | null;
  /** 确定性随机源：传 state.run，禁止另起随机 */
  rng: RngCarrier;
}

/** 决策层本步的产物：Combat Core 只消费它，不再自己判断行为 */
export interface EnemyDecision {
  /** 本步所在状态 */
  behavior: EnemyBehaviorState;
  /** 期望移动方向（长度 0 表示站定），未归一化由应用层再做 */
  moveX: number;
  moveZ: number;
  /** 速度倍率 0..1（起手/硬直时为 0） */
  speedScale: number;
  /** 朝向（世界空间方向，长度 0 表示保持） */
  faceX: number;
  faceZ: number;
  /** 本步要开始一次前摇（Combat Core 负责播预警 + 锁定意图） */
  startAttack: EnemyAttackSpec | null;
  /** 前摇结束、本步真正结算的攻击 */
  fireAttack: EnemyAttackSpec | null;
  /** 本步发生的 Boss 阶段切换（0 = 无，1/2 = 新阶段） */
  phaseChanged: number;
}
