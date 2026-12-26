/**
 * 单个投射物的完整特效 bundle（元素无关）：发光核心 + 外晕 + 主持续粒子 + 次要粒子 + 尾迹。
 *
 * 上一轮这里叫 FireballVfx，所有参数都写死在火球上；本轮改成「一份通用表现 + 元素档案」：
 * 火焰/冰霜/闪电/奥术共用同一套代码路径，差别只在 ElementPresets 里那张表。
 *
 * 生命周期：spawn(element, ...) → 每帧 sync()/update() → despawn() → isIdle() 后回池。
 * bundle 由 VfxManager 池化复用，所以「施法」路径上不会新建材质/贴图；
 * 唯一可能新建的情况是「同一个 bundle 被另一种元素复用」——粒子系统按预设绑定，
 * 这时必须换系统（dispose 旧的 + 建新的），这是元素切换的固有代价，不是每帧成本。
 *
 * 与规则层的关系：这里**只读**位置/速度/半径/元素，不做任何判定。
 */
import { Mesh, Vector3, type ParticleSystem, type Scene } from "@babylonjs/core";
import { getElementProfile, scaleProfileToTier, type ElementProfile, type ElementTrailStyle } from "./ElementPresets";
import { TIER_PLANS } from "./ParticlePresets";
import {
  descriptorTierPlan,
  type NoitaEmitterDirection,
  type NoitaSpellVfxDescriptor,
  type NoitaTierPlan,
} from "./noita/NoitaSpellVfx";
import { TrailVfx } from "./TrailVfx";
import { setEmitterPosition, type VfxPool } from "./VfxPool";
import type { VfxTier, VfxVec3 } from "./types";

export class ProjectileVfx {
  readonly projectileId: number;
  private readonly scene: Scene;
  private readonly pool: VfxPool;
  private readonly coreMesh: Mesh;
  private readonly haloMesh: Mesh;
  private aura: ParticleSystem | null = null;
  private sparks: ParticleSystem | null = null;
  /** 当前粒子系统绑定的预设 id：元素切换时用来判断要不要换系统 */
  private auraPresetId = "";
  private sparksPresetId = "";
  private trail: TrailVfx | null = null;
  private tier: VfxTier;
  private profile: ElementProfile = getElementProfile("arcane");
  /**
   * Noita 对照复现描述符（有值时优先级高于元素档案）。
   * 为什么允许两者共存：元素档案负责「没有对照法术时」的通用表现，
   * 描述符负责「这个具体法术在 Noita 里长什么样」——后者绝不能退化成元素通用表现。
   */
  private noita: NoitaSpellVfxDescriptor | null = null;
  /** 描述符档位下的主发射率（每帧 sync 直接复用，避免每帧重算档位计划） */
  private noitaAuraRate = 0;
  private active = false;
  private disposed = false;
  private bornAt = 0;
  /** 每颗投射物的脉动相位不同，多个弹同屏时不会整齐划一地闪 */
  private readonly pulsePhase = Math.random() * Math.PI * 2;
  private readonly position: VfxVec3 = { x: 0, y: 0, z: 0 };
  private readonly velocity: VfxVec3 = { x: 0, y: 0, z: 1 };
  private radius = 0.3;
  private speed = 0;

  constructor(projectileId: number, scene: Scene, pool: VfxPool, tier: VfxTier) {
    this.projectileId = projectileId;
    this.scene = scene;
    this.pool = pool;
    this.tier = tier;

    this.coreMesh = pool.acquireMesh("glow");
    this.coreMesh.name = "vfx.proj.core." + projectileId;
    this.coreMesh.isVisible = false;

    this.haloMesh = pool.acquireMesh("glow");
    this.haloMesh.name = "vfx.proj.halo." + projectileId;
    this.haloMesh.isVisible = false;
  }

  /** 当前档位（由 VfxManager 的预算分配器决定） */
  get currentTier(): VfxTier {
    return this.tier;
  }

