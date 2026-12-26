/**
 * Noita 对照复现的**视觉描述符**（把测量值翻译成 Spellweft 能画的参数）。
 *
 * 分层请看 `NoitaVfxReference.ts` 顶部的三分法与**单位核定**：这里全部属于 adapted 层，
 * 每个字段为什么这么取都写在 `deviations` 里；读不到的原版细节进 `unknown`。
 *
 * 本轮（VFX-0.3R.1）三条硬规则：
 * 1. 装饰粒子（原版 emit_cosmetic_particles=1）才谈「密度保真度」；
 * 2. 真实物质粒子（原版 create_real_particles=1）只能标 cosmetic-approximation，
 *    并且**不能**把它的 count/vel/lifetime 当成已经复现的运动；
 * 3. 满配容量按「原版发射率 × 最长寿命」推导，再被全局粒子预算夹住，差额如实记录。
 */
import { DEFAULT_BUDGET } from "../VfxBudget";
import {
  NOITA_FALLBACK_SPEED,
  NOITA_SPELL_BINDINGS,
  NOITA_VFX_MEASURED,
  emissionRateHz,
  emissionRateRange,
  explosionRadiusFromPx,
  framesToSeconds,
  particleSpeedFromRatio,
  requiredCapacity,
  spellweftRadiusFromNoitaPx,
  spellweftSpeedFor,
  type NoitaEmitterMeasured,
  type NoitaEmitterReproduction,
  type NoitaVfxSpellId,
} from "./NoitaVfxReference";
import type { VfxTier } from "../types";

/** 核心结构：决定「看起来是什么东西」，而不只是颜色 */
export type NoitaCoreShape =
  /** 细长高速划痕（原版 velocity_sets_scale=1 + dummy 精灵的实际观感） */
  | "streak"
  /** 不规则火焰团（原版靠 additive sprite + 真实 fire 物质，我们用程序化核心补） */
  | "flameBall"
  /** 液滴：圆胖、慢、会拉出拖尾液丝 */
  | "droplet";

/** 粒子初速方向：直接来自原版发射器的 x_vel/y_vel 组合语义 */
export type NoitaEmitterDirection = "forward" | "lateral" | "sphere";

/** 单个发射器在运行时真正需要的参数（档位之间只缩放 capacity/emitRate） */
export interface NoitaEmitterPlan {
  presetId: string;
  direction: NoitaEmitterDirection;
  /** 满配容量（会被档位缩放） */
  capacity: number;
  /** 满配发射率（每秒） */
  emitRate: number;
  /** 粒子初速度（世界单位/秒，按「相对投射物速度的比例」换算） */
  speed: number;
  /** 存活时间区间（秒，**直接采用原版**，不乘项目的时间放大） */
  lifeMin: number;
  lifeMax: number;
  /** 尺寸（世界单位，适配值） */
  sizeMin: number;
  sizeMax: number;
  /** 发射盒半边长 */
  emitBox: number;
  /** 该发射器的复现状态（唯一权威来源） */
  reproduction: NoitaEmitterReproduction;
  /** 原版是否真的会使用这些速度 / 寿命（真实物质粒子为 false） */
  speedApplicable: boolean;
  lifetimeApplicable: boolean;
  /** 原版发射率三点值（次/秒） */
  measuredRate: { min: number; expected: number; max: number };
  /** 保持原版发射率所需的容量（发射率 × 最长寿命） */
  requiredCapacity: number;
  /** 原版稳态粒子数（含长命粒子），留档用于核对密度 */
  measuredSteadyState: number;
  /** 装饰粒子：实际/原版 发射率；真实物质发射器为 null（密度不可比） */
  fidelity: number | null;
  /** 真实物质发射器：发射**节拍**是否与原版一致（数量/间隔照抄） */
  cadenceFidelity: number | null;
}

/** 真实物质请求的**声明**（运行时再由 VfxManager 补齐上下文，见 types.ts 的 MaterialEmissionRequest） */
export interface NoitaMaterialRequestDeclaration {
  material: string;
  /** 每次触发声明多少单位物质（原版 count 或爆炸格子数）；最终数量由 World Core 决定 */
  amount: number;
  trigger: "flight" | "explosion";
  /** 原版字段出处，便于逐条对照 */
  source: string;
}

