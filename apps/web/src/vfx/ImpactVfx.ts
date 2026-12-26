/**
 * 短命特效统一层：爆炸 / 元素命中 / 冻结 / 传送 / 挖掘冲击。
 *
 * 上一轮这里叫 ExplosionVfx（只会画火焰爆炸）。本轮把它泛化成「一种按时间播放、
 * 到点归还资源的事件特效」，因为这几类表现其实是同一套机制：
 *
 *   池化网格（闪光 / 冲击壳 / 贴地环）+ 池化一次性粒子系统 + 统一的时间曲线 + 到点释放。
 *
 * 设计约束：
 * 1. 所有数值都从**外部给的数据**来：爆炸半径来自事件，命中强度来自元素档案，
 *    挖掘碎屑量来自事件里的 cellsRemoved——VFX 不推导任何规则结果。
 * 2. 闪光/冲击环用池化网格（模板 clone + 材质缓存），粒子用池化系统，
 *    所以连续命中不会新建材质、也不会触发 shader 编译。
 * 3. 数量上限：爆炸类与命中类分别按预算截断，挤掉最老的而不是丢掉最新的——
 *    玩家刚打中的那一下永远要能看见。
 */
import type { Mesh, ParticleSystem } from "@babylonjs/core";
import type { ElementHitStyle } from "./ElementPresets";
import { explosionParticleCount, impactFlashScale, type VfxBudgetConfig } from "./VfxBudget";
import {
  PRESET_ARC_SPARKS,
  PRESET_DUST,
  PRESET_EXPLOSION_DEBRIS,
  PRESET_EXPLOSION_FIRE,
  PRESET_FROST_MIST,
  PRESET_ICE_SHARDS,
  PRESET_ROCK_CHIPS,
  PRESET_ARCANE_MOTES,
  applyPresetSizeScale,
  PARTICLE_PRESETS,
} from "./ParticlePresets";
import { setEmitterPosition, type VfxMeshKind, type VfxPool } from "./VfxPool";
import type { VfxTeleportVariant, VfxVec3 } from "./types";

/** 爆炸参考半径：粒子数量与尺寸都相对它缩放 */
const REFERENCE_RADIUS = 2.4;

/** 火焰爆炸配色：白热 → 暖金 → 暗橙 */
const FIRE_FLASH_TINT = "#fff6e0";
const FIRE_SHELL_TINT = "#ffd27a";
const FIRE_RING_TINT = "#ffb04a";

/** 尘土配色：挖掘不该看起来像爆炸，所以整体压暗、去饱和 */
const DUST_FLASH_TINT = "#f0e6cf";
const DUST_SHELL_TINT = "#cbb896";
const DUST_RING_TINT = "#b49a72";

/** 冰霜 / 传送的固定色（元素档案里没有「冻结环」这种条目，就近取色） */
const FROST_RING_TINT = "#9fe4ff";
const TELEPORT_TINT = "#c9a6ff";

export type ExplosionStyle = "fire" | "dust";

/** 传送变体直接复用 types 里的定义，避免两处枚举漂移 */
export type TeleportVariant = VfxTeleportVariant;

interface MeshAnim {
  mesh: Mesh;
  kind: "flash" | "shell" | "groundRing";
  /** 归还资源池时用的模板种类（kind 是动画语义，不直接等于池里的种类） */
  meshKind: VfxMeshKind;
  fromScale: number;
  toScale: number;
  ttl: number;
  startVisibility: number;
  /** 贴地网格的 y 轴抬升：不同特效需要不同的贴地高度 */
  yLift: number;
}

interface Burst {
  presetId: string;
  system: ParticleSystem;
  /**
   * 这次爆发**声明发射**的粒子数（manualEmitCount 的原值）。
   *
   * 为什么要自己存一份：Babylon 在发射完一批后会清掉 manualEmitCount，
   * 事后读它永远是「没有发行过」，旧实现因此得到一个恒为 0 的死字段（ISSUE-20261029-065 同类口径问题）。
   * 存原值才能让统计解释得通，也才能被单测校验。
   */
  emitted: number;
}

