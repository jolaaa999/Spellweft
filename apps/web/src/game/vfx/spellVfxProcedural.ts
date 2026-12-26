import type { Scene } from "@babylonjs/core";
import type { CombatEvent, CombatState } from "@spellweft/combat-core";
import { ParticlePool, PARTICLE_SHAPE, type Rgba } from "./particlePool";
import { recipeFor, type ElementRecipe, type LayerSpec } from "./elementVfx";
import { Rng } from "./rng";

/**
 * 程序化法术特效层（取代 spellVfx.ts 的序列帧方案）。
 *
 * 接线原则和旧实现一致、并且必须继续一致：
 * - **只读** CombatState，只消费 CombatEvent，不写任何战斗状态；
 * - 位置/半径/元素全部来自规则层给的数据，表现层不自己编数值；
 * - 一个事件只播一次，不做轮询式触发。
 *
 * 和旧实现的区别只有一件事，但很关键：**表现由代码生成，而不是播贴图**。
 * 五种元素（火/冰/雷/奥术/毒）各自有独立的形状组合、速度场、重力/阻力、
 * 生命期曲线与分层混合，见 elementVfx.ts。
 *
 * 事件 → 表现接线表（本轮新增/接管的）：
 * | 事件 | 表现 |
 * | --- | --- |
 * | cast | 施法闪光：元素色扩散环 + 前向火星 + 短烟（元素各异） |
 * | （每帧 projectiles） | 弹丸核心（CORE/ARC/SHARD/RUNE）+ 光晕 + 按元素间隔生成拖尾 |
 * | projectile-hit | 命中冲击：元素爆点 + 地面环 + 残留粒子 |
 * | projectile-hit（弹未消失） | 穿透反馈：穿身而过的一圈细环/碎屑 |
 * | explosion | 爆炸：地面冲击环 + 亮闪 + 大量火星/碎片 + 烟或毒雾 |
 * | terrain-hit | 地形命中：沿法线迸溅 + 少量尘/雾（不含爆炸） |
 * | terrain-explosion | 地形爆炸：碎石尘环（与 enemy 爆炸区分开） |
 * | trigger-activated | 载荷释放：开花环 + 元素余韵 |
 *
 * 地形破坏反馈（Integration-World-0.1）**不走 CombatEvent**：
 * 它由 World 的逐格事件聚合而来（world-runtime/feedback.ts → WorldBridge），
 * 再调用 {@link SpellVfxProcedural.terrainDebris}。这样「哪一格被打掉了」由世界说了算，
 * 表现层拿到的永远是权威结果，不自己算爆炸范围。
 *
 * 预算与降级：
 * - 粒子池容量固定（见 CAPACITY），另有一个可调的"软预算"，超预算的生成请求直接丢弃并计数；
 * - 三档质量：high / medium / low，按帧时间自动升降，也可以手动指定（调试与录屏用）；
 * - 距离衰减：离玩家越远的爆发，粒子数越少（远处看不见的粒子等于白算）。
 */

const CAPACITY = 2600;

export type VfxQuality = "high" | "medium" | "low";

/** 预览器可以单播的段落：美术验收与回归截图用，和真实事件走同一条 emit 管线 */
export type VfxPreviewKind = "core" | "cast" | "impact" | "explosion" | "terrainHit" | "trigger";

/**
 * 一批地形破坏反馈（来自 World 的逐格事件，已经在 world-runtime 里聚合过）。
 *
 * 为什么是「一批点 + 一个材质色」而不是逐格调用：
 * 一次爆炸几十格，逐格调用会把同一片区域叠上几十层粒子；
 * 颜色也只有「这一簇主要是什么材质」有意义（同一簇里混着石头和土也分不出）。
 */
export interface TerrainDebrisBatch {
  /** 采样点（世界坐标，已经换算到游戏世界空间） */
  readonly points: readonly { readonly x: number; readonly z: number }[];
  /** 摧毁格数（> 0 表示真的塌了，碎石 + 扬尘） */
  readonly removed: number;
  /** 只受损未摧毁的格数（< removed 时只扬尘，不飞碎石） */
  readonly damaged: number;
  /** 材质色（取自世界材质表，表现层不自己编） */
  readonly tint: Rgba;
}

interface QualitySettings {
  /** 软预算占容量的比例 */
  budget: number;
  /** 爆发粒子数倍率 */
  count: number;
  /** 拖尾密度倍率（<1 = 间隔更长） */
  trail: number;
  /** 是否保留"残留"层（最贵、最不关键的一层） */
  linger: boolean;
  /** 丢弃的最低优先级：>= 该值的层在预算紧张时直接不出 */
  minPriority: number;
}

