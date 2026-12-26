import type { EnemyAiParams, EnemyAiState, EnemyArchetype, EnemyAttackSpec } from "./types";
import type { EnemyDefinition } from "../types";

/**
 * 行为参数与攻击表的数据化入口。
 *
 * 原则：**敌人定义只描述数值，不描述流程**。
 * 流程在 controller.ts，新增一种敌人 = 填一张表，而不是复制一份状态机。
 */

/** 各原型的默认参数；定义里只覆盖想改的那几项 */
const ARCHETYPE_DEFAULTS: Record<EnemyArchetype, Omit<EnemyAiParams, "archetype">> = {
  /**
   * 旧近战：一直追、贴身才蓄力（= P0 行为）。
   *
   * P0 的 updateEnemies 没有任何仇恨/脱战判定——敌人从刷出来就朝玩家走。
   * 这里把两个距离设成 999，保证「重新实现决策层」不会给旧敌人偷偷加一个
   * 「站在 18 米外发呆」的新行为（刷怪环是 12~26，否则一半敌人永远不动）。
   */
  melee: {
    aggroRange: 999,
    leashRange: 999,
    patrol: false,
    patrolRadius: 0,
    preferredRange: 1.7,
    retreatRange: 0,
    strafe: 0,
    thinkInterval: 0.15,
    // 旧原型刻意不吃击退/硬直：P0 的敌人行为与单测结果必须逐字节保持一致，
    // 击退与受击硬直只对 AI 0.1 的新敌人定义生效（见 game-data/enemies.ts）。
    hurtStagger: 0,
    knockbackResist: 1,
    enrageAt: 1,
    enrageCooldownScale: 1,
    separation: 0.9,
  },
  /** 旧远程：太近后撤、太远靠近、进入射程站定出手（同样不带脱战，保持 P0） */
  ranged: {
    aggroRange: 999,
    leashRange: 999,
    patrol: false,
    patrolRadius: 0,
    preferredRange: 9,
    retreatRange: 6.3,
    strafe: 0,
    thinkInterval: 0.15,
    hurtStagger: 0,
    knockbackResist: 1,
    enrageAt: 1,
    enrageCooldownScale: 1,
    separation: 1.2,
  },
  /** 史莱姆：慢速巡游，发现玩家后贴近，蓄力后短距突进 */
  slime: {
    // 必须 ≥ 刷怪环最远处（26）：否则刷在远处的那只永远原地转圈，玩家看不到它
    aggroRange: 26,
    leashRange: 34,
    patrol: true,
    patrolRadius: 4.5,
    preferredRange: 1.6,
    retreatRange: 0,
    strafe: 0.18,
    thinkInterval: 0.15,
    hurtStagger: 0.24,
    knockbackResist: 0.05,
    enrageAt: 1,
    enrageCooldownScale: 1,
    separation: 1.0,
  },
  /** 骷髅弓手：远距离走位，过近后撤，没视线就换位 */
  archer: {
    aggroRange: 28,
    leashRange: 52,
    patrol: true,
    patrolRadius: 5,
    preferredRange: 11,
    retreatRange: 7.2,
    strafe: 0.75,
    thinkInterval: 0.12,
    hurtStagger: 0.2,
    knockbackResist: 0.45,
    enrageAt: 1,
    enrageCooldownScale: 1,
    separation: 1.5,
  },
  /** 奥术法师：保持中距，普攻 + 定期范围法术，残血加快节奏 */
  mage: {
    aggroRange: 28,
    leashRange: 54,
    patrol: true,
    patrolRadius: 4,
    preferredRange: 8.5,
    retreatRange: 5,
    strafe: 0.55,
    thinkInterval: 0.12,
    hurtStagger: 0.2,
    knockbackResist: 0.4,
    enrageAt: 0.5,
    enrageCooldownScale: 0.7,
    separation: 1.6,
  },
  /** 遗迹守卫：缓慢压迫、贴身惩罚、多技能轮转；两阶段 */
  guardian: {
    aggroRange: 34,
    leashRange: 999,
    patrol: false,
    patrolRadius: 0,
    preferredRange: 6,
    retreatRange: 0,
    strafe: 0.3,
    thinkInterval: 0.1,
    hurtStagger: 0.05,
    knockbackResist: 0.92,
    enrageAt: 0.5,
    enrageCooldownScale: 0.6,
    separation: 2.4,
  },
};

