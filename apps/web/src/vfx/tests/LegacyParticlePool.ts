/**
 * 历史粒子池回归用的独立驱动，仅由原有无头测试导入。
 * 线上、试法庭和预览页均使用纯程序化的 VfxManager。保留旧池和旧预算的回归证据。
 */
import { VfxEventStream, VfxProfiler, nowMs, noFrames, upstreamTickOf } from "../VfxEventStream";
export { dedupeKeyOf } from "../VfxEventStream";
import { type Scene } from "@babylonjs/core";
import { DUST_HIT_STYLE, getElementProfile, isKnownElement } from "../ElementPresets";
import { ImpactVfx, type ExplosionOverride } from "../ImpactVfx";
import { PRESET_EXPLOSION_DEBRIS, PRESET_EXPLOSION_FIRE, PRESET_NOITA_ACID_SPLASH } from "../ParticlePresets";
import { ProjectileVfx } from "../ProjectileVfx";
import { VfxPool } from "../VfxPool";
import { DEFAULT_BUDGET, rebalanceTiers, resolveNewTier, type BundleLoad, type VfxBudgetConfig } from "../VfxBudget";
import { resolveNoitaDescriptor, type NoitaMaterialRequestDeclaration, type NoitaSpellVfxDescriptor } from "../noita/NoitaSpellVfx";
import type {
  MaterialEmissionRequest,
  VfxEvent,
  VfxProjectileState,
  VfxStats,
  VfxTeleportVariant,
  VfxVec3,
} from "../types";

export interface VfxManagerOptions {
  /** 覆盖默认预算（例如演示页开小一点验证降级） */
  budget?: Partial<VfxBudgetConfig>;
  /** 全局质量系数 0.15..1：直接乘在爆炸粒子数与发射率上 */
  quality?: number;
}

/**
 * 是否是本模块负责的投射物：玩家自己的、元素已知的弹丸。
 *
 * - 敌方弹丸留给现有表现层（避免同一颗弹被画两遍）；
 * - 元素未知的一律不接，宁可少画也不要画错元素；
 * - 不按 spellId 白名单硬编码：法术表随时会加新法术，硬编码等于每次都要改 VFX。
 */
export function isSupportedProjectile(
  projectile: Pick<VfxProjectileState, "element" | "owner"> & { spellId?: string },
): boolean {
  if (projectile.owner !== "player") return false;
  if (isKnownElement(projectile.element)) return true;
  // 独立演示页仍接受携带演示描述符的扩展元素。
  return !!projectile.spellId && !!resolveNoitaDescriptor(projectile.spellId);
}

export class VfxManager extends VfxEventStream {
  private readonly scene: Scene;
  private readonly pool: VfxPool;
  private readonly impacts: ImpactVfx;
  private readonly budget: VfxBudgetConfig;
  private readonly profiler = new VfxProfiler();

  /** 活跃中的投射物 bundle，按投射物 id 索引（多重施法就是多个 id 同时存在） */
  private readonly bundles = new Map<number, ProjectileVfx>();
  /** 空闲 bundle 池：bundle 自带粒子系统与尾迹网格，复用它们就不用重建材质 */
  private readonly freeBundles: ProjectileVfx[] = [];
  /** 记录所有曾经创建过的 bundle，dispose 时统一释放 */
  private readonly bundleOwned: ProjectileVfx[] = [];
  private orderOf = new Map<number, number>();
  private sequence = 0;
  private time = 0;
  private quality: number;
  private degradations = 0;
  /** bundle 复用次数：bundle 的粒子系统与尾迹网格挂在它身上，复用它就等于复用整条特效链 */
  private bundleReuses = 0;
  private paused = false;
  private disposed = false;
  /** 累计声明过的真实物质请求数量（含已被 consumeMaterialRequests 取走的） */
  private materialRequestCount = 0;
  /**
   * 物质请求的**声明序号**（本局单调递增，reset 归零）。
   * 用途只有一个：让「同一渲染帧 + 同一发弹 + 同一位置 + 同一材质」的两次独立声明也不再撞号
   * （ISSUE-20261029-064 第 1 项 / TMP-vfxrev2-20261030-09）。
   * 它进 eventId，因此 eventId 的可复现性依赖「同一条事件流 → 同一次调用顺序」，
   * 这与 VFX 只消费、不自行产生事件的前提一致。
   */
  private materialRequestSequence = 0;
  /** 已声明、尚未被 World Core 取走的物质请求（VFX 只声明，不写世界） */
  private readonly pendingMaterialRequests: MaterialEmissionRequest[] = [];

