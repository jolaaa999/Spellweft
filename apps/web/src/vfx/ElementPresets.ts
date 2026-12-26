/**
 * 元素视觉档案（纯数据 + 纯函数，零引擎依赖，可直接单测）。
 *
 * 设计目标：把「火球」抽象成「任意元素的投射物」。
 * 上一轮把火焰、尾迹、爆炸的参数直接写在火球类里，加第二个元素就得复制一份代码；
 * 这里改成「一份通用表现 + 每个元素一份档案」，新增元素只需要加一条数据：
 *
 *   coreTint / haloTint   → 核心与外晕的颜色（元素辨识度的第一层）
 *   aura / sparks         → 用哪个粒子预设、发射率、容量（第二层）
 *   trail                 → 尾迹配色与几何风格（火焰飘、冰霜结晶、闪电折线）
 *   hit                   → 命中反馈（闪光色、冲击环色、碎屑预设、附加语言）
 *
 * **容量上限的约束**：所有元素的 aura 容量不超过 TIER_PLANS.full 的主粒子容量（130），
 * sparks 不超过 60。这样 VfxBudget 里那张「档位 → 粒子额度」的全局表对所有元素都成立，
 * 不需要为每个元素再维护一张预算表（数字只有一处，不会漂移）。
 */
import {
  PRESET_ARCANE_MOTES,
  PRESET_ARC_SPARKS,
  PRESET_EXPLOSION_DEBRIS,
  PRESET_FLAME,
  PRESET_FROST_MIST,
  PRESET_ICE_SHARDS,
  PRESET_ROCK_CHIPS,
  PRESET_SPARKS,
  PRESET_TOXIC_DRIPS,
  PRESET_TOXIC_SPORES,
  TIER_PLANS,
} from "./ParticlePresets";
import { FIRE_TRAIL_COLORS, type TrailColorStop } from "./TrailSampler";
import type { VfxTier, VfxTextureKind } from "./types";

/** 尾迹的外观风格：配色 + 几何（宽度、扰动、折线强度） */
export interface ElementTrailStyle {
  colors: readonly TrailColorStop[];
  /** 头部宽度（米） */
  width: number;
  /** 宽度衰减指数：越大越「尖」 */
  widthFalloff: number;
  /** 平滑侧向扰动（相对半宽）：火焰用它做飘动 */
  wobble: number;
  /** 折线抖幅（米）：闪电用大值做出电芒，其它元素接近 0 */
  jagged: number;
  /** 折线重播种频率（次/秒）：越高越「噼啪」 */
  jaggedRate: number;
  /** 材质色调（顶点色之外的整体染色） */
  tint: string;
  texture: VfxTextureKind;
  /** 点存活时间（秒）：闪电短（一闪即逝），冰霜略长（冷雾拖尾） */
  maxAge: number;
}

/** 命中反馈的要素风格 */
export interface ElementHitStyle {
  flashTint: string;
  ringTint: string;
  /** 命中碎屑用哪个粒子预设；null = 只有闪光没有碎屑（低档位可整体跳过） */
  debrisPreset: string | null;
  debrisCount: number;
  /** 命中反馈强度：决定闪光/冲击环的尺寸倍率 */
  weight: number;
  /** 额外的「元素语言」：冰霜结晶、电弧、奥术微光 */
  extra: "frost" | "arc" | "motes" | null;
}

export interface ElementProfile {
  id: string;
  /** HUD / Playground 展示用的中文名 */
  label: string;
  coreTint: string;
  haloTint: string;
  /** 核心方片尺寸系数（乘投射物直径） */
  coreScale: number;
  /** 外晕方片尺寸系数 */
  haloScale: number;
  /** 主持续粒子的配置；tailBias 是「逆着航向喷」的强度 */
  aura: { presetId: string; emitRate: number; capacity: number; sizeScale: number; tailBias: number };
  /** 次要粒子；null = 这个元素不挂（例如奥术只有微光） */
  sparks: { presetId: string; emitRate: number; capacity: number; sizeScale: number; tailBias: number } | null;
  trail: ElementTrailStyle;
  hit: ElementHitStyle;
}