  /** 当前元素 id（统计/HUD 用） */
  get element(): string {
    return this.profile.id;
  }

  /** 当前绑定的 Noita 对照描述符（没有则为 null，表示走元素通用表现） */
  get descriptor(): NoitaSpellVfxDescriptor | null {
    return this.noita;
  }

  /** 当前法术 id（统计用；描述符法术优先报它自己的 spellId） */
  get spellId(): string {
    return this.noita?.spellId ?? this.profile.id;
  }

  /** 按档位估算的粒子占用量，预算分配用（不含爆炸，爆炸单独计） */
  get particleCost(): number {
    return this.particleCostAt(this.tier);
  }

  /**
   * 指定档位下的粒子占用估算（VfxBudget 的成本记账用）。
   * 描述符法术取「容量与稳态的较小值」：容量是上限，稳态才是实际会存在的粒子数。
   */
  particleCostAt(tier: VfxTier): number {
    if (this.noita) return this.noitaParticleCost(tier);
    const scaled = scaleProfileToTier(this.profile, tier);
    return scaled.auraCapacity + scaled.sparksCapacity;
  }

  /** 描述符档位下的稳态粒子估算（容量上限与稳态取小，避免高估） */
  private noitaParticleCost(tier: VfxTier): number {
    if (!this.noita) return 0;
    const plan = descriptorTierPlan(this.noita, tier);
    const estimate = (entry: NoitaTierPlan["aura"]) =>
      entry ? Math.min(entry.capacity, entry.emitRate * entry.lifeMax) : 0;
    return Math.round(estimate(plan.aura) + estimate(plan.sparks));
  }

  /** 实际活跃粒子数（引擎侧真实值，性能面板用） */
  get activeParticles(): number {
    return (this.aura?.getActiveCount() ?? 0) + (this.sparks?.getActiveCount() ?? 0);
  }

  /** 是否已经彻底结束（用于回收进池） */
  get isIdle(): boolean {
    if (this.active) return false;
    if ((this.aura?.getActiveCount() ?? 0) > 0) return false;
    if ((this.sparks?.getActiveCount() ?? 0) > 0) return false;
    if (this.trail?.isAttached) return false;
    if (this.trail?.hasGeometry) return false;
    return true;
  }

  /** 是否正在跟踪一个活着的投射物 */
  get isActive(): boolean {
    return this.active;
  }

  /**
   * 是否持有**真实尾迹对象**（不是「档位允许画尾迹」）。
   *
   * 统计口径（ISSUE-20261029-065）：`stats.trails` 旧实现按档位记数，
   * 于是 `trail.mode = "none"` 的描述符法术（例如原版火球）也会被算成一条尾迹，
   * HUD 与性能面板读到的是虚高数字。这里按对象存在与否回答，才是「真的有这条尾迹」。
   */
  get hasTrailObject(): boolean {
    return this.trail !== null;
  }

  /** 尾迹是否真的在画（有几何体）——性能面板区分「有对象」与「有画面」用 */
  get hasTrailGeometry(): boolean {
    return this.trail?.hasGeometry === true;
  }

  /**
   * 彻底复位（重开局 / 切场景前调用，不是普通 despawn）。
   *
   * 和 despawn() 的区别：despawn 只熄火，让粒子与尾迹**自然渐隐**（命中余韵，是设计要的）；
   * 真正清场时必须把「已经发出去、还在空转的粒子」一次性清掉，否则 reset 之后
   * 引擎里还留着一整片正在衰亡的粒子，画面 1.8 秒内仍有残影，而统计已经报 0
   * （ISSUE-20261029-063：8200px → 1287px 残影 vs getActiveParticleCount() = 0）。
   * 同时把网格隐藏、尾迹摘掉并清空采样点，之后由 VfxManager 决定是否释放对象。
   */
  hardReset(): void {
    this.active = false;
    this.coreMesh.isVisible = false;
    this.haloMesh.isVisible = false;
    for (const system of [this.aura, this.sparks]) {
      if (!system) continue;
      system.stop();
      // reset() 清空 _particles / _stockParticles：真的不发也不留
      system.reset();
      system.manualEmitCount = 0;
    }
    this.trail?.detach();
    this.trail?.clear();
  }

