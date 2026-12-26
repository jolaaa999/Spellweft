/**
 * 粒子预设与系统构建（数据 + 一个构建函数）。
 *
 * 所有预设都是**纯数据**：容量、寿命、颜色梯度、尺寸曲线、重力、阻力。
 * 构建函数只负责把数据翻译成一个 Babylon ParticleSystem，不做任何游戏逻辑。
 *
 * 为什么坚持用引擎内置的 ParticleSystem 而不是自己写 GPU 粒子：
 * 1. 内置系统自带 instancing、depth sort、color/size 梯度、billboard 拉伸，
 *    自己写很容易在「加法混合 + 排序 + 视角拉伸」上踩坑；
 * 2. 我们的瓶颈是 draw call 数量而不是单系统粒子数——所以策略是
 *    **用预算控制系统数量**（见 VfxBudget），而不是把粒子塞进一个巨型系统；
 * 3. 需要在粒子层做「不规则轨迹」时，用 startDirectionFunction 逐粒子给初速度即可，
 *    不需要替换整条更新循环（替换 updateFunction 会连带丢掉寿命/梯度/回收，得不偿失）。
 */
import { Color4, ParticleSystem, Vector3, type BaseTexture, type Scene, type Vector3 as Vector3Type } from "@babylonjs/core";
import type { VfxTextureKind, VfxTier } from "./types";

/** 颜色梯度的一个停靠点：t 是归一化寿命 0..1 */
export interface ParticleColorStop {
  t: number;
  rgba: readonly [number, number, number, number];
}

/** 粒子预设：完全声明式，方便对比调参 */
export interface ParticlePreset {
  id: string;
  texture: VfxTextureKind;
  /** 默认容量（档位计划可以覆盖） */
  capacity: number;
  /** 默认发射率（档位计划可以覆盖） */
  emitRate: number;
  minLife: number;
  maxLife: number;
  minSize: number;
  maxSize: number;
  /** 尺寸随寿命变化的曲线 */
  sizeCurve: readonly (readonly [number, number])[];
  /** 颜色随寿命变化的梯度：白热 → 橙 → 暗红 → 透明 */
  colors: readonly ParticleColorStop[];
  minPower: number;
  maxPower: number;
  /** 发射盒半边长（世界单位）：让粒子从一个体积里冒出来，避免所有粒子同点发射 */
  emitBox: number;
  gravity: readonly [number, number, number];
  /** 阻力梯度（每秒速度衰减系数），火焰要快速减速，碎屑要慢慢停下 */
  drag: readonly (readonly [number, number])[];
  minAngularSpeed: number;
  maxAngularSpeed: number;
  /** 沿运动方向拉伸，火星看起来才是「划过去」的 */
  stretched: boolean;
}

/**
 * 火球本体火焰。
 * 关键取舍：isLocal = false（世界空间），粒子发射后留在世界里。
 * 火球飞走时发射器跟着走，尾焰就自然被甩在身后——这正是「追踪弹转向时尾焰跟随」的物理来源，
 * 不需要额外写跟随逻辑。
 */
export const PRESET_FLAME: ParticlePreset = {
  id: "flame",
  texture: "flame",
  capacity: 130,
  emitRate: 120,
  minLife: 0.16,
  maxLife: 0.42,
  minSize: 0.3,
  maxSize: 0.72,
  sizeCurve: [
    [0, 0.55],
    [0.3, 1],
    [1, 0.12],
  ],
  colors: [
    { t: 0, rgba: [1, 0.98, 0.86, 1] },
    { t: 0.22, rgba: [1, 0.79, 0.36, 0.95] },
    { t: 0.55, rgba: [0.95, 0.36, 0.12, 0.62] },
    { t: 1, rgba: [0.36, 0.08, 0.02, 0] },
  ],
  minPower: 1.1,
  maxPower: 3.6,
  emitBox: 0.16,
  gravity: [0, 2.4, 0],
  drag: [
    [0, 1.6],
    [1, 3.4],
  ],
  minAngularSpeed: -2.2,
  maxAngularSpeed: 2.2,
  stretched: false,
};