interface ImpactItem {
  born: number;
  ttl: number;
  /** 分类只用于统计与配额（爆炸类和命中类的上限不同） */
  group: "explosion" | "impact";
  anims: MeshAnim[];
  bursts: Burst[];
}

/** 爆炸的逐法术覆盖参数（见 spawnExplosion 的 override 说明） */
export interface ExplosionOverride {
  fireCount?: number;
  debrisCount?: number;
  flashTint?: string;
  shellTint?: string;
  ringTint?: string;
  /** 主粒子预设；null 表示这次爆炸不喷主粒子（例如纯液体飞溅） */
  mainPresetId?: string;
  /** 碎屑预设；null = 不产生碎屑（原版酸液弹就没有硬碎屑） */
  chipPresetId?: string | null;
}

export class ImpactVfx {
  private readonly pool: VfxPool;
  private readonly items: ImpactItem[] = [];

  constructor(pool: VfxPool) {
    this.pool = pool;
  }

  /** 全部活跃特效数量 */
  get activeCount(): number {
    return this.items.length;
  }

  /** 爆炸类（含挖掘爆炸）：受 maxExplosions 限制 */
  get activeExplosions(): number {
    let count = 0;
    for (const item of this.items) if (item.group === "explosion") count += 1;
    return count;
  }

  /** 命中类（命中/冻结/传送/地形直击）：受 maxImpacts 限制 */
  get activeImpacts(): number {
    let count = 0;
    for (const item of this.items) if (item.group === "impact") count += 1;
    return count;
  }

  /** 引擎侧真实活跃粒子数（所有短命特效相加） */
  get activeParticles(): number {
    let total = 0;
    for (const item of this.items) for (const burst of item.bursts) total += burst.system.getActiveCount();
    return total;
  }

  /** 当前活跃的粒子系统数量（性能面板用） */
  get activeSystems(): number {
    let count = 0;
    for (const item of this.items) count += item.bursts.length;
    return count;
  }

  /**
   * 短命特效「声明发射」的粒子总数（一次性爆发量的真实值）。
   *
   * 口径说明（ISSUE-20261029-065）：**这些粒子不计入 `particleBudget`**。
   * 预算表只覆盖「持续发射」的投射物 bundle（particleBudget 的分子是档位容量估算），
   * 一次性爆发由 maxExplosions / maxImpacts 两个并发配额封顶，再叠加单次爆炸的
   * maxExplosionFire / maxExplosionDebris 夹紧——三条硬上限已经能防爆屏，
   * 把它们再塞进持续预算只会让「一次爆炸」把持续预算吃光、误降级所有投射物。
   * 所以这里只作为**可解释性统计**暴露（getStats().impactParticles），不参与 pressure 计算。
   */
  get emittedBurstParticles(): number {
    let total = 0;
    for (const item of this.items) for (const burst of item.bursts) total += burst.emitted;
    return total;
  }