/** 冰霜尾迹：冷白 → 冰蓝，几乎没有暗部（冰不会「烧焦」） */
export const ICE_TRAIL: readonly TrailColorStop[] = [
  { t: 0, rgb: [0.16, 0.34, 0.6], alpha: 0 },
  { t: 0.45, rgb: [0.5, 0.86, 1], alpha: 0.5 },
  { t: 0.82, rgb: [0.82, 0.97, 1], alpha: 0.85 },
  { t: 1, rgb: [0.98, 1, 1], alpha: 1 },
];

/** 闪电轨迹：紫白，尾部迅速透明——电弧不该有「留下东西」的观感 */
export const ARC_TRAIL: readonly TrailColorStop[] = [
  { t: 0, rgb: [0.35, 0.2, 0.75], alpha: 0 },
  { t: 0.4, rgb: [0.7, 0.55, 1], alpha: 0.45 },
  { t: 0.8, rgb: [0.92, 0.88, 1], alpha: 0.85 },
  { t: 1, rgb: [1, 1, 1], alpha: 1 },
];

/** 毒素轨迹：脏黄绿，尾部压暗——「沉下去」的观感，不发光 */
export const TOXIC_TRAIL: readonly TrailColorStop[] = [
  { t: 0, rgb: [0.12, 0.2, 0.05], alpha: 0 },
  { t: 0.45, rgb: [0.45, 0.62, 0.14], alpha: 0.45 },
  { t: 0.82, rgb: [0.72, 0.86, 0.3], alpha: 0.8 },
  { t: 1, rgb: [0.92, 1, 0.62], alpha: 1 },
];

/** 奥术轨迹：紫罗兰，中段偏亮、尾部偏洋红 */
export const ARCANE_TRAIL: readonly TrailColorStop[] = [
  { t: 0, rgb: [0.24, 0.06, 0.42], alpha: 0 },
  { t: 0.45, rgb: [0.66, 0.34, 1], alpha: 0.5 },
  { t: 0.82, rgb: [0.86, 0.68, 1], alpha: 0.88 },
  { t: 1, rgb: [0.98, 0.94, 1], alpha: 1 },
];

/**
 * 四个元素档案。
 * 数值取舍集中在这里，调色/调手感只改这张表，不去翻引擎代码。
 */