/** 火星：小而亮、速度快、受重力掉下去，负责「不规则动态轨迹」里的高光点 */
export const PRESET_SPARKS: ParticlePreset = {
  id: "sparks",
  texture: "spark",
  capacity: 60,
  emitRate: 55,
  minLife: 0.22,
  maxLife: 0.68,
  minSize: 0.06,
  maxSize: 0.16,
  sizeCurve: [
    [0, 1],
    [0.7, 0.7],
    [1, 0.1],
  ],
  colors: [
    { t: 0, rgba: [1, 1, 0.92, 1] },
    { t: 0.35, rgba: [1, 0.72, 0.24, 0.95] },
    { t: 0.75, rgba: [0.9, 0.28, 0.06, 0.55] },
    { t: 1, rgba: [0.3, 0.06, 0.02, 0] },
  ],
  minPower: 4,
  maxPower: 9.5,
  emitBox: 0.12,
  gravity: [0, -7.5, 0],
  drag: [
    [0, 0.4],
    [1, 1.1],
  ],
  minAngularSpeed: -1,
  maxAngularSpeed: 1,
  stretched: true,
};

/** 爆炸火焰：一次性爆发，数量按爆炸半径缩放 */
export const PRESET_EXPLOSION_FIRE: ParticlePreset = {
  id: "explosionFire",
  texture: "glow",
  capacity: 220,
  emitRate: 0,
  minLife: 0.34,
  maxLife: 0.86,
  minSize: 0.5,
  maxSize: 1.35,
  sizeCurve: [
    [0, 0.5],
    [0.25, 1],
    [1, 0.1],
  ],
  colors: [
    { t: 0, rgba: [1, 0.99, 0.9, 1] },
    { t: 0.18, rgba: [1, 0.86, 0.45, 0.98] },
    { t: 0.5, rgba: [1, 0.47, 0.14, 0.7] },
    { t: 1, rgba: [0.28, 0.06, 0.02, 0] },
  ],
  minPower: 5,
  maxPower: 15,
  emitBox: 0.32,
  gravity: [0, 1.6, 0],
  drag: [
    [0, 3.2],
    [1, 5.5],
  ],
  minAngularSpeed: -3,
  maxAngularSpeed: 3,
  stretched: false,
};

/** 碎屑：更小更暗，重力大、飞得更远，负责爆炸后的「残渣感」 */
export const PRESET_EXPLOSION_DEBRIS: ParticlePreset = {
  id: "explosionDebris",
  texture: "spark",
  capacity: 120,
  emitRate: 0,
  minLife: 0.5,
  maxLife: 1.15,
  minSize: 0.05,
  maxSize: 0.17,
  sizeCurve: [
    [0, 1],
    [0.7, 0.6],
    [1, 0.05],
  ],
  colors: [
    { t: 0, rgba: [1, 0.9, 0.7, 1] },
    { t: 0.3, rgba: [1, 0.52, 0.16, 0.9] },
    { t: 0.7, rgba: [0.55, 0.16, 0.05, 0.5] },
    { t: 1, rgba: [0.2, 0.05, 0.02, 0] },
  ],
  minPower: 6,
  maxPower: 17,
  emitBox: 0.26,
  gravity: [0, -16, 0],
  drag: [
    [0, 0.5],
    [1, 1.4],
  ],
  minAngularSpeed: -1.5,
  maxAngularSpeed: 1.5,
  stretched: true,
};


/**
 * 冰霜雾气（冰系持续粒子）。
 * 与火焰的差别是「慢、软、冷」：低初速、高阻力、略微上飘，
 * 颜色梯度用白 → 冰蓝 → 深蓝，末端透明，读起来像冷雾而不是火苗。
 */
export const PRESET_FROST_MIST: ParticlePreset = {
  id: "frostMist",
  texture: "glow",
  capacity: 120,
  emitRate: 96,
  minLife: 0.3,
  maxLife: 0.82,
  minSize: 0.34,
  maxSize: 0.82,
  sizeCurve: [
    [0, 0.5],
    [0.35, 1],
    [1, 0.08],
  ],
  colors: [
    { t: 0, rgba: [0.9, 0.99, 1, 0.95] },
    { t: 0.32, rgba: [0.55, 0.87, 1, 0.8] },
    { t: 0.68, rgba: [0.28, 0.55, 0.95, 0.45] },
    { t: 1, rgba: [0.1, 0.2, 0.5, 0] },
  ],
  minPower: 0.8,
  maxPower: 2.4,
  emitBox: 0.2,
  // 冷气是往上飘的（热空气同理，但冰雾更慢），负数比火焰小一个量级
  gravity: [0, 0.9, 0],
  drag: [
    [0, 2.4],
    [1, 4.2],
  ],
  minAngularSpeed: -1.4,
  maxAngularSpeed: 1.4,
  stretched: false,
};