  /**
   * 爆炸。
   * @param radius 规则层给出的爆炸半径（米），视觉参数全部按它缩放
   * @param qualityScale 0..1 的质量系数，来自全局预算压力
   * @param style fire = 火焰爆炸；dust = 挖掘/地形被挖穿（没有火，只有土与碎石）
   */
  spawnExplosion(
    position: VfxVec3,
    radius: number,
    time: number,
    budget: VfxBudgetConfig,
    qualityScale = 1,
    style: ExplosionStyle = "fire",
    /** 强度系数：挖掘按被挖掉的格子数放大碎屑量（只影响数量，不影响并发语义） */
    intensity = 1,
    /**
     * 法术专属覆盖（Noita 对照复现用）。
     * 原版每个法术的爆炸参数是各自不同的：火球有 4–10 颗火星、酸液弹 sparks_enabled=0 只有液体，
     * 所以这里允许调用方按描述符覆盖数量、配色与用的粒子预设，而不用改预算公式。
     */
    override?: ExplosionOverride,
  ): void {
    const counts = explosionParticleCount(radius, budget, qualityScale, REFERENCE_RADIUS);
    const strength = Math.min(1.8, Math.max(0.4, intensity));
    const sizeScale = Math.min(1.6, Math.max(0.6, radius / REFERENCE_RADIUS));
    const anims: MeshAnim[] = [];
    const bursts: Burst[] = [];

    const flashTint = override?.flashTint ?? (style === "fire" ? FIRE_FLASH_TINT : DUST_FLASH_TINT);
    const shellTint = override?.shellTint ?? (style === "fire" ? FIRE_SHELL_TINT : DUST_SHELL_TINT);
    const ringTint = override?.ringTint ?? (style === "fire" ? FIRE_RING_TINT : DUST_RING_TINT);

    // 1. 瞬时闪光：极短、极亮，负责「这一刻发生了什么」的第一读感
    anims.push(
      this.acquireAnim("glow", "glow", flashTint, position, "flash", {
        yLift: 0,
        fromScale: radius * 1.2,
        toScale: radius * 3.4,
        ttl: 0.14,
        startVisibility: style === "fire" ? 1 : 0.8,
      }),
    );
    // 2. 冲击壳：面向摄像机的环形卡片，让爆炸在 3D 里有体积感
    anims.push(
      this.acquireAnim("ringCard", "ring", shellTint, position, "shell", {
        yLift: 0.4,
        fromScale: radius * 0.7,
        toScale: radius * 2.6,
        ttl: 0.3,
        startVisibility: 0.95,
      }),
    );
    // 3. 地面冲击波：贴地的水平环，读得出「波及到哪」
    anims.push(
      this.acquireAnim("groundRing", "ring", ringTint, position, "groundRing", {
        yLift: 0.09,
        fromScale: radius * 1.1,
        toScale: radius * 2.5,
        ttl: 0.36,
        startVisibility: 0.9,
      }),
    );

    // 4. 主体粒子：火焰爆炸是火 + 火星，挖掘是土 + 碎石
    const mainPreset = PARTICLE_PRESETS[override?.mainPresetId ?? (style === "fire" ? PRESET_EXPLOSION_FIRE.id : PRESET_DUST.id)];
    const chipPreset = override?.chipPresetId === null
      ? null
      : PARTICLE_PRESETS[override?.chipPresetId ?? (style === "fire" ? PRESET_EXPLOSION_DEBRIS.id : PRESET_ROCK_CHIPS.id)];
    // 数量上下都要夹住：预算上限保证「一发法术不会刷出几千粒子」
    // 描述符给了原版数量时以它为准（但仍然夹在预算上限内，防止原版高数值直接冲破预算）
    const rawFire = override?.fireCount ?? counts.fire * strength;
    const rawChip = override?.debrisCount ?? counts.debris * strength;
    const mainCount = Math.min(budget.maxExplosionFire, Math.max(0, Math.round(rawFire)));
    const chipCount = chipPreset ? Math.min(budget.maxExplosionDebris, Math.max(0, Math.round(rawChip))) : 0;
    if (mainPreset && mainCount > 0) bursts.push(this.acquireBurst(mainPreset.id, position, mainCount, sizeScale));
    if (chipPreset && chipCount > 0) bursts.push(this.acquireBurst(chipPreset.id, position, chipCount, sizeScale));

    this.items.push({
      born: time,
      // 寿命取「最长的粒子寿命」而不是最长网格动画：网格先消失、余烬最后灭
      ttl: Math.max(chipPreset?.maxLife ?? 0, mainPreset?.maxLife ?? 0.4) + 0.15,
      group: "explosion",
      anims,
      bursts,
    });
  }

