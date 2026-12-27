import { Matrix, Vector3, Viewport, type Camera } from "@babylonjs/core";
import type { CombatEvent, CombatState } from "@spellweft/combat-core";
import { playerAnchor } from "../cameraRig";
import { isKeeper } from "../keeper";

type Point = { x: number; z: number };
type Hit = {
  damage: number; critical: boolean; heavy: boolean; angle?: number;
  x: number; y: number; life: number; radius: number;
};
type Burst = { count: number; elite: boolean; life: number; x: number; y: number; visible: boolean };
export interface ImpactReadout { hit?: Hit; burst?: Burst }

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
  private burst?: { age: number; position: Point; count: number; elite: boolean; time: number; prized: number };
  private readonly matrix = new Matrix();
  private readonly viewport = new Viewport(0,0,1,1);
  private readonly player = new Vector3();
  private readonly offset = new Vector3();
  private readonly hero = new Vector3();
  private readonly scratch = new Vector3();

  reset(): void {
    this.foes.clear();
    this.shots.clear();
    this.hit = this.burst = undefined;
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
        const previous = this.burst;
        const chain = previous && s.time >= previous.time && s.time - previous.time < PACK_GAP;
        const elite = e.definitionId === "enemy.guardian" || isKeeper(e.definitionId) || e.definitionId.endsWith(".elite");
        // 一帧只保留一个局部击破印，优先保留稀有目标的落点。
        const keep = previous?.elite && s.time - previous.prized < .12 && !elite;
        this.burst = {
          age:0, time:s.time, count:chain ? previous.count + 1 : 1, elite:!!keep || elite,
          prized:keep ? previous.prized : s.time,
          position:keep ? previous.position : { x:e.position.x, z:e.position.z },
        };
      }
    }
    this.remember(this.foes, s.enemies, false);
    this.remember(this.shots, s.projectiles, true);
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
    if (this.burst && (this.burst.age += step) >= PACK_GAP) this.burst = undefined;
    const h=this.hit, b=this.burst;
    if ((!h && (!b || b.age >= BURST_LIFE)) || width < 160 || height < 160 || !Number.isFinite(width+height)) return;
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
    if (b && b.age < BURST_LIFE) {
      this.offset.set(b.position.x,.64,b.position.z);
      const front=this.project(this.offset,this.scratch);
      const {x,y}=this.scratch;
      const visible=front && x>=26 && x<=width-26 && y>height*.2 && y<height*.81 &&
        (!projected || Math.hypot(x-this.hero.x,y-this.hero.y) > radius + 26);
      out.burst={x:front?x:0,y:front?y:0,count:b.count,life:1-b.age/BURST_LIFE,elite:b.elite,visible};
    }
    return out.hit || out.burst ? out : undefined;
  }
}