const QUALITY: Record<VfxQuality, QualitySettings> = {
  high: { budget: 1, count: 1, trail: 1, linger: true, minPriority: 99 },
  medium: { budget: 0.62, count: 0.68, trail: 0.72, linger: true, minPriority: 99 },
  low: { budget: 0.34, count: 0.42, trail: 0.42, linger: false, minPriority: 3 },
};

/** 爆发/命中用的上下文：方向偏置、半径、距离衰减都在这里一次算好 */
interface EmitContext {
  /** 主方向（弹丸飞行方向 / 命中法线），未归一化也可 */
  biasX: number;
  biasY: number;
  biasZ: number;
  /** 爆发尺度（爆炸半径换算来的倍率） */
  radiusScale: number;
  /** 距离衰减后的数量倍率 */
  distanceScale: number;
  /** 元素（用于敌我染色） */
  hostile: boolean;
}

/** 把材质色压暗一点当碎石的"背光面"，避免和扬尘同色糊成一片 */
function darken(color: Rgba, factor = 0.55): Rgba {
  return { r: color.r * factor, g: color.g * factor, b: color.b * factor, a: color.a };
}

/**
 * 碎石层：石片受重力下落（gravity 负）、带阻力，落地前就淡出。
 * 参数与 elementVfx 里的元素配方同量纲（speed 世界单位/秒，size 世界单位）。
 */
function stoneDebrisLayers(tint: Rgba): LayerSpec[] {
  const chip = { ...tint };
  const chipDark = darken(tint);
  const dust = { r: tint.r * 0.92 + 0.04, g: tint.g * 0.92 + 0.04, b: tint.b * 0.9 + 0.04, a: 0.34 };
  return [
    {
      shape: PARTICLE_SHAPE.SHARD,
      count: 3,
      layer: 1,
      life: [0.35, 0.75],
      size: [0.16, 0.34],
      sizeEnd: 0.7,
      speed: [1.4, 4.2],
      dir: "sphere",
      spread: 0.45,
      gravity: -7.5,
      drag: 0.7,
      color: [chip, chipDark],
      fadePow: 1.1,
      spin: [3, 9],
      param: [0.35, 0.95],
      priority: 1,
    },
    {
      shape: PARTICLE_SHAPE.PUFF,
      count: 2,
      layer: 1,
      life: [0.45, 0.9],
      size: [0.5, 1.05],
      sizeEnd: 1.7,
      speed: [0.4, 1.3],
      dir: "sphere",
      spread: 0.2,
      gravity: -0.5,
      drag: 1.8,
      color: [dust, { ...dust, a: 0 }],
      fadePow: 1.5,
      spin: [-1, 1],
      param: [0, 0.6],
      spawnRadius: 0.45,
      priority: 2,
    },
  ];
}

/** 只受损未摧毁时的扬尘：量小、没有碎屑，读作「打疼了但没塌」 */
function stoneDustLayers(tint: Rgba): LayerSpec[] {
  const dust = { r: tint.r * 0.95 + 0.05, g: tint.g * 0.95 + 0.05, b: tint.b * 0.95 + 0.05, a: 0.3 };
  return [
    {
      shape: PARTICLE_SHAPE.PUFF,
      count: 2,
      layer: 1,
      life: [0.35, 0.7],
      size: [0.3, 0.7],
      sizeEnd: 1.5,
      speed: [0.3, 1],
      dir: "sphere",
      spread: 0.25,
      gravity: -0.4,
      drag: 2,
      color: [dust, { ...dust, a: 0 }],
      fadePow: 1.4,
      spin: [-1, 1],
      param: [0, 0.6],
      spawnRadius: 0.3,
      priority: 2,
    },
  ];
}