  constructor(scene: Scene, options: VfxManagerOptions = {}) {
    super();
    this.scene = scene;
    this.budget = { ...DEFAULT_BUDGET, ...options.budget };
    this.quality = Math.min(1, Math.max(0.15, options.quality ?? 1));
    this.pool = new VfxPool(scene);
    this.impacts = new ImpactVfx(this.pool);
  }

  /** 全局质量系数（演示页滑杆 / 低端机降质会改它） */
  setQuality(quality: number): void {
    this.quality = Math.min(1, Math.max(0.15, quality));
  }

  getQuality(): number {
    return this.quality;
  }

  /**
   * 暂停 / 恢复。
   *
   * 暂停要同时门控四件事，缺一条都会「看起来没暂停」（ISSUE-20261029-062）：
   * 1. `update()` 不再推进内部时间 → 尾迹、网格动画、特效存活时间全部冻结；
   * 2. `syncProjectiles()` 直接返回 → 不再建新 bundle、不再推尾迹采样点
   *    （旧实现只冻结 update()，于是暂停中尾迹还会从 21 点长到 22 点、spanZ 6.67 → 26.67）；
   * 3. 所有 `vfx.*` 粒子系统 updateSpeed 置 0 → 粒子停在原地，「暂停后火球还在冒烟」不会发生；
   * 4. **暂停期间新建的系统也按冻结处理**（交给 VfxPool.trackFrozenState），
   *    否则暂停中新产生的一次性爆发会带着 1/60 继续演。
   *
   * 解冻时恢复每个系统**冻结前的原 updateSpeed**，不再硬写 1/60（旧实现会把外部调过的速度覆盖掉）。
   * 只碰名字以 vfx. 开头的系统，不动现有表现层（effects.ts）的对象。
   */
  setPaused(paused: boolean): void {
    if (this.disposed || this.paused === paused) return;
    this.paused = paused;
    this.pool.setFrozen(paused);
  }

  isPaused(): boolean {
    return this.paused;
  }

