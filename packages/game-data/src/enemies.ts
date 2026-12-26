import type { EnemyDefinition } from "@spellweft/combat-core";

/**
 * 敌人内容表（Enemy AI 0.1）。
 *
 * 这里**只有数值和攻击表**：行为流程在 combat-core/src/ai/controller.ts。
 * 新增一种敌人 = 抄一份表改数字，不需要碰状态机。
 *
 * 数值口径：玩家 130 生命、起始法杖约 50 DPS（火花弹 10 伤害 / 0.2 秒）。
 * 所以「一轮攻击打掉 1/8 血」是有效威胁，「一轮打掉半血」就是不讲理。
 */

/**
 * 近战追逐怪：数量多、贴身攻击。
 * 蓄力 0.45 秒并发出预警，给玩家闪避窗口。
 *
 * 保留 P0 定义不动：它的行为由旧原型（melee）驱动，
 * 单测与节奏分析依赖它「一字不改」（见 ai/profiles.ts 的说明）。
 */
export const CHASER: EnemyDefinition = {
  id: "enemy.chaser",
  name: "炽影爬虫",
  maxHp: 34,
  speed: 2.7,
  radius: 0.55,
  attackDamage: 7,
  attackRange: 1.7,
  attackCooldown: 1.2,
  color: "#c2410c",
  behavior: "melee",
  windup: 0.45,
  xp: 8,
};

/**
 * 远程施法怪：会保持距离、在射程内站定蓄力后发射弹丸。
 * 行为与近战怪完全不同——逼玩家在「躲弹幕」和「压近击杀」之间做选择。
 */
export const HEXER: EnemyDefinition = {
  id: "enemy.hexer",
  name: "咒缚射手",
  maxHp: 26,
  speed: 3.1,
  radius: 0.5,
  attackDamage: 9,
  attackRange: 11,
  attackCooldown: 2,
  color: "#7c3aed",
  behavior: "ranged",
  windup: 0.7,
  preferredRange: 9,
  projectile: { damage: 7, speed: 15, radius: 0.35, lifetime: 3 },
  xp: 12,
};

/**
 * A. 史莱姆 —— 近战突进型。
 *
 * 行为链：巡游 → 发现玩家（14 单位）→ 缓慢贴近 → 蓄力 0.7 秒 → 短距突进
 * → 后摇 → 恢复。突进速度 11 远超玩家 6.5 的走速，但前摇 0.7 秒给了躲避窗口；
 * 突进方向在前摇开始时锁定，所以「看到预警就横移」是有效的。
 */
export const SLIME: EnemyDefinition = {
  id: "enemy.slime",
  name: "苔团史莱姆",
  maxHp: 46,
  speed: 2.2,
  radius: 0.62,
  attackDamage: 9,
  attackRange: 1.9,
  attackCooldown: 1.3,
  color: "#65a30d",
  behavior: "melee",
  archetype: "slime",
  windup: 0.55,
  xp: 10,
  ai: {
    // 与包内默认值一致：必须 ≥ 刷怪环最远处（apps/web 的 SPAWN_MAX_DISTANCE = 26），
    // 否则刷在远处的那只会原地巡游，玩家永远等不到它
    aggroRange: 26,
    patrol: true,
    patrolRadius: 4.5,
    preferredRange: 1.7,
    hurtStagger: 0.22,
    knockbackResist: 0.05,
    separation: 1,
  },
  attacks: [
    {
      id: "slime.flop",
      kind: "melee",
      damage: 9,
      windup: 0.55,
      cooldown: 1.3,
      minRange: 0,
      maxRange: 1.9,
      shape: "circle",
      telegraphRadius: 1.9,
      radius: 1.5,
      recovery: 0.22,
    },
    {
      // 突进：距离 2.2~7.5 才会用，太近没必要、太远追不到
      id: "slime.rush",
      kind: "rush",
      damage: 14,
      windup: 0.7,
      cooldown: 4.6,
      minRange: 2.2,
      maxRange: 7.5,
      shape: "line",
      telegraphRadius: 6.5,
      radius: 0.9,
      dashSpeed: 11,
      dashDuration: 0.34,
      recovery: 0.45,
    },
  ],
};

/**
 * B. 骷髅弓手 —— 远程走位型。
 *
 * 行为链：保持 7.2~12 的有效距离 → 过近后撤并侧移 → 被挡住就换位找线路
 * → 瞄准（前摇 0.85 秒，画一条射线预警）→ 发射 → 冷却 2 秒。
 *
 * 用的是 Combat Core 既有的敌人投射物路径（ProjectileState + updateProjectiles），
 * 没有第二套命中结算。
 */