export class SpellVfxProcedural {
  private readonly scene: Scene;
  private readonly pool: ParticlePool;
  private readonly rng: Rng;
  private quality: VfxQuality = "high";
  private readonly trailTimers = new Map<number, number>();
  /** 上一帧每颗弹丸的位置：帧率低时靠它沿"这一帧走过的线段"补粒子，不然会出现断档 */
  private readonly prevPos = new Map<number, { x: number; y: number; z: number }>();
  /** 本帧 delta：粒子生命期不能短于一帧，否则低帧率下核心会整帧看不见 */
  private lastDt = 1 / 60;
  private readonly elementByProjectile = new Map<number, string>();
  /** 已命中但还没确认"是否穿透"的弹丸：下一帧还在就说明穿过去了 */
  private readonly pendingPierce = new Map<number, { x: number; y: number; z: number; element: string }>();
  private lastElement = "arcane";
  private explosionsSpawned = 0;
  /** 地形破坏反馈发射次数（验收/调试指标用） */
  private debrisSpawned = 0;
  private frameMs = 16;
  private qualityTimer = 0;
  private autoQuality = true;
  /** 美术验收截图用：冻结粒子推演（不影响游戏逻辑，也不弹暂停菜单） */
  private frozen = false;

  constructor(scene: Scene, seed = 0x5eed) {
    this.scene = scene;
    this.pool = new ParticlePool(scene, "vfx.particles", CAPACITY);
    this.rng = new Rng(seed);
    this.pool.setBudget(QUALITY[this.quality].budget);
  }

  // ==== 对外指标（HUD / 调试钩子 / 验收用） ====

  get activeCount(): number {
    return this.pool.alive;
  }

  get spawnedExplosions(): number {
    return this.explosionsSpawned;
  }

  /** 地形破坏反馈（碎石/扬尘）已经播了多少个点：浏览器验收靠它判断真的接上了 */
  get terrainDebrisCount(): number {
    return this.debrisSpawned;
  }

  get qualityLevel(): VfxQuality {
    return this.quality;
  }

  get stats(): {
    alive: number;
    budget: number;
    capacity: number;
    emitted: number;
    dropped: number;
    cpuMs: number;
    quality: VfxQuality;
    frameMs: number;
  } {
    const pool = this.pool.stats;
    return {
      alive: pool.alive,
      budget: pool.budget,
      capacity: pool.capacity,
      emitted: pool.emitted,
      dropped: pool.dropped,
      cpuMs: Math.round(pool.cpuMs * 1000) / 1000,
      quality: this.quality,
      frameMs: Math.round(this.frameMs * 10) / 10,
    };
  }

  /** 手动指定质量档（会自动关闭自动升降，避免两边打架） */
  setQuality(quality: VfxQuality): void {
    this.autoQuality = false;
    this.applyQuality(quality);
  }

  setAutoQuality(enabled: boolean): void {
    this.autoQuality = enabled;
  }

  private applyQuality(quality: VfxQuality): void {
    this.quality = quality;
    this.pool.setBudget(QUALITY[quality].budget);
  }

  // ==== 事件接线 ====

  /**
   * 消费一帧内的战斗事件。
   * 和 GameApp.handleEvents 同一个调用点，保证"事件只播一次"，不会因为渲染帧率
   * 与逻辑步长不同步而重播或漏播。
   */
  handleEvents(events: CombatEvent[], state: CombatState): void {
    if (state.run.phase !== "playing") return;
    for (const event of events) {
      switch (event.type) {
        case "cast": {
          const element = this.elementForCast(state);
          this.lastElement = element;
          this.emit(this.recipe(element).cast, event.position, this.forwardContext(state));
          break;
        }
        case "projectile-hit": {
          const recipe = this.recipe(event.element);
          this.lastElement = event.element;
          const ctx = this.hitContext(false);
          this.emit(recipe.impact, event.position, ctx);
          this.emit(recipe.linger, event.position, ctx);
          // 记一笔：如果下一帧这颗弹还活着，说明它穿透了，补一层穿身反馈
          this.pendingPierce.set(event.projectileId, {
            x: event.position.x,
            y: event.position.y,
            z: event.position.z,
            element: event.element,
          });
          break;
        }
        case "explosion": {
          const element = this.elementByProjectile.get(event.projectileId) ?? this.lastElement;
          const recipe = this.recipe(element);
          const ctx = this.explosionContext(event.position, event.radius, state);
          this.emit(recipe.explosion, event.position, ctx);
          this.emit(recipe.linger, event.position, ctx);
          this.explosionsSpawned += 1;
          break;
        }
        case "terrain-hit": {
          // 未加载地形挡下的弹丸不算"打到墙"：给了反馈等于告诉玩家那儿有墙
          if (event.blockedByUnloaded) break;
          const element = this.elementByProjectile.get(event.projectileId) ?? this.lastElement;
          const recipe = this.recipe(element);
          this.emit(recipe.terrainHit, event.position, this.normalContext(event, state));
          break;
        }
        case "terrain-explosion": {
          // 地形被炸开：碎石尘埃，和"打到敌人"的爆炸分开画，读得出"这发在拆墙"
          const element = this.elementByProjectile.get(event.projectileId) ?? this.lastElement;
          const recipe = this.recipe(element);
          const ctx = this.explosionContext(event.position, event.radius, state);
          this.emit(recipe.terrainHit, event.position, ctx);
          this.emit(recipe.linger, event.position, ctx);
          break;
        }
        case "trigger-activated": {
          const element = this.elementByProjectile.get(event.projectileId) ?? this.lastElement;
          this.emit(this.recipe(element).trigger, event.position, this.hitContext(false));
          break;
        }
        default:
          break;
      }
    }
  }

