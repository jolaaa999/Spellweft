import { ARCANE_GUARDIAN_ID } from "./ids";
import type { BossPlan } from "./plan";

/**
 * 遗迹守卫（Arcane Guardian）的阶段战计划。
 *
 * 权威说明：`packages/game-data/src/enemies.ts` 里 `ARCANE_GUARDIAN.attacks`
 * 只是数据文件里的默认值；Boss 模块在这个计划被注入后即为**唯一权威**，
 * 两边的招式表不一致时以本文件为准。
 *
 * 阶段差异（必须能只靠看/数出来，而不是只看颜色）：
 * - 阶段 1「守势」：只用扇形弹幕 + 直线冲锋，保持 7 米距离。玩家可以贴着掩体绕后，
 *   也可以用柱子挡弹幕——地形是掩体，不是装饰。
 * - 阶段 2「崩解」（HP <= 50%）：解锁 slam（2.4 秒大前摇的环状震地），
 *   落地按 TerrainService 真实炸开地面；冲锋后接一发弹幕；
 *   交战距离压到 4.5 米、绕行变少，节奏加快（enrageCooldownScale 0.6）。
 */
export const GUARDIAN_ATTACKS = [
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
    // 阶段 2 的连招：冲锋结束立刻接弹幕，形成「躲开冲锋还得马上躲弹幕」的压力
    followUpId: "guardian.barrage",
    followUpMinPhase: 2,
  },
  {
    id: "guardian.slam",
    kind: "aoe",
    damage: 20,
    // 第 43 轮 Tester 复验：1.35s 前摇 + 半径 6 的组合下，"看得见预警但走不出去"，
    // 与"没有预警的高伤害攻击"体验等价。改成 2.4s 前摇 + 半径 4.5：
    // 按实测 2.5 单位/秒的保守移速也能走 6.0 单位 > 4.5 + 玩家体积，圈内圈外是可操作的判断。
    windup: 2.4,
    cooldown: 8,
    minRange: 0,
    maxRange: 10,
    shape: "ring",
    telegraphRadius: 4.5,
    radius: 4.5,
    recovery: 0.7,
    minPhase: 2,
  },
] as const satisfies readonly import("../ai/types").EnemyAttackSpec[];

/** 阶段 2 震地摧毁的地面效果：等效 40 点法术伤害 ≈ 480 耐久，能炸开硬度 2 的岩壁 */
export const GUARDIAN_SLAM_TERRAIN = { radius: 4.5, equivalentDamage: 40 } as const;

/** 换阶段时 Boss 自己脚下塌陷：拆掉掩体，把「绕柱子」的解法从阶段 2 拿走 */
export const GUARDIAN_PHASE2_TERRAIN = { radius: 4.5, equivalentDamage: 32 } as const;

/**
 * 遗迹守卫的阶段计划。
 *
 * 生成不在这里：150 秒进场由 `game-data/src/spawn.ts` 的 `spawn.boss`（combat-core 刷怪器）负责，
 * 是全场唯一的生成者；本计划只描述「进场之后」的招式、阶段与地形互动。
 */
export const GUARDIAN_BOSS_PLAN: BossPlan = {
  definitionId: ARCANE_GUARDIAN_ID,
  attacks: GUARDIAN_ATTACKS,
  phases: [
    {
      phase: 1,
      enterAtHpRatio: 1,
      ritualSeconds: 0,
      preferredRange: 7,
      strafe: 0.35,
      attackIds: ["guardian.barrage", "guardian.charge"],
    },
    {
      phase: 2,
      enterAtHpRatio: 0.5,
      // 1 秒硬直：玩家能看清「它换形态了」，也不会在切换帧被免费连一套
      ritualSeconds: 1,
      preferredRange: 4.5,
      strafe: 0.15,
      attackIds: ["guardian.barrage", "guardian.charge", "guardian.slam"],
      onEnter: GUARDIAN_PHASE2_TERRAIN,
    },
  ],
  terrainBreakerAttackIds: ["guardian.slam"],
};
