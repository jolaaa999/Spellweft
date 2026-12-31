/**
 * 正式战斗、试法庭与预览页共用。输入为实际战斗事件及位置快照。
 * 顶点只携带坐标、局部参数和颜色。法术绘制没有图片、采样器、粒子系统或异步素材依赖。
 */
import type { Scene } from "@babylonjs/core";
import type { LinkCue, LinkFrame } from "../game/draft/resonance/types";
import { isKnownElement } from "./elements";
import { DEFAULT_BUDGET, type VfxBudgetConfig } from "./limits";
import { VfxEventStream, VfxProfiler, noFrames, nowMs } from "./VfxEventStream";
import type { Gesture } from "./weave/Conduit";
import { SpellLayer } from "./weave/SpellLayer";
import type {
  MaterialEmissionRequest, VfxEvent, VfxField, VfxProjectileState,
  VfxStats, VfxTeleportVariant, VfxVec3,
} from "./types";

export { dedupeKeyOf, tierLabel, upstreamTickOf, VfxProfiler } from "./VfxEventStream";

export interface VfxManagerOptions {
  /** 保留早期调用签名，所有配置都使用同一程序化管线。 */
  spellweft?: boolean;
  budget?: Partial<VfxBudgetConfig>;
  quality?: number;
  /** 只读驻留区块。销毁、暂停和重载期间不会进行采样。 */
  solid?: (x: number, z: number) => boolean;
}

export function isSupportedProjectile(p: Pick<VfxProjectileState,"element"|"owner"> & { spellId?: string }): boolean {
  return p.owner === "player" && isKnownElement(p.element);
}

function rate(value: number): number {
  return Number.isFinite(value) ? Math.max(.15, Math.min(1, value)) : 1;
}

export class VfxManager extends VfxEventStream {
  private readonly weave: SpellLayer;
  private readonly budget: VfxBudgetConfig;
  private readonly profiler = new VfxProfiler();
  private readonly counts = new Map<string, number>();
  private readonly surfaceProbe?: VfxManagerOptions["solid"];
  private quality: number;
  private time = 0;
  private paused = false;
  private disposed = false;

  constructor(private readonly scene: Scene, options: VfxManagerOptions = {}) {
    super();
    this.quality = rate(options.quality ?? 1);
    this.budget = { ...DEFAULT_BUDGET, ...options.budget };
    this.surfaceProbe = options.solid;
    this.weave = new SpellLayer(scene, this.budget);
  }

  ready():boolean { return !this.disposed && this.weave.ready(); }

  setQuality(value: number): void { this.quality = rate(value); }
  setFlair(level: "soft" | "full" | "vivid"): void {
    if (!this.disposed) this.weave.setFlair(level);
  }
  getQuality(): number { return this.quality; }
  setPaused(paused: boolean): void { if (!this.disposed) this.paused = paused; }
  isPaused(): boolean { return this.paused; }

  override consumeEvent(event: VfxEvent): void {
    if (this.disposed || this.isDuplicateEvent(event)) return;
    this.weave.event(event, this.quality);
    this.counts.set(event.type, (this.counts.get(event.type) ?? 0) + 1);
  }

  override consumeEvents(events: readonly VfxEvent[]): void {
    if (this.disposed) return;
    super.consumeEvents(events);
    this.weave.finishEvents(this.quality);
  }
  syncResonance(frame: LinkFrame|null, cues: readonly LinkCue[]):void {
    // 与最后一击同帧升级时只收下事件，恢复更新后才推进寿命。
    if (!this.disposed) this.weave.resonate(frame,cues);
  }

  /** 单次回击只在真实发射点盖一枚短印，不合成伤害、施法或连锁事件。 */
  riposte(position:VfxVec3,element:string,count:number):void {
    if (!this.disposed && isKnownElement(element) && count>0)
      this.weave.accent(element,{ x:position.x, y:position.y+.76, z:position.z },count>3 ? 1.32 : 1.04);
  }

  incomingCritical(position:VfxVec3,damage:number):void {
    if(!this.disposed)this.weave.incomingCritical(position,damage);
  }