  /**
   * 切换档位。
   * 只会改发射率 / 开关系统 / 改尾迹参数，**不会**重建材质或贴图；
   * 系统按需惰性创建（每个 bundle 每个系统最多建一次），所以降级再升级不会泄漏。
   */
  setTier(tier: VfxTier): void {
    if (this.tier === tier) return;
    this.tier = tier;
    this.applyTier();
  }

  private applyTier(): void {
    if (this.noita) {
      this.applyNoitaPlan(descriptorTierPlan(this.noita, this.tier));
      return;
    }
    const plan = TIER_PLANS[this.tier];
    const scaled = scaleProfileToTier(this.profile, this.tier);

    if (plan.aura && scaled.auraCapacity > 0) {
      this.ensureAuraSystem(this.profile.aura.presetId, scaled.auraCapacity, scaled.auraEmitRate);
      if (this.aura) {
        this.aura.emitRate = this.speedScaledRate(scaled.auraEmitRate);
        if (this.active && !this.aura.isStarted()) this.aura.start();
      }
    } else if (this.aura) {
      this.aura.stop();
    }

    if (plan.sparks && scaled.sparksCapacity > 0) {
      this.ensureSparkSystem(this.profile.sparks!.presetId, scaled.sparksCapacity, scaled.sparksEmitRate);
      if (this.sparks) {
        this.sparks.emitRate = scaled.sparksEmitRate;
        if (this.active && !this.sparks.isStarted()) this.sparks.start();
      }
    } else if (this.sparks) {
      this.sparks.stop();
    }

    if (plan.trailPoints > 0) {
      this.trail ??= new TrailVfx(String(this.projectileId), this.scene, this.pool, this.profile.trail);
      // 换元素复用时只换风格（材质 + 采样参数），缓冲不重建
      this.trail.setStyle(this.profile.trail);
      this.trail.configure({
        width: this.profile.trail.width * (plan.trailWidth / TIER_PLANS.full.trailWidth),
        // 点数少一半 → 尾迹长度也折半，肉眼看是「变短」而不是「变糊」
        maxAge: this.profile.trail.maxAge * (plan.trailPoints / TIER_PLANS.full.trailPoints),
      });
    } else if (this.trail) {
      this.trail.detach();
    }
  }

  /** 惰性创建/切换主粒子系统；元素变了就换系统（旧系统 dispose 掉，不泄漏） */
  private ensureAuraSystem(presetId: string, capacity: number, emitRate: number): void {
    if (!this.aura || this.auraPresetId !== presetId) {
      // dispose(false)：贴图归池所有（同一个 glow/spark 贴图被所有系统共享），
      // 默认的 dispose(true) 会连带销毁共享贴图，导致之后所有系统 isReady() 永久为 false
      // ——换元素后「特效整个不发光」的根因就是这个。
      this.aura?.dispose(false);
      this.aura = this.pool.createOwnedSystem(presetId, {
        capacity,
        emitRate,
        direction: (out) => this.emitAuraDirection(out),
      });
      this.auraPresetId = presetId;
    }
  }

  /** 惰性创建/切换次要粒子系统 */
  private ensureSparkSystem(presetId: string, capacity: number, emitRate: number): void {
    if (!this.sparks || this.sparksPresetId !== presetId) {
      // 同上：贴图共享，不能跟着系统一起销毁
      this.sparks?.dispose(false);
      this.sparks = this.pool.createOwnedSystem(presetId, {
        capacity,
        emitRate,
        direction: (out) => this.emitSparkDirection(out),
      });
      this.sparksPresetId = presetId;
    }
  }