export interface NoitaSpellVfxDescriptor {
  noitaId: NoitaVfxSpellId;
  spellId: string | null;
  inCombat: boolean;
  label: string;
  archetype: "bolt" | "fireball" | "acidball";
  element: string;
  core: {
    shape: NoitaCoreShape;
    tint: string;
    halo: string;
    haloOpacity: number;
    coreScale: number;
    haloScale: number;
    pulse: number;
    spin: number;
  };
  aura: NoitaEmitterPlan;
  sparks: NoitaEmitterPlan | null;
  trail:
    | { mode: "ribbon"; maxAge: number; width: number; colors: readonly { t: number; rgb: readonly [number, number, number]; alpha: number }[]; jagged: number; jaggedRate: number }
    | { mode: "none" };
  hit: { flashTint: string; ringTint: string; radial: number; sparks: number };
  explosion: {
    radiusPx: number;
    radiusUnits: number;
    fireCount: number;
    debrisCount: number;
    flashTint: string;
    smoke: boolean;
  } | null;
  materialRequests: readonly NoitaMaterialRequestDeclaration[];
  /** 整个法术层面的复现状态摘要（报告/HUD 直接读） */
  reproduction: {
    cosmetic: "implemented" | "partial" | "none";
    realMaterial: "pending-world-core" | "not-needed";
  };
  deviations: readonly string[];
  unknown: readonly string[];
}

/**
 * 满配档位单个 bundle 能吃到的粒子上限。
 * 不是拍脑袋：全局预算 / 同屏满配 bundle 上限——两者都在 VfxBudget 里，
 * 所以「提高密度」永远不可能绕过预算表（本轮把这条关系写成了代码）。
 */
export const NOITA_FULL_BUNDLE_CAPACITY = Math.floor(
  DEFAULT_BUDGET.particleBudget / Math.max(1, DEFAULT_BUDGET.fullBundles),
);

/** 装饰粒子的最小可见容量：容量再小就没有「一团」的观感了 */
const MIN_COSMETIC_CAPACITY = 8;

/** 各档位相对满配的保留比例：0.45 / 0（core 始终保留） */
const TIER_RATIO: Record<VfxTier, number> = { full: 1, lite: 0.45, minimal: 0 };

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** 一个法术的发射器编排描述（数组顺序与原版 XML 中的顺序一致） */
interface EmitterSpec {
  presetId: string;
  direction: NoitaEmitterDirection;
  sizeMin: number;
  sizeMax: number;
  emitBox: number;
}

/**
 * 把一个法术的所有发射器翻译成运行时可用的计划。
 *
 * 容量分配算法（本轮重写，替换掉原先写死的 capacityLimit）：
 * 1. 需求 = 每个发射器的「原版发射率 × 最长寿命」（这才是保持原版密度所需的容量）；
 * 2. 额度 = NOITA_FULL_BUNDLE_CAPACITY（预算推导得出）；
 * 3. 比例 = min(1, 额度 / 需求之和)，各发射器按比例分容量 —— 谁也不会被单方面饿死；
 * 4. 实际发射率 = min(原版发射率, 容量/最长寿命)，保真度如实记在 fidelity 里。
 */