  /** 消费一条战斗事件 */
  override consumeEvent(event: VfxEvent): void {
    if (this.disposed) return;
    // 同一条事件被重复消费（集成层重复读取事件队列 / 命中与爆炸同时上报）时只表现一次。
    // key 里带量化后的位置：同一弹在同一位置的重复事件合并，不同位置仍然各自表现。
    //
    // 计数口径（ISSUE-20261029-061）：去重计数**只在 isDuplicateEvent 内部按判定层自增一次**，
    // 这里绝不能再加一次——否则 dedupedEvents 会是 dedupedByReference + dedupedByTick 的两倍，
    // 集成层若用它判断「是否误删事件」会拿到放大后的数字。不变量见 getStats() 的注释与单测断言。
    if (this.isDuplicateEvent(event)) return;
    switch (event.type) {
      case "explosion": {
        // 爆炸的美术必须跟着「哪一发法术炸的」走：火球是火焰+火星，酸液弹是液体飞溅、没有火星。
        // 事件里只有 projectileId，所以从 bundle 上取描述符（bundle 会活到特效渐隐结束）。
        const descriptor = this.bundles.get(event.projectileId)?.descriptor ?? null;
        // 物质请求的 simulationTick 必须取自**触发这条请求的事件**，而不是「最近一次见过的上游 tick」：
        // 后者会让爆炸之后到来的飞行期请求继承上一条事件的 tick（TMP-vfxrev2-20261030-01）。
        this.spawnExplosionEffect(
          event.position,
          event.radius,
          descriptor,
          event.projectileId,
          upstreamTickOf(event),
        );
        return;
      }
      case "terrain-explosion": {
        // 挖掘/地形被炸开：没有火，只有土与碎石；碎屑量随事件里的格子数缩放
        if (this.impacts.activeExplosions >= this.budget.maxExplosions) this.impacts.evictOldest("explosion");
        this.impacts.spawnTerrainExplosion(
          event.position,
          event.radius,
          event.cellsRemoved,
          this.time,
          this.budget,
          this.quality,
        );
        return;
      }
      case "terrain-hit": {
        // 弹丸被地形挡下：按事件给的法线方向喷碎屑。
        // blockedByUnloaded = 地形还没加载出来，这时不该表现「打在墙上」，只给一点点反馈。
        this.ensureImpactSlot();
        const scale = event.blockedByUnloaded ? 0.5 : 1;
        this.impacts.spawnTerrainHit(event.position, event.normalX, event.normalZ, scale, this.time);
        return;
      }
      case "projectile-hit": {
        // 只有「直击」才加命中反馈；爆炸溅射已经由 explosion / terrain-explosion 表现，避免二次闪
        if (event.source !== "direct") return;
        this.ensureImpactSlot();
        const profile = getElementProfile(event.element);
        // 投射物半径不在事件里，用命中强度当尺寸基准（weight 已经把元素差异算进去了）
        this.impacts.spawnElementHit(event.position, profile.hit, 0.4, this.time);
        return;
      }
      case "trigger-activated": {
        // 触发弹「啪」地启动：小闪光，读的是「子法术要出来了」
        if (event.projectileCount > 0) {
          this.ensureImpactSlot();
          this.impacts.spawnElementHit(event.position, getElementProfile("arcane").hit, 0.25, this.time);
        }
        return;
      }
      case "cast": {
        // 施法位置给一个小闪光当「枪口火焰」，零额外规则含义
        if (event.projectileCount > 0) {
          this.ensureImpactSlot();
          this.impacts.spawnElementHit(event.position, DUST_HIT_STYLE, 0.3, this.time);
        }
        return;
      }
      default:
        // 其余事件（敌人预警、升级、结算……）不属于本模块职责，交给现有的表现层
        return;
    }
  }

  /**
   * 取走本帧「VFX 侧声明过的」物质请求。
   *
   * @deprecated-not-for-integration
   * **本方法在阶段 1（契约层）冻结，禁止接入正式路径**（不得在 `GameApp` / 任何集成路径上调用）。
   *
   * 冻结原因（见 docs/VFX_0_3R2_TASKS.md §1.2 与 ISSUE-20261029-057）：
   * 1. 物质命令的**产生权属于 Combat / World 规则层**，不属于 VFX。这里的请求是从「视觉 bundle 反查法术描述符」
   *    推出来的，关掉 VFX、bundle 提前回收、视觉去重命中都会让请求数量变成 0 或变少——
   *    也就是说它不满足「关闭 VFX 不改变权威命令」这条硬要求；
   * 2. VFX 的现实职责只有「消费事件做表现」，保留本方法只是为了**契约测试与演示页可观测**，
   *    不代表它输出的东西是权威命令；
   * 3. 真实物质生成（写网格 / 材质化学 / 火焰与酸液存档）等 World-0.4-P 结论，本轮不实现。
   *
   * 待 World Core 提供权威 `material-command` 事件后，VFX 改为**订阅**该事件，
   * 本方法连同 `declareMaterialRequest` 一并删除（不要改造成正式接口）。
   */
  consumeMaterialRequests(): MaterialEmissionRequest[] {
    return this.pendingMaterialRequests.splice(0, this.pendingMaterialRequests.length);
  }

  /** 只读地查看当前待处理的物质请求（调试面板用，不取走） */
  peekMaterialRequests(): readonly MaterialEmissionRequest[] {
    return this.pendingMaterialRequests;
  }