export const ELEMENT_PROFILES: Record<string, ElementProfile> = {
  fire: {
    id: "fire",
    label: "火焰",
    coreTint: "#fff4d6",
    haloTint: "#ff9a3c",
    coreScale: 3.4,
    haloScale: 6.4,
    aura: { presetId: PRESET_FLAME.id, emitRate: 120, capacity: 130, sizeScale: 1, tailBias: 0.62 },
    sparks: { presetId: PRESET_SPARKS.id, emitRate: 55, capacity: 60, sizeScale: 1, tailBias: 1 },
    trail: {
      // 火系配色沿用 TrailSampler 里那份（上一轮已经调过），避免两处数字漂移
      colors: FIRE_TRAIL_COLORS,
      width: 0.62,
      widthFalloff: 0.85,
      wobble: 0.22,
      jagged: 0.02,
      jaggedRate: 6,
      tint: "#ffd0a0",
      texture: "glow",
      maxAge: 0.42,
    },
    hit: {
      flashTint: "#fff6e0",
      ringTint: "#ffb04a",
      debrisPreset: PRESET_SPARKS.id,
      debrisCount: 16,
      weight: 1,
      extra: null,
    },
  },
  ice: {
    id: "ice",
    label: "冰霜",
    // 冰的核心用偏青的白，外晕是饱和的冰蓝：远看是「冷白点 + 蓝光晕」
    coreTint: "#eafaff",
    haloTint: "#5fc8ff",
    coreScale: 3,
    haloScale: 5.6,
    // 霜雾初速低、靠漂：tailBias 小，粒子会围着弹体散开而不是全甩到后面
    aura: { presetId: PRESET_FROST_MIST.id, emitRate: 96, capacity: 120, sizeScale: 1.05, tailBias: 0.18 },
    sparks: { presetId: PRESET_ICE_SHARDS.id, emitRate: 46, capacity: 60, sizeScale: 1, tailBias: 0.9 },
    trail: {
      colors: ICE_TRAIL,
      width: 0.54,
      widthFalloff: 0.7,
      wobble: 0.1,
      jagged: 0.03,
      jaggedRate: 5,
      tint: "#bfe8ff",
      texture: "glow",
      maxAge: 0.36,
    },
    hit: {
      flashTint: "#eafaff",
      ringTint: "#7fd8ff",
      debrisPreset: PRESET_ICE_SHARDS.id,
      debrisCount: 18,
      weight: 1.05,
      extra: "frost",
    },
  },
  lightning: {
    id: "lightning",
    label: "闪电",
    coreTint: "#ffffff",
    haloTint: "#b98bff",
    // 电的核心很小、外晕偏大：读起来是「刺眼的亮点」而不是「一团火」
    coreScale: 2.4,
    haloScale: 4.8,
    aura: { presetId: PRESET_ARC_SPARKS.id, emitRate: 130, capacity: 70, sizeScale: 0.9, tailBias: 0.35 },
    sparks: { presetId: PRESET_ARC_SPARKS.id, emitRate: 70, capacity: 55, sizeScale: 1.1, tailBias: 0.8 },
    trail: {
      colors: ARC_TRAIL,
      // 细、尖、强折线 + 高频重播种 = 电芒；这是雷系最关键的一条表现
      width: 0.34,
      widthFalloff: 0.5,
      wobble: 0.34,
      jagged: 0.26,
      jaggedRate: 22,
      tint: "#e9d6ff",
      texture: "spark",
      maxAge: 0.2,
    },
    hit: {
      flashTint: "#ffffff",
      ringTint: "#c9a6ff",
      debrisPreset: PRESET_ARC_SPARKS.id,
      debrisCount: 22,
      weight: 1.1,
      extra: "arc",
    },
  },
  poison: {
    id: "poison",
    label: "毒素",
    // 毒不是火：核心偏亮黄绿，外晕压暗成墨绿，远看是「脏绿色的一团」而不是火焰
    coreTint: "#eaffb0",
    haloTint: "#6fae1e",
    coreScale: 3.1,
    haloScale: 5.4,
    // 孢子/毒液都是「慢、黏、往下沉」：初速低、tailBias 小，粒子围着弹体慢慢掉落
    aura: { presetId: PRESET_TOXIC_SPORES.id, emitRate: 88, capacity: 120, sizeScale: 1.05, tailBias: 0.22 },
    sparks: { presetId: PRESET_TOXIC_DRIPS.id, emitRate: 40, capacity: 50, sizeScale: 1, tailBias: 1 },
    trail: {
      colors: TOXIC_TRAIL,
      width: 0.5,
      widthFalloff: 0.75,
      wobble: 0.12,
      jagged: 0.03,
      jaggedRate: 4,
      tint: "#c8e07a",
      texture: "droplet",
      maxAge: 0.38,
    },
    hit: {
      flashTint: "#f2ffc0",
      ringTint: "#8fd23a",
      debrisPreset: PRESET_TOXIC_DRIPS.id,
      debrisCount: 16,
      weight: 1,
      extra: null,
    },
  },
  arcane: {
    id: "arcane",
    label: "奥术",
    coreTint: "#f3e6ff",
    haloTint: "#8a5cff",
    coreScale: 3.2,
    haloScale: 6,
    // 奥术只有微光（没有第二层粒子），观感是「一团会呼吸的紫光」
    aura: { presetId: PRESET_ARCANE_MOTES.id, emitRate: 70, capacity: 90, sizeScale: 1, tailBias: 0.25 },
    sparks: null,
    trail: {
      colors: ARCANE_TRAIL,
      width: 0.56,
      widthFalloff: 0.8,
      wobble: 0.18,
      jagged: 0.04,
      jaggedRate: 7,
      tint: "#d8c2ff",
      texture: "glow",
      maxAge: 0.4,
    },
    hit: {
      flashTint: "#f6ecff",
      ringTint: "#a679ff",
      debrisPreset: PRESET_ARCANE_MOTES.id,
      debrisCount: 14,
      weight: 0.95,
      extra: "motes",
    },
  },
};