/** 冰晶碎片：小而尖、往下掉，负责「冻住之后崩开」的锐利感 */
export const PRESET_ICE_SHARDS: ParticlePreset = {
  id: "iceShards",
  texture: "spark",
  capacity: 60,
  emitRate: 46,
  minLife: 0.3,
  maxLife: 0.75,
  minSize: 0.05,
  maxSize: 0.14,
  sizeCurve: [
    [0, 1],
    [0.65, 0.75],
    [1, 0.05],
  ],
  colors: [
    { t: 0, rgba: [0.95, 1, 1, 1] },
    { t: 0.35, rgba: [0.6, 0.92, 1, 0.95] },
    { t: 0.75, rgba: [0.22, 0.5, 0.95, 0.5] },
    { t: 1, rgba: [0.08, 0.16, 0.42, 0] },
  ],
  minPower: 4.5,
  maxPower: 10.5,
  emitBox: 0.14,
  gravity: [0, -9, 0],
  drag: [
    [0, 0.5],
    [1, 1.2],
  ],
  minAngularSpeed: -2,
  maxAngularSpeed: 2,
  stretched: true,
};

/**
 * 电弧火花（雷系）。
 * 寿命刻意做得极短（0.08~0.22s）：闪电的可读性来自「一闪即逝」，
 * 粒子一旦停留超过 1/4 秒就会显得像紫色烟雾而不是电。
 */
export const PRESET_ARC_SPARKS: ParticlePreset = {
  id: "arcSparks",
  texture: "spark",
  capacity: 70,
  emitRate: 130,
  minLife: 0.08,
  maxLife: 0.22,
  minSize: 0.05,
  maxSize: 0.16,
  sizeCurve: [
    [0, 1],
    [0.6, 0.8],
    [1, 0.1],
  ],
  colors: [
    { t: 0, rgba: [1, 1, 1, 1] },
    { t: 0.3, rgba: [0.82, 0.68, 1, 0.95] },
    { t: 0.7, rgba: [0.52, 0.3, 1, 0.5] },
    { t: 1, rgba: [0.2, 0.1, 0.5, 0] },
  ],
  minPower: 5,
  maxPower: 13,
  emitBox: 0.18,
  gravity: [0, 0, 0],
  drag: [
    [0, 0.8],
    [1, 1.6],
  ],
  minAngularSpeed: -3,
  maxAngularSpeed: 3,
  stretched: true,
};

/** 奥术微光：慢速飘浮的小光点，读起来像「魔力浮尘」而不是火 */
export const PRESET_ARCANE_MOTES: ParticlePreset = {
  id: "arcaneMotes",
  texture: "glow",
  capacity: 90,
  emitRate: 70,
  minLife: 0.45,
  maxLife: 1.1,
  minSize: 0.1,
  maxSize: 0.3,
  sizeCurve: [
    [0, 0.4],
    [0.4, 1],
    [1, 0.04],
  ],
  colors: [
    { t: 0, rgba: [0.98, 0.94, 1, 0.9] },
    { t: 0.35, rgba: [0.72, 0.52, 1, 0.8] },
    { t: 0.75, rgba: [0.45, 0.22, 0.9, 0.4] },
    { t: 1, rgba: [0.16, 0.06, 0.4, 0] },
  ],
  minPower: 0.6,
  maxPower: 1.9,
  emitBox: 0.22,
  gravity: [0, 0.5, 0],
  drag: [
    [0, 1.8],
    [1, 3],
  ],
  minAngularSpeed: -1,
  maxAngularSpeed: 1,
  stretched: false,
};

/**
 * 尘土（挖掘 / 地形冲击）。
 * 用暖灰配色而不是元素色：铲开的土必须和元素法术区分开，
 * 否则玩家会以为地形伤害也带了火/雷属性。
 */
export const PRESET_DUST: ParticlePreset = {
  id: "dust",
  texture: "glow",
  capacity: 140,
  emitRate: 0,
  minLife: 0.5,
  maxLife: 1.3,
  minSize: 0.3,
  maxSize: 0.9,
  sizeCurve: [
    [0, 0.45],
    [0.3, 1],
    [1, 0.05],
  ],
  colors: [
    { t: 0, rgba: [0.86, 0.8, 0.66, 0.85] },
    { t: 0.3, rgba: [0.62, 0.55, 0.44, 0.7] },
    { t: 0.7, rgba: [0.38, 0.33, 0.27, 0.4] },
    { t: 1, rgba: [0.2, 0.17, 0.14, 0] },
  ],
  minPower: 3.5,
  maxPower: 11,
  emitBox: 0.3,
  // 尘土先扬起来再缓缓沉下去：重力取小负值
  gravity: [0, -1.6, 0],
  drag: [
    [0, 2.6],
    [1, 4.6],
  ],
  minAngularSpeed: -2,
  maxAngularSpeed: 2,
  stretched: false,
};