  /**
   * 声明一条真实物质请求（**只声明，不写世界**）。
   *
   * eventId / seed 都由确定性输入拼出：同一次触发永远得到同一个 id 与种子，
   * World Core 可以据此去重、也可以按种子回放，不需要 VFX 保存额外状态。
   * 注意：这里的 amount 是「原版声明数量」，**不会**回流成 cosmetic 粒子的数量或寿命。
   */
  private declareMaterialRequest(
    declaration: NoitaMaterialRequestDeclaration,
    descriptor: NoitaSpellVfxDescriptor,
    context: {
      projectileId: number | null;
      position: VfxVec3;
      direction: VfxVec3 | null;
      /**
       * **触发这条请求的那条事件**的上游模拟 tick；飞行期请求没有对应事件，必须是 null。
       * 调用方必须显式给出，不允许在方法内部回落到「最近一次见过的 tick」。
       */
      eventSimulationTick: number | null;
    },
  ): void {
    const spellId = descriptor.spellId ?? descriptor.noitaId;
    // eventId 的确定性建立在**渲染帧 + 量化位置 + 声明序号**上（ISSUE-20261029-064 第 1 项）：
    // 渲染帧是 VFX 唯一自有的帧计数（ISSUE-20261029-077）；位置与序号负责区分
    // 「同一帧、同一发弹、不同位置 / 不同次」的两条请求 —— 旧实现三者都没有，
    // 于是同帧同弹两个位置的爆炸拿到同一个 eventId 与同一个 seed，
    // World Core 若按 eventId 去重会把第二发吞掉（审核者探针 H 实测）。
    const renderFrame = this.renderFrame;
    const sequence = this.materialRequestSequence;
    this.materialRequestSequence += 1;
    const eventId = [
      spellId,
      declaration.trigger,
      declaration.material,
      context.projectileId ?? "none",
      renderFrame,
      quantizeForId(context.position),
      sequence,
    ].join("|");
    this.pendingMaterialRequests.push({
      material: declaration.material,
      amount: declaration.amount,
      trigger: declaration.trigger,
      spellId,
      sourceProjectileId: context.projectileId,
      eventId,
      renderFrame,
      // 只透传**触发这条请求的事件**的 tick；拿不到就是 null，
      // 绝不用「最近一次见过的上游 tick」冒充（飞行期请求尤其不能继承上一条事件的值）。
      simulationTick: context.eventSimulationTick,
      originWorldPosition: { ...context.position },
      emissionDirection: context.direction ? { ...context.direction } : null,
      seed: hashSeed(eventId),
      source: declaration.source,
    });
    this.materialRequestCount += 1;
  }

  /**
   * 命中类特效配额：顶到上限就先挤掉最老的一条，再让新的进来。
   * 为什么不直接丢掉新的：命中反馈是「我打到了」的即时确认，丢新等于玩家看不见自己的操作。
   */
  private ensureImpactSlot(): void {
    if (this.impacts.activeImpacts >= this.budget.maxImpacts) this.impacts.evictOldest("impact");
  }

  private spawnExplosionEffect(
    position: VfxVec3,
    radius: number,
    descriptor: NoitaSpellVfxDescriptor | null,
    projectileId: number | null = null,
    /** 触发本次爆炸的那条事件的模拟 tick（上游没给身份时是 null） */
    eventSimulationTick: number | null = null,
  ): void {
    // 超预算时挤掉最老的一次爆炸，保证「刚打中的这一发」一定有表现
    if (this.impacts.activeExplosions >= this.budget.maxExplosions) this.impacts.evictOldest("explosion");

    let override: ExplosionOverride | undefined;
    if (descriptor?.explosion) {
      const spec = descriptor.explosion;
      const isLiquid = descriptor.archetype === "acidball";
      override = {
        flashTint: spec.flashTint,
        ringTint: descriptor.core.halo,
        // 液体法术的「爆炸」是酸液四溅：用液滴预设代替火焰预设，且不产生硬碎屑
        mainPresetId: isLiquid ? PRESET_NOITA_ACID_SPLASH.id : PRESET_EXPLOSION_FIRE.id,
        chipPresetId: isLiquid ? null : PRESET_EXPLOSION_DEBRIS.id,
        fireCount: spec.fireCount,
        debrisCount: spec.debrisCount,
      };
      // 爆炸触发的物质请求（原版 create_cell_material）：只声明，不执行
      for (const request of descriptor.materialRequests) {
        if (request.trigger !== "explosion") continue;
        this.declareMaterialRequest(request, descriptor, {
          projectileId,
          position,
          direction: null,
          eventSimulationTick,
        });
      }
    }
    // 半径用描述符换算值（与规则层的爆炸半径同源时就是同一个数），没有描述符就用事件半径
    const visualRadius = descriptor?.explosion?.radiusUnits ?? radius;
    this.impacts.spawnExplosion(position, visualRadius, this.time, this.budget, this.quality, "fire", 1, override);
  }

