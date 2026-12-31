import type { Scene } from "@babylonjs/core";
import type { LinkCue, LinkFrame } from "../../game/draft/resonance/types";
import { isKeeper } from "../../game/keeper";
import { ResonanceArt } from "./resonance";
import { CriticalArt } from "./critical";
import { isKnownElement } from "../elements";
import { ParticleField } from "../kinetics/ParticleField";
import { MAX_DEFEAT_SITES, type VfxBudgetConfig } from "../limits";
import type { VfxEvent, VfxField, VfxProjectileState, VfxStats, VfxTier, VfxVec3 } from "../types";
import { Conduit } from "./Conduit";
import { InkBatch } from "./InkBatch";
import { FlightDensity } from "./FlightDensity";
import { COST, silhouette, SpellFlight } from "./SpellFlight";
import { signature, type Signature } from "./SpellInk";
import { fieldSeal, SpellPulse, type PulseKind } from "./SpellPulse";

type Defeat = Extract<VfxEvent,{type:"enemy-died"}>;
const prized = (e:Defeat) => e.definitionId?.endsWith(".elite") || e.definitionId === "enemy.guardian" || isKeeper(e.definitionId);

interface LastContact {
  stroke: string | Signature;
  batch: number;
  heading?: number;
  critical: boolean;
  burst?: number;
}

function direction(from: VfxVec3 | undefined, to: VfxVec3): number | undefined {
  if (!from) return;
  const x = to.x - from.x, z = to.z - from.z;
  if (Number.isFinite(x+z) && x*x+z*z > .0025) return Math.atan2(z,x);
}
const valid = (p: VfxVec3) => Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z);

/** 以当前相机的投影计算局部重叠。每对只计算一次，远处独立的闪光不受影响。 */
function meterPulses(ink: InkBatch, marks: readonly SpellPulse[]): void {
  for (let i=0; i<marks.length; i++) {
    const m = marks[i];
    m.overlap = 0;
    const x = m.x, y = m.y*ink.upY + m.z*ink.upZ, r = m.reach;
    for (let j=0; j<i; j++) {
      const other = marks[j], dx = other.x-x, span = r+other.reach;
      if (Math.abs(dx) >= span) continue;
      const dy = other.y*ink.upY + other.z*ink.upZ-y;
      const t = 1-(dx*dx+dy*dy)/(span*span);
      if (t <= 0) continue;
      const overlap = t*t;
      // 按事件顺序保留同一小块屏幕上最新的一次击中，散布在不同敌人身上的落点互不抢占。
      if (m.kind === "hit" && m.weight > .48 && other.kind === "hit" && dx*dx+dy*dy < .64) other.leading = false;
      m.overlap += overlap*other.weight;
      other.overlap += overlap*m.weight;
    }
  }
}

/**
 * 实战光流。帧间仅保留轨迹、事件副本和法阵坐标，无碰撞判定，不发物质命令。
 * 先保证核心和有效边界，飞溅微粒只使用剩余顶点。无图片、发射器或业务随机调用。
 */
export class SpellLayer {
  private readonly ink: InkBatch;
  private readonly density = new FlightDensity();
  private readonly reduceMotion = typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  private readonly grains = new ParticleField();
  private readonly chords = new ResonanceArt();
  private readonly critical = new CriticalArt();
  private golden = 0;
  private scarlet = 0;
  private criticalQuads=0;
  private burstCount=0;
  private finales=0;
  private highlights=0;
  readonly conduit = new Conduit();
  private readonly strikes = new Map<number, LastContact>();
  // 爆炸中心在伤害和死亡之后才到达。它与方向、暴击一样，只能用于同一批次。
  private readonly origins = new Map<number, VfxVec3>();
  private batch = 0;
  private readonly fading: Defeat[] = [];
  private drawnGrains = 0;
  private lastFrame = 0;
  private readonly pulseBudget: VfxBudgetConfig;
  private readonly burstLimit: number;
  private readonly paths = new Map<number,SpellFlight>();
  private readonly free: SpellFlight[] = [];
  private readonly visible: SpellFlight[] = [];
  private readonly pulses: SpellPulse[] = [];
  private readonly pool: SpellPulse[] = [];
  private readonly fields: VfxField[] = [];
  private fieldCount = 0;
  private tick = 0;
  private index = 0;
  private reuses = 0;
  private degradations = 0;
  private explosions = 0;
  private activeParticles = 0;
  private fragments = 0;