  /**
   * 播放一批地形破坏反馈（碎石 + 扬尘）。
   *
   * 调用方必须传**世界已经改完**的结果（WorldBridge 从 World 事件聚合而来）：
   * 这个函数只是把「哪些格没了」画出来，绝不判断「该不该破坏」。
   *
   * 强度按 removed 分两档：
   * - 真的摧毁了格子 → 碎屑（SHARD，受重力下落）+ 扬尘（PUFF，缓慢上浮）；
   * - 只是削了耐久 → 只有少量扬尘，玩家看得出「打疼了但还没塌」。
   */
  terrainDebris(batch: TerrainDebrisBatch, state: CombatState): number {
    if (state.run.phase !== "playing") return 0;
    if (batch.points.length === 0) return 0;
    const destroyed = batch.removed > 0;
    const layers = destroyed ? stoneDebrisLayers(batch.tint) : stoneDustLayers(batch.tint);
    let emitted = 0;
    for (const point of batch.points) {
      // 逐点算距离衰减：同一簇里最远的那一格可能已经在视野外
      const ctx: EmitContext = {
        biasX: 0,
        biasY: 0.7,
        biasZ: 0,
        radiusScale: destroyed ? 1 : 0.6,
        distanceScale: this.distanceScale(point.x, point.z, state),
        hostile: false,
      };
      if (ctx.distanceScale <= 0) continue;
      this.emit(layers, { x: point.x, y: 0.35, z: point.z }, ctx);
      emitted += 1;
    }
    this.debrisSpawned += emitted;
    return emitted;
  }

  /**
   * 冻结/恢复粒子。
   * 为什么不用游戏暂停来看美术：暂停会弹出施法预览面板盖住画面，
   * 而美术验收需要看"粒子在游戏画面里的样子"，所以单独给粒子一个冻结开关。
   */
  setFrozen(frozen: boolean): void {
    this.frozen = frozen;
    // 注意：不调用 pool.pause()。冻结靠"每帧用 dt=0 重烘焙"实现，
    // 这样新生成的粒子仍然会被上传并显示出来——否则冻结后预览什么都看不见。
  }

