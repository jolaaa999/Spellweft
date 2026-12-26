import type { CombatState } from "@spellweft/combat-core";
import { Shape, type InkBatch } from "../../../vfx/weave/InkBatch";

type Ground = { dust:number; chip:number; shape:Shape; arc:number };
const ground:Record<string, Ground> = {
  forest:{dust:0xc48e55,chip:0x99cf5b,shape:Shape.Petal,arc:1.12},
  mine:  {dust:0xc68a62,chip:0xf7ae67,shape:Shape.Crystal,arc:.63},
  fungal:{dust:0x927cbd,chip:0x7df5da,shape:Shape.Pearl,arc:1.34},
  ice:   {dust:0x88d9fd,chip:0xccefff,shape:Shape.Snow,arc:.91},
  ruins: {dust:0xb68d74,chip:0xe4cb92,shape:Shape.Crystal,arc:.53},
  abyss: {dust:0x8467bb,chip:0xd6a2fd,shape:Shape.Petal,arc:1.21},
  frontier:{dust:0xcd9461,chip:0xffb659,shape:Shape.Petal,arc:.9},
};
function surface(biome:string):Ground {
  return Object.hasOwn(ground,biome) ? ground[biome] : ground.frontier;
}
export const fleck = (biome:string) => surface(biome).chip;

export type TrailContact = "step" | "turn" | "stop" | "launch" | "land";
interface Kick {
  kind:TrailContact;
  x:number; z:number;
  dx:number; dz:number;
  at:number; force:number; variant:number;
  dirt:Ground;
}
interface Wake {
  x:number; z:number; u:number; v:number;
  dx:number; dz:number;
  at:number; colour:number;
}
type Point = {x:number; z:number};
const TAU = 2*Math.PI;

/**
 * 每次鞋底触地只记一次位置、压力和滑动方向。细粒用同一抛物线的不同初速，
 * 低档保留接地点，关掉空中翻叶。地面不使用完整圆环，避免看成待躲的落点。
 */
function scatter(b:InkBatch, kick:Kick, t:number, rich:boolean):void {
  const {x,z,dx,dz,force:f,variant,dirt,kind} = kick;
  const soft = kind === "step";
  const brake = kind === "turn" || kind === "stop";
  const alpha = (1-t)*(1-t);
  const slide = t*(2-t)*f;
  const reach = .08+slide*(brake ? .48 : .23);
  const px = x+reach*dx, pz = z+reach*dz;
  b.stamp(Shape.Mist,px,.106,pz,(.31+.43*slide)*f,(.18+.29*t)*f,
    Math.atan2(dz,dx),dirt.dust,alpha*(soft ? .55 : .78),true);
  if (brake || kind === "land") {
    for (const side of [-1,1]) {
      const a = side*(kind === "land" ? .23 : .096);
      b.line(x-dz*a,.109,z+dx*a,px+dx*.33-dz*a*1.41,.103,pz+dz*.33+dx*a*1.41,
        .047,.006,dirt.dust,alpha*.48,dirt.chip,.09*alpha);
    }
  }
  if (!rich) return;
  const count = soft ? 2 : brake ? 4 : 6;
  const hop = 4*t*(1-t);
  for (let i = 0; i < count; i++) {
    const a = 2.39996*(i+variant);
    const spread = Math.sin(a)*(.064+.47*slide);
    const d = .039+slide*(.37+.16*Math.cos(a));
    const lift = hop*dirt.arc*f*(.14+.08*Math.sin(2.71*a));
    const r = (.071+.019*Math.cos(a))*f*(1-.44*t);
    b.stamp(dirt.shape,x+d*dx-dz*spread,.115+lift,z+d*dz+dx*spread,r,
      r*(dirt.shape === Shape.Petal ? .43 : .84),a+3.7*t,dirt.chip,.67*(1-t*t));
  }
}

/** 左右两束短流只连真实走过的相邻位置，转弯时保留弧度，停住不会继续向墙里延伸。 */
function ribbon(b:InkBatch, path:readonly Wake[], now:number, rich:boolean):void {
  for (let side = -1; side <= (rich ? 1 : -1); side += 2) {
    let join = -1, x = 0, y = 0, z = 0, width = 0;
    for (let i = 0; i < path.length; i++) {
      const w = path[i], next = path[i+1];
      const t = (now-w.at)/.183, fade = 1-t;
      const lane = side*(.197+.23*t), rise = .147+.094*t;
      const smooth = next && next.dx*w.dx+next.dz*w.dz > -.12;
      if (join < 0) {
        x = w.x-w.dz*lane;
        z = w.z+w.dx*lane;
        y = rise;
        width = .063*fade;
      }
      // 小转弯取公共法线，突然折返则让上一缕自然收尖，避免在墙角拉出长刺。
      const u = w.u-(smooth ? (next.dz+w.dz)*.5 : w.dz)*lane;
      const v = w.v+(smooth ? (next.dx+w.dx)*.5 : w.dx)*lane;
      const tip = (next && !smooth ? .016 : .072)*fade;
      const last = b.quads;
      b.line(x,y,z,u,rise,v,width,tip,w.colour,.42*fade,0xffefbf,.33*fade,join);
      join = smooth && b.quads > last ? last : -1;
      x = u; y = rise; z = v; width = tip;
    }
  }
}