  /**
   * 先声明元素，再定档。
   * 必须分成两步：档位一应用就会按「当前元素」建粒子系统，
   * 如果先按默认元素建一套再换元素重建，就白白多建一次系统（还会多一次 dispose）。
   * bundle 从池里取出复用时，元素可能和上次不同，所以这步不能省。
   */
  useElement(element: string): void {
    this.profile = getElementProfile(element);
    this.applyCoreMaterials();
  }

  /**
   * 绑定 Noita 对照描述符（null = 退回元素通用表现）。
   * 必须在使用 spawn 之前调用，理由同 useElement：档位一应用就会按当前描述符建系统。
   */
  useNoitaDescriptor(descriptor: NoitaSpellVfxDescriptor | null): void {
    this.noita = descriptor;
    this.applyCoreMaterials();
  }

  /** 核心/外晕材质：描述符优先（法术专属配色），否则用元素档案 */
  private applyCoreMaterials(): void {
    const coreTint = this.noita ? this.noita.core.tint : this.profile.coreTint;
    const haloTint = this.noita ? this.noita.core.halo : this.profile.haloTint;
    // 材质按 (贴图, 色调) 池化，最多「色调种类 × 1」个，不随施法次数增长
    this.coreMesh.material = this.pool.getAdditiveMaterial("glow", coreTint);
    this.haloMesh.material = this.pool.getAdditiveMaterial("glow", haloTint);
  }

  /** 绑定到一个新投射物（bundle 从池里取出或首次使用时调用；调用前应先 useElement） */
  spawn(element: string, position: VfxVec3, velocity: VfxVec3, radius: number, time: number): void {
    this.useElement(element);

    this.position.x = position.x;
    this.position.y = position.y;
    this.position.z = position.z;
    this.velocity.x = velocity.x;
    this.velocity.y = velocity.y;
    this.velocity.z = velocity.z;
    this.speed = Math.hypot(velocity.x, velocity.y, velocity.z);
    this.radius = Math.max(0.05, radius);
    this.bornAt = time;
    this.active = true;

    this.coreMesh.isVisible = true;
    this.haloMesh.isVisible = true;
    this.applyTier();
    this.trail?.attach(this.position, time);
  }

  /** 每帧用投射物状态对齐特效；速度和方向实时更新，追踪弹转向时尾焰自然跟随 */
  sync(position: VfxVec3, velocity: VfxVec3, radius: number, time: number): void {
    this.position.x = position.x;
    this.position.y = position.y;
    this.position.z = position.z;
    this.velocity.x = velocity.x;
    this.velocity.y = velocity.y;
    this.velocity.z = velocity.z;
    this.speed = Math.hypot(velocity.x, velocity.y, velocity.z);
    this.radius = Math.max(0.05, radius);

    if (this.aura) {
      setEmitterPosition(this.aura, this.position);
      // 描述符路径不随速度缩放发射率（原版 emit interval 是固定帧数），元素路径才缩放
      this.aura.emitRate = this.noita
        ? this.noitaAuraRate
        : this.speedScaledRate(scaleProfileToTier(this.profile, this.tier).auraEmitRate);
    }
    if (this.sparks) setEmitterPosition(this.sparks, this.position);
    // 传速度：采样器要按「速度 × dt」判瞬移，只按绝对上限会把快弹体的尾迹整条判没（ISSUE-20261029-080）
    if (this.trail && this.trail.isAttached) this.trail.update(this.position, time, this.eyeOfScene(), this.speed);
  }

  /** 投射物消失（命中/寿命结束）：熄灭粒子发射，尾迹转为渐隐 */
  despawn(): void {
    if (!this.active) return;
    this.active = false;
    this.coreMesh.isVisible = false;
    this.haloMesh.isVisible = false;
    this.aura?.stop();
    this.sparks?.stop();
    this.trail?.detach();
  }