export const SKELETON_ARCHER: EnemyDefinition = {
  id: "enemy.archer",
  name: "枯骨弓手",
  maxHp: 30,
  speed: 3,
  radius: 0.5,
  attackDamage: 8,
  attackRange: 15,
  attackCooldown: 2,
  color: "#e2e8f0",
  behavior: "ranged",
  archetype: "archer",
  windup: 0.85,
  preferredRange: 9.5,
  projectile: { damage: 8, speed: 16, radius: 0.32, lifetime: 3.2 },
  xp: 14,
  ai: {
    aggroRange: 28,
    patrol: true,
    patrolRadius: 5,
    preferredRange: 9.5,
    retreatRange: 7.2,
    strafe: 0.8,
    knockbackResist: 0.45,
    separation: 1.5,
  },
  attacks: [
    {
      id: "archer.shoot",
      kind: "shoot",
      damage: 8,
      windup: 0.85,
      cooldown: 2,
      minRange: 4.5,
      maxRange: 15,
      shape: "line",
      telegraphRadius: 4.2,
      radius: 0.32,
      projectile: { damage: 8, speed: 16, radius: 0.32, lifetime: 3.2 },
      recovery: 0.35,
    },
  ],
};

/**
 * C. 奥术法师 —— 技能型。
 *
 * 行为链：保持中距（8.5）→ 奥术弹（快，1.9 秒）与奥术新星（慢，7 秒）轮转。
 * 新星的落点在前摇开始时锁定，前摇 1.25 秒 + 地面环预警，
 * 玩家只要离开圈就完全躲掉——范围伤害不能是「贴脸必吃」。
 * 生命低于 50% 后冷却 ×0.7，攻击节奏明显加快（enrage 参数驱动，不是另一套 AI）。
 */
export const ARCANE_MAGE: EnemyDefinition = {
  id: "enemy.mage",
  name: "灰袍奥术师",
  maxHp: 54,
  speed: 2.6,
  radius: 0.52,
  attackDamage: 7,
  attackRange: 14,
  attackCooldown: 1.9,
  color: "#a78bfa",
  behavior: "ranged",
  archetype: "mage",
  windup: 0.7,
  preferredRange: 8.5,
  projectile: { damage: 7, speed: 13, radius: 0.4, lifetime: 3.5 },
  xp: 18,
  ai: {
    aggroRange: 28,
    patrol: true,
    patrolRadius: 4,
    preferredRange: 8.5,
    retreatRange: 5,
    strafe: 0.55,
    knockbackResist: 0.4,
    enrageAt: 0.5,
    enrageCooldownScale: 0.7,
    separation: 1.6,
  },
  attacks: [
    {
      id: "mage.bolt",
      kind: "bolt",
      damage: 7,
      windup: 0.7,
      cooldown: 1.9,
      minRange: 3,
      maxRange: 14,
      shape: "line",
      telegraphRadius: 3.4,
      radius: 0.4,
      projectile: { damage: 7, speed: 13, radius: 0.4, lifetime: 3.5 },
      recovery: 0.3,
    },
    {
      id: "mage.nova",
      kind: "aoe",
      damage: 16,
      windup: 1.25,
      cooldown: 7,
      minRange: 0,
      maxRange: 9,
      shape: "ring",
      telegraphRadius: 3.4,
      radius: 3.4,
      recovery: 0.5,
    },
  ],
};

/**
 * Boss：遗迹守卫 / Arcane Guardian。
 *
 * 三种攻击行为：
 * 1. 魔法弹幕：朝玩家方向扇形 7 发（预警形状是扇形）；
 * 2. 冲击波：锁定落点、1.25 秒后环形范围伤害（环预警，能走出去）；
 * 3. 冲锋：锁定方向短距冲刺，撞到才掉血；
 *
 * 两个阶段：生命 ≤ 50% 进入 Phase 2 —— 冷却 ×0.6（技能间隔明显变短），
 * 并且冲锋后会接一发弹幕（followUpId，只在 Phase 2 生效）。
 *
 * 难度不是靠「血量 ×100 + 一刀秒」堆的：480 血约等于玩家 10 秒的满命中输出，
 * 真正的压力来自「躲弹幕 vs 抢输出」的时间分配。
 */
