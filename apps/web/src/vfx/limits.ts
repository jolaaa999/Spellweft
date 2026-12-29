/** 同一批真实击破可以拥有的独立落点。事件队列、主体碎片与余光使用同一上限。 */
export const MAX_DEFEAT_SITES = 12;

export interface VfxBudgetConfig {
  /** 同屏「满配」火球上限 */
  fullBundles: number;
  /** 同屏「轻量」火球上限（超过的部分降到 minimal） */
  liteBundles: number;
  /*
   * 这里原本还有 maxBundles(24) / maxTrails(10) 两条「上限」，但它们**从来没有被任何代码读过**
   * （V-14：README 把它们写成硬上限，实际是死配置，比没有还危险）。
   * 处理方式是**删除而不是补实现**，理由：
   *   1. bundle 数量必须与真实投射物 1:1——「LOD 从不减少投射物数量」是本模块的验收判据，
   *      拿 maxBundles 截断会把弹道直接藏掉，等于让玩家看不见自己在打的法术；
   *   2. 尾迹数量天然被 fullBundles / liteBundles 配额夹住（minimal 档不画尾迹），
   *      再加一条 maxTrails 就是同一件事的第二个数字来源，迟早对不上；
   *   3. 真正的兜底是粒子预算 particleBudget（见 README §6），它算的是「每帧要模拟多少粒子」，
   *      而不是「有多少个对象」。
   */
  /** 同帧爆炸特效上限（爆炸是范围伤害，可能连发） */
  maxExplosions: number;
  /** 同帧命中类特效上限（命中/冻结/传送/地形直击）：连续命中时最先被这个截断 */
  maxImpacts: number;
  /** 全局装饰粒子预算（按档位估算的粒子数之和） */
  particleBudget: number;
  /** 单次爆炸火焰粒子上限 */
  maxExplosionFire: number;
  /** 单次爆炸碎屑粒子上限 */
  maxExplosionDebris: number;
}

/**
 * 默认预算。数值取自实测：在 1080p、8 个火球 + 2 次爆炸时，
 * 估算粒子总量约 700，粒子上限 1400 留了一倍余量给峰值。
 */
export const DEFAULT_BUDGET: VfxBudgetConfig = {
  fullBundles: 4,
  liteBundles: 4,
  maxExplosions: 6,
  // 一次多重施法可能同帧命中十几个目标，命中反馈必须自己封顶，
  // 否则「闪得看不清战场」比「没有反馈」更糟
  maxImpacts: 12,
  particleBudget: 1400,
  maxExplosionFire: 96,
  maxExplosionDebris: 40,
};