  constructor(scene: Scene, private readonly budget: VfxBudgetConfig) {
    this.ink = new InkBatch(scene);
    this.setFlair("full");
    // 同一爆炸的抛射大块和物理细粒共用原来的总额度。随着调用方降低上限一起收缩。
    this.burstLimit = Math.min(9, Math.floor(budget.maxExplosionDebris / 4));
    this.pulseBudget = { ...budget, maxExplosionDebris: budget.maxExplosionDebris - this.burstLimit };
  }

  /** 与画质、战斗、危险提示分离。换局时保留选择，系统减少动态优先。 */
  setFlair(level: "soft" | "full" | "vivid"): void {
    this.ink.reduced = this.reduceMotion || level === "soft";
    this.ink.vivid = !this.ink.reduced && level === "vivid";
  }

  private decoration(quality: number): number {
    return this.ink.reduced ? Math.min(.4,quality) : quality;
  }

  resonate(frame:LinkFrame|null,cues:readonly LinkCue[]) {
    this.ink.stage = frame?.tier ?? 0;
    this.chords.sync(frame);
    for (const cue of cues) {
      this.chords.push(cue);
      this.burstCount++;
      if (cue.kind==="finale") this.finales++;
    }
  }

  ready(): boolean { return this.ink.ready(); }

  get liveParticles(): number { return this.activeParticles + this.fragments + this.drawnGrains; }
  get impacts(): number { return this.pulses.length - this.explosions; }
  get blasts(): number { return this.explosions; }

  sync(shots: readonly VfxProjectileState[], now: number, quality: number): void {
    quality = this.decoration(quality);
    this.tick++;
    for (const p of shots) {
      if (!p.alive || p.owner !== "player" || !isKnownElement(p.element) || !valid(p.position)) continue;
      let flight = this.paths.get(p.id);
      if (!flight) {
        if (this.free.length) this.reuses++;
        flight = this.free.pop() ?? new SpellFlight();
        this.paths.set(p.id,flight);
      }
      if (!flight.active || flight.element !== p.element || flight.spellId !== p.spellId) {
        flight.reset(p);
        if (this.budget.particleBudget > 0) this.grains.beginFlight(p);
      } else if (this.budget.particleBudget > 0 && flight.stamp === this.tick-1) {
        this.grains.trail(p,flight.x,flight.y,flight.z,quality);
      }
      flight.stamp = this.tick;
      flight.sample(p,now);
    }
    for (const flight of this.paths.values()) {
      if (flight.stamp !== this.tick) flight.active = false;
    }
    this.tiers(quality);
  }

  /** 给仍存活的弹体优先分配额度。消退中的短尾只使用剩余额度。 */
  private tiers(quality: number): void {
    let full = quality > .45 ? Math.ceil(this.budget.fullBundles*quality) : 0;
    let lite = Math.ceil(this.budget.liteBundles*quality);
    // 连续换批时不能让每一批消散中的尾迹都继续占用完整网格额度。
    let fading = full+lite;
    let left = this.budget.particleBudget;
    for (const flight of this.paths.values()) {
      if (!flight.active) continue;
      let tier: VfxTier = "minimal";
      if (full > 0 && left >= COST.full) { tier = "full"; full--; }
      else if (lite > 0 && left >= COST.lite) { tier = "lite"; lite--; }
      left -= COST[tier];
      if(COST[flight.tier] > COST[tier]) this.degradations++;
      flight.tier = tier;
    }
    for (const flight of this.paths.values()) {
      if (flight.active || flight.tier === "minimal") continue;
      if (left < COST[flight.tier] || fading <= 0) flight.tier = "minimal";
      else { left -= COST[flight.tier]; fading--; }
    }
  }

