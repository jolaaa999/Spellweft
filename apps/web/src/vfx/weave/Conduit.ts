import type { VfxProjectileState, VfxVec3 } from "../types";
import { InkBatch, Shape } from "./InkBatch";
import { MAX_DEFEAT_SITES } from "../limits";
import { inkFor, signature, TAU, type Signature } from "./SpellInk";

type Pin = readonly [number, number, number];
export interface Gesture {
  readonly tip: Pin | undefined;
  readonly elements: string;
  readonly flare: number;
  readonly attackSignals: readonly {position: Pin; power: number}[];
}

interface Afterglow {
  x: number; y: number; z: number;
  age: number; size: number; pen: ReturnType<typeof inkFor>;
  heading?: number; critical?: boolean;
}

/** 所有坐标来自当前关节或已经存在的弹丸。没有模拟伤害或预测落点。 */
export class Conduit {
  private pose?: Gesture;
  private lead?: VfxVec3;
  private leadArt?: Signature;
  private readonly anchor: VfxVec3 = { x:0, y:0, z:0 };
  private readonly sparks: Afterglow[] = Array.from({length: MAX_DEFEAT_SITES}, () => ({
    x: 0, y: 0, z: 0, age: 1, size: 0, pen: inkFor("arcane"),
  }));
  private cursor = 0;

  reset() {
    this.pose = undefined;
    this.lead = undefined;
    this.leadArt = undefined;
    this.cursor = 0;
    for (const mark of this.sparks) mark.age = 1;
  }

  sync(pose: Gesture | undefined, shots: readonly VfxProjectileState[]) {
    this.pose = pose;
    this.lead = undefined;
    this.leadArt = undefined;
    const tip = pose?.tip;
    if (!tip || !pose || pose.flare < .23) return;
    let range = 3.5;
    for (const p of shots) {
      // 与角色的杖向一致。遗物、共鸣和被动追击也可能很近，但都不从杖尖牵线。
      if (!p.alive || p.owner !== "player" || p.element !== pose.elements || p.age > .14 ||
        !p.spellId.startsWith("spell.") || p.weave?.motion === "mine") continue;
      const d = Math.hypot(p.position.x-tip[0],p.position.y-tip[1],p.position.z-tip[2]);
      if (d < range) {
        this.anchor.x = p.position.x;
        this.anchor.y = p.position.y;
        this.anchor.z = p.position.z;
        this.lead = this.anchor;
        this.leadArt = signature(p.spellId,p.element);
        range = d;
      }
    }
  }

  collapse(p: VfxVec3, element: string, elite: boolean, pen = inkFor(element), heading?:number, critical=false) {
    const shade = this.sparks[this.cursor];
    this.cursor = (this.cursor + 1) % this.sparks.length;
    shade.x = p.x; shade.z = p.z; shade.y = p.y;
    shade.size = elite ? 1.55 : critical ? 1.14 : .91;
    shade.heading = Number.isFinite(heading) ? heading : undefined;
    shade.critical = critical;
    shade.age = 0;
    shade.pen = pen;
  }