  /**
   * 显式指令：传送的消失 / 出现。
   * 核心没有传送事件，这个方法必须由集成层在真实信号上调用（默认没人调用 = 无表现）。
   */
  playTeleport(position: VfxVec3, variant: VfxTeleportVariant): void {
    if (this.disposed) return;
    this.ensureImpactSlot();
    this.impacts.spawnTeleport(position, variant, this.time);
  }

  /**
   * 显式指令：冻结反馈。
   * @param radius 冻结范围（米），决定霜环大小
   * @param duration 冻结持续时间（秒），决定霜环停留多久；不给就按 0.6s 的瞬时冻结
   */
  playFreeze(position: VfxVec3, radius = 1.2, duration = 0.6): void {
    if (this.disposed) return;
    this.ensureImpactSlot();
    this.impacts.spawnFreeze(position, radius, duration, this.time);
  }

  /** 显式指令：手动触发一次挖掘反馈（等价于收到 terrain-explosion 事件） */
  playDigBurst(position: VfxVec3, radius: number, cellsRemoved = 8): void {
    if (this.disposed) return;
    if (this.impacts.activeExplosions >= this.budget.maxExplosions) this.impacts.evictOldest("explosion");
    this.impacts.spawnTerrainExplosion(position, radius, cellsRemoved, this.time, this.budget, this.quality);
  }

  /**
   * 用投射物状态对齐特效。
   * 每帧传全量数组：新增的 id 建 bundle，消失的 id 走 despawn（尾迹渐隐后回收）。
   * 位置/速度/方向逐帧覆盖，所以追踪弹转向时尾焰与尾迹都会自然跟随。
   */
  syncProjectiles(projectiles: readonly VfxProjectileState[]): void {
    if (this.disposed) return;
    // 暂停门控：暂停期间连「同步位置」都不做——否则尾迹采样器会继续 push，
    // 暂停结束时尾迹已经长出去了（ISSUE-20261029-062 实测 spanZ 6.67 → 26.67）。
    // 恢复后第一帧的 sync 会把位置一次性对齐；位置属于「当前事实」，不做插值补偿。
    if (this.paused) return;
    const seen = new Set<number>();

    for (const projectile of projectiles) {
      if (!projectile.alive) continue;
      if (!isSupportedProjectile(projectile)) continue;
      seen.add(projectile.id);

      const existing = this.bundles.get(projectile.id);
      // 注意「同一个 id 可能在 bundle 还没回收前又出现」（对象池复用 id / 重新施法），
      // 这时 existing 是存在的但已经 despawn，必须当成新投射物重新 spawn，
      // 否则核心会一直隐藏，玩家看到「法术没特效」。
      if (!existing || !existing.isActive) {
        const bundle = existing ?? this.acquireBundle(projectile.id);
        // 顺序很重要：先声明「这个法术长什么样」（描述符优先，其次元素），再定档（建系统）。
        // 反过来的话会先按上一次的预设建一遍系统再拆掉，等于每次复用都多建一次。
        const descriptor = resolveNoitaDescriptor(projectile.spellId);
        bundle.useNoitaDescriptor(descriptor);
        bundle.useElement(descriptor ? descriptor.element : projectile.element);
        if (descriptor) {
          // 飞行期真实物质请求（原版 create_real_particles=1 的那些发射器），每次 spawn 只声明一次
          const direction = normalizedOrNull(projectile.velocity);
          for (const request of descriptor.materialRequests) {
            if (request.trigger !== "flight") continue;
            // 飞行期请求由 syncProjectiles() 产生，**没有对应事件** → 模拟 tick 显式给 null。
            // 不能沿用「最近见过的上游 tick」：那会让飞行期请求凭空带上前一条事件的 tick
            // （契约：types.ts 的 MaterialEmissionRequest.simulationTick 与 NOITA_VFX_REPRODUCTION.md §6 都写死了 null）。
            this.declareMaterialRequest(request, descriptor, {
              projectileId: projectile.id,
              position: projectile.position,
              direction,
              eventSimulationTick: null,
            });
          }
        }
        // 新出现的投射物直接按「当前活跃数量」定档，随后的预算再平衡会修正
        bundle.setTier(resolveNewTier(this.activeBundleCount(), this.budget));
        this.bundles.set(projectile.id, bundle);
        this.orderOf.set(projectile.id, this.sequence);
        this.sequence += 1;
        bundle.spawn(projectile.element, projectile.position, projectile.velocity, projectile.radius, this.time);
        continue;
      }
      existing.sync(projectile.position, projectile.velocity, projectile.radius, this.time);
    }

    for (const [id, bundle] of this.bundles) {
      if (seen.has(id)) continue;
      // 投射物消失：不立刻销毁，让尾迹和残留粒子自己渐隐
      if (bundle.isActive) bundle.despawn();
    }
  }