/** 未知元素统一退回奥术档案：宁可画一个中性紫光，也不要「什么都不画」 */
export const FALLBACK_ELEMENT = "arcane";

export { isKnownElement } from "./elements";

export function getElementProfile(element: string): ElementProfile {
  return ELEMENT_PROFILES[element] ?? ELEMENT_PROFILES[FALLBACK_ELEMENT];
}

export function listElementProfiles(): ElementProfile[] {
  return Object.values(ELEMENT_PROFILES);
}

/**
 * 某元素在某档位真正会用到的粒子容量之和。
 * 与 VfxBudget 的 tierParticleCost 保持一致：容量都是「被 TIER_PLANS 夹过」的值，
 * 所以元素档案写得再大也不会突破全局预算表。
 */
export function profileParticleCost(profile: ElementProfile, tier: VfxTier): number {
  const plan = TIER_PLANS[tier];
  if (!plan.aura) return 0;
  const aura = Math.min(profile.aura.capacity, plan.aura.capacity);
  const sparks = profile.sparks && plan.sparks ? Math.min(profile.sparks.capacity, plan.sparks.capacity) : 0;
  return aura + sparks;
}

/** 按档位把档案里的容量/发射率夹到档位计划允许的范围 */
export function scaleProfileToTier(
  profile: ElementProfile,
  tier: VfxTier,
): { auraCapacity: number; auraEmitRate: number; sparksCapacity: number; sparksEmitRate: number } {
  const plan = TIER_PLANS[tier];
  if (!plan.aura) return { auraCapacity: 0, auraEmitRate: 0, sparksCapacity: 0, sparksEmitRate: 0 };
  const auraScale = plan.aura.capacity / TIER_PLANS.full.aura!.capacity;
  const auraCapacity = Math.min(profile.aura.capacity, plan.aura.capacity);
  // 发射率跟着「容量/满配容量」同比例降，避免低档位粒子寿命被冲垮（看上去像喷泉）
  const auraEmitRate = Math.max(8, Math.round(profile.aura.emitRate * auraScale));
  const sparksCapacity = profile.sparks && plan.sparks ? Math.min(profile.sparks.capacity, plan.sparks.capacity) : 0;
  const sparksEmitRate = sparksCapacity > 0 && profile.sparks ? Math.max(6, Math.round(profile.sparks.emitRate * (sparksCapacity / profile.sparks.capacity))) : 0;
  return { auraCapacity, auraEmitRate, sparksCapacity, sparksEmitRate };
}

/** 尘土/碎石用的「非元素」命中风格（挖掘、地形爆炸共用） */
export const DUST_HIT_STYLE: ElementHitStyle = {
  flashTint: "#f0e6cf",
  ringTint: "#c9b48c",
  debrisPreset: PRESET_ROCK_CHIPS.id,
  debrisCount: 20,
  weight: 1.15,
  extra: null,
};

/** 爆炸碎屑预设（火焰爆炸专用） */
export const FIRE_EXPLOSION_DEBRIS_PRESET = PRESET_EXPLOSION_DEBRIS.id;