  /**
   * 元素命中反馈（projectile-hit 的表现）。
   * 强度来自元素档案的 hit.weight，尺寸跟着投射物半径走。
   */
  spawnElementHit(position: VfxVec3, hit: ElementHitStyle, projectileRadius: number, time: number): void {
    const scale = impactFlashScale(projectileRadius) * hit.weight;
    const anims: MeshAnim[] = [];
    const bursts: Burst[] = [];

    anims.push(
      this.acquireAnim("glow", "glow", hit.flashTint, position, "flash", {
        yLift: 0,
        fromScale: scale * 0.5,
        toScale: scale * 1.9,
        ttl: 0.12,
        startVisibility: 1,
      }),
    );
    // 冲击环：命中也要有「打到东西」的推力感，但比爆炸小一圈
    anims.push(
      this.acquireAnim("ringCard", "ring", hit.ringTint, position, "shell", {
        yLift: 0.2,
        fromScale: scale * 0.4,
        toScale: scale * 1.5,
        ttl: 0.2,
        startVisibility: 0.8,
      }),
    );

    if (hit.debrisPreset) {
      bursts.push(this.acquireBurst(hit.debrisPreset, position, Math.round(hit.debrisCount * hit.weight), 0.55));
    }
    // 元素语言：冰霜多一层冷雾与霜环，雷系多一层电弧闪光，奥术多几颗微光
    if (hit.extra === "frost") {
      bursts.push(this.acquireBurst(PRESET_FROST_MIST.id, position, 14, 0.7));
      anims.push(
        this.acquireAnim("groundRing", "ring", FROST_RING_TINT, position, "groundRing", {
          yLift: 0.07,
          fromScale: scale * 0.5,
          toScale: scale * 2.2,
          ttl: 0.34,
          startVisibility: 0.75,
        }),
      );
    } else if (hit.extra === "arc") {
      bursts.push(this.acquireBurst(PRESET_ARC_SPARKS.id, position, 20, 0.6));
    } else if (hit.extra === "motes") {
      bursts.push(this.acquireBurst(PRESET_ARCANE_MOTES.id, position, 10, 0.8));
    }

    this.items.push({ born: time, ttl: 0.95, group: "impact", anims, bursts });
  }

  /**
   * 冻结反馈：命中点炸开一圈霜环 + 冰晶 + 冷雾。
   *
   * **注意**：冻结是否生效由规则层决定，VFX 只是「把已知的冻结演出来」。
   * 核心目前还没有 frozen/减速状态，所以这个方法暂时由集成层在拿到信号后调用
   * （见 README 的接入说明）；冰系命中本身走的是 spawnElementHit 的 extra="frost"。
   *
   * @param duration 霜环停留时间（秒）：持续冻结时给长一点，瞬时减速给短一点
   */
  spawnFreeze(position: VfxVec3, radius: number, duration: number, time: number): void {
    const held = Math.min(3, Math.max(0.25, duration));
    const scale = Math.max(0.6, radius);
    const anims: MeshAnim[] = [];
    const bursts: Burst[] = [];

    // 霜环：先快速撑开，再慢慢收住（toScale 与 ttl 拉开，读起来像「冻住了」）
    anims.push(
      this.acquireAnim("groundRing", "ring", FROST_RING_TINT, position, "groundRing", {
        yLift: 0.08,
        fromScale: scale * 0.6,
        toScale: scale * 1.9,
        ttl: held,
        startVisibility: 0.8,
      }),
    );
    // 结晶壳：竖直的六边形错觉靠环形贴图 + 卡面向摄像机
    anims.push(
      this.acquireAnim("ringCard", "ring", FROST_RING_TINT, position, "shell", {
        yLift: 0.3,
        fromScale: scale * 0.9,
        toScale: scale * 1.15,
        ttl: held * 0.7,
        startVisibility: 0.7,
      }),
    );
    bursts.push(this.acquireBurst(PRESET_FROST_MIST.id, position, 18, Math.min(1.4, scale * 0.8)));
    bursts.push(this.acquireBurst(PRESET_ICE_SHARDS.id, position, 12, 0.8));

    // ttl 只比霜环略长一点：冰晶雾散完就该整组回收，不留残影
    this.items.push({ born: time, ttl: held + 0.9, group: "impact", anims, bursts });
  }