  /** 每帧：弹丸核心 + 拖尾，然后推演粒子 */
  update(state: CombatState, dt: number): void {
    if (this.frozen) {
      // 冻结时仍然走一次 dt=0 的推演：只重新烘焙并上传顶点，粒子的位置/生命不变。
      // 这样"冻结 + 预览"能截到第 0 帧（最亮、最大、最密），而不是被慢帧率推演过的残影。
      this.pool.update(0, this.scene.activeCamera);
      return;
    }
    if (state.run.phase !== "playing") {
      // 暂停/升级/结算：粒子冻结在原地，不要在暂停界面里继续动
      this.pool.pause();
      return;
    }
    this.pool.resume();
    this.lastDt = dt;
    this.frameMs += ((dt * 1000) - this.frameMs) * 0.15;
    if (this.autoQuality) this.tickQuality(dt);

    const settings = QUALITY[this.quality];
    const alive = new Set<number>();
    for (const projectile of state.projectiles) {
      alive.add(projectile.id);
      const element = projectile.element;
      this.elementByProjectile.set(projectile.id, element);
      this.lastElement = element;
      const recipe = this.recipe(element);
      const hostile = projectile.owner === "enemy";

      // 扫掠补点：本帧从上一帧位置走到当前位置，如果跨了很远（低帧率 / 高速弹），
      // 就在这段直线上按固定步长补几组粒子。
      // 为什么必须这么做：一帧 100ms、弹丸 30 单位/秒时，一帧要走 3 个单位，
      // 只画一个采样点会得到"一串断开的点"，看起来像贴图在跳——这正是要干掉的观感。
      const previous = this.prevPos.get(projectile.id) ?? projectile.position;
      const dx = projectile.position.x - previous.x;
      const dy = projectile.position.y - previous.y;
      const dz = projectile.position.z - previous.z;
      const travel = Math.hypot(dx, dy, dz);
      const steps = Math.max(1, Math.min(6, Math.ceil(travel / 0.45)));
      for (let step = 1; step <= steps; step += 1) {
        const t = step / steps;
        const at = {
          x: previous.x + dx * t,
          y: previous.y + dy * t,
          z: previous.z + dz * t,
        };
        this.emitCore(recipe, at, projectile.radius, hostile);
      }
      this.prevPos.set(projectile.id, { x: projectile.position.x, y: projectile.position.y, z: projectile.position.z });

      // 尾迹：按元素自己的间隔发射（雷最密、奥术最疏）
      const interval = recipe.trailInterval / Math.max(0.2, settings.trail);
      const timer = (this.trailTimers.get(projectile.id) ?? 0) + dt;
      if (timer >= interval) {
        this.trailTimers.set(projectile.id, timer - interval);
        // 尾迹同样沿线段补：否则高速弹的拖尾会是一串孤立的点
        for (let step = 1; step <= steps; step += 1) {
          const t = step / steps;
          this.emitTrail(
            recipe,
            {
              position: { x: previous.x + dx * t, y: previous.y + dy * t, z: previous.z + dz * t },
              velocity: { x: dx, y: dy, z: dz },
              radius: projectile.radius,
            },
            hostile,
          );
        }
      } else {
        this.trailTimers.set(projectile.id, timer);
      }
    }

    // 清理消失的弹丸，并结算"穿透"
    for (const id of this.trailTimers.keys()) {
      if (!alive.has(id)) this.trailTimers.delete(id);
    }
    for (const id of this.prevPos.keys()) {
      if (!alive.has(id)) this.prevPos.delete(id);
    }
    for (const id of this.elementByProjectile.keys()) {
      if (!alive.has(id)) this.elementByProjectile.delete(id);
    }
    for (const [id, hit] of this.pendingPierce) {
      if (!alive.has(id)) {
        // 弹丸在命中后消失 = 正常命中，没有穿透，什么都不画
        this.pendingPierce.delete(id);
        continue;
      }
      // 弹丸还在飞 = 穿透。穿身反馈只画一次
      this.emit(this.recipe(hit.element).pierce, hit, {
        biasX: 0,
        biasY: 0.35,
        biasZ: 0,
        radiusScale: 1,
        distanceScale: this.distanceScale(hit.x, hit.z, state),
        hostile: false,
      });
      this.pendingPierce.delete(id);
    }

    // 粒子朝向要相机基向量：天空盒/自由相机都兼容，取当前活动相机
    this.pool.update(dt, this.scene.activeCamera);
  }

  /**
   * 美术验收 / 回归截图用的预览器。
   *
   * 为什么需要它：真实战斗里弹丸只存在 0.1~0.3 秒，自动化浏览器帧率又被限到 10fps 左右，
   * 想截到"某一元素的弹丸核心"基本靠运气。这里不复制任何表现逻辑——
   * 它调用的就是真实事件路径用到的同一套配方与同一批 emit 函数，只是触发器是手动的。
   *
   * 生产路径不经过它：handleEvents 仍是唯一的事件入口。
   */
  preview(element: string, kind: VfxPreviewKind, position: { x: number; y: number; z: number }): void {
    const recipe = this.recipe(element);
    const ctx: EmitContext = { biasX: 0, biasY: 0.55, biasZ: 0, radiusScale: 1, distanceScale: 1, hostile: false };
    switch (kind) {
      case "cast":
        this.emit(recipe.cast, position, ctx);
        break;
      case "impact":
        this.emit(recipe.impact, position, ctx);
        this.emit(recipe.linger, position, ctx);
        break;
      case "explosion":
        this.emit(recipe.explosion, position, ctx);
        this.emit(recipe.linger, position, ctx);
        break;
      case "terrainHit":
        this.emit(recipe.terrainHit, position, ctx);
        break;
      case "trigger":
        this.emit(recipe.trigger, position, ctx);
        break;
      case "core": {
        // 摆一条向左拖开的弹道，用来看"核心 + 拖尾"连起来是什么样
        for (let index = 0; index < 5; index += 1) {
          const at = { x: position.x + index * 0.62, y: position.y, z: position.z };
          this.emitCore(recipe, at, 0.42, false);
          if (index > 0) {
            this.emitTrail(recipe, { position: at, velocity: { x: 0, y: 0, z: 0 }, radius: 0.42 }, false);
          }
        }
        break;
      }
    }
  }