function planEmitters(
  emitters: readonly NoitaEmitterMeasured[],
  specs: readonly EmitterSpec[],
  context: { spellweftSpeed: number; projectileSpeedPxPerSec: number },
): { plans: NoitaEmitterPlan[]; capacityRatio: number } {
  const required = emitters.map((emitter) => requiredCapacity(emitter));
  const totalRequired = required.reduce((sum, value) => sum + value, 0);
  const capacityRatio = totalRequired > 0 ? Math.min(1, NOITA_FULL_BUNDLE_CAPACITY / totalRequired) : 1;

  const plans = emitters.map((emitter, index) => {
    const spec = specs[index];
    const rate = emissionRateRange(emitter);
    const requiredCap = required[index];
    const allocated = Math.max(MIN_COSMETIC_CAPACITY, Math.round(requiredCap * capacityRatio));
    // 容量不够时用「容量 / 最长寿命」反推可持续发射率，否则粒子会瞬间挤爆容量然后空掉
    const sustainableRate = allocated / Math.max(0.05, emitter.lifetimeMaxSec);
    const emitRate = Math.max(4, Math.round(Math.min(rate.expected, sustainableRate)));
    const maxPxPerSec = Math.max(
      Math.abs(emitter.velXMin),
      Math.abs(emitter.velXMax),
      Math.abs(emitter.velYMin),
      Math.abs(emitter.velYMax),
    );
    const isCosmetic = emitter.reproduction === "cosmetic-implemented";
    return {
      presetId: spec.presetId,
      direction: spec.direction,
      capacity: allocated,
      emitRate,
      speed: particleSpeedFromRatio(maxPxPerSec, context.projectileSpeedPxPerSec, context.spellweftSpeed),
      lifeMin: emitter.lifetimeMinSec,
      lifeMax: emitter.lifetimeMaxSec,
      sizeMin: spec.sizeMin,
      sizeMax: spec.sizeMax,
      emitBox: spec.emitBox,
      reproduction: emitter.reproduction,
      speedApplicable: emitter.velocityApplicable,
      lifetimeApplicable: emitter.lifetimeApplicable,
      measuredRate: {
        min: Math.round(rate.min * 10) / 10,
        expected: Math.round(rate.expected * 10) / 10,
        max: Math.round(rate.max * 10) / 10,
      },
      requiredCapacity: Math.round(requiredCap),
      measuredSteadyState: Math.round(rate.expected * ((emitter.lifetimeMinSec + emitter.lifetimeMaxSec) / 2)),
      // 只有装饰粒子才报密度保真度；真实物质的密度取决于材质模拟，不能拿 count 直接比
      fidelity: isCosmetic ? Math.round((emitRate / Math.max(1, rate.expected)) * 100) / 100 : null,
      cadenceFidelity: isCosmetic ? null : Math.round(Math.min(1, emitRate / Math.max(1, rate.expected)) * 100) / 100,
    } satisfies NoitaEmitterPlan;
  });
  return { plans, capacityRatio };
}

const sparkBoltMeasured = NOITA_VFX_MEASURED.sparkBolt;
const fireballMeasured = NOITA_VFX_MEASURED.fireball;
const acidBallMeasured = NOITA_VFX_MEASURED.acidBall;

const sparkBoltSpeed = spellweftSpeedFor("sparkBolt");
const fireballSpeed = spellweftSpeedFor("fireball");
const acidBallSpeed = spellweftSpeedFor("acidBall");

const sparkBoltAvgPx = (sparkBoltMeasured.projectile.speedMinPxPerSec + sparkBoltMeasured.projectile.speedMaxPxPerSec) / 2;
const fireballAvgPx = (fireballMeasured.projectile.speedMinPxPerSec + fireballMeasured.projectile.speedMaxPxPerSec) / 2;
const acidBallAvgPx = (acidBallMeasured.projectile.speedMinPxPerSec + acidBallMeasured.projectile.speedMaxPxPerSec) / 2;

const sparkPlan = planEmitters(
  sparkBoltMeasured.emitters,
  [
    { presetId: "noitaSparkTrail", direction: "forward", sizeMin: 0.045, sizeMax: 0.11, emitBox: 0.03 },
    { presetId: "noitaSparkGlitter", direction: "lateral", sizeMin: 0.03, sizeMax: 0.075, emitBox: 0.04 },
  ],
  { spellweftSpeed: sparkBoltSpeed, projectileSpeedPxPerSec: sparkBoltAvgPx },
);
const fireballPlan = planEmitters(
  fireballMeasured.emitters,
  [{ presetId: "noitaFireWisp", direction: "sphere", sizeMin: 0.16, sizeMax: 0.44, emitBox: 0.05 }],
  { spellweftSpeed: fireballSpeed, projectileSpeedPxPerSec: fireballAvgPx },
);
const acidPlan = planEmitters(
  acidBallMeasured.emitters,
  [{ presetId: "noitaAcidSplash", direction: "sphere", sizeMin: 0.08, sizeMax: 0.2, emitBox: 0.04 }],
  { spellweftSpeed: acidBallSpeed, projectileSpeedPxPerSec: acidBallAvgPx },
);

const acidRate = emissionRateRange(acidBallMeasured.emitters[0]);
const acidRateIfLastCountWins = emissionRateHz(5, 5, 5, 8);