  /** 每帧视觉更新：核心脉动、尾迹渐隐推进 */
  update(time: number, eye: VfxVec3): void {
    if (this.disposed) return;

    if (this.active) {
      const coreScale = this.noita ? this.noita.core.coreScale : this.profile.coreScale;
      const haloScale = this.noita ? this.noita.core.haloScale : this.profile.haloScale;
      const pulseAmount = this.noita ? this.noita.core.pulse : 0.08;
      const life = Math.min(1, (time - this.bornAt) / 0.08);
      const pulse = 1 + Math.sin(time * 21 + this.pulsePhase) * pulseAmount;
      // 「核心多大 / 外晕多大」由描述符或元素档案决定：火花弹小核心、火球大核心、酸液圆胖核心
      const coreDiameter = this.radius * coreScale * pulse * (0.6 + 0.4 * life);
      const haloDiameter =
        this.radius * haloScale * (1 + Math.sin(time * 13 + this.pulsePhase) * 0.12) * (0.6 + 0.4 * life);
      this.coreMesh.position.set(this.position.x, this.position.y, this.position.z);
      this.haloMesh.position.set(this.position.x, this.position.y, this.position.z);
      if (this.noita && this.noita.core.shape === "droplet") {
        // 液滴：横向略宽、纵向略扁，并缓慢翻滚，读起来是「晃动的液体」而不是亮球
        const wobble = Math.sin(time * this.noita.core.spin * 2 + this.pulsePhase) * 0.12;
        this.coreMesh.scaling.set(coreDiameter * (1 + wobble), coreDiameter * (1 - wobble * 0.6), coreDiameter);
      } else if (this.noita && this.noita.core.shape === "flameBall") {
        // 火焰团：纵向拉长 + 高频抖动，代替原版那张 additive 火焰精灵
        const jitter = 1 + Math.sin(time * 37 + this.pulsePhase) * 0.14;
        this.coreMesh.scaling.set(coreDiameter * jitter, coreDiameter * (1.25 + (jitter - 1) * 0.4), coreDiameter);
      } else {
        this.coreMesh.scaling.setAll(coreDiameter);
      }
      this.haloMesh.scaling.setAll(haloDiameter);
      this.coreMesh.visibility = 1;
      // 外晕透明度也由描述符决定（火花弹几乎不发光晕，火球一圈橙光）
      this.haloMesh.visibility = this.noita ? this.noita.core.haloOpacity : this.profile.id === "lightning" ? 0.3 : 0.42;
    } else {
      this.coreMesh.isVisible = false;
      this.haloMesh.isVisible = false;
    }

    this.trail?.update(this.active ? this.position : null, time, eye, this.active ? this.speed : 0);
  }

  private eyeOfScene(): VfxVec3 {
    const camera = this.scene.activeCamera;
    const position = camera?.globalPosition ?? Vector3.Zero();
    return { x: position.x, y: position.y, z: position.z };
  }

  /** 速度越快粒子越密（视觉上拉长尾焰），但封顶避免高速时颗粒爆量 */
  private speedScaledRate(baseRate: number): number {
    return baseRate * (0.7 + Math.min(1, this.speed / 16) * 0.6);
  }

  /**
   * 主粒子方向：按元素档案的 tailBias 逆着飞行方向喷 + 随机抖动。
   * 因为粒子系统是世界空间的（isLocal = false），粒子出生后留在原地，
   * 所以「逆速度喷 + 世界空间」组合起来，投射物转弯时尾焰会自然甩向旧航向。
   * 冰霜的 tailBias 很小 → 霜雾围着弹体散开；闪电的抖动更大 → 电芒更散。
   */
  private emitAuraDirection(out: Vector3): void {
    const bias = this.profile.aura.tailBias;
    const inverse = this.inverseHeading(bias);
    const jitter = this.profile.id === "lightning" ? 1.1 : 0.85;
    out.set(
      inverse.x + (Math.random() - 0.5) * jitter,
      inverse.y + (Math.random() - 0.5) * jitter + 0.3,
      inverse.z + (Math.random() - 0.5) * jitter,
    );
  }