  syncFields(fields: readonly VfxField[]): void {
    if (!this.disposed && !this.paused) this.weave.syncFields(fields);
  }

  syncGesture(pose: Gesture | undefined, shots: readonly VfxProjectileState[]): void {
    if (!this.disposed && !this.paused) this.weave.conduit.sync(pose, shots);
  }
  syncProjectiles(shots: readonly VfxProjectileState[]): void {
    if (!this.disposed && !this.paused) this.weave.sync(shots, this.time, this.quality);
  }

  emitBeam(from: VfxVec3, to: VfxVec3, element: string): void {
    if (!this.disposed && !this.paused) this.weave.beam(from, to, element);
  }

  // 工具页的显式命令使用同一批几何图元；不生成战斗事件或物质请求。
  playFreeze(position: VfxVec3, radius = 1.2, duration = .6): void {
    if (!this.disposed && duration > 0) this.weave.accent("ice", position, radius);
  }
  playTeleport(position: VfxVec3, variant: VfxTeleportVariant): void {
    if (!this.disposed) this.weave.accent(variant === "vanish" ? "arcane" : "lightning", position, 1.4);
  }
  playDigBurst(position: VfxVec3, radius: number, cellsRemoved = 8): void {
    if (this.disposed) return;
    this.weave.event({ type: "terrain-explosion", projectileId: -1, radius, position,
      cellsRemoved, incomplete: false }, this.quality);
  }
  consumeMaterialRequests(): MaterialEmissionRequest[] { return []; }
  peekMaterialRequests(): readonly MaterialEmissionRequest[] { return []; }

  update(dt: number): void {
    if (this.disposed || this.paused || !Number.isFinite(dt) || dt < 0) return;
    const start = nowMs();
    const delta = Math.min(dt, .1);
    this.time += delta;
    this.renderFrame++;
    this.weave.update(this.time, this.quality, delta, this.surfaceProbe);
    this.profiler.push(nowMs() - start);
  }

  getActiveParticleCount(): number { return this.disposed ? 0 : this.weave.liveParticles; }

  /** 老的诊断接口仅报告关闭。真正的粒子运动计数来自 getStats().kinetics。 */
  getHitAtlasDebug() { return noFrames(); }

  getStats(): VfxStats {
    const alive = this.disposed ? 0 : 1;
    const stats: VfxStats = {
      bundles: 0, fullBundles: 0, liteBundles: 0, minimalBundles: 0, trails: 0,
      elements: {}, spells: {}, descriptorBundles: 0, materialRequestsPending: 0, materialRequests: 0,
      dedupedEvents: this.dedupedEvents, dedupedByReference: this.dedupedByReference, dedupedByTick: this.dedupedByTick,
      renderFrame: this.renderFrame, simulationTick: this.lastUpstreamSimulationTick,
      explosions: 0, impacts: 0, particles: 0, impactParticles: 0, pressure: 0, degradations: 0, bundleReuses: 0,
      drawCalls: alive ? this.scene.getActiveMeshes().length : 0, particleBudget: this.budget.particleBudget,
      hitAtlas: noFrames(), paused: this.paused, updateAvgMs: this.profiler.average, updateP95Ms: this.profiler.p95,
      pool: { createdMeshes: 1, createdMaterials: 1, createdSystems: 0, createdTextures: 0,
        liveMeshes: alive, liveSystems: 0, reusedSystems: 0, reusedMeshes: 0 },
      events: Object.fromEntries(this.counts),
    };
    if (alive) this.weave.stats(stats);
    return stats;
  }

  reset(): void {
    if (this.disposed) return;
    this.weave.reset();
    this.time = 0;
    this.counts.clear();
    this.resetEventHistory();
    this.profiler.reset();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.weave.dispose();
    this.counts.clear();
    this.resetEventHistory();
    this.profiler.reset();
  }
}

export function createVfx(scene: Scene, options?: VfxManagerOptions): VfxManager {
  return new VfxManager(scene, options);
}