export const NOITA_SPELL_VFX: Record<NoitaVfxSpellId, NoitaSpellVfxDescriptor> = {
  sparkBolt: {
    noitaId: "sparkBolt",
    spellId: "spell.spark_bolt",
    inCombat: true,
    label: "火花弹 Spark bolt",
    archetype: "bolt",
    element: "lightning",
    core: {
      shape: "streak",
      tint: "#ffffff",
      halo: "#a8d8ff",
      haloOpacity: 0.34,
      coreScale: 0.7,
      haloScale: 1.8,
      pulse: 0.05,
      spin: 0,
    },
    aura: sparkPlan.plans[0],
    sparks: sparkPlan.plans[1],
    trail: {
      mode: "ribbon",
      maxAge: 0.055,
      width: 0.13,
      colors: [
        { t: 0, rgb: [0.35, 0.55, 0.95], alpha: 0 },
        { t: 0.6, rgb: [0.75, 0.9, 1], alpha: 0.55 },
        { t: 1, rgb: [1, 1, 1], alpha: 1 },
      ],
      jagged: 0.015,
      jaggedRate: 14,
    },
    hit: { flashTint: "#eaf6ff", ringTint: "#9ad2ff", radial: 8, sparks: 10 },
    explosion: null,
    materialRequests: [],
    reproduction: { cosmetic: "implemented", realMaterial: "not-needed" },
    deviations: [
      "原版核心是 velocity_sets_scale 拉伸的精灵（dummy 图像），我们用极短 ribbon（maxAge 0.055s）+ 小核心代替：长度仍随速度变化，形状可复现",
      "密度：原版两个发射器期望发射率 " +
        Math.round(sparkPlan.plans[0].measuredRate.expected) +
        "/s 与 " +
        Math.round(sparkPlan.plans[1].measuredRate.expected) +
        "/s（稳态约 " +
        sparkPlan.plans[0].measuredSteadyState +
        " + " +
        sparkPlan.plans[1].measuredSteadyState +
        " 个）；按预算可分配的容量比例是 " +
        Math.round(sparkPlan.capacityRatio * 100) +
        "%，实际 " +
        sparkPlan.plans[0].emitRate +
        "/s 与 " +
        sparkPlan.plans[1].emitRate +
        "/s",
      "原版粒子是材质像素（spark_white），颜色由材质调色板决定；我们按材质名取冷白偏蓝",
      "原版命中没有独立命中特效（弹体直接消亡），命中溅射是按 hit_particle_force_multiplier=0.1 的适配值",
    ],
    unknown: sparkBoltMeasured.unknown,
  },

  fireball: {
    noitaId: "fireball",
    spellId: "spell.fireball",
    inCombat: true,
    label: "火球 Fireball",
    archetype: "fireball",
    element: "fire",
    core: {
      shape: "flameBall",
      tint: "#fff2c8",
      halo: "#ff7a1a",
      haloOpacity: 0.5,
      coreScale: 2.2,
      haloScale: 3.6,
      pulse: 0.16,
      spin: 0,
    },
    aura: fireballPlan.plans[0],
    sparks: null,
    trail: { mode: "none" },
    hit: { flashTint: "#fff0c0", ringTint: "#ff8a2a", radial: 10, sparks: 6 },
    explosion: {
      radiusPx: fireballMeasured.explosion!.radiusPx,
      radiusUnits: explosionRadiusFromPx(fireballMeasured.explosion!.radiusPx),
      fireCount: 10,
      debrisCount: 14,
      flashTint: "#ffd9a0",
      smoke: true,
    },
    materialRequests: [
      { material: "fire", amount: 1, trigger: "flight", source: "ParticleEmitterComponent count 1 / interval 1-2 帧（create_real_particles=1）" },
      { material: "fire", amount: 1, trigger: "explosion", source: "config_explosion create_cell_probability=100（create_cell_material 未显式写出）" },
    ],
    reproduction: { cosmetic: "partial", realMaterial: "pending-world-core" },
    deviations: [
      "**关键偏差（本轮修正）**：原版这个唯一发射器是 create_real_particles=1，引擎文档原文是「velocity and lifetime are ignored」——它生成的是落在世界网格里的 fire 物质格子，不存在「粒子速度 ±10 px/s、寿命 0.1–0.3s」这回事。我们把这些数值只当作 cosmetic 近似的观感参数，不声称复现了原版运动",
      "所以火球的密度**没有可比的保真度**（fidelity=null）：真实密度取决于 fire 材质在网格里怎么燃烧扩散，属 World Core；我们按原版 count/interval（1 颗 / 1–2 帧 = 约 " + Math.round(fireballPlan.plans[0].measuredRate.expected) + " 次/秒）的**节拍**发 cosmetic 火苗",
      "体积感原本来自 additive 精灵（grenade_scavenger_small）+ fire 物质，我们用不规则程序化核心 + 外晕补足，coreScale 2.2 是适配值",
      "爆炸：radius 10px → 2.4 单位（项目既有标定）、火球粒子 10 + 碎屑 14；碎屑数是适配值，原版没有碎屑字段",
      "原版没有尾迹带（无 ribbon），这里也不加",
    ],
    unknown: fireballMeasured.unknown,
  },

  acidBall: {
    noitaId: "acidBall",
    spellId: null,
    inCombat: false,
    label: "酸液弹 Acid ball（未接入正式战斗）",
    archetype: "acidball",
    element: "poison",
    core: {
      shape: "droplet",
      tint: "#dcff6a",
      halo: "#4fbf2a",
      haloOpacity: 0.42,
      coreScale: 2.6,
      haloScale: 3.2,
      pulse: 0.1,
      spin: 1.4,
    },
    aura: acidPlan.plans[0],
    sparks: null,
    trail: { mode: "none" },
    hit: { flashTint: "#d8ff7a", ringTint: "#63d13a", radial: 12, sparks: 0 },
    explosion: {
      radiusPx: acidBallMeasured.explosion!.radiusPx,
      radiusUnits: explosionRadiusFromPx(acidBallMeasured.explosion!.radiusPx),
      fireCount: 18,
      debrisCount: 0,
      flashTint: "#c8f76a",
      smoke: false,
    },
    materialRequests: [
      {
        material: "acid",
        amount: acidBallMeasured.emitters[0].countMax,
        trigger: "flight",
        source: "ParticleEmitterComponent count 1-2（重复属性，保守取第一组）/ interval 5-8 帧",
      },
      {
        material: "acid_gas",
        amount: 1,
        trigger: "explosion",
        source: "config_explosion create_cell_material=acid_gas / create_cell_probability=40",
      },
    ],
    reproduction: { cosmetic: "partial", realMaterial: "pending-world-core" },
    deviations: [
      "酸液弹在 Spellweft 核心**还不存在**（game-data 没有该法术），只在 Playground 用模拟投射物演示；速度 18、半径 0.42 是换算/适配值",
      "原版发射器同样是 create_real_particles=1：vel ±50 与 life 0.1–0.3s 被引擎忽略，我们只拿它们当 cosmetic 液滴的观感参数",
      "**未确认**：acidshot.xml 的 count 属性写了两次（先 1-2、后 5-5）。本轮按保守的 1-2 实现，标记为未确认；若引擎取 5-5，液滴密度应高 3.3 倍（约 " + Math.round(acidRateIfLastCountWins) + " 次/秒，本实现为 " + Math.round(acidRate.expected) + " 次/秒）",
      "原版爆炸 radius 9px、sparks_enabled=0、create_cell acid_gas 40%；我们 radius 2.16 单位，且**故意不给火星与硬碎屑**，只用 18 颗酸液液滴 + 冲击环保持「液体法术」的区别",
      "原版没有 LightComponent（不像火球会照亮地面），我们同样不加地面光",
    ],
    unknown: acidBallMeasured.unknown,
  },
};