/** 碎石块：从地面崩出来的硬碎屑，重力大、拉长、带灰白高光 */
export const PRESET_ROCK_CHIPS: ParticlePreset = {
  id: "rockChips",
  texture: "spark",
  capacity: 90,
  emitRate: 0,
  minLife: 0.45,
  maxLife: 1.05,
  minSize: 0.05,
  maxSize: 0.16,
  sizeCurve: [
    [0, 1],
    [0.7, 0.7],
    [1, 0.05],
  ],
  colors: [
    { t: 0, rgba: [0.95, 0.92, 0.84, 1] },
    { t: 0.3, rgba: [0.66, 0.61, 0.52, 0.92] },
    { t: 0.72, rgba: [0.36, 0.32, 0.27, 0.5] },
    { t: 1, rgba: [0.16, 0.14, 0.12, 0] },
  ],
  minPower: 5,
  maxPower: 14,
  emitBox: 0.24,
  gravity: [0, -18, 0],
  drag: [
    [0, 0.4],
    [1, 1.1],
  ],
  minAngularSpeed: -2,
  maxAngularSpeed: 2,
  stretched: true,
};


/* ------------------------------------------------------------------ *
 * Noita 对照复现专用预设
 *
 * 下面四个预设的**寿命 / 发射率 / 粒子速度**都不是拍脑袋定的：
 * 它们来自 `noita/NoitaVfxReference.ts` 里从原版实体 XML 读出的发射器字段，
 * 由 `noita/NoitaSpellVfx.ts` 的 planEmitter() 换算后**运行时覆盖**。
 * 这里的数值只是「未传覆盖值时的兜底」，保持与换算结果同一个量级。
 * ------------------------------------------------------------------ */

/** 火花弹的火花尾（原版 spark_white：count 3–4 / 1 帧、life 0.2–1.2s、前向 0–40 px/帧） */
export const PRESET_NOITA_SPARK_TRAIL: ParticlePreset = {
  id: "noitaSparkTrail",
  texture: "spark",
  capacity: 130,
  emitRate: 108,
  minLife: 0.2,
  maxLife: 1.2,
  minSize: 0.045,
  maxSize: 0.11,
  sizeCurve: [
    [0, 1],
    [0.7, 0.6],
    [1, 0.05],
  ],
  colors: [
    { t: 0, rgba: [1, 1, 1, 1] },
    { t: 0.22, rgba: [0.8, 0.93, 1, 0.92] },
    { t: 0.65, rgba: [0.46, 0.72, 1, 0.45] },
    { t: 1, rgba: [0.18, 0.32, 0.7, 0] },
  ],
  // 原版前向速度 0–40 px/帧 ≈ 投射物速度的 0–10%，换算后约 0–2.8 单位/秒
  minPower: 0.2,
  maxPower: 2.8,
  emitBox: 0.03,
  gravity: [0, 0, 0],
  drag: [
    [0, 0.9],
    [1, 2.4],
  ],
  minAngularSpeed: -3,
  maxAngularSpeed: 3,
  stretched: true,
};

/** 火花弹的长命闪光点（原版第二发射器：count 1–2 / 1 帧、life 1.2–3.2s） */
export const PRESET_NOITA_SPARK_GLITTER: ParticlePreset = {
  id: "noitaSparkGlitter",
  texture: "glow",
  capacity: 60,
  emitRate: 18,
  minLife: 1.2,
  maxLife: 3.2,
  minSize: 0.03,
  maxSize: 0.075,
  sizeCurve: [
    [0, 0.5],
    [0.35, 1],
    [1, 0.02],
  ],
  colors: [
    { t: 0, rgba: [1, 1, 1, 0.95] },
    { t: 0.3, rgba: [0.75, 0.9, 1, 0.7] },
    { t: 0.75, rgba: [0.4, 0.62, 1, 0.3] },
    { t: 1, rgba: [0.15, 0.25, 0.6, 0] },
  ],
  minPower: 0.1,
  maxPower: 0.7,
  emitBox: 0.04,
  gravity: [0, 0, 0],
  drag: [
    [0, 1.4],
    [1, 2.6],
  ],
  minAngularSpeed: -1,
  maxAngularSpeed: 1,
  stretched: false,
};