  /** 次要粒子方向：更窄的逆速度锥，速度快、更「线性」 */
  private emitSparkDirection(out: Vector3): void {
    const bias = this.profile.sparks?.tailBias ?? 1;
    const inverse = this.inverseHeading(bias);
    const jitter = 0.45;
    out.set(
      inverse.x + (Math.random() - 0.5) * jitter,
      inverse.y + (Math.random() - 0.5) * jitter,
      inverse.z + (Math.random() - 0.5) * jitter,
    );
  }

  /** 归一化的反航向向量；速度接近 0 时退化成全向（避免除零） */
  private inverseHeading(weight: number): { x: number; y: number; z: number } {
    if (this.speed < 0.01) return { x: 0, y: 0, z: 0 };
    return {
      x: (-this.velocity.x / this.speed) * weight,
      y: (-this.velocity.y / this.speed) * weight,
      z: (-this.velocity.z / this.speed) * weight,
    };
  }

  /* ------------------------------------------------------------------ *
   * Noita 对照复现路径
   *
   * 与原素路径的差别（都是刻意的，不合并）：
   * 1. 发射率**不随速度缩放**——原版 emit interval 是固定帧数，跟弹速无关；
   * 2. 发射器寿命/尺寸/初速逐字段覆盖预设，因为原版每个发射器自带这些值；
   * 3. 方向由原版 x_vel/y_vel 的语义决定（forward / lateral / sphere），不是统一的「逆航向」；
   * 4. 尾迹可以完全没有（原版 fireball 就没有尾迹带），也可以用 ribbon 代替被速度拉长的精灵。
   * ------------------------------------------------------------------ */

  private applyNoitaPlan(plan: NoitaTierPlan): void {
    if (!this.noita) return;
    const descriptor = this.noita;

    if (plan.aura) {
      this.ensureNoitaSystem("aura", plan.aura);
      this.noitaAuraRate = plan.aura.emitRate;
      if (this.aura) {
        this.aura.emitRate = plan.aura.emitRate;
        if (this.active && !this.aura.isStarted()) this.aura.start();
      }
    } else if (this.aura) {
      this.aura.stop();
    }

    if (plan.sparks) {
      this.ensureNoitaSystem("sparks", plan.sparks);
      if (this.sparks) {
        this.sparks.emitRate = plan.sparks.emitRate;
        if (this.active && !this.sparks.isStarted()) this.sparks.start();
      }
    } else if (this.sparks) {
      this.sparks.stop();
    }

    if (descriptor.trail.mode === "ribbon" && plan.trailMaxAge !== null) {
      this.trail ??= new TrailVfx(String(this.projectileId), this.scene, this.pool, this.trailStyleFrom(descriptor));
      this.trail.setStyle(this.trailStyleFrom(descriptor));
      this.trail.configure({ width: plan.trailWidth, maxAge: plan.trailMaxAge });
    } else if (this.trail) {
      this.trail.detach();
    }
  }

  /** 描述符 → 尾迹风格（只有 ribbon 模式会用到） */
  private trailStyleFrom(descriptor: NoitaSpellVfxDescriptor): ElementTrailStyle {
    const trail = descriptor.trail;
    if (trail.mode !== "ribbon") {
      // 不可能走到：调用点已判断 mode。留一个安全值避免类型上出现 undefined
      return this.profile.trail;
    }
    return {
      colors: trail.colors,
      width: trail.width,
      widthFalloff: 1.1,
      wobble: 0.06,
      jagged: trail.jagged,
      jaggedRate: trail.jaggedRate,
      tint: descriptor.core.halo,
      texture: "spark",
      maxAge: trail.maxAge,
    };
  }