/** Playground 演示用的伪 spellId（正式战斗里永远不会出现） */
export const NOITA_DEMO_SPELL_IDS = {
  acidBall: "vfx.demo.acid_ball",
} as const;

/** spellId → 描述符（战斗路径用这个查；查不到就退回元素档案） */
export const NOITA_VFX_BY_SPELL_ID: Record<string, NoitaSpellVfxDescriptor> = (() => {
  const map: Record<string, NoitaSpellVfxDescriptor> = {};
  for (const binding of NOITA_SPELL_BINDINGS) {
    if (!binding.spellId) continue;
    map[binding.spellId] = NOITA_SPELL_VFX[binding.noitaId];
  }
  map[NOITA_DEMO_SPELL_IDS.acidBall] = NOITA_SPELL_VFX.acidBall;
  return map;
})();

export function getNoitaDescriptor(noitaId: NoitaVfxSpellId): NoitaSpellVfxDescriptor {
  return NOITA_SPELL_VFX[noitaId];
}

export function resolveNoitaDescriptor(spellId: string | undefined): NoitaSpellVfxDescriptor | null {
  if (!spellId) return null;
  return NOITA_VFX_BY_SPELL_ID[spellId] ?? null;
}

/** 档位化后的发射器计划（容量/发射率按档位缩放，核心与颜色不变） */
export interface NoitaTierPlan {
  aura: {
    presetId: string;
    direction: NoitaEmitterDirection;
    capacity: number;
    emitRate: number;
    speed: number;
    lifeMin: number;
    lifeMax: number;
    sizeMin: number;
    sizeMax: number;
    emitBox: number;
  } | null;
  sparks: NoitaTierPlan["aura"];
  trailMaxAge: number | null;
  trailWidth: number;
}