/**
 * 火球的火焰（原版 material=fire、create_real_particles=1、count 1 / 1–2 帧、life 0.1–0.3s）。
 * 原版这是**真实物质粒子**，Spellweft 由 World Core 决定是否真的生成；
 * 在物质系统接入前，这里用同参数的 cosmetic 粒子先保证视觉不缺失（明确标注为降级）。
 */
export const PRESET_NOITA_FIRE_WISP: ParticlePreset = {
  id: "noitaFireWisp",
  texture: "flame",
  capacity: 130,
  emitRate: 40,
  minLife: 0.1,
  maxLife: 0.3,
  minSize: 0.16,
  maxSize: 0.44,
  sizeCurve: [
    [0, 0.5],
    [0.35, 1],
    [1, 0.12],
  ],
  colors: [
    { t: 0, rgba: [1, 0.96, 0.82, 0.95] },
    { t: 0.3, rgba: [1, 0.72, 0.26, 0.88] },
    { t: 0.68, rgba: [0.86, 0.28, 0.06, 0.5] },
    { t: 1, rgba: [0.3, 0.06, 0.02, 0] },
  ],
  minPower: 0.2,
  maxPower: 1.1,
  emitBox: 0.05,
  // 火焰往上飘：与原版 gravity.y=0 的差异是刻意的（2.5D 俯视需要一点向上感才不糊成一团）
  gravity: [0, 1.6, 0],
  drag: [
    [0, 2.2],
    [1, 4.6],
  ],
  minAngularSpeed: -2.4,
  maxAngularSpeed: 2.4,
  stretched: false,
};

/** 酸液飞溅（原版 material=acid、count 1–2（XML 重复属性，保守取第一组）/ 5–8 帧、速度 ±50 px/s ≈ 投射物速度的 55%；注意原版是真实物质，速度/寿命被引擎忽略） */
export const PRESET_NOITA_ACID_SPLASH: ParticlePreset = {
  id: "noitaAcidSplash",
  texture: "droplet",
  capacity: 130,
  emitRate: 46,
  minLife: 0.1,
  maxLife: 0.3,
  minSize: 0.08,
  maxSize: 0.2,
  sizeCurve: [
    [0, 0.6],
    [0.3, 1],
    [1, 0.15],
  ],
  colors: [
    { t: 0, rgba: [0.92, 1, 0.55, 1] },
    { t: 0.3, rgba: [0.72, 0.94, 0.24, 0.95] },
    { t: 0.7, rgba: [0.42, 0.7, 0.14, 0.6] },
    { t: 1, rgba: [0.16, 0.3, 0.05, 0] },
  ],
  // 原版速度最高 50 px/s，相对弹体 90 px/s = 55%，换算后约 10 单位/秒：酸液是「甩」出去的（近似值，原版此处为真实物质）
  minPower: 1.5,
  maxPower: 10,
  emitBox: 0.04,
  // 液体往下落，跟火焰的向上飘形成明确区分
  gravity: [0, -4.2, 0],
  drag: [
    [0, 0.6],
    [1, 1.8],
  ],
  minAngularSpeed: -4,
  maxAngularSpeed: 4,
  stretched: false,
};

/**
 * 毒素孢子（毒/自然元素的主粒子）。
 * 定位来自元素语义而不是某个原版法术：孢子「轻、飘、往下沉」，所以初速小、寿命长、带向下重力。
 * 颜色走脏黄绿，和火（橙红）、酸（荧光黄绿但更亮）在色相与亮度上都能分开。
 */
export const PRESET_TOXIC_SPORES: ParticlePreset = {
  id: "toxicSpores",
  texture: "glow",
  capacity: 120,
  emitRate: 88,
  minLife: 0.7,
  maxLife: 1.8,
  minSize: 0.03,
  maxSize: 0.09,
  sizeCurve: [
    [0, 0.5],
    [0.35, 1],
    [1, 0.1],
  ],
  colors: [
    { t: 0, rgba: [0.86, 1, 0.62, 0.9] },
    { t: 0.4, rgba: [0.6, 0.84, 0.24, 0.7] },
    { t: 1, rgba: [0.24, 0.36, 0.1, 0] },
  ],
  minPower: 0.4,
  maxPower: 1.6,
  emitBox: 0.05,
  // 孢子有重量但轻：慢慢往下沉，不像火星那样往上飘
  gravity: [0, -1.1, 0],
  drag: [
    [0, 1.6],
    [1, 3.2],
  ],
  minAngularSpeed: -1.2,
  maxAngularSpeed: 1.2,
  stretched: false,
};