  /** 当前真正在跟踪投射物的 bundle 数量（不含已经 despawn 等回收的） */
  private activeBundleCount(): number {
    let count = 0;
    for (const bundle of this.bundles.values()) if (bundle.isActive) count += 1;
    return count;
  }

  /** 每帧推进：预算再平衡 → bundle 视觉更新 → 短命特效更新 */
  update(dt: number): void {
    if (this.disposed) return;
    // 暂停时完全不推进：时间不走、顶点不重算，粒子由 setPaused 冻结
    if (this.paused) return;
    const started = nowMs();
    this.time += Math.max(0, Math.min(0.1, dt));
    // 渲染帧号只在真正推进时 +1：暂停期间事件照常到达，但帧号不动，
    // 所以「暂停 → 恢复」不会把恢复后的合法事件当成旧事件的重复。
    // 注意它是**渲染帧**而不是模拟 tick：模拟 tick 由 CombatEvent 身份透传（ISSUE-20261029-077）。
    this.renderFrame += 1;

    this.rebalance();

    const camera = this.scene.activeCamera;
    const eye: VfxVec3 = camera
      ? { x: camera.globalPosition.x, y: camera.globalPosition.y, z: camera.globalPosition.z }
      : { x: 0, y: 0, z: -10 };

    for (const [id, bundle] of this.bundles) {
      bundle.update(this.time, eye);
      if (!bundle.isActive && bundle.isIdle) {
        this.bundles.delete(id);
        this.orderOf.delete(id);
        this.freeBundles.push(bundle);
      }
    }

    this.impacts.update(this.time);
    this.profiler.push(nowMs() - started);
  }

  /**
   * 预算再平衡。
   * 优先砍装饰：次要粒子 → 主粒子密度 → 尾迹长度 → 只留核心光点。
   * 这里的判定完全基于视觉效果开销量，与战斗数值无关。
   */
  private rebalance(): void {
    if (this.bundles.size === 0) return;
    const loads: BundleLoad[] = [];
    for (const [id, bundle] of this.bundles) {
      if (!bundle.isActive) continue;
      // 成本按**这个 bundle 自己的档位计划**算，而不是全局那张「按火球标定」的表：
      // 否则 Noita 描述符法术（满配 350 个粒子）会按 190 记账，预算就形同虚设。
      loads.push({
        id,
        tier: bundle.currentTier,
        order: this.orderOf.get(id) ?? 0,
        cost: {
          full: bundle.particleCostAt("full"),
          lite: bundle.particleCostAt("lite"),
          minimal: bundle.particleCostAt("minimal"),
        },
      });
    }
    if (loads.length === 0) return;

    const changed = rebalanceTiers(loads, this.budget);
    if (changed.size === 0) return;
    this.degradations += changed.size;
    for (const [id, tier] of changed) {
      this.bundles.get(id)?.setTier(tier);
    }
  }