  /**
   * 传送：消失（向内收 + 闪光收缩）与出现（向外扩 + 闪光撑开）。
   * 同一套网格反向播放曲线即可，不需要第二套资源。
   */
  spawnTeleport(position: VfxVec3, variant: TeleportVariant, time: number): void {
    const vanish = variant === "vanish";
    // 传送是「瞬间位移」，读感必须足够炸：尺寸给到 ~2m 级别，否则在 16m 视距下只剩一个小点
    const scale = vanish ? 2.1 : 1.6;
    const anims: MeshAnim[] = [];
    const bursts: Burst[] = [];

    anims.push(
      this.acquireAnim("glow", "glow", TELEPORT_TINT, position, "flash", {
        yLift: 0,
        fromScale: vanish ? scale * 1.6 : scale * 0.4,
        toScale: vanish ? scale * 0.1 : scale * 2.6,
        ttl: 0.26,
        startVisibility: 1,
      }),
    );
    // 竖直的传送门环：消失时收、出现时张
    anims.push(
      this.acquireAnim("ringCard", "ring", TELEPORT_TINT, position, "shell", {
        yLift: 0.55,
        fromScale: vanish ? scale * 1.9 : scale * 0.3,
        toScale: vanish ? scale * 0.15 : scale * 1.7,
        ttl: 0.3,
        startVisibility: 0.85,
      }),
    );
    anims.push(
      this.acquireAnim("groundRing", "ring", TELEPORT_TINT, position, "groundRing", {
        yLift: 0.06,
        fromScale: vanish ? scale * 1.4 : scale * 0.4,
        toScale: vanish ? scale * 0.2 : scale * 1.5,
        ttl: 0.34,
        startVisibility: 0.7,
      }),
    );

    // 消失用「低初速」的微光（看起来被吸住），出现用稍高初速（向外迸开）
    const system = this.pool.acquireBurstSystem(PRESET_ARCANE_MOTES.id);
    applyPresetSizeScale(system, PRESET_ARCANE_MOTES.id, 0.9);
    setEmitterPosition(system, position);
    const emitted = vanish ? 22 : 28;
    system.manualEmitCount = emitted;
    system.start();
    bursts.push({ presetId: PRESET_ARCANE_MOTES.id, system, emitted });

    this.items.push({ born: time, ttl: 1, group: "impact", anims, bursts });
  }

  /**
   * 地形直击（terrain-hit）：弹丸被地形挡下。
   * 碎屑朝表面法线方向锥形喷出——法线来自事件，VFX 不推导命中面。
   */
  spawnTerrainHit(position: VfxVec3, normalX: number, normalZ: number, scale: number, time: number): void {
    const strength = Math.max(0.5, Math.min(2, scale));
    const normal: Vector3Like = normalizeNormal(normalX, normalZ);
    const anims: MeshAnim[] = [];
    const bursts: Burst[] = [];

    anims.push(
      this.acquireAnim("glow", "glow", DUST_FLASH_TINT, position, "flash", {
        yLift: 0,
        fromScale: strength * 0.4,
        toScale: strength * 1.2,
        ttl: 0.1,
        startVisibility: 0.75,
      }),
    );

    const dust = this.acquireBurst(PRESET_DUST.id, position, Math.round(10 * strength), 0.6);
    applyConeDirection(dust.system, normal, 0.55);
    bursts.push(dust);

    const chips = this.acquireBurst(PRESET_ROCK_CHIPS.id, position, Math.round(12 * strength), 0.7);
    applyConeDirection(chips.system, normal, 0.35);
    bursts.push(chips);

    this.items.push({ born: time, ttl: 1.1, group: "impact", anims, bursts });
  }

  /**
   * 地形爆炸（terrain-explosion）：法术炸掉一块地形。
   * 碎屑量随事件里的 cellsRemoved 缩放（**只是视觉权重**，VFX 不知道也不推断破坏规则）。
   */
  spawnTerrainExplosion(
    position: VfxVec3,
    radius: number,
    cellsRemoved: number,
    time: number,
    budget: VfxBudgetConfig,
    qualityScale = 1,
  ): void {
    // 被挖掉的格子越多 → 碎石越猛；这**只是视觉权重**，VFX 不知道也不推断破坏规则
    const intensity = 0.5 + Math.min(1.3, Math.max(0, cellsRemoved) / 24);
    this.spawnExplosion(position, radius, time, budget, qualityScale, "dust", intensity);
  }

