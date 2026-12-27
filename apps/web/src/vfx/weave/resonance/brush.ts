import type { LinkCue, LinkFrame } from "../../../game/draft/resonance/types";
import type { Shape, InkBatch } from "../InkBatch";
import type { inkFor } from "../SpellFlight";

export type Pen = ReturnType<typeof inkFor>;
export interface Pulse {
  kind: LinkCue["kind"];
  at: LinkCue["at"];
  main: Pen;
  alt: Pen;
  tier: LinkCue["tier"];
  radius: number;
  yaw: number;
  seed: number;
  /** 从触发开始的归一化年龄。 */
  t: number;
}

export const clamp = (n: number) => Math.max(0, Math.min(1, n));
export function smooth(n: number): number {
  const t = clamp(n);
  return t*t*(3 - 2*t);
}
export function spread(n: number): number {
  return 1 - (1-clamp(n))**3;
}

/** 一次绘制只借用现有批次的一小段。所有几何以本次事件为局部原点。 */
export class Brush {
  private ink!: InkBatch;
  private end = 0;
  private x = 0;
  private y = 0;
  private z = 0;
  private actorX = 0;
  private actorY = 0;
  private gain = 1;
  budget = 0;
  rich = false;
  vivid = false;

  begin(ink: InkBatch, origin: LinkCue["at"], actor: LinkFrame | null,
        budget: number, rich: boolean, gain: number): void {
    this.ink = ink;
    this.budget = budget;
    this.end = Math.min(ink.capacity, ink.quads + budget);
    this.rich = rich;
    this.vivid = ink.vivid && rich;
    this.x = origin.x;
    this.y = origin.y;
    this.z = origin.z;
    this.actorX = actor ? actor.at.x - this.x : Infinity;
    this.actorY = actor ? this.project(actor.at.y + .9 - this.y, actor.at.z - this.z) : 0;
    this.gain = gain;
  }

  project(dy: number, dz: number): number {
    return dy*this.ink.upY + dz*this.ink.upZ;
  }

  /** 按当前俯角让开角色，从背后的高笔触到前方的低笔触都用同一块投影。 */
  private visibility(x: number, y: number, z: number): number {
    const dx = x - this.actorX;
    if (Math.abs(dx) >= 1.12) return this.gain;
    const dy = .8*(this.project(y,z) - this.actorY);
    return this.gain*(.09 + .91*smooth((dx*dx + dy*dy - .33)/.89));
  }

  stamp(shape: Shape, x: number, y: number, z: number, rx: number, ry: number,
        angle: number, color: number, alpha: number, phase = 0, ground = false): void {
    if (this.ink.quads >= this.end || alpha < .008 || rx <= 0 || ry <= 0) return;
    this.ink.stamp(shape, this.x+x, this.y+y, this.z+z, rx, ry,
      angle, color, alpha*this.visibility(x,y,z), ground, phase);
  }

  line(x: number, y: number, z: number, u: number, v: number, w: number,
       from: number, to: number, color: number, alpha: number,
       endColor = color, endAlpha = alpha, join = -1): number {
    const i = this.ink.quads;
    if (i >= this.end || Math.max(alpha,endAlpha) < .008) return -1;
    const a = this.visibility(x,y,z), b = this.visibility(u,v,w);
    const mid = this.visibility((x+u)*.5,(y+v)*.5,(z+w)*.5);
    this.ink.line(this.x+x,this.y+y,this.z+z, this.x+u,this.y+v,this.z+w,
      from,to,color,alpha*Math.min(a,mid),endColor,endAlpha*Math.min(b,mid),join);
    return this.ink.quads > i ? i : -1;
  }
}