/**
 * 毒液滴（毒/自然的次要粒子 + 命中残液）：圆滴、往下掉、落地前收缩。
 * 与酸液滴的区别：更暗、更黏（drag 更大），不发光。
 */
export const PRESET_TOXIC_DRIPS: ParticlePreset = {
  id: "toxicDrips",
  texture: "droplet",
  capacity: 50,
  emitRate: 40,
  minLife: 0.3,
  maxLife: 0.9,
  minSize: 0.05,
  maxSize: 0.13,
  sizeCurve: [
    [0, 0.7],
    [0.3, 1],
    [1, 0.2],
  ],
  colors: [
    { t: 0, rgba: [0.78, 0.92, 0.42, 0.95] },
    { t: 0.45, rgba: [0.5, 0.68, 0.18, 0.8] },
    { t: 1, rgba: [0.16, 0.24, 0.06, 0] },
  ],
  minPower: 0.8,
  maxPower: 3.2,
  emitBox: 0.04,
  gravity: [0, -6.4, 0],
  drag: [
    [0, 0.4],
    [1, 1.2],
  ],
  minAngularSpeed: -2,
  maxAngularSpeed: 2,
  stretched: false,
};

export const PARTICLE_PRESETS: Record<string, ParticlePreset> = {
  [PRESET_FLAME.id]: PRESET_FLAME,
  [PRESET_SPARKS.id]: PRESET_SPARKS,
  [PRESET_EXPLOSION_FIRE.id]: PRESET_EXPLOSION_FIRE,
  [PRESET_EXPLOSION_DEBRIS.id]: PRESET_EXPLOSION_DEBRIS,
  [PRESET_FROST_MIST.id]: PRESET_FROST_MIST,
  [PRESET_ICE_SHARDS.id]: PRESET_ICE_SHARDS,
  [PRESET_ARC_SPARKS.id]: PRESET_ARC_SPARKS,
  [PRESET_ARCANE_MOTES.id]: PRESET_ARCANE_MOTES,
  [PRESET_DUST.id]: PRESET_DUST,
  [PRESET_ROCK_CHIPS.id]: PRESET_ROCK_CHIPS,
  [PRESET_NOITA_SPARK_TRAIL.id]: PRESET_NOITA_SPARK_TRAIL,
  [PRESET_NOITA_SPARK_GLITTER.id]: PRESET_NOITA_SPARK_GLITTER,
  [PRESET_NOITA_FIRE_WISP.id]: PRESET_NOITA_FIRE_WISP,
  [PRESET_NOITA_ACID_SPLASH.id]: PRESET_NOITA_ACID_SPLASH,
  [PRESET_TOXIC_SPORES.id]: PRESET_TOXIC_SPORES,
  [PRESET_TOXIC_DRIPS.id]: PRESET_TOXIC_DRIPS,
};

/** 一个档位要挂哪些系统、用多大容量 */
export interface TierParticlePlan {
  /** 主持续粒子：火焰 / 霜雾 / 电芒 / 奥术微光——具体用哪个预设由元素档案决定 */
  aura: { presetId: string; capacity: number; emitRate: number } | null;
  /** 次要粒子（火星 / 冰晶 / 电弧），低档位第一个被砍 */
  sparks: { presetId: string; capacity: number; emitRate: number } | null;
  /** 尾迹采样点数（0 = 不画尾迹） */
  trailPoints: number;
  /** 尾迹带宽度 */
  trailWidth: number;
}

/**
 * 档位计划表：降级顺序在这里被写死。
 * full  → 主粒子 + 次要粒子 + 长尾迹
 * lite  → 主粒子（低密度）+ 短尾迹（无次要粒子）
 * minimal → 只有核心光点，连尾迹都不画
 */
export const TIER_PLANS: Record<VfxTier, TierParticlePlan> = {
  full: {
    aura: { presetId: PRESET_FLAME.id, capacity: 130, emitRate: 120 },
    sparks: { presetId: PRESET_SPARKS.id, capacity: 60, emitRate: 55 },
    trailPoints: 26,
    trailWidth: 0.62,
  },
  lite: {
    aura: { presetId: PRESET_FLAME.id, capacity: 70, emitRate: 52 },
    sparks: null,
    trailPoints: 16,
    trailWidth: 0.46,
  },
  minimal: {
    aura: null,
    sparks: null,
    trailPoints: 0,
    trailWidth: 0,
  },
};