  draw(ink: InkBatch, time: number, dt: number, quality: number) {
    const high = quality >= .65;
    const detail = high && !ink.reduced;
    const limit = ink.capacity-1;
    const pose = this.pose, tip = pose?.tip;
    if (pose && tip && ink.quads + 36 < limit) {
      const [x,y,z] = tip;
      const pen = this.leadArt?.pen ?? inkFor(pose.elements);
      const f = pose.flare;
      ink.gain = ink.reduced ? .63 : 1;
      const size = .12 + f*.33 + .027*Math.sin(time*4);
      // 杖尖与角色共用同一深度偏移，亮芯能从镶嵌的宝石中透出。
      ink.onWand = true;
      ink.stamp(Shape.Glow, x,y,z, size*1.9,size*1.9,0,pen.ink,.29+f*.45);
      ink.stamp(Shape.Flare, x,y,z, size*.94,size*.91,time*.54,pen.glint,.63+f*.3,false,time*.38);
      if (f > .02) {
        const turn = time*4.3;
        const radius = .58-.37*f;
        ink.stamp(Shape.Circle,x,y,z,radius,radius,turn,pen.light,.67*f);
        if (detail) ink.stamp(Shape.Seal,x,y,z,radius*.86,radius*.86,-turn*.66,pen.glint,.53*f);
        for (let j=0; j<(detail ? 7 : 3); j++) {
          const a = turn + j*2.39996;
          const d = (time*2.86+j*.273)%1;
          const r = .11+(1-d)*.59;
          const sparkle = f*Math.sin(d*Math.PI);
          const u = x+Math.cos(a)*r, v = y+Math.sin(a)*r*.82, w = z+Math.sin(a+.6)*r*.71;
          ink.stamp(pen.speck,u,v,w,.023+sparkle*.045,.032+sparkle*.077,a,pen.glint,sparkle);
        }
        if (this.lead) this.silk(ink,x,y,z,this.lead,turn,f,pen,detail);
      }
      ink.onWand = false;
      ink.gain = 1;
    }
    if (pose) {
      let count = high ? 7 : 3;
      for (const {position: [x,y,z], power} of pose.attackSignals) {
        if (ink.quads+2 >= limit || count-- <= 0) break;
        const a = .08 + power*.245;
        ink.stamp(Shape.Glow,x,y,z,a*1.45,a*1.45,0,0xff4325,power*.68);
        ink.stamp(Shape.Star,x,y,z,a,a*.77,time*1.7,0xffdd87,.82*power);
      }
    }
    const lifetime = ink.reduced ? .34 : ink.vivid ? .59 : .48;
    for (const mark of this.sparks) {
      if (mark.age >= 1) continue;
      mark.age = Math.min(1,mark.age+dt/lifetime);
      if (ink.quads+6 >= limit) continue;
      const t = mark.age, pen = mark.pen;
      const r = mark.size*(.21+1.14*(1-(1-t)**3));
      const v = 1-t, z = mark.z, x = mark.x, y = mark.y;
      const bright = ink.vivid ? .89 : ink.reduced ? .39 : .75;
      const aim = mark.heading;
      const angle = aim === undefined ? x*2.26+z*.71 : Math.atan2(Math.sin(aim)*ink.upZ,Math.cos(aim));
      const center = y+.57;
      // 一簇最多六个面。先在击杀位置迸出短芒，再向穿出侧甩出细碎亮屑。
      ink.stamp(Shape.Bloom,x,center,z,r*.55,r*.44,angle,pen.light,bright*v*v,false,t);
      if (ink.reduced) continue;
      if (t<.59) {
        const phase=t/.59, long=mark.size*(mark.critical ? 2.55 : 2.15);
        ink.stamp(Shape.BreakFan,x,center,z,long,long*.83,angle,pen.glint,
          (1-phase*phase)*bright,false,phase);
      }
      if (!detail) continue;
      const sweep = 1-v*v*v;
      const count = ink.vivid || mark.critical ? 4 : 3;
      for (let i=0; i<count; i++) {
        const bend = (i===0 ? -.36 : i===1 ? .41 : i===2 ? 2.65 : -2.35);
        const a = angle+(aim===undefined ? TAU*i/count : bend)+.14*Math.sin(x+i*5+z);
        const travel = mark.size*(i<2 ? 1.25 : .81)*sweep;
        const lift = t*(1.55+.25*i-1.8*t);
        const width = (.035+.056*v)*(i<2 ? 1 : .72);
        const along = Math.cos(a), across = Math.sin(a);
        const u = x+along*travel, h=center+lift+across*travel*ink.upY, w=z+across*travel*ink.upZ;
        if (t < .39) {
          const span = travel*(.71-t);
          ink.line(u,h,w,u-along*span,h-across*span*ink.upY,w-across*span*ink.upZ,
            width,.002,pen.glint,.93*v,pen.ink,.28*v);
        } else {
          ink.stamp(pen.speck,u,h,w,width*1.66,width*.69,a+t*1.7,
            i%2 ? pen.light : pen.ink,.84*v);
        }
      }
    }
  }

  private silk(ink: InkBatch, x:number,y:number,z:number, head: VfxVec3, turn: number, f: number,
    pen: ReturnType<typeof inkFor>, high: boolean) {
    const dx=head.x-x, dy=head.y-y, dz=head.z-z;
    const span=Math.hypot(dx,dz);
    if (span<.13 || span>3.52) return;
    const sideX=dz/span, sideZ=-dx/span;
    for (let j=0; j<(high ? 2 : 1); j++) {
      let px=x, py=y, pz=z;
      let join=-1;
      const n=high ? 8 : 4;
      for (let i=1; i<=n; i++) {
        const t=i/n, k=Math.sin(t*Math.PI), phase=turn+j*Math.PI+t*5.3;
        const drift=.155*k*Math.cos(phase);
        const u=x+dx*t+sideX*drift, v=y+dy*t+k*(.18+.13*Math.sin(phase)), w=z+dz*t+sideZ*drift;
        const idx=ink.quads;
        ink.line(px,py,pz,u,v,w,.018,.018+k*.012,pen.light,.61*f,pen.glint,.68*f,join);
        if (ink.quads>idx) join=idx;
        px=u; py=v; pz=w;
      }
    }
  }
}
