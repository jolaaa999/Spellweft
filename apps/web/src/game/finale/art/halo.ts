import { Shape } from "../../../vfx/weave/InkBatch";
import { fleck, HONEY, PAPER, rise, SKY, tones, TURN, type Brush } from "./brush";

const SIDES = [-1, 1];

function wings({ink,frame:f,detail}:Brush, opening:number) {
  const {x,z} = f.hero;
  const n = detail === 2 ? 7 : detail === 1 ? 5 : 3;
  for (const side of SIDES) {
    const tone = tones.get(f.route[side < 0 ? 0 : 2]) ?? HONEY;
    for (let i = n-1; i >= 0; i--) {
      const h = i / (n-1);
      const fan = f.reduced ? .62 : rise(h*.22,1,opening);
      if (fan <= .003) continue;
      const outer = 1.99 + (1-h)*1.42;
      const axis = .18 + fan * (.7 - h * 1.28);
      const reach = (.24+fan*.76) * outer;
      const ax = x + side*(.47 + h*.09), ay = 1.54 - .55*h;
      const bx = ax + side * reach * Math.cos(axis);
      const by = ay + reach * Math.sin(axis) + .22*h;
      const az = z + .43*h, bz = z + .95*(1-h)-.51*h;
      const dy = (by-ay)*ink.upY + (bz-az)*ink.upZ;
      const half = Math.hypot(bx-ax,dy)*.52;
      const theta = Math.atan2(dy,bx-ax);
      const tint = i % 2 ? PAPER : tone;
      const alpha = (.86-.24*h) * rise(0,.28,fan);
      const mx = (ax+bx)*.5, my = (ay+by)*.5, mz = (az+bz)*.5;
      // 左右翼的折面朝向内侧。羽轴向外挑起，羽片下缘沿 Z 轴向前垂落。
      ink.stamp(Shape.Petal,mx,my,mz,half,.235+.13*(1-h),
        side > 0 ? theta : theta + Math.PI,tint,alpha);
      ink.line(ax,ay,az,bx,by,bz,.093,.017,HONEY,alpha,PAPER,alpha);
      ink.stamp(i%2?Shape.Crystal:Shape.Star,bx,by,bz,.113,.169,theta,tint,alpha);
      if (detail===2) {
        ink.stamp(Shape.Crystal,bx+.16*side,by+.09,bz+.06,.128,.057,theta,HONEY,alpha);
      }
    }
  }
}

export function aureole(p: Brush) {
  const { ink, frame: f, detail } = p;
  const t = f.reduced ? .87 : f.progress;
  const open = rise(.536,.849,t);
  if (!open) return;
  const {x,z} = f.hero;
  const r = 1.24 + 1.25*open;
  ink.stamp(Shape.Seal,x,.092,z,r,r,.39*open,HONEY,.84*open,true);
  ink.stamp(Shape.Circle,x,.102,z,r+.116,r+.116,0,PAPER,.72*open,true);
  const n = detail === 2 ? 30 : detail === 1 ? 21 : 12;
  const bloom = rise(.59,.9,t);
  for (let i=0; i<n; i++) {
    const a = TURN*i/n + .23*open, dx = Math.cos(a), dz = Math.sin(a);
    const color = tones.get(f.route[i%3]) ?? HONEY;
    const arc = (i%3===0 ? .33 : .16) * open;
    const radius = r + arc*.8;
    ink.stamp(Shape.Crystal,x + radius*dx,.123,z + radius*dz,
      arc,.052 + arc*.18,a,i%3 ? PAPER : color,.9*open,true);
    if (detail && !f.reduced) {
      const ray = 1.18 + .72*fleck(f.seed,i);
      const h = .25 + ray * bloom;
      ink.line(x+r*dx,.14,z+r*dz,x+(r+.16)*dx,h,z+(r+.16)*dz,
        .042,.009,color,.57*open,PAPER,.015);
      ink.stamp(Shape.Star,x+(r+.16)*dx,h,z+(r+.16)*dz,
        .12,.21,a,PAPER,bloom*.85);
    }
  }
  wings(p,open);
  const top = rise(.765,.88,t);
  if (top && !f.reduced) {
    ink.stamp(Shape.Star,x,3.93,.89+z,.78,1.22,.06,PAPER,top);
    ink.stamp(Shape.Glow,x,3.91,.89+z,1.21,1.35,.06,HONEY,.43*top);
  }
}

/** 阵亡只剩低处冷色微光。无猎印、冲击和庆祝符号。 */
export function remnants({ink, frame:f, detail}:Brush) {
  const {x,z} = f.hero;
  const t = f.reduced ? .45 : f.progress;
  const n = f.reduced ? 5 : detail === 2 ? 23 : detail === 1 ? 15 : 9;
  ink.stamp(Shape.Glow,x,.19,z,1.35,.83,0,0x5a8dc9,.38*(1-t),true);
  for (let i=0;i<n;i++) {
    const a = TURN*fleck(f.seed,i*5);
    const u = Math.max(0,t - .3*fleck(f.seed,i*5+1));
    const alpha = rise(0,.16,u)*(1-rise(.42,.9,u));
    if (alpha < .01) continue;
    const reach = .46+fleck(f.seed,i*5+2)*.61+u*.65;
    const dx = Math.cos(a)*reach, dz = Math.sin(a)*reach;
    const px = x+dx+.15*Math.sin(u*4+a), pz = z+dz;
    const y = .31 + u*(1.03+2.15*fleck(f.seed,i*5+3));
    const width = .044+.052*fleck(f.seed,i*5+4);
    if (detail && !f.reduced) {
      ink.stamp(Shape.Glow,px,y,pz,.39,.43,a,0x80aaef,.48*alpha);
      ink.line(px-.03,y-.23,pz,px,y,pz,.009,.026,0x63729e,0,SKY,alpha*.62);
    }
    ink.stamp(Shape.Pearl,px,y,pz,width,width,0,i%3 ? SKY : 0xacc1ff,.87*alpha);
  }
}