/** 档位粒子额度的唯一来源：容量相加，避免两处数字对不上 */
export interface ParticleCostTable {
  full: number;
  lite: number;
  minimal: number;
}

function planCost(plan: TierParticlePlan): number {
  return (plan.aura?.capacity ?? 0) + (plan.sparks?.capacity ?? 0);
}

export const TIER_PARTICLE_COST: ParticleCostTable = {
  full: planCost(TIER_PLANS.full),
  lite: planCost(TIER_PLANS.lite),
  minimal: planCost(TIER_PLANS.minimal),
};

/** 构建参数：允许调用方覆盖容量/发射率/尺寸，并注入逐粒子的初始方向 */
export interface BuildSystemOptions {
  capacity?: number;
  emitRate?: number;
  /** 尺寸倍数：爆炸按半径放大 */
  sizeScale?: number;
  /** 一次性爆发模式：关闭持续发射，改由 manualEmitCount 手动发射 */
  burst?: boolean;
  /** 逐粒子初始方向（世界空间，方向向量会被引擎乘上 emitPower） */
  direction?: (directionToUpdate: Vector3Type) => void;
  /**
   * 下面这组是「按原版发射器参数覆盖预设」的入口。
   * Noita 对照复现必须能逐字段覆盖寿命/尺寸/初速（原版 XML 里每个发射器都自带这些值），
   * 否则只能改预设常量，等于把测量值硬编码成常量表。
   */
  minLife?: number;
  maxLife?: number;
  minSize?: number;
  maxSize?: number;
  minPower?: number;
  maxPower?: number;
  gravity?: readonly [number, number, number];
}

/**
 * 粒子系统的基准 updateSpeed（秒/帧）。
 *
 * 引擎默认 0.01 会让粒子寿命慢 40%，所以统一用 1/60；暂停门控（VfxPool.setFrozen）
 * 也需要知道「未冻结时的基准值」才能正确恢复，因此把它提成常量而不是散落的字面量。
 */
export const PARTICLE_UPDATE_SPEED = 1 / 60;

/**
 * 把预设翻译成一个 ParticleSystem。
 * 注意：这里**每次调用都会新建一个系统**，所以只应由「bundle 创建」或「池的空位」调用，
 * 绝不能在每次施法路径上调（见 VfxPool 的复用统计）。
 */
export function buildParticleSystem(
  scene: Scene,
  presetId: string,
  texture: BaseTexture | null,
  options: BuildSystemOptions = {},
): ParticleSystem {
  const preset = PARTICLE_PRESETS[presetId];
  if (!preset) throw new Error("未知粒子预设: " + presetId);

  const capacity = Math.max(8, Math.round(options.capacity ?? preset.capacity));
  const sizeScale = options.sizeScale ?? 1;
  const system = new ParticleSystem("vfx." + preset.id, capacity, scene);

  if (texture) system.particleTexture = texture;
  system.emitter = new Vector3(0, 0, 0);
  // 世界空间：粒子出生后不再跟随发射器，火球飞走自然留下尾焰
  system.isLocal = false;

  const box = preset.emitBox;
  system.minEmitBox = new Vector3(-box, -box, -box);
  system.maxEmitBox = new Vector3(box, box, box);

  system.minSize = (options.minSize ?? preset.minSize) * sizeScale;
  system.maxSize = (options.maxSize ?? preset.maxSize) * sizeScale;
  system.minLifeTime = options.minLife ?? preset.minLife;
  system.maxLifeTime = options.maxLife ?? preset.maxLife;
  system.minEmitPower = options.minPower ?? preset.minPower;
  system.maxEmitPower = options.maxPower ?? preset.maxPower;
  system.minAngularSpeed = preset.minAngularSpeed;
  system.maxAngularSpeed = preset.maxAngularSpeed;
  const gravity = options.gravity ?? preset.gravity;
  system.gravity = new Vector3(gravity[0], gravity[1], gravity[2]);
  system.blendMode = ParticleSystem.BLENDMODE_ADD;
  // updateSpeed 用 1/60 秒/帧，让粒子寿命与真实时间一致（引擎默认 0.01 会慢 40%）
  system.updateSpeed = PARTICLE_UPDATE_SPEED;

  for (const stop of preset.colors) {
    system.addColorGradient(stop.t, new Color4(stop.rgba[0], stop.rgba[1], stop.rgba[2], stop.rgba[3]));
  }
  for (const [t, factor] of preset.sizeCurve) {
    system.addSizeGradient(t, factor);
  }
  for (const [t, factor] of preset.drag) {
    system.addDragGradient(t, factor);
  }
  if (preset.stretched) {
    // 沿速度方向拉长：火星才会「划」出去而不是一个个圆点平移
    system.billboardMode = ParticleSystem.BILLBOARDMODE_STRETCHED;
  }

  if (options.burst) {
    system.emitRate = 0;
    system.manualEmitCount = 0;
  } else {
    system.emitRate = options.emitRate ?? preset.emitRate;
  }

  const direction = options.direction ?? sphereDirection;
  system.startDirectionFunction = (_worldMatrix, directionToUpdate) => {
    direction(directionToUpdate);
  };

  return system;
}

