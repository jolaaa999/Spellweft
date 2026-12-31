import { Matrix, Vector3, Viewport, type Camera } from "../../render/runtime";
import type { CombatEvent, CombatState } from "@spellweft/combat-core";
import { playerAnchor } from "../cameraRig";
import { isKeeper } from "../keeper";

type Point = { x: number; z: number };
type Hit = {
  damage: number; critical: boolean; heavy: boolean; angle?: number;
  x: number; y: number; life: number; radius: number;
};
type Fragment = { id: number; age: number; position: Point; elite: boolean; rank: number };
type Burst = { id?: number; rank?: number; count: number; elite: boolean; life: number; x: number; y: number; visible: boolean };
export interface ImpactReadout { hit?: Hit; burst?: Burst; echoes?: Burst[] }

const MAX_MARKS = 4;
const CLUSTER_SECONDS = .23;

const HIT_LIFE = .66;
const BURST_LIFE = .34;
const PACK_GAP = .37;

/** 敌弹命中后会从数组移除。仅缓存上一帧的二维坐标，跨区、重开时清空。 */
export class ImpactFeedback {
  private readonly foes = new Map<number, Point>();
  private readonly shots = new Map<number, Point>();
  private readonly active = new Set<number>();
  private consumed = new WeakSet<CombatEvent>();
  private hit?: { age: number; damage: number; critical: boolean; heavy: boolean; direction?: Point };
  private readonly marks: Fragment[] = [];
  private readonly still = typeof window === "undefined" ? undefined : window.matchMedia?.("(prefers-reduced-motion: reduce)");
  private lastDefeat = -Infinity;
  private clusterStart = -Infinity;
  private clusterSize = 0;
  private count = 0;
  private readonly matrix = new Matrix();
  private readonly viewport = new Viewport(0,0,1,1);
  private readonly player = new Vector3();
  private readonly offset = new Vector3();
  private readonly hero = new Vector3();
  private readonly scratch = new Vector3();

  reset(): void {
    this.foes.clear();
    this.shots.clear();
    this.hit = undefined;
    this.marks.length = this.count = this.clusterSize = 0;
    this.lastDefeat = this.clusterStart = -Infinity;
    this.consumed = new WeakSet();
  }

  private bearing(s: CombatState, e: Extract<CombatEvent, {type:"player-hit"}>): Point | undefined {
    if (e.sourceId <= 0) return;
    const projectile = e.sourceKind === "projectile";
    const origin = projectile ? this.shots.get(e.sourceId) ??
      s.projectiles.find(p => p.id === e.sourceId && p.owner === "enemy")?.position :
      s.enemies.find(enemy => enemy.id === e.sourceId)?.position ?? this.foes.get(e.sourceId);
    if (!origin) return;
    const x = origin.x - s.player.position.x, z = origin.z - s.player.position.z;
    const d = Math.hypot(x,z);
    if (Number.isFinite(d) && d > .05) return { x: x/d, z: z/d };
  }

  consume(events: readonly CombatEvent[], s: CombatState): void {
    const p = s.player.position;
    this.player.set(p.x, p.y + 1.05, p.z);
    for (const e of events) {
      if ((e.type !== "player-hit" && e.type !== "enemy-died") || this.consumed.has(e)) continue;
      this.consumed.add(e);
      if (e.type === "player-hit") {
        if (!(e.damage > 0) || !Number.isFinite(e.damage)) continue;
        this.hit = { age:0, damage:e.damage, critical:!!e.critical,
          heavy:!!e.critical || e.damage >= s.player.maxHp * .1, direction:this.bearing(s,e) };
      } else {
        this.defeat(e,s.time);
      }
    }
    this.remember(this.foes, s.enemies, false);
    this.remember(this.shots, s.projectiles, true);
  }

  private defeat(e: Extract<CombatEvent, {type:"enemy-died"}>, time: number) {
    if (!Number.isFinite(e.position.x + e.position.z + time)) return;
    this.count = time >= this.lastDefeat && time - this.lastDefeat < PACK_GAP ? this.count + 1 : 1;
    if (this.count === 1) this.marks.length = 0;
    this.lastDefeat = time;
    // 同一小段时间内的连续击破加重星芒。长连斩不会持续处于最亮一档。
    if (time < this.clusterStart || time - this.clusterStart >= CLUSTER_SECONDS) {
      this.clusterSize = 0;
      this.clusterStart = time;
    }
    const rank = Math.min(3, ++this.clusterSize);
    const elite = e.definitionId === "enemy.guardian" || isKeeper(e.definitionId) || e.definitionId.endsWith(".elite");
    const { x, z } = e.position;
    const mark = { id:e.enemyId, position:{x,z}, age:0, elite, rank };
    // 一个小落点只留一枚。近同时击破保护首枚的时间相位，让内芯收缩后碎片再散开。
    const index = this.marks.findIndex(m => (m.position.x-x)**2 + (m.position.z-z)**2 < .63**2);
    if (index >= 0) {
      const previous = this.marks[index];
      if (previous.age < .11 && (previous.elite || !elite)) {
        previous.rank = Math.max(previous.rank, rank);
        return;
      }
      this.marks.splice(index,1);
    }
    const lead = this.marks[0];
    const keep = !elite && lead?.elite && lead.age < .12;
    this.marks.splice(keep ? 1 : 0,0,mark);
    if (this.marks.length > MAX_MARKS) this.marks.pop();
  }