  private acquireBundle(projectileId: number): ProjectileVfx {
    const pooled = this.freeBundles.pop();
    if (pooled) {
      this.bundleReuses += 1;
      // bundle 复用时内部状态在 spawn 里重置（元素、速度、档位都会被重新赋值）
      return pooled;
    }
    const bundle = new ProjectileVfx(projectileId, this.scene, this.pool, "minimal");
    this.bundleOwned.push(bundle);
    return bundle;
  }

  /**
   * 引擎侧真实活跃粒子数（投射物 bundle + 短命特效）。
   * 与 getStats().particles 的区别：那个是「按档位估算的额度」，
   * 这个是 Babylon 内部真实的粒子对象数量——浏览器里验证粒子是否真的在发射时用它。
   *
   * 口径修正（ISSUE-20261029-063）：必须遍历**所有创建过的 bundle**（`bundleOwned`），
   * 不能只遍历 `this.bundles`。投射物消失后 bundle 会先 despawn 再等粒子衰亡，
   * 这期间它已经不在 `this.bundles` 里，但引擎里还有成百上千个粒子在画——
   * 旧实现此时报 0，于是「统计说没粒子、画面还在冒烟」，排查时完全被误导。
   */
  getActiveParticleCount(): number {
    let total = this.impacts.activeParticles;
    for (const bundle of this.bundleOwned) total += bundle.activeParticles;
    return total;
  }

  getStats(): VfxStats {
    let fullBundles = 0;
    let liteBundles = 0;
    let minimalBundles = 0;
    let particles = 0;
    let trails = 0;
    let descriptorBundles = 0;
    const elements: Record<string, number> = {};
    const spells: Record<string, number> = {};
    for (const bundle of this.bundles.values()) {
      if (!bundle.isActive) continue;
      const tier = bundle.currentTier;
      if (tier === "full") fullBundles += 1;
      else if (tier === "lite") liteBundles += 1;
      else minimalBundles += 1;
      particles += bundle.particleCost;
      // 尾迹计数按**真实尾迹对象**判，而不是「档位 != minimal」：
      // 描述符法术里 trail.mode = "none" 的那些（原版火球就是）根本没有尾迹对象，
      // 按档位记数会把它们算进去，HUD 上的尾迹数因此虚高（ISSUE-20261029-065）。
      if (bundle.hasTrailObject) trails += 1;
      elements[bundle.element] = (elements[bundle.element] ?? 0) + 1;
      const spellKey = bundle.spellId;
      spells[spellKey] = (spells[spellKey] ?? 0) + 1;
      if (bundle.descriptor) descriptorBundles += 1;
    }
    const stats: VfxStats = {
      bundles: fullBundles + liteBundles + minimalBundles,
      fullBundles,
      liteBundles,
      minimalBundles,
      trails,
      elements,
      spells,
      descriptorBundles,
      dedupedEvents: this.dedupedEvents,
      dedupedByReference: this.dedupedByReference,
      dedupedByTick: this.dedupedByTick,
      renderFrame: this.renderFrame,
      // 模拟 tick 只做上游透传：没收到过带身份的 CombatEvent 就是 null，绝不拿渲染帧顶替
      simulationTick: this.lastUpstreamSimulationTick,
      materialRequestsPending: this.pendingMaterialRequests.length,
      materialRequests: this.materialRequestCount,
      explosions: this.impacts.activeExplosions,
      impacts: this.impacts.activeImpacts,
      particles,
      impactParticles: this.impacts.emittedBurstParticles,
      // draw call 口径：Babylon 不暴露真实 draw call，用「当前参与渲染的网格数」当上界近似
      drawCalls: this.scene.getActiveMeshes().length,
      particleBudget: this.budget.particleBudget,
      pressure: this.budget.particleBudget > 0 ? Math.round((particles / this.budget.particleBudget) * 100) / 100 : 0,
      degradations: this.degradations,
      hitAtlas: noFrames(),
      bundleReuses: this.bundleReuses,
      paused: this.paused,
      updateAvgMs: this.profiler.average,
      updateP95Ms: this.profiler.p95,
      pool: this.pool.getStats(),
    };
    return stats;
  }