  syncFields(source: readonly VfxField[]): void {
    this.fieldCount = 0;
    for (const f of source) {
      if (!(f.age < f.lifetime && f.radius > 0) || !valid(f.position)) continue;
      const i = this.fieldCount++;
      const target = this.fields[i] ??= { ...f, position: { ...f.position } };
      target.position.x = f.position.x;
      target.position.y = f.position.y;
      target.position.z = f.position.z;
      target.id = f.id;
      target.spellId = f.spellId;
      target.kind = f.kind;
      target.radius = f.radius;
      target.age = f.age;
      target.lifetime = f.lifetime;
      target.element = f.element;
    }
  }

  incomingCritical(p:VfxVec3, damage:number) {
    if (!valid(p) || !Number.isFinite(damage) || damage<=0 || !this.budget.particleBudget) return;
    this.critical.push(p,"fire",true,damage);
    this.scarlet++;
  }

  event(e: VfxEvent, quality = 1): void {
    // 命中与触发事件先于本帧投射物同步，母弹此时还有上一采样的入射方向。
    if (e.type==="projectile-hit" && (!(e.damage>0) || !Number.isFinite(e.damage) || !valid(e.position))) return;
    const incoming = e.type==="projectile-hit" && e.source==="chain" ? direction(e.from,e.position)
      : "projectileId" in e ? this.paths.get(e.projectileId)?.heading : undefined;
    if (this.budget.particleBudget > 0) {
      this.grains.emit(e, incoming, this.decoration(quality), this.burstLimit);
    }
    switch (e.type) {
      case "enemy-died": {
        // 元素反应可能先送出死亡，再送出同一步的致命击中。待整批事件到齐后再确定颜色。
        if (this.fading.some(item=>item.enemyId===e.enemyId)) break;
        if (!this.budget.particleBudget || !valid(e.position)) {
          this.strikes.delete(e.enemyId);
          break;
        }
        if (this.fading.length < MAX_DEFEAT_SITES) this.fading.push(e);
        else {
          // 角色击杀同一批怪时，尾部精英不能被前面的杂兵遮掉。保持 12 个槽的上限。
          const slot = prized(e) ? this.fading.findIndex(item=>!prized(item)) : -1;
          if (slot<0) this.strikes.delete(e.enemyId);
          else {
            this.strikes.delete(this.fading[slot].enemyId);
            this.fading[slot]=e;
          }
        }
        break;
      }
      case "weave-beam":
        // 与同一步的升级一起到达时只排队，首次绘制由恢复后的 update 计时。
        this.beam(e.from, e.position, e.element);
        break;
      case "cast":
        if (e.projectileCount > 0) this.pulse("cast",e.position,e.element,.8+Math.min(.46,e.projectileCount*.09),
          undefined,undefined,undefined,e.projectileCount);
        break;
      case "trigger-activated":
        if (e.projectileCount > 0) this.pulse("trigger",e.position,this.paths.get(e.projectileId)?.element,
          1.05,undefined,this.paths.get(e.projectileId),undefined,e.projectileCount);
        break;
      case "projectile-hit":
        if (e.critical && this.budget.particleBudget>0 && valid(e.position) && Number.isFinite(e.damage) && e.damage>0) {
          this.critical.push(e.targetPosition ?? e.position,e.element,false,e.damage);
          this.golden++;
        }
        if (this.budget.particleBudget>0) {
          let contact=this.strikes.get(e.enemyId);
          if (!contact) {
            if (this.strikes.size >= 160) this.strikes.delete(this.strikes.keys().next().value!);
            contact={stroke:e.element,batch:this.batch,critical:false};
            this.strikes.set(e.enemyId,contact);
          }
          contact.stroke=e.source==="direct" ? signature(e.spellId,e.element) ?? e.element : e.element;
          contact.batch=this.batch;
          contact.critical=!!e.critical;
          contact.heading=e.source==="direct" || e.source==="chain" ? incoming : undefined;
          contact.burst=e.source==="explosion" ? e.projectileId : undefined;
        }
        if (e.source === "direct") this.pulse("hit",e.position,e.element,1.24,undefined,this.paths.get(e.projectileId),e.spellId,1,e.enemyId);
        else if (e.source === "chain") this.pulse(e.from ? "chain" : "hit",e.position,e.element,.8,e.from);
        break;
      case "explosion":
        if (this.budget.particleBudget>0 && valid(e.position) && this.origins.size<32)
          this.origins.set(e.projectileId,e.position);
        this.pulse("explosion",e.position,e.element ?? this.paths.get(e.projectileId)?.element,
          e.radius,undefined,this.paths.get(e.projectileId));
        break;
    }
  }