  private remember(map: Map<number, Point>, rows: readonly {
    id: number; alive: boolean; owner?: string; position:Point;
  }[], bullets: boolean) {
    // 复用坐标对象，高密度战斗也只在新个体出现时分配。
    let used = 0;
    for (const row of rows) {
      if (!row.alive || (bullets && row.owner !== "enemy")) continue;
      const old = map.get(row.id);
      if (old) { old.x = row.position.x; old.z = row.position.z; }
      else map.set(row.id,{x:row.position.x,z:row.position.z});
      used++;
    }
    if (map.size > used) {
      this.active.clear();
      for (const row of rows) if (row.alive && (!bullets || row.owner === "enemy")) this.active.add(row.id);
      for (const key of map.keys()) if (!this.active.has(key)) map.delete(key);
      this.active.clear();
    }
  }

  private project(v: Vector3, dst: Vector3): boolean {
    Vector3.ProjectToRef(v,Matrix.IdentityReadOnly,this.matrix,this.viewport,dst);
    return dst.z >= 0 && dst.z <= 1 && Number.isFinite(dst.x + dst.y);
  }

  frame(camera: Camera, dt: number, width: number, height: number): ImpactReadout | undefined {
    const step = Number.isFinite(dt) && dt > 0 ? dt : 0;
    if (this.hit && (this.hit.age += step) >= HIT_LIFE) this.hit = undefined;
    for (let i=this.marks.length-1; i>=0; i--) {
      if ((this.marks[i].age += step) >= BURST_LIFE) this.marks.splice(i,1);
    }
    const h = this.hit;
    if ((!h && !this.marks.length) || width < 160 || height < 160 || !Number.isFinite(width+height)) return;
    camera.getViewMatrix().multiplyToRef(camera.getProjectionMatrix(),this.matrix);
    camera.viewport.toGlobalToRef(width,height,this.viewport);
    const anchor = playerAnchor(camera) ?? this.player;
    const projected = this.project(anchor,this.hero);
    const out: ImpactReadout = {};
    const radius = Math.max(34,Math.min(67,height*.074));
    if (h && projected) {
      let angle: number | undefined;
      if (h.direction) {
        this.offset.set(anchor.x+h.direction.x,anchor.y,anchor.z+h.direction.z);
        if (this.project(this.offset,this.scratch)) {
          const x=this.scratch.x-this.hero.x, y=this.scratch.y-this.hero.y;
          if (Math.hypot(x,y) > .1) angle=Math.atan2(y,x)*180/Math.PI;
        }
      }
      out.hit={x:this.hero.x,y:this.hero.y,damage:h.damage,critical:h.critical,heavy:h.heavy,
        angle,radius,life:1-h.age/HIT_LIFE};
    }
    const limit = h || this.still?.matches ? 1 : width < 720 || height < 490 ? 2 : MAX_MARKS;
    for (const b of this.marks) {
      if (out.burst && 1 + (out.echoes?.length ?? 0) >= limit) break;
      this.offset.set(b.position.x,.64,b.position.z);
      const front=this.project(this.offset,this.scratch);
      const {x,y}=this.scratch;
      const gap = radius + (h ? 60 : b.elite ? 42 : 29);
      const visible=front && x>=26 && x<=width-26 && y>height*.2 && y<height*.81 &&
        (!projected || Math.hypot(x-this.hero.x,y-this.hero.y) > gap);
      const item = { id:b.id, count:this.count, rank:b.rank, elite:b.elite, visible,
        x:front ? x : 0, y:front ? y : 0, life:1-b.age/BURST_LIFE };
      if (!out.burst) { out.burst=item; continue; }
      const overlaps = (other:Burst) => other.visible &&
        Math.hypot(x-other.x,y-other.y) < (other.elite || b.elite ? 52 : 37);
      if (!visible || overlaps(out.burst) || out.echoes?.some(overlaps)) continue;
      (out.echoes ??= []).push(item);
    }
    return out.hit || out.burst ? out : undefined;
  }
}
