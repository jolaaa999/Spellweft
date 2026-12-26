/**
 * 粒子预算与降级策略（纯函数，不依赖引擎，可直接单测）。
 *
 * 为什么需要它：一次多重施法可能同帧生成十几个投射物，如果每个都给满配粒子，
 * 帧时间会被 CPU 粒子模拟和 draw call 压垮。这里的策略是：
 *
 * 1. **先保信息、后保华丽**：发光核心永远保留，砍的是装饰（火星、尾迹长度、火焰密度）。
 * 2. **降级顺序固定**：full(火星+长尾迹+高密度火焰) → lite(无火星+短尾迹+低密度) → minimal(只有核心)。
 * 3. **带滞回**：压力降到 budget * (1 - hysteresis) 以下才升级回去，
 *    否则会在阈值附近每帧来回切换，反而更费。
 * 4. 降级只改视觉参数，**不参与任何战斗规则**（伤害、命中、爆炸范围全在核心侧）。
 */
import { TIER_PARTICLE_COST, type ParticleCostTable } from "./ParticlePresets";
import type { VfxTier } from "./types";

import type { VfxBudgetConfig } from "./limits";
export { DEFAULT_BUDGET, type VfxBudgetConfig } from "./limits";

/** 某个档位占用的粒子额度（用于全局预算核算） */
export function tierParticleCost(tier: VfxTier, table: ParticleCostTable = TIER_PARTICLE_COST): number {
  return table[tier];
}

/** 按当前活跃火球数量决定下一个新火球用哪个档位 */
export function resolveNewTier(activeBundles: number, config: VfxBudgetConfig): VfxTier {
  if (activeBundles < config.fullBundles) return "full";
  if (activeBundles < config.fullBundles + config.liteBundles) return "lite";
  return "minimal";
}

export interface BundleLoad {
  id: number;
  tier: VfxTier;
  /** 出现顺序，越小越老。降级优先砍「最新出现的」，老的战斗信息更关键 */
  order: number;
  /** 该 bundle 是否允许升级（例如演示页可以锁档） */
  canUpgrade?: boolean;
  /**
   * 该 bundle 自己各档位的粒子成本（可选）。
   * 不传时退回全局表 `TIER_PARTICLE_COST`（按火球标定的 190/70/0）。
   * 为什么要每个 bundle 单独算：Noita 对照法术的满配容量是「原版发射率 × 最长寿命」推导出来的
   * （火花弹 350），若仍按全局表记账，预算会低估一半以上，所谓「不超预算」就是假的。
   */
  cost?: Partial<Record<VfxTier, number>>;
}

/**
 * 重新分配档位：返回需要变更的 bundle（id → 目标档位）。
 *
 * 纯函数 + 不修改入参，方便单测和调试回放。
 * degrade：超预算时从最新的 full 开始砍，砍完 full 再砍 lite。
 * upgrade：欠预算时从最老的低档开始升，但不会超过 fullBundles/liteBundles 配额。
 */
export function rebalanceTiers(
  loads: readonly BundleLoad[],
  config: VfxBudgetConfig,
  hysteresis = 0.15,
): Map<number, VfxTier> {
  const tiers = new Map<number, VfxTier>();
  for (const load of loads) tiers.set(load.id, load.tier);

  // 成本优先取 bundle 自带的值（描述符法术），否则退回全局表（元素通用表现）
  const costOf: Record<number, Partial<Record<VfxTier, number>> | undefined> = {};
  for (const load of loads) costOf[load.id] = load.cost;
  const costFor = (id: number, tier: VfxTier): number => costOf[id]?.[tier] ?? tierParticleCost(tier);
  const total = (): number => {
    let sum = 0;
    for (const [id, tier] of tiers) sum += costFor(id, tier);
    return sum;
  };

  const byNewest = [...loads].sort((a, b) => b.order - a.order);
  const byOldest = [...loads].sort((a, b) => a.order - b.order);

  // 阶段一：超预算就降级，直到压回预算内或者已经全 minimal
  const highWater = config.particleBudget;
  for (const load of byNewest) {
    if (total() <= highWater) break;
    const current = tiers.get(load.id);
    if (current === "full") tiers.set(load.id, "lite");
    else if (current === "lite") tiers.set(load.id, "minimal");
  }

  // 阶段二：配额检查——档位数量不能超过配额，多的按「最新的先降」处理
  const downgradeOverQuota = (target: VfxTier, quota: number): void => {
    const holders = byNewest.filter((load) => tiers.get(load.id) === target);
    for (let i = 0; i < holders.length - quota; i += 1) {
      const load = holders[i];
      tiers.set(load.id, target === "full" ? "lite" : "minimal");
    }
  };
  downgradeOverQuota("full", config.fullBundles);

  const liteHolders = byNewest.filter((load) => tiers.get(load.id) === "lite");
  const liteQuota = config.liteBundles;
  for (let i = 0; i < liteHolders.length - liteQuota; i += 1) {
    tiers.set(liteHolders[i].id, "minimal");
  }

  // 阶段三：预算明显有余量时把低档升级回去（滞回避免抖动）
  const lowWater = config.particleBudget * (1 - hysteresis);
  if (total() < lowWater) {
    for (const load of byOldest) {
      if (total() >= lowWater) break;
      if (load.canUpgrade === false) continue;
      const current = tiers.get(load.id);
      if (current === "minimal") {
        const liteCount = [...tiers.values()].filter((tier) => tier === "lite").length;
        if (liteCount >= config.liteBundles) continue;
        tiers.set(load.id, "lite");
      } else if (current === "lite") {
        const fullCount = [...tiers.values()].filter((tier) => tier === "full").length;
        if (fullCount >= config.fullBundles) continue;
        tiers.set(load.id, "full");
      }
    }
  }

  // 只返回真正发生变化的项，调用方据此做热切换
  const changed = new Map<number, VfxTier>();
  for (const load of loads) {
    const next = tiers.get(load.id);
    if (next && next !== load.tier) changed.set(load.id, next);
  }
  return changed;
}

/** 爆炸特效的粒子数：按半径缩放，再被预算与质量系数夹住 */
export function explosionParticleCount(
  radius: number,
  config: VfxBudgetConfig,
  qualityScale = 1,
  referenceRadius = 2.4,
): { fire: number; debris: number } {
  // 半径比例取 0.6..2.0，避免小爆炸没火、大爆炸爆屏
  const ratio = Math.min(2, Math.max(0.6, radius / referenceRadius));
  const q = Math.min(1, Math.max(0.15, qualityScale));
  const fire = Math.round(clamp(config.maxExplosionFire * 0.55 * ratio * q, 10, config.maxExplosionFire));
  const debris = Math.round(clamp(config.maxExplosionDebris * 0.5 * ratio * q, 4, config.maxExplosionDebris));
  return { fire, debris };
}

/** 火球命中/爆炸的闪光尺寸：跟着投射物半径走，但不无限放大 */
export function impactFlashScale(radius: number): number {
  return clamp(0.5 + radius * 0.55, 0.5, 1.8);
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