export const ARCANE_GUARDIAN: EnemyDefinition = {
  id: "enemy.guardian",
  name: "遗迹守卫",
  maxHp: 480,
  speed: 2.2,
  radius: 1.45,
  attackDamage: 14,
  attackRange: 4.5,
  attackCooldown: 2.4,
  color: "#7c3aed",
  behavior: "ranged",
  archetype: "guardian",
  isBoss: true,
  windup: 0.95,
  preferredRange: 6,
  xp: 150,
  ai: {
    aggroRange: 34,
    leashRange: 999,
    preferredRange: 6,
    strafe: 0.3,
    // 目标大、皮厚：不吃硬直，但可以被击退一点点（0.92 抵抗）
    hurtStagger: 0.05,
    knockbackResist: 0.92,
    enrageAt: 0.5,
    enrageCooldownScale: 0.6,
    separation: 2.4,
  },
  attacks: [
    {
      id: "guardian.barrage",
      kind: "barrage",
      damage: 6,
      windup: 0.95,
      cooldown: 4.6,
      minRange: 4.5,
      maxRange: 22,
      shape: "fan",
      telegraphRadius: 11,
      radius: 0.4,
      count: 7,
      spread: Math.PI * 0.42,
      projectile: { damage: 6, speed: 12, radius: 0.4, lifetime: 4 },
      recovery: 0.4,
    },
    {
      id: "guardian.shockwave",
      kind: "aoe",
      damage: 18,
      windup: 1.25,
      cooldown: 6.5,
      minRange: 0,
      maxRange: 9,
      shape: "ring",
      telegraphRadius: 5,
      radius: 5,
      recovery: 0.55,
    },
    {
      id: "guardian.charge",
      kind: "charge",
      damage: 12,
      windup: 0.85,
      cooldown: 6,
      minRange: 4,
      maxRange: 16,
      shape: "line",
      telegraphRadius: 9,
      radius: 1.4,
      dashSpeed: 17,
      dashDuration: 0.45,
      recovery: 0.5,
      // Phase 2 的连招：冲锋结束后立刻接一发弹幕
      followUpId: "guardian.barrage",
      followUpMinPhase: 2,
    },
  ],
};

/**
 * 巢穴与宝库的两名首卫。接入标准攻击表，均为普通战斗实体，不参与最终守护者判定。
 * 单次出招有明确前摇，重锤和孢子预警在出手之前锁定，不会跟着玩家追跳。
 */
export const CRYSTAL_BRUTE: EnemyDefinition = {
  id: "enemy.crystal_brute", name: "晶岩巨兽", isBoss: false,
  maxHp: 132, speed: 2.35, radius: .78, xp: 28, color: "#b7a0ff",
  attackDamage: 17, attackRange: 2.7, attackCooldown: 2.65, windup: .97,
  behavior: "melee", archetype: "slime",
  ai: { aggroRange: 25, patrolRadius: 2.1, preferredRange: 1.65, strafe: .04,
    hurtStagger: .09, knockbackResist: .74, separation: 1.35 },
  attacks: [
    { id: "brute.hammer", kind: "aoe", damage: 17, windup: .97, cooldown: 2.65,
      minRange: 0, maxRange: 3.15, shape: "ring", telegraphRadius: 2.7, radius: 2.7, recovery: .58 },
    { id: "brute.rush", kind: "rush", damage: 13, windup: .84, cooldown: 4.7,
      minRange: 3.15, maxRange: 8.7, shape: "line", telegraphRadius: 5.04,
      radius: 1, dashSpeed: 12, dashDuration: .42, recovery: .62 },
  ],
};

export const FUNGAL_QUEEN: EnemyDefinition = {
  id: "enemy.fungal_queen", name: "菌冠女王", isBoss: false,
  maxHp: 106, speed: 2.42, radius: .67, xp: 26, color: "#ff78ce",
  attackDamage: 6, attackRange: 13, attackCooldown: 2.95, windup: 1.04,
  behavior: "ranged", archetype: "mage", preferredRange: 7.2,
  projectile: { damage: 6, speed: 9.6, radius: .32, lifetime: 2.55 },
  ai: { aggroRange: 25, patrolRadius: 3, preferredRange: 7.2, retreatRange: 3.5,
    strafe: .62, knockbackResist: .42, hurtStagger: .14, separation: 1.4 },
  attacks: [
    { id: "queen.petals", kind: "barrage", damage: 6, windup: 1.04, cooldown: 2.95,
      minRange: 3.45, maxRange: 13, shape: "fan", telegraphRadius: 9, radius: .32,
      count: 5, spread: Math.PI * .48, projectile: { damage: 6, speed: 9.6, radius: .32, lifetime: 2.55 }, recovery: .5 },
    { id: "queen.spore", kind: "aoe", damage: 13, windup: 1.16, cooldown: 4.7,
      minRange: 0, maxRange: 4.1, shape: "ring", telegraphRadius: 3.15, radius: 3.15, recovery: .62 },
  ],
};

/** 新敌人按 id 索引，刷怪表与调试钩子共用 */
export const ENEMY_ROSTER: Record<string, EnemyDefinition> = {
  // 老两只也必须登记：ENCOUNTER_TABLE 里矿洞/边界一直在用 enemy.chaser，
  // 之前漏登记会让「按 id 取定义」的调用方静默少刷怪（R43 修）。
  [CHASER.id]: CHASER,
  [HEXER.id]: HEXER,
  [SLIME.id]: SLIME,
  [SKELETON_ARCHER.id]: SKELETON_ARCHER,
  [ARCANE_MAGE.id]: ARCANE_MAGE,
  [CRYSTAL_BRUTE.id]: CRYSTAL_BRUTE,
  [FUNGAL_QUEEN.id]: FUNGAL_QUEEN,
  [ARCANE_GUARDIAN.id]: ARCANE_GUARDIAN,
};