function scalePlan(plan: NoitaEmitterPlan, ratio: number): NoitaTierPlan["aura"] {
  if (ratio <= 0) return null;
  const capacity = Math.max(6, Math.round(plan.capacity * ratio));
  return {
    presetId: plan.presetId,
    direction: plan.direction,
    capacity,
    emitRate: Math.max(3, Math.round(plan.emitRate * ratio)),
    speed: plan.speed,
    lifeMin: plan.lifeMin,
    lifeMax: plan.lifeMax,
    sizeMin: plan.sizeMin,
    sizeMax: plan.sizeMax,
    emitBox: plan.emitBox,
  };
}

/**
 * 档位计划。
 * 降级顺序：先砍次发射器 → 再砍主发射器密度 → 最后只剩核心。
 * 核心、命中闪光、爆炸的**数量级**不降级，因为那是玩家判断「打中了没有」的依据。
 */
export function descriptorTierPlan(descriptor: NoitaSpellVfxDescriptor, tier: VfxTier): NoitaTierPlan {
  const ratio = TIER_RATIO[tier];
  const trail = descriptor.trail;
  return {
    aura: scalePlan(descriptor.aura, ratio),
    sparks: tier === "full" && descriptor.sparks ? scalePlan(descriptor.sparks, 1) : null,
    trailMaxAge: trail.mode === "ribbon" && ratio > 0 ? trail.maxAge * (tier === "full" ? 1 : 0.7) : null,
    trailWidth: trail.mode === "ribbon" ? trail.width : 0,
  };
}

/** 满配时这个法术的估算容量（预算表用；不是发射率，是容量上限） */
export function descriptorParticleCost(descriptor: NoitaSpellVfxDescriptor): number {
  return descriptor.aura.capacity + (descriptor.sparks?.capacity ?? 0);
}

/** 密度保真度汇总（报告与 HUD 用） */
export function descriptorFidelity(descriptor: NoitaSpellVfxDescriptor): {
  aura: number | null;
  sparks: number | null;
  measured: { aura: number; sparks: number | null };
  actual: { aura: number; sparks: number | null };
  reproduction: NoitaSpellVfxDescriptor["reproduction"];
} {
  return {
    aura: descriptor.aura.fidelity,
    sparks: descriptor.sparks ? descriptor.sparks.fidelity : null,
    measured: {
      aura: Math.round(descriptor.aura.measuredRate.expected),
      sparks: descriptor.sparks ? Math.round(descriptor.sparks.measuredRate.expected) : null,
    },
    actual: { aura: descriptor.aura.emitRate, sparks: descriptor.sparks ? descriptor.sparks.emitRate : null },
    reproduction: descriptor.reproduction,
  };
}

/** 三个法术一起核对用：确保「必须实测的换算」没有被写成魔法数字 */
export const NOITA_ADAPTATION_FACTS = {
  sparkBoltSpeed,
  fireballSpeed,
  acidBallSpeed,
  acidBallFallbackSpeed: NOITA_FALLBACK_SPEED.acidBall,
  fullBundleCapacity: NOITA_FULL_BUNDLE_CAPACITY,
  sparkCapacityRatio: Math.round(sparkPlan.capacityRatio * 100) / 100,
  acidRateExpected: Math.round(acidRate.expected * 10) / 10,
  acidRateIfLastCountWins: Math.round(acidRateIfLastCountWins * 10) / 10,
  fireballRadius: spellweftRadiusFromNoitaPx(80),
  fireballLifetimeSec: framesToSeconds(fireballMeasured.projectile.lifetimeFrames, 1.6),
  sparkBoltLifetimeSec: framesToSeconds(sparkBoltMeasured.projectile.lifetimeFrames, 1.6),
  acidBallLifetimeSec: framesToSeconds(acidBallMeasured.projectile.lifetimeFrames, 1.6),
  clampExample: clamp(1.5, 0, 1),
} as const;