  update(time: number): void {
    for (let i = this.items.length - 1; i >= 0; i -= 1) {
      const item = this.items[i];
      const age = time - item.born;

      for (const anim of item.anims) {
        const progress = Math.min(1, age / anim.ttl);
        // easeOutQuad：冲击波一开始就该「炸开」，尾巴慢慢停
        const eased = 1 - (1 - progress) * (1 - progress);
        anim.mesh.scaling.setAll(anim.fromScale + (anim.toScale - anim.fromScale) * eased);
        anim.mesh.visibility = anim.startVisibility * Math.pow(1 - progress, 1.3);
        if (progress >= 1) anim.mesh.isVisible = false;
      }

      if (age >= item.ttl) {
        this.releaseItem(item);
        this.items.splice(i, 1);
      }
    }
  }

  /**
   * 挤出最老的一次特效，给新的腾位置。
   * 为什么不丢新的：这是玩家「刚刚打中/刚刚施法」的反馈，丢新会让命中读不出来；
   * 丢旧的只是提前结束上一发的余烬。
   */
  evictOldest(group: ImpactItem["group"]): void {
    for (let i = 0; i < this.items.length; i += 1) {
      if (this.items[i].group !== group) continue;
      this.releaseItem(this.items[i]);
      this.items.splice(i, 1);
      return;
    }
  }

  /** 清空所有短命特效（重开局 / 暂停清场用） */
  reset(): void {
    for (const item of this.items) this.releaseItem(item);
    this.items.length = 0;
  }

  private releaseItem(item: ImpactItem): void {
    for (const anim of item.anims) this.pool.releaseMesh(anim.meshKind, anim.mesh);
    for (const burst of item.bursts) this.pool.releaseBurstSystem(burst.presetId, burst.system);
  }

  /** 借一个网格并配置成一段「长大/缩小」的动画 */
  private acquireAnim(
    meshKind: "glow" | "ringCard" | "groundRing",
    texture: "glow" | "ring",
    tint: string,
    position: VfxVec3,
    kind: MeshAnim["kind"],
    config: { yLift: number; fromScale: number; toScale: number; ttl: number; startVisibility: number },
  ): MeshAnim {
    const mesh = this.pool.acquireMesh(meshKind);
    mesh.material = this.pool.getAdditiveMaterial(texture, tint);
    mesh.position.set(position.x, Math.max(config.yLift, position.y + config.yLift), position.z);
    mesh.isVisible = true;
    mesh.visibility = config.startVisibility;
    mesh.scaling.setAll(config.fromScale);
    return {
      mesh,
      kind,
      meshKind,
      fromScale: config.fromScale,
      toScale: config.toScale,
      ttl: config.ttl,
      startVisibility: config.startVisibility,
      yLift: config.yLift,
    };
  }

  /** 借一个一次性粒子系统并立刻按数量爆发 */
  private acquireBurst(presetId: string, position: VfxVec3, count: number, sizeScale: number): Burst {
    const system = this.pool.acquireBurstSystem(presetId);
    applyPresetSizeScale(system, presetId, sizeScale);
    setEmitterPosition(system, position);
    const emitted = Math.max(0, Math.round(count));
    system.manualEmitCount = emitted;
    system.start();
    return { presetId, system, emitted };
  }
}

interface Vector3Like {
  x: number;
  y: number;
  z: number;
}

/** 地形法线只有 x/z 两个分量（地表是水平的），这里补齐成三维并归一化 */
function normalizeNormal(normalX: number, normalZ: number): Vector3Like {
  const length = Math.hypot(normalX, normalZ);
  if (length < 1e-4) return { x: 0, y: 1, z: 0 };
  return { x: normalX / length, y: 0.35, z: normalZ / length };
}

/**
 * 给一次性爆发系统套一个「锥形」初速：碎屑应该朝法线方向喷，而不是均匀炸成一个球。
 * spread 越大锥角越宽；这里的抖动系数与元素粒子用的量级一致，视觉上不会跳变。
 */
function applyConeDirection(system: ParticleSystem, normal: Vector3Like, spread: number): void {
  const jitter = spread * 2;
  system.startDirectionFunction = (_worldMatrix, directionToUpdate) => {
    directionToUpdate.set(
      normal.x + (Math.random() - 0.5) * jitter,
      normal.y + (Math.random() - 0.5) * jitter,
      normal.z + (Math.random() - 0.5) * jitter,
    );
  };
}