  /**
   * 按描述符计划建/换系统。
   * 容量一次性按**满配容量**建：档位只改 emitRate，避免降级时重建系统把在飞粒子全清掉
   * （那会看到「卡一下 + 尾焰断掉」）。所以这里只在预设 id 变化时重建。
   */
  private ensureNoitaSystem(slot: "aura" | "sparks", plan: NonNullable<NoitaTierPlan["aura"]>): void {
    const current = slot === "aura" ? this.aura : this.sparks;
    const currentPreset = slot === "aura" ? this.auraPresetId : this.sparksPresetId;
    if (current && currentPreset === plan.presetId) return;
    const fullCapacity = slot === "aura" ? this.noita!.aura.capacity : (this.noita!.sparks?.capacity ?? plan.capacity);
    const direction = plan.direction;
    const system = this.pool.createOwnedSystem(plan.presetId, {
      capacity: Math.max(plan.capacity, fullCapacity),
      emitRate: plan.emitRate,
      minLife: plan.lifeMin,
      maxLife: plan.lifeMax,
      minSize: plan.sizeMin,
      maxSize: plan.sizeMax,
      minPower: plan.speed * 0.12,
      maxPower: plan.speed,
      direction: (out) => this.emitNoitaDirection(out, direction),
    });
    if (slot === "aura") {
      this.aura?.dispose(false);
      this.aura = system;
      this.auraPresetId = plan.presetId;
      setEmitterPosition(this.aura, this.position);
    } else {
      this.sparks?.dispose(false);
      this.sparks = system;
      this.sparksPresetId = plan.presetId;
      setEmitterPosition(this.sparks, this.position);
    }
  }

  /**
   * 原版发射方向语义：
   * - forward：沿航向喷（x_vel 0–40 表示向前，粒子比弹体慢所以落在身后）；
   * - lateral：垂直航向散开（x_vel=0、y_vel ±10）；
   * - sphere：全向（火焰/酸液）。
   * 侧向抖动比例 0.25 来自原版 spark bolt 的 10/40。
   */
  private emitNoitaDirection(out: Vector3, mode: NoitaEmitterDirection): void {
    if (this.speed < 0.001) {
      // 静止时没有航向可参考，退化成全向，避免除零
      out.set(Math.random() * 2 - 1, Math.random() * 2 - 1, Math.random() * 2 - 1);
      return;
    }
    const hx = this.velocity.x / this.speed;
    const hy = this.velocity.y / this.speed;
    const hz = this.velocity.z / this.speed;
    // 航向的正交基：side 取与世界上方向叉乘，避免与航向共线
    let sx = hz;
    let sz = -hx;
    const sideLength = Math.hypot(sx, sz) || 1;
    sx /= sideLength;
    sz /= sideLength;
    if (mode === "sphere") {
      out.set(Math.random() * 2 - 1, Math.random() * 2 - 1, Math.random() * 2 - 1);
      return;
    }
    if (mode === "lateral") {
      const sign = Math.random() < 0.5 ? -1 : 1;
      out.set(sx * sign, (Math.random() - 0.5) * 0.6, sz * sign);
      return;
    }
    // forward：主要沿航向（0–1 倍），叠一点侧向抖动
    const forward = Math.random();
    const lateral = (Math.random() - 0.5) * 0.5;
    out.set(hx * forward + sx * lateral, hy * forward + (Math.random() - 0.5) * 0.3, hz * forward + sz * lateral);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    // 贴图仍然归池，这里只销毁系统本身；计数必须回写（见 VfxPool.disposeOwnedSystem）
    if (this.aura) this.pool.disposeOwnedSystem(this.aura);
    if (this.sparks) this.pool.disposeOwnedSystem(this.sparks);
    this.trail?.dispose();
    this.aura = null;
    this.sparks = null;
    this.trail = null;
    this.pool.releaseMesh("glow", this.coreMesh);
    this.pool.releaseMesh("glow", this.haloMesh);
  }
}