  private tickQuality(dt: number): void {
    // 双阈值 + 冷却：避免在 30fps 边上反复横跳把画质闪成锯齿
    this.qualityTimer += dt;
    if (this.qualityTimer < 1.2) return;
    const frameMs = this.frameMs;
    if (frameMs > 27 && this.quality !== "low") {
      this.applyQuality(this.quality === "high" ? "medium" : "low");
      this.qualityTimer = 0;
    } else if (frameMs < 15 && this.quality !== "high") {
      this.applyQuality(this.quality === "low" ? "medium" : "high");
      this.qualityTimer = 0;
    }
  }

  private recipe(element: string): ElementRecipe {
    return recipeFor(element);
  }

  private elementForCast(state: CombatState): string {
    // cast 事件本身不带元素：取本帧最新生成的那颗弹丸（多重施法时取最后一颗）
    let newest = -1;
    let element = this.lastElement;
    for (const projectile of state.projectiles) {
      if (projectile.id > newest) {
        newest = projectile.id;
        element = projectile.element;
      }
    }
    return element;
  }

  // ==== 上下文构造 ====

  private distanceScale(x: number, z: number, state: CombatState): number {
    const player = state.player.position;
    const distance = Math.hypot(x - player.x, z - player.z);
    // 远处（>45 单位）只留 35%：屏幕上可能只有几十个像素，没必要算满
    return Math.max(0.35, 1 - distance / 45);
  }

  private forwardContext(state: CombatState): EmitContext {
    return {
      biasX: 0,
      biasY: 0.5,
      biasZ: 0,
      radiusScale: 1,
      distanceScale: this.distanceScale(state.player.position.x, state.player.position.z, state),
      hostile: false,
    };
  }

  private hitContext(hostile: boolean): EmitContext {
    return {
      // 命中反馈统一略微朝上偏置：完全随机会有一半粒子钻进地面看不见
      biasX: 0,
      biasY: 0.6,
      biasZ: 0,
      radiusScale: 1,
      distanceScale: 1,
      hostile,
    };
  }

  private explosionContext(position: { x: number; y: number; z: number }, radius: number, state: CombatState): EmitContext {
    // 爆炸范围来自规则层：视觉尺寸/速度跟着半径走，玩家看到的爆开范围就是真实波及范围
    const radiusScale = Math.min(2.4, Math.max(0.6, radius / 2.4));
    return {
      biasX: 0,
      biasY: 0.5,
      biasZ: 0,
      radiusScale,
      distanceScale: this.distanceScale(position.x, position.z, state),
      hostile: false,
    };
  }

  private normalContext(event: { normalX: number; normalZ: number }, state: CombatState): EmitContext {
    return {
      biasX: event.normalX,
      biasY: 0.55,
      biasZ: event.normalZ,
      radiusScale: 1,
      distanceScale: this.distanceScale(event.normalX, event.normalZ, state),
      hostile: false,
    };
  }

  // ==== 生成 ====