  /**
   * 重开局：清空所有特效与池中残留（保留已创建的材质/贴图，下次施法直接复用）。
   *
   * 这里必须做**完整**清理，而不是「despawn + 进空闲表」（ISSUE-20261029-063）：
   * 1. `hardReset()` 对每个 bundle 做 stop + reset：真的把已经发出去的粒子清掉。
   *    旧实现只 stop()，粒子按寿命自然衰亡，于是 reset 之后画面 1.8 秒内仍有
   *    8200px → 1287px 的残影，同时统计已经报 0；
   * 2. 所有 bundle（连同它们持有的网格、粒子系统、尾迹网格）一起 dispose：
   *    reset 是「重开一局」，不需要预热缓存；材质/贴图/模板仍归池所有，
   *    所以下次施法不重建材质、不重新编译 shader；
   * 3. `pool.trimFree()` 把空闲 mesh / 系统也从场景里摘掉，
   *    让 `scene.meshes.length` 真正回到基线（旧实现 100 发齐射后仍常驻 222 个 mesh）。
   */
  reset(): void {
    if (this.disposed) return;
    for (const bundle of this.bundles.values()) bundle.despawn();
    for (const bundle of this.bundleOwned) bundle.hardReset();
    for (const bundle of this.bundleOwned) bundle.dispose();
    this.bundleOwned.length = 0;
    this.bundles.clear();
    this.freeBundles.length = 0;
    this.orderOf.clear();
    this.impacts.reset();
    // 短命特效归还的系统先回到池，再由 trimFree 一起摘出场景
    this.pool.trimFree();
    this.time = 0;
    this.resetEventHistory();
    this.pendingMaterialRequests.length = 0;
    this.materialRequestCount = 0;
    this.materialRequestSequence = 0;
    this.degradations = 0;
    this.bundleReuses = 0;
    this.profiler.reset();
  }

  /**
   * 彻底释放（切场景 / 退出战斗时调用）。
   * 之后继续调用任何方法都是安全的空操作，但**不能**再复用这个实例：
   * 池里的贴图与材质已经 dispose，新场景要用 createVfx 重新建一个。
   */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.impacts.reset();
    for (const bundle of this.bundleOwned) bundle.dispose();
    this.bundleOwned.length = 0;
    this.bundles.clear();
    this.freeBundles.length = 0;
    this.pool.dispose();
  }
}
/** 把速度向量单位化；长度为 0 时返回 null（用于物质请求的方向字段） */
function normalizedOrNull(vector: VfxVec3): VfxVec3 | null {
  const length = Math.hypot(vector.x, vector.y, vector.z);
  if (length < 1e-6) return null;
  return { x: vector.x / length, y: vector.y / length, z: vector.z / length };
}

/**
 * 物质请求 eventId 里用的位置量化（1 cm）。
 * 只用固定十进制求值，保证「同一位置 → 同一字符串」，不引入任何本地状态。
 */
function quantizeForId(position: VfxVec3): string {
  const fix = (value: number) => (Number.isFinite(value) ? value.toFixed(2) : "nan");
  return fix(position.x) + "," + fix(position.y) + "," + fix(position.z);
}

/**
 * 由字符串算出确定性 32 位种子（FNV-1a）。
 * 同一个 eventId 永远得到同一个种子，World Core 用它回放随机时不需要 VFX 保存状态。
 */
function hashSeed(key: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < key.length; i += 1) {
    hash ^= key.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}
