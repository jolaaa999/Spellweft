import type { Scene } from "@babylonjs/core";
import type { CombatEvent, CombatState } from "@spellweft/combat-core";
import { InkBatch, Shape } from "../../../vfx/weave/InkBatch";
import { Footwork, fleck, type TrailContact } from "./footwork";
import { cue, duration, type Cue, type TrailSignal } from "./cues";

export type { TrailContact, TrailSignal };

type Point = {x:number; z:number};
interface Absorption extends Point { born:number; amount:number; side:number }

function absorb(b:InkBatch, a:Absorption, player:Point, t:number, rich:boolean):void {
  // 末段从经验球的位置收进袍侧。亮点留在袖缘，避免重复画一颗完整的经验球。
  const dx = a.x-player.x, dz = a.z-player.z;
  const side = a.side;
  const f = 1-t, s = f*f;
  const u = player.x+.382*side, v = player.z-.18;
  const x = u+s*(dx-.382*side)+.149*side*Math.sin(t*Math.PI);
  const z = v+s*(dz+.18);
  const h = .63+.24*t+.123*Math.sin(Math.PI*t);
  const r = .142+.031*Math.min(2,Math.log1p(a.amount));
  if (rich) {
    b.line(x+dx*.226,h-.079,z+dz*.226,x,h,z,.006,.054,0x50ccab,.08*f,0xb5ffe4,.43*f);
    b.stamp(Shape.Glow,x,h,z,r*2.57,r*2.57,0,0x2fdc9e,.33*f);
  }
  b.stamp(Shape.Star,x,h,z,r,r*1.33,t*.682,0xa0ffcd,.77*(1-t*t));
}

/**
 * 行进、吸收和交互共用一张动态网格。最坏七个交互 (7×16)、六次落点 (6×9)、
 * 十四段双流 (14×2) 与四次吸收 (4×3) 不超过 206 个四边形。敌方红圈优先绘制在上层。
 */
export class TrailFeedback {
  private readonly brush:InkBatch;
  private readonly feet = new Footwork();
  private readonly cues:Cue[] = [];
  private readonly motes:Absorption[] = [];
  private readonly reduced = typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  private now = 0;
  private disposed = false;

  constructor(scene:Scene) {
    this.brush = new InkBatch(scene,224,"scenery.trail");
    this.reset();
  }

  /** 在 update 之后读取，与该帧落点共用一次判定。 */
  get contact():TrailContact|undefined { return this.feet.contact; }

  consume(events:readonly CombatEvent[],player:{x:number;y:number;z:number}):void {
    if (this.disposed) return;
    for (const e of events) {
      if (e.type === "player-dash") this.feet.dash(e.position);
      if (e.type !== "xp-picked" || !(e.amount > 0)) continue;
      const last = this.motes.at(-1);
      if (last && (last.born < 0 || this.now-last.born < .081)) {
        last.amount += e.amount;
        continue;
      }
      if (this.motes.length >= 4) this.motes.shift();
      const dx = e.position.x-player.x, dz = e.position.z-player.z;
      const scale = Math.min(1,1.34/(Math.hypot(dx,dz) || 1));
      const side = dx < 0 ? -1 : 1;
      this.motes.push({x:player.x+dx*scale,z:player.z+dz*scale,side,born:-1,amount:e.amount});
    }
  }

  signal(kind:TrailSignal, at:Point):void {
    if (this.disposed) return;
    if (kind === "arrive") {
      // 门与抵达可能同一固定步发生。旧区画面从未显示的半扇门光在新出口收束。
      const through = this.cues.some(c => c.kind === "gate" && c.born < 0);
      this.reset();
      if (through) this.cues.push({kind:"gate",x:at.x,z:at.z,born:-1});
    }
    if (this.cues.some(c => c.kind === kind && (c.born < 0 || this.now-c.born < .107)
      && Math.hypot(c.x-at.x,c.z-at.z) < .34)) return;
    if (this.cues.length >= 7) this.cues.shift();
    this.cues.push({kind,x:at.x,z:at.z,born:-1});
  }

  update(s:CombatState,dt:number,quality:number,biome:string):void {
    this.feet.contact = undefined;
    if (this.disposed || !Number.isFinite(dt) || dt <= 0 || s.run.phase === "paused" || s.run.phase === "levelup") return;
    this.now += dt;
    const b = this.brush, p = s.player.position;
    const rich = !this.reduced && quality > .4;
    if (s.player.alive && s.run.phase === "playing") this.feet.sample(s,this.now,dt,biome);
    if (!b.quads && !this.feet.visible && !this.cues.length && !this.motes.length) return;
    b.begin();
    this.feet.draw(b,this.now,rich,this.reduced);
    for (let i = this.motes.length-1; i >= 0; i--) {
      const a = this.motes[i];
      if (a.born < 0) a.born = this.now;
      const t = (this.now-a.born)/.219;
      if (t >= 1 || Math.hypot(p.x-a.x,p.z-a.z) > 3.1) this.motes.splice(i,1);
      else absorb(b,a,p,t,rich);
    }
    for (let i = this.cues.length-1; i >= 0; i--) {
      const mark = this.cues[i];
      if (mark.born < 0) mark.born = this.now;
      const t = (this.now-mark.born)/duration[mark.kind];
      if (t >= 1 || Math.hypot(p.x-mark.x,p.z-mark.z) > 32) this.cues.splice(i,1);
      else cue(b,mark,t,fleck(biome),rich,p);
    }
    b.flush();
  }

  reset():void {
    if (this.disposed) return;
    this.feet.reset();
    this.motes.length = this.cues.length = 0;
    this.now = 0;
    this.brush.begin();
    this.brush.flush();
  }

  dispose():void {
    if (this.disposed) return;
    this.reset();
    this.disposed = true;
    this.brush.dispose();
  }
}