  private emitCore(
    recipe: ElementRecipe,
    at: { x: number; y: number; z: number },
    radius: number,
    hostile: boolean,
  ): void {
    const core = recipe.core;
    const size = Math.max(0.22, radius * core.sizeScale);
    // 生命期至少覆盖一帧多一点：低帧率下核心才不会整帧消失
    const coreLife = Math.max(core.life, this.lastDt * 1.6);
    const [from, to] = this.hostileColors(core.color, hostile);
    // 核心每帧补一颗、生命期极短：帧率再低也是连续的光，不会露出"一张贴图在滑"
    this.pool.spawn({
      x: at.x,
      y: at.y,
      z: at.z,
      vx: this.rng.jitter(0.25),
      vy: this.rng.jitter(0.25),
      vz: this.rng.jitter(0.25),
      life: coreLife,
      size,
      sizeEnd: 0.9,
      from,
      to,
      shape: core.shape,
      param: core.param,
      spin: core.spin,
      drag: 0,
      gravity: 0,
      layer: 0,
      fadePow: 0.5,
      flat: false,
    });
    // 光晕：更大更淡，负责"照亮周围空气"
    const [haloFrom, haloTo] = this.hostileColors(core.haloColor, hostile);
    this.pool.spawn({
      x: at.x,
      y: at.y,
      z: at.z,
      vx: 0,
      vy: 0,
      vz: 0,
      life: coreLife * 1.6,
      size: size * core.haloScale,
      sizeEnd: 0.95,
      from: { r: haloFrom.r, g: haloFrom.g, b: haloFrom.b, a: haloFrom.a * core.haloAlpha },
      to: { r: haloTo.r, g: haloTo.g, b: haloTo.b, a: 0 },
      shape: PARTICLE_SHAPE.DOT,
      param: 0,
      spin: 0,
      drag: 0,
      gravity: 0,
      layer: 0,
      fadePow: 0.8,
      flat: false,
    });
    // 抖动火星：核心不是死亮的圆，而是"一直在炸"的东西
    if (core.flicker > 0 && this.rng.next() < core.flicker * 0.5) {
      this.pool.spawn({
        x: at.x + this.rng.jitter(size),
        y: at.y + this.rng.jitter(size),
        z: at.z + this.rng.jitter(size),
        vx: this.rng.jitter(1.6),
        vy: this.rng.jitter(1.6),
        vz: this.rng.jitter(1.6),
        life: this.rng.range(0.06, 0.16),
        size: size * this.rng.range(0.5, 0.9),
        sizeEnd: 0.2,
        from,
        to,
        shape: PARTICLE_SHAPE.SPARK,
        param: this.rng.range(0, 0.6),
        spin: this.rng.range(-6, 6),
        drag: 3,
        gravity: 0,
        layer: 0,
        fadePow: 1,
        flat: false,
      });
    }
  }

  private emitTrail(
    recipe: ElementRecipe,
    projectile: { position: { x: number; y: number; z: number }; velocity: { x: number; y: number; z: number }; radius: number },
    hostile: boolean,
  ): void {
    const spec = recipe.trail;
    const [from, to] = this.hostileColors(spec.color, hostile);
    const sizeScale = Math.max(0.6, Math.min(1.8, projectile.radius / 0.4));
    this.spawnOne(spec, projectile.position, {
      biasX: -projectile.velocity.x,
      biasY: 0.4,
      biasZ: -projectile.velocity.z,
      radiusScale: sizeScale,
      distanceScale: 1,
      hostile: false,
    }, from, to);
  }

  /** 把一组层按"数量 × 质量倍率 × 距离倍率"发射出去 */
  private emit(layers: LayerSpec[], origin: { x: number; y: number; z: number }, ctx: EmitContext): void {
    const settings = QUALITY[this.quality];
    for (const layer of layers) {
      if (layer.priority >= settings.minPriority) continue;
      if (!settings.linger && layer.life[0] > 0.9) continue;
      const count = Math.max(1, Math.round(layer.count * settings.count * ctx.distanceScale));
      const colors = this.hostileColors(layer.color, ctx.hostile);
      for (let index = 0; index < count; index += 1) {
        this.spawnOne(layer, origin, ctx, colors[0], colors[1]);
      }
    }
  }

  private spawnOne(
    layer: LayerSpec,
    origin: { x: number; y: number; z: number },
    ctx: EmitContext,
    from: Rgba,
    to: Rgba,
  ): void {
    const direction = this.randomDirection(layer, ctx);
    const speed = this.rng.range(layer.speed[0], layer.speed[1]) * (layer.dir === "flat" ? 1 : ctx.radiusScale);
    const sizeMid = this.rng.range(layer.size[0], layer.size[1]) * ctx.radiusScale;
    // 出生球壳：烟/雾类粒子从爆心外面起步，避免在中心糊成一块不透明的深色
    let offsetX = 0;
    let offsetY = 0;
    let offsetZ = 0;
    if (layer.spawnRadius && layer.spawnRadius > 0) {
      const shell = this.randomUnit();
      const radius = layer.spawnRadius * ctx.radiusScale * this.rng.range(0.7, 1.3);
      offsetX = shell[0] * radius;
      offsetY = Math.abs(shell[1]) * radius * 0.5;
      offsetZ = shell[2] * radius;
    }
    this.pool.spawn({
      x: origin.x + offsetX + this.rng.jitter(0.05),
      // 贴地粒子抬到 0.06：低于地面会被地形遮住，看着像没画出来
      y: layer.flat ? Math.max(0.06, 0.06) : Math.max(0.1, origin.y + offsetY + this.rng.jitter(0.12)),
      z: origin.z + offsetZ + this.rng.jitter(0.05),
      vx: direction[0] * speed,
      vy: direction[1] * speed,
      vz: direction[2] * speed,
      life: this.rng.range(layer.life[0], layer.life[1]),
      size: sizeMid,
      sizeEnd: layer.sizeEnd,
      from,
      to,
      shape: layer.shape,
      param: this.rng.range(layer.param[0], layer.param[1]),
      spin: this.rng.range(layer.spin[0], layer.spin[1]),
      drag: layer.drag,
      gravity: layer.gravity,
      layer: layer.layer,
      fadePow: layer.fadePow,
      flat: layer.flat === true,
    });
  }