  finishEvents(quality: number) {
    quality = this.decoration(quality);
    for (const e of this.fading) {
      const contact = this.strikes.get(e.enemyId);
      const stroke = contact?.stroke ?? "arcane";
      const last = contact?.batch === this.batch ? contact : undefined;
      const heading = last?.burst !== undefined
        ? direction(this.origins.get(last.burst),e.position) : last?.heading;
      const element = typeof stroke === "string" ? stroke : stroke.element;
      const art = typeof stroke === "string" ? undefined : stroke;
      this.strikes.delete(e.enemyId);
      const elite = prized(e);
      this.grains.dissolve(e.position.x,e.position.y,e.position.z,element,quality,elite,art?.shape,heading,last?.critical);
      this.conduit.collapse(e.position,element,elite,art?.pen,heading,last?.critical);
    }
    this.origins.clear();
    this.batch++;
    this.fading.length = 0;
  }

  beam(from: VfxVec3, to: VfxVec3, element: string): void {
    this.pulse("beam",to,element,.75,from);
  }

  accent(element: string, origin: VfxVec3, radius: number): void {
    this.pulse("trigger", origin, element, radius);
  }

  /**
   * 同一目标还没画出的直击只更新最后一次的亮脊，独立粒子和伤害事件已逐条消费。
   * 满载时先换走已有首帧的旧笔触，再让施法装饰让路。爆炸一直独立计数。
   */
  private reserve(kind:PulseKind, at:VfxVec3, target?: number): boolean {
    const blast = kind==="explosion";
    const limit = blast ? this.budget.maxExplosions : this.budget.maxImpacts;
    if (limit<=0) return false;
    const full = (blast ? this.explosions : this.impacts)>=limit;
    if (!full && target===undefined) return true;
    let slot=-1, best=4;
    for (let i=0;i<this.pulses.length;i++) {
      const existing=this.pulses[i];
      if ((existing.kind==="explosion")!==blast) continue;
      if (target!==undefined && existing.pending && existing.target===target) {
        const dx=existing.x-at.x, dy=existing.y-at.y, dz=existing.z-at.z;
        if (dx*dx+dy*dy+dz*dz < .64) {slot=i;break;}
      }
      if (!full) continue;
      const rank = !existing.pending || blast ? 0
        : existing.kind==="cast" || existing.kind==="trigger" ? 1 : 2;
      if(rank<best){slot=i;best=rank;}
    }
    if (slot<0) return !full;
    if (best===2 && (kind==="cast" || kind==="trigger")) return false;
    this.pool.push(this.pulses[slot]);
    this.pulses.splice(slot,1);
    if(blast)this.explosions--;
    return true;
  }

  private pulse(kind: PulseKind, p: VfxVec3, element: string | null | undefined, radius: number,
                from?: VfxVec3, flight?: SpellFlight, spellId?: string, amount = 1, target?: number): void {
    if (!valid(p) || (from && !valid(from)) || !Number.isFinite(radius) || radius <= 0) return;
    if (!this.reserve(kind,p,target)) return;
    const pulse = this.pool.pop() ?? new SpellPulse();
    // 只复制当前形状、介质和方向。飞行对象可在下一次 sync 被立即回收。
    const shape = flight?.shape ?? (spellId ? silhouette(spellId,element ?? "") : undefined);
    pulse.init(kind,p,element,radius,++this.index,from,flight?.heading,shape,flight?.medium,amount,spellId,target);
    this.pulses.push(pulse);
    if (kind==="explosion") this.explosions++;
  }