/** 解析敌人原型：显式声明优先，否则沿用旧 behavior 字段（保证旧数据不变） */
export function resolveArchetype(definition: EnemyDefinition): EnemyArchetype {
  if (definition.archetype) return definition.archetype;
  return definition.behavior === "ranged" ? "ranged" : "melee";
}

/** 合并「原型默认 + 定义覆盖」 */
export function resolveAiParams(definition: EnemyDefinition): EnemyAiParams {
  const archetype = resolveArchetype(definition);
  return { ...ARCHETYPE_DEFAULTS[archetype], ...(definition.ai ?? {}), archetype };
}

/**
 * 解析攻击表。
 *
 * 旧定义（只有 attackDamage / attackRange / projectile）会被**无损翻译**成一条攻击：
 * 近战 = 原 attackRange 内贴身一击；远程 = 原 projectile 参数。
 * 所以重构决策层不会悄悄改掉旧敌人的数值。
 */
export function resolveAttacks(definition: EnemyDefinition): EnemyAttackSpec[] {
  if (definition.attacks && definition.attacks.length > 0) {
    return definition.attacks.map((attack) => ({ ...attack }));
  }

  const legacyWindup = definition.windup ?? 0.45;
  if (definition.behavior === "ranged" && definition.projectile) {
    return [
      {
        id: definition.id + ".shoot",
        kind: "shoot",
        damage: definition.projectile.damage,
        windup: legacyWindup,
        cooldown: definition.attackCooldown,
        // 旧远程没有下限：再近也照打（近身后撤靠 retreatRange）
        minRange: 0,
        maxRange: definition.attackRange,
        // P0 的旧远程预警是脚下圆环（EffectSystem.spawnRing），不是射线：
        // 换形状等于改掉玩家已经习惯的读法，旧原型保持 circle。
        shape: "circle",
        telegraphRadius: 1.4,
        radius: definition.projectile.radius,
        projectile: { ...definition.projectile },
      },
    ];
  }

  return [
    {
      id: definition.id + ".melee",
      kind: "melee",
      damage: definition.attackDamage,
      windup: legacyWindup,
      cooldown: definition.attackCooldown,
      minRange: 0,
      maxRange: definition.attackRange,
      shape: "circle",
      telegraphRadius: definition.attackRange,
      radius: definition.attackRange,
      // P0 的落空判定是 attackRange * 1.25，不是「攻击半径 + 玩家半径」
      whiffRange: definition.attackRange * 1.25,
    },
  ];
}

/**
 * 建立行为状态。
 *
 * initialAttackTimer 沿用旧 createEnemy 的「按 id 错开」逻辑：
 * 同一帧刷出来的一群敌人不会同时出手，否则预警会叠成一片、伤害也会叠成一次秒杀。
 */
export function createAiState(attacks: readonly EnemyAttackSpec[], initialAttackTimer: number): EnemyAiState {
  return {
    behavior: "idle",
    stateTime: 0,
    aggro: false,
    attackKind: null,
    attackSpecId: null,
    cooldowns: attacks.map(() => Math.max(0, initialAttackTimer)),
    recoveryLeft: 0,
    hurtLeft: 0,
    aimX: 0,
    aimZ: 0,
    targetX: 0,
    targetZ: 0,
    lungeLeft: 0,
    lungeSpeed: 0,
    lungeHit: false,
    lungeResolved: true,
    lungeKind: null,
    navX: 0,
    navZ: 0,
    navLeft: 0,
    navSign: 1,
    wanderX: 0,
    wanderZ: 0,
    thinkLeft: 0,
    lineOfSight: true,
    phase: 1,
    comboStep: 0,
    pendingFollowUp: null,
  };
}