/**
 * 均匀球面方向（默认发射方向）。
 * 直接对 x/y/z 各取随机数再归一化会在球面上分布不均（角落偏多），
 * 这里用「方向 + 均匀 cos 仰角」的经典做法保证均匀。
 */
export function sphereDirection(out: Vector3Type): void {
  const z = Math.random() * 2 - 1;
  const angle = Math.random() * Math.PI * 2;
  const r = Math.sqrt(Math.max(0, 1 - z * z));
  out.set(r * Math.cos(angle), z, r * Math.sin(angle));
}

/**
 * 在已建好的系统上热改尺寸（复用时用）。
 * 爆炸的粒子大小要跟着 explosion radius 走，但系统是池化复用的，
 * 不能为了不同半径重新 build 一个系统——那等于每次爆炸都新建粒子系统。
 */
export function applyPresetSizeScale(system: ParticleSystem, presetId: string, sizeScale: number): void {
  const preset = PARTICLE_PRESETS[presetId];
  if (!preset) return;
  const scale = Math.max(0.1, sizeScale);
  system.minSize = preset.minSize * scale;
  system.maxSize = preset.maxSize * scale;
}

/**
 * 把一个**池化复用的**系统复位回预设基准（归还池时调用）。
 *
 * 为什么需要显式复位：Babylon 的 `ParticleSystem.reset()` 只清空 `_particles` / `_stockParticles`，
 * 玩家改过的「发射方向函数 / 尺寸基准 / 颜色阶梯」全都留在系统上。实测：
 * 地形命中的锥形喷溅把 `startDirectionFunction` 改成锥形后，下一次爆炸复用同一个系统，
 * 爆炸火星仍然只朝一个锥角喷（实测方向区间 [-0.99, 1.00] → [0.45, 1.55]），
 * 而且 `applyPresetSizeScale` 如果按倍率改写还会在复用中逐次累乘（ISSUE-20261029-064）。
 *
 * 因此这里把「池化期间会被外部改写的三样东西」一次性复位：
 *   ① 方向函数 → 回到球面均匀（sphereDirection）；
 *   ② 尺寸 → 回到预设绝对值（不是乘上一个新倍率）；
 *   ③ 颜色阶梯 → 按预设重建（先按现有阶梯逐个移除）。
 *
 * 注：Babylon 8 没有公开 `getColorGradients()`，这里防御性地读一次私有字段拿到「现有阶梯位置」；
 * 拿不到时退化为只移除预设自带的阶梯位置（不影响正常路径，因为预设阶梯就是全部现有阶梯）。
 */
export function resetSystemToPreset(system: ParticleSystem, presetId: string): void {
  const preset = PARTICLE_PRESETS[presetId];
  if (!preset) return;

  // ① 方向函数：回到「均匀球面」，不能留着上一次特效的锥形/定向函数
  system.startDirectionFunction = (_worldMatrix, directionToUpdate) => {
    sphereDirection(directionToUpdate);
  };

  // ② 尺寸基准：写绝对值，绝不写成「在当前值上乘倍率」（否则复用会累乘）
  system.minSize = preset.minSize;
  system.maxSize = preset.maxSize;

  // ③ 颜色阶梯：先移除现有的，再按预设重建，保证复用后的配色与新建时完全一致
  const internals = system as unknown as { _colorGradients?: Array<{ gradient: number }> };
  const existing = internals._colorGradients?.map((gradient) => gradient.gradient) ?? preset.colors.map((stop) => stop.t);
  for (const at of existing) system.removeColorGradient(at);
  for (const stop of preset.colors) {
    system.addColorGradient(stop.t, new Color4(stop.rgba[0], stop.rgba[1], stop.rgba[2], stop.rgba[3]));
  }
}