export class Footwork {
  private readonly kicks:Kick[] = [];
  private readonly wakes:Wake[] = [];
  private launch?:Point;
  private sampled = false;
  private x = 0;
  private z = 0;
  private time = 0;
  private speed = 0;
  private dx = 0;
  private dz = 1;
  private stride = 0;
  private pendingStep = 0;
  contact?:TrailContact;
  private serial = 0;
  private nextBrake = 0;
  private dashing = false;

  get visible():boolean { return this.wakes.length > 0 || this.kicks.length > 0; }

  dash(from:Point):void {
    this.launch = {x:from.x,z:from.z};
  }

  reset():void {
    this.kicks.length = this.wakes.length = 0;
    this.launch = undefined;
    this.sampled = this.dashing = false;
    this.stride = this.pendingStep = this.serial = this.nextBrake = this.speed = 0;
    this.contact = undefined;
    this.dx = 0;
    this.dz = 1;
  }

  private kick(kind:TrailContact, at:number, dirt:Ground, x:number, z:number, dx:number, dz:number, force:number):void {
    this.contact = kind;
    if (this.kicks.length >= 6) this.kicks.shift();
    this.kicks.push({kind,at,dirt,x,z,dx,dz,force,variant:this.serial++});
  }

  sample(s:CombatState, now:number, seconds:number, biome:string):void {
    const p = s.player.position;
    const dx = p.x-this.x, dz = p.z-this.z;
    const d = Math.hypot(dx,dz), sim = s.time-this.time;
    const dash = s.player.dashTimer > 0;
    const dirt = surface(biome);
    if (this.sampled && (sim < 0 || sim > .21 || d > 2.85)) this.reset();
    // 调区后补排的事件仍可能带着旧坐标。不能在出口补一次假的落地。
    if (this.launch && Math.hypot(this.launch.x-p.x,this.launch.z-p.z) > 4.2) this.launch = undefined;
    if (!this.sampled) {
      this.sampled = true;
      this.x = p.x;
      this.z = p.z;
      this.time = s.time;
      this.dashing = dash;
      if (!this.launch) return;
    }

    const from = this.launch;
    this.launch = undefined;
    const ax = from?.x ?? this.x, az = from?.z ?? this.z;
    const moved = Math.hypot(p.x-ax,p.z-az);
    const before = this.speed;
    if (moved > .0001) {
      const u = (p.x-ax)/moved, v = (p.z-az)/moved;
      const dot = u*this.dx+v*this.dz;
      if (!dash && !from && !this.dashing && before > 2.6 && dot < .93 && now >= this.nextBrake) {
        const k = 1/Math.hypot(this.dx-u,this.dz-v);
        this.kick("turn",now,dirt,ax,az,(this.dx-u)*k,(this.dz-v)*k,.8+.22*(1-dot));
        this.nextBrake = now+.105;
      }
      this.dx = u;
      this.dz = v;
    }
    // 模拟固定步与绘制帧独立。高刷新率下同一模拟步可被绘制两次，不能误报急停。
    if (sim > 0 || moved > .0001) this.speed = moved/(sim > 0 ? sim : seconds);
    const u = this.dx, v = this.dz;
    if (from) this.kick("launch",now,dirt,ax,az,-u,-v,1.29);
    if ((dash || from || this.dashing) && moved > .0001) {
      if (this.wakes.length >= 14) this.wakes.shift();
      this.wakes.push({x:ax,z:az,u:p.x,v:p.z,dx:u,dz:v,at:now,colour:dirt.chip});
    }
    if ((this.dashing || from) && !dash) {
      this.kick("land",now,dirt,p.x,p.z,u,v,1.22);
      this.nextBrake = now+.091;
    } else if (!dash && before > 3 && this.speed < .45 && now >= this.nextBrake) {
      this.kick("stop",now,dirt,p.x,p.z,u,v,1.07);
      this.nextBrake = now+.091;
    }

    // Folio 英雄的右脚、左脚分别在 π/2、3π/2 落地。冲刺中保留步相但不再扬尘。
    const next = this.stride + Math.min(18.7,3.64*this.speed)*Math.min(.08,seconds);
    const side = this.stride < .5*Math.PI && next >= .5*Math.PI ? 1 :
      this.stride < 1.5*Math.PI && next >= 1.5*Math.PI ? -1 : 0;
    if (side) this.pendingStep = side;
    if (this.speed < .47 || dash || this.dashing || from || now < this.nextBrake) this.pendingStep = 0;
    if (this.pendingStep && moved > .0001 && sim > 0) {
      const foot = this.pendingStep;
      this.kick("step",now,dirt,p.x-u*.074+foot*v*.167,p.z-v*.074-foot*u*.167,-u,-v,.77);
      this.pendingStep = 0;
    }
    this.stride = next%TAU;
    this.x = p.x;
    this.z = p.z;
    this.time = s.time;
    this.dashing = dash;
  }

  draw(b:InkBatch, now:number, rich:boolean, reduced:boolean):void {
    while (this.wakes.length && now-this.wakes[0].at >= .183) this.wakes.shift();
    if (!reduced && this.wakes.length) ribbon(b,this.wakes,now,rich);
    for (let i = this.kicks.length-1; i >= 0; i--) {
      const k = this.kicks[i];
      const t = (now-k.at)/(k.kind === "step" ? .247 : .335);
      if (t >= 1) this.kicks.splice(i,1);
      else scatter(b,k,t,rich);
    }
  }
}