  update(now: number, quality: number, dt = Math.max(0, now - this.lastFrame), solid?: (x: number, z: number) => boolean): void {
    if (this.fading.length || this.origins.size) this.finishEvents(quality);
    else this.batch++; // 逐个投递事件的预览台也不能继承上一帧的暴击方向。
    this.lastFrame = now;
    const deco = this.decoration(quality);
    const actor = this.chords.frame?.at;
    this.ink.begin(actor);
    this.grains.advance(dt, deco, solid);
    this.tiers(deco);
    this.activeParticles = this.fragments = 0;
    this.visible.length = 0;
    for (const [id,path] of this.paths) {
      if (path.expired(now)) {
        this.paths.delete(id);
        this.free.push(path);
      } else if (path.active) this.visible.push(path);
    }
    // 一发是主角，齐射看方向。只收束装饰预算，保留每枚弹体、地面边界和全部出招信号。
    const pressure = Math.min(1,Math.max(0,
      (this.visible.length + this.fieldCount*1.75 + this.pulses.length*.58 - 5) / 16));
    this.density.measure(this.ink,this.visible);
    this.ink.cover = actor ? .77 : 0;
    for (const path of this.visible) {
      this.ink.gain = (this.ink.reduced ? .48 : 1)/(1+path.overlap);
      path.halo(this.ink,now,pressure);
    }
    this.ink.gain = 1;
    this.ink.cover = 0;
    for (const pulse of this.pulses) pulse.prepare(now);
    meterPulses(this.ink,this.pulses);
    if (this.budget.particleBudget > 0) {
      for (const pulse of this.pulses) pulse.afterlight(this.ink,now,pressure);
    }
    for (let i=0; i<this.fieldCount; i++) {
      const f = this.fields[i];
      let overlap = 0;
      // 战斗最多保留 24 个场。按圆心距离局部衰减，远处独立施法保持原亮度。
      for (let j=0; j<this.fieldCount; j++) {
        if (i === j) continue;
        const other = this.fields[j], reach = f.radius+other.radius;
        const dx = f.position.x-other.position.x, dz = f.position.z-other.position.z;
        overlap += Math.max(0,1-(dx*dx+dz*dz)/(reach*reach));
      }
      fieldSeal(this.ink,f,quality,1/Math.sqrt(1+overlap),pressure);
    }
    this.ink.cover = actor ? .76 : 0;
    for (const path of this.paths.values()) {
      if (path.tier === "minimal") continue;
      this.ink.gain = (this.ink.reduced ? .64 : .96)*(1-.22*pressure)/(1+.58*path.overlap);
      // 先让退场的长尾降到单股，再省下拥挤处的装饰。弹芯和触发壳不参与降档。
      const tight = pressure > .68 || this.ink.quads > this.ink.capacity*(path.active ? .4 : .26);
      this.activeParticles += path.trail(this.ink,now,tight ? Math.min(.4,deco) : deco,pressure);
    }
    for (let i=this.pulses.length-1; i>=0; i--) {
      const pulse = this.pulses[i];
      this.ink.gain = (this.ink.reduced ? .69 : 1)*(1-.34*pressure)/(1+.95*pulse.overlap);
      const trim = pressure > .63 || this.ink.quads > this.ink.capacity*.49;
      const count = pulse.draw(this.ink,now,trim ? Math.min(.4,deco) : deco,this.pulseBudget);
      if (count >= 0) this.fragments += count;
      else {
        if (pulse.kind === "explosion") this.explosions--;
        this.pool.push(pulse);
        this.pulses.splice(i,1);
      }
    }
    // 简化弹的方向光只使用空闲片数，优先保证所有弹芯、杖尖和盛放。
    if (deco>.45 && this.budget.particleBudget>0 && this.ink.stage && pressure < .8) {
      const limit=Math.min(this.ink.quads+244,Math.floor(this.ink.capacity*.55));
      for (const path of this.visible) {
        if (this.ink.quads+2>limit) break;
        this.ink.gain=1/(1+.72*path.overlap);
        path.glimmer(this.ink,now);
      }
    }
    this.ink.cover = actor ? .38 : 0;
    for (const path of this.visible) {
      // 只衰减内刻、星芒和副翼。每发有且只有一片保留实色的主形。
      const attenuation = .235+.30*Math.max(0,Math.min(1,(path.overlap-4)/5));
      this.ink.gain = Math.max(.215,(1-.15*pressure)/(1+attenuation*path.overlap));
      path.core(this.ink,now,this.chords.frame,pressure);
    }
    this.ink.gain = 1;
    this.ink.cover = 0;
    if (this.budget.particleBudget > 0) this.conduit.draw(this.ink,now,dt,quality);
    const cursor=this.ink.quads;
    this.ink.gain=1;
    this.ink.onWand=false;
    const free=Math.max(0,this.ink.capacity-1-cursor);
    const limit=this.budget.particleBudget>0 ? Math.min(Math.floor(360*deco), free) : 0;
    this.ink.gain = (this.ink.reduced ? .62 : .87)*(1-.42*pressure);
    this.chords.draw(this.ink,now,dt,deco,Math.floor(limit*(1-.56*pressure)));
    this.highlights=this.ink.quads-cursor;
    const before=this.ink.quads;
    const critLimit=this.budget.particleBudget>0 ? Math.max(0,Math.min(this.ink.capacity-1-before,Math.floor(160*quality))) : 0;
    this.ink.gain=1;
    this.ink.onWand=false;
    this.critical.draw(this.ink,now,dt,quality,critLimit);
    this.criticalQuads=this.ink.quads-before;
    this.ink.gain=1;
    this.ink.onWand=false;
    const available = Math.max(0, Math.min(this.budget.particleBudget, this.ink.capacity - 1 - this.ink.quads));
    this.ink.cover = actor ? .8 : 0;
    // 拥挤时先缩短弹道尾饰。短命碎片优先着色，场上飞弹的实色层不参与这里的衰减。
    this.ink.gain = (this.ink.reduced ? .64 : 1)*(1-.13*pressure);
    this.drawnGrains = this.grains.draw(this.ink, available);
    this.ink.flush();
  }

