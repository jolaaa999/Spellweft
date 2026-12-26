/**
 * 敌人元素状态（燃烧 / 潮湿）。
 *
 * 为什么只做这两个：项目原本**没有任何状态效果**（types.ts 里 EnemyState 只有 hp/speed 等
 * 直接数值，combat.ts 里没有 burn/wet/chill 任何字样）。要让元素互动真实成立，
 * 最少需要「一个可以被元素写明、能影响战斗、能随时间自然消退」的状态载体。
 * 火 → 燃烧（持续伤害）；冰 → 潮湿（不伤害，但它是导电与蒸汽的触发条件）。
 * 潮湿同时承担两个反应的先决条件，因此只新增一个概念就能支撑两条互动。
 *
 * 约束：
 * - 全部时间单位都是**模拟秒**（由 stepCombat 的 dt 累加），不使用浏览器真实时间；
 * - 数值有上限，避免多枚弹丸叠加出无限伤害；
 * - 状态挂在敌人身上，会随存档一起保存（EnemyState.status 是可缺省字段）。
 */

export interface EnemyStatus {
  /** 潮湿剩余时间（模拟秒）。潮湿本身不产生伤害，只作为导电/蒸汽反应的触发条件 */
  wetSeconds: number;
  /** 燃烧剩余时间（模拟秒） */
  burnSeconds: number;
  /** 燃烧每秒伤害（已被上限裁剪） */
  burnDps: number;
  /**
   * 反应冷却（模拟秒）。同一敌人在极短时间内被多枚弹丸命中时，
   * 只结算一次反应，避免「一帧多弹 → 多次蒸汽爆发 → 秒杀」。
   */
  reactionCooldown: number;
}

/** 潮湿持续 2.5 秒：够玩家打出下一发冰/雷，又不至于永久挂着 */
export const WET_DURATION_SECONDS = 2.5;
/** 燃烧持续 3 秒 */
export const BURN_DURATION_SECONDS = 3;
/** 燃烧 dps = 命中伤害 × 该比例 */
export const BURN_DPS_RATIO = 0.25;
/** 燃烧 dps 上限：防止高伤法术把 dot 叠到离谱 */
export const MAX_BURN_DPS = 30;
/** 同一敌人两次反应之间的最小间隔 */
export const REACTION_COOLDOWN_SECONDS = 0.35;
/** 每步最多结算多少次元素反应（对齐 explosionsThisStep 的预算思路） */
export const MAX_REACTIONS_PER_STEP = 8;

export function createStatus(): EnemyStatus {
  return { wetSeconds: 0, burnSeconds: 0, burnDps: 0, reactionCooldown: 0 };
}

/** 取敌人状态；老存档没有该字段时按「无状态」补齐，不视为坏档 */
export function statusOf(enemy: { status?: EnemyStatus }): EnemyStatus {
  enemy.status ??= createStatus();
  return enemy.status;
}

/** 火：叠加燃烧，dps 取本次伤害推导值与被叠值中的较大者，并受上限裁剪 */
export function applyBurn(status: EnemyStatus, damage: number): void {
  const dps = Math.min(MAX_BURN_DPS, Math.max(status.burnDps, damage * BURN_DPS_RATIO));
  status.burnDps = dps;
  status.burnSeconds = Math.max(status.burnSeconds, BURN_DURATION_SECONDS);
}

/** 冰：施加潮湿（重复命中只刷新时间，不叠加层数） */
export function applyWet(status: EnemyStatus, seconds = WET_DURATION_SECONDS): void {
  status.wetSeconds = Math.max(status.wetSeconds, seconds);
}

/**
 * 推进一个敌人的状态计时，返回本步燃烧应造成的伤害。
 * 纯数值计算：真正扣血与死亡判定留在 combat.ts，保证「伤害只有一处结算」。
 */
export function tickStatus(status: EnemyStatus, dt: number): number {
  status.reactionCooldown = Math.max(0, status.reactionCooldown - dt);
  let damage = 0;
  if (status.burnSeconds > 0) {
    // 按实际消耗的燃烧时间结算，燃烧在 dt 中途烧完时不会多算一整步
    const burning = Math.min(status.burnSeconds, dt);
    damage = status.burnDps * burning;
    status.burnSeconds = Math.max(0, status.burnSeconds - dt);
    if (status.burnSeconds === 0) status.burnDps = 0;
  }
  status.wetSeconds = Math.max(0, status.wetSeconds - dt);
  return damage;
}