  /**
   * 方向采样：这是"同一套粒子做出不同元素手感"的关键一半。
   * 另一半是重力/阻力/生命期，见 elementVfx.ts。
   */
  private randomDirection(layer: LayerSpec, ctx: EmitContext): [number, number, number] {
    const spread = layer.spread;
    const bias = this.normalize(ctx.biasX, ctx.biasY, ctx.biasZ) ?? [0, 1, 0];
    if (layer.dir === "flat") {
      // 躺在地面上的环不需要速度：靠 sizeEnd 撑开
      return [0, 0, 0];
    }
    if (layer.dir === "up") {
      const angle = this.rng.next() * Math.PI * 2;
      const tilt = this.rng.range(0, 0.55);
      const horizontal = Math.cos(tilt);
      const result: [number, number, number] = [Math.cos(angle) * horizontal, Math.sin(tilt) + 0.35, Math.sin(angle) * horizontal];
      return this.normalize(result[0], result[1], result[2]) ?? [0, 1, 0];
    }
    // 球面均匀采样（避免极点聚集：不能用 uniform 的 y）
    const u = this.rng.next() * 2 - 1;
    const theta = this.rng.next() * Math.PI * 2;
    const radius = Math.sqrt(1 - u * u);
    let x = radius * Math.cos(theta);
    let y = u;
    let z = radius * Math.sin(theta);
    if (layer.dir === "normal" || layer.dir === "forward" || spread > 0) {
      // 朝 bias 收束：spread = 0 时完全不收（保留球面），1 时贴到 bias 上
      const t = Math.min(1, Math.max(0, spread));
      x = x * (1 - t) + bias[0] * t;
      y = y * (1 - t) + bias[1] * t;
      z = z * (1 - t) + bias[2] * t;
      const normalized = this.normalize(x, y, z);
      if (normalized) return normalized;
    }
    return [x, y, z];
  }

  /** 球面均匀采样一个单位向量（出生球壳用） */
  private randomUnit(): [number, number, number] {
    const u = this.rng.next() * 2 - 1;
    const theta = this.rng.next() * Math.PI * 2;
    const radius = Math.sqrt(1 - u * u);
    return [radius * Math.cos(theta), u, radius * Math.sin(theta)];
  }

  private normalize(x: number, y: number, z: number): [number, number, number] | null {
    const length = Math.hypot(x, y, z);
    if (length < 1e-4) return null;
    return [x / length, y / length, z / length];
  }

  /** 敌方弹丸染成警示色：读得出"这一发会掉血"，但不改变元素本身的表现 */
  private hostileColors(color: [Rgba, Rgba], hostile: boolean): [Rgba, Rgba] {
    if (!hostile) return color;
    const shift = (c: Rgba): Rgba => ({ r: Math.min(1, c.r * 1.05 + 0.15), g: c.g * 0.45, b: c.b * 0.55, a: c.a });
    return [shift(color[0]), shift(color[1])];
  }

  /**
   * 冻结状态下手动推进粒子（美术验收要"任意时刻"的画面就精确走到那个时刻）。
   * 分成若干小步而不是一次大步：阻力/重力是逐步积分的，一次大步会得到不同结果。
   */
  step(seconds: number): void {
    const steps = Math.max(1, Math.round(seconds / (1 / 60)));
    for (let index = 0; index < steps; index += 1) {
      this.pool.update(seconds / steps, this.scene.activeCamera);
    }
  }

  reset(): void {
    this.pool.clear();
    this.trailTimers.clear();
    this.prevPos.clear();
    this.elementByProjectile.clear();
    this.pendingPierce.clear();
    this.explosionsSpawned = 0;
    this.pool.resetCounters();
  }

  dispose(): void {
    this.reset();
    this.pool.dispose();
  }
}