  stats(s: VfxStats): void {
    for(const flight of this.paths.values()) {
      if (!flight.active) continue;
      s.bundles++;
      if (flight.tier === "full") s.fullBundles++;
      else if (flight.tier === "lite") s.liteBundles++;
      else s.minimalBundles++;
      if (flight.tier !== "minimal") s.trails++;
      s.elements[flight.element] = (s.elements[flight.element] ?? 0)+1;
      s.spells[flight.spellId] = (s.spells[flight.spellId] ?? 0)+1;
      s.particles += COST[flight.tier];
    }
    s.bundleReuses += this.reuses;
    s.degradations += this.degradations;
    s.pressure = s.particleBudget > 0 ? Math.round(100*s.particles/s.particleBudget)/100 : 0;
    s.explosions += this.explosions;
    s.impacts += this.impacts;
    s.impactParticles += this.fragments;
    s.critical={incoming:this.scarlet,outgoing:this.golden,quads:this.criticalQuads};
    s.resonance = {tier:this.ink.stage,bursts:this.burstCount,finales:this.finales,quads:this.highlights};
    s.kinetics = { active: this.grains.active, drawn: this.drawnGrains,
      emitted: this.grains.emitted, bounces: this.grains.bounces };
    s.weave = { quads: this.ink.quads, fields: this.fieldCount, capacity: this.ink.capacity, dropped: this.ink.dropped };
  }

  reset(): void {
    this.grains.reset();
    this.conduit.reset();
    this.chords.reset();
    this.critical.reset();
    this.golden=this.scarlet=this.criticalQuads=0;
    this.ink.stage=0;
    this.burstCount=this.finales=this.highlights=0;
    this.strikes.clear();
    this.origins.clear();
    this.batch=0;
    this.fading.length = 0;
    this.drawnGrains = this.lastFrame = 0;
    this.paths.clear();
    this.free.length = this.visible.length = this.pulses.length = this.pool.length = this.fields.length = 0;
    this.fieldCount = this.tick = this.index = this.reuses = this.degradations = 0;
    this.explosions = this.activeParticles = this.fragments = 0;
    this.ink.begin();
    this.ink.flush();
  }

  dispose(): void {
    this.reset();
    this.ink.dispose();
  }
}
