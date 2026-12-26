/**
 * 预算与降级策略的纯逻辑测试（不创建任何引擎对象）。
 * 这里守的是「性能约束」这条产品要求：装饰可以被砍，配额不能被突破。
 */
import { assert, assertClose, assertEqual, assertInRange, TestRunner } from "./harness";
import {
  DEFAULT_BUDGET,
  explosionParticleCount,
  impactFlashScale,
  rebalanceTiers,
  resolveNewTier,
  tierParticleCost,
  type BundleLoad,
} from "../VfxBudget";
import { TIER_PLANS, TIER_PARTICLE_COST } from "../ParticlePresets";

export async function run() {
  const runner = new TestRunner();

  runner.test("档位粒子额度由预设容量推导，不重复维护数字", () => {
    assertEqual(tierParticleCost("full"), 130 + 60, "full 档 = 火焰容量 + 火星容量");
    assertEqual(tierParticleCost("lite"), 70, "lite 档只有火焰容量");
    assertEqual(tierParticleCost("minimal"), 0, "minimal 档不占粒子预算");
    assertEqual(TIER_PARTICLE_COST.full, tierParticleCost("full"), "常量表与推导一致");
    assert(TIER_PLANS.full.trailPoints > TIER_PLANS.lite.trailPoints, "满配尾迹点更多");
    assertEqual(TIER_PLANS.minimal.trailPoints, 0, "minimal 不画尾迹");
  });

  runner.test("新投射物按活跃数量定档", () => {
    assertEqual(resolveNewTier(0, DEFAULT_BUDGET), "full", "第 1 个是满配");
    assertEqual(resolveNewTier(3, DEFAULT_BUDGET), "full", "第 4 个仍是满配");
    assertEqual(resolveNewTier(4, DEFAULT_BUDGET), "lite", "第 5 个降到轻量");
    assertEqual(resolveNewTier(7, DEFAULT_BUDGET), "lite", "第 8 个仍是轻量");
    assertEqual(resolveNewTier(8, DEFAULT_BUDGET), "minimal", "第 9 个只剩核心");
    assertEqual(resolveNewTier(40, DEFAULT_BUDGET), "minimal", "再多也只有核心");
  });

  runner.test("超预算时优先降级最新出现的火球", () => {
    const loads: BundleLoad[] = [
      { id: 1, tier: "full", order: 0 },
      { id: 2, tier: "full", order: 1 },
      { id: 3, tier: "full", order: 2 },
    ];
    // 预算只装得下约 1.7 个满配：必须砍到预算内，且优先砍最新的
    const changed = rebalanceTiers(loads, { ...DEFAULT_BUDGET, particleBudget: 2 * tierParticleCost("full") - 50 });
    assert(changed.size >= 1, "至少要降一个");
    assertEqual(changed.get(3), "lite", "最新的 id=3 先被降级");
    assertEqual(changed.get(1), undefined, "最老的 id=1 尽量保留满配");
  });

  runner.test("配额生效：满配与轻量数量不超过上限", () => {
    const loads: BundleLoad[] = [];
    for (let i = 0; i < 10; i += 1) loads.push({ id: i, tier: "full", order: i });
    const tiers = rebalanceTiers(loads, { ...DEFAULT_BUDGET, particleBudget: 100000 });
    const fullCount = loads.filter((load) => (tiers.get(load.id) ?? load.tier) === "full").length;
    const liteCount = loads.filter((load) => (tiers.get(load.id) ?? load.tier) === "lite").length;
    assertEqual(fullCount, DEFAULT_BUDGET.fullBundles, "满配数量被夹到配额");
    assertEqual(liteCount, DEFAULT_BUDGET.liteBundles, "轻量数量被夹到配额");
  });

  runner.test("滞回：压力降下来才升级，且不会超过配额", () => {
    const loads: BundleLoad[] = [
      { id: 1, tier: "minimal", order: 0 },
      { id: 2, tier: "lite", order: 1 },
    ];
    // 预算充足 → 应该升级回去
    const upgraded = rebalanceTiers(loads, { ...DEFAULT_BUDGET, particleBudget: 100000 });
    assertEqual(upgraded.get(1), "lite", "最老的低档先升到轻量");
    assertEqual(upgraded.get(2), "full", "轻量升到满配");

    // 返回空 Map 表示没有变化（避免每帧重复 setTier）
    const stable = rebalanceTiers(
      [
        { id: 1, tier: "full", order: 0 },
        { id: 2, tier: "full", order: 1 },
      ],
      { ...DEFAULT_BUDGET, particleBudget: 100000 },
    );
    assertEqual(stable.size, 0, "没有变化时不返回任何改动");
  });

  runner.test("canUpgrade=false 的 bundle 不会被升级（演示页锁档用）", () => {
    const changed = rebalanceTiers(
      [{ id: 1, tier: "minimal", order: 0, canUpgrade: false }],
      { ...DEFAULT_BUDGET, particleBudget: 100000 },
    );
    assertEqual(changed.size, 0, "锁档的 bundle 保持不变");
  });

  runner.test("爆炸粒子数随半径与质量缩放，并被上下限夹住", () => {
    const base = explosionParticleCount(2.4, DEFAULT_BUDGET, 1);
    const small = explosionParticleCount(0.6, DEFAULT_BUDGET, 1);
    const large = explosionParticleCount(12, DEFAULT_BUDGET, 1);
    const lowQuality = explosionParticleCount(2.4, DEFAULT_BUDGET, 0.3);

    assert(base.fire > small.fire, "半径越大火焰越多");
    assertInRange(large.fire, 10, DEFAULT_BUDGET.maxExplosionFire, "大爆炸被上限夹住");
    assertInRange(small.fire, 10, DEFAULT_BUDGET.maxExplosionFire, "小爆炸有下限，不至于没有火");
    assert(lowQuality.fire < base.fire, "质量系数降低火焰数量");
    assert(base.debris > 0 && base.debris <= DEFAULT_BUDGET.maxExplosionDebris, "碎屑数量在预算内");
  });

  runner.test("命中闪光尺寸跟着投射物半径走但有界", () => {
    assertClose(impactFlashScale(0), 0.5, 1e-6, "半径 0 时取下限");
    assertClose(impactFlashScale(10), 1.8, 1e-6, "大半径取上限");
    assert(impactFlashScale(1) > impactFlashScale(0.2), "半径越大闪光越大");
  });

  return runner.run();
}
