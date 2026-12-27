import { hash01 } from "../../TrailSampler";
import { Shape } from "../InkBatch";
import { etchOf } from "../SpellFlight";
import { smooth, spread, type Brush, type Pen } from "../resonance/brush";

export interface Hit {
  at: { x: number; y: number; z: number };
  t: number;
  incoming: boolean;
  size: number;
  pen: Pen;
  seed: number;
}

const GOLD = 0xffb223, PALE_GOLD = 0xffed87;
const RED = 0xfb123b, VERMILION = 0xff5935;
const ROWS = [0, 1, -1, 2, -2];

/** 两枚合拢的星扣先压缩，随后从肩外迸出金箔长芒。受击时换成朝内咬合的红刃。 */
export function strike(b: Brush, h: Hit, reduced: boolean): void {
  const { t, size, incoming } = h;
  const metal = incoming ? RED : GOLD;
  const light = incoming ? VERMILION : PALE_GOLD;
  const fade = 1-smooth((t-.38)/.62);
  if (b.budget < 2) {
    b.stamp(Shape.Clasp,0,0,0,1.48,1.12,0,metal,.94*fade);
    return;
  }
  const press = reduced ? 1 : smooth(t/.096);
  const burst = reduced ? .42 : spread((t-.083)/.35);
  const flash = reduced ? fade : 1-smooth((t-.25)/.38);
  const root = (.815+.39*(1-press)+.24*burst)*(incoming ? 1 : .53);
  for (let side = -1; side <= 1; side += 2) {
    const x = side*root, angle = side > 0 ? Math.PI : 0;
    const width = size*(.223+.17*burst);
    const height = size*(.42+.24*press+.19*burst);
    b.stamp(incoming ? Shape.Kite : Shape.Flare,x,.03,0,width,height,angle,
      metal,.92*fade,.22*burst);
    if (b.budget >= 10) {
      if (incoming) b.stamp(Shape.Kite,x+.245*side,.03,0,width*.75,height*.88,angle,light,.92*flash);
      else b.stamp(Shape.Crystal,x,.02,0,.17,height*.8,0,light,.96*flash);
    }
  }
  if (burst > 0 && flash > 0 && b.budget >= 4) wings(b,h,root,burst,flash,reduced ? 0 : t);
  if (reduced) return;
  if (b.rich) ribbons(b,h);
  if (b.budget >= 6) fragments(b,h);
}

/** 先画完整的一对，再追加下一对。中间的长芒带元素内刻，斜芒有独立的深度和受光脊。 */
function wings(b: Brush, h: Hit, root: number, burst: number, flash: number, phase: number): void {
  const { incoming, pen, size, seed } = h;
  const pairs = b.budget >= 30 ? 5 : b.budget >= 16 ? 3 : b.budget >= 8 ? 2 : 1;
  const alpha = Math.min(1,burst*3)*flash;
  for (let i = 0; i < pairs; i++) {
    const row = ROWS[i];
    const tilt = (incoming ? .34 : .14) + row*(.22+.17*burst);
    const pigment = incoming ? (i%2 ? VERMILION : RED) : i%2 ? pen.ink : GOLD;
    const tip = incoming ? VERMILION : i%2 ? pen.light : PALE_GOLD;
    for (let s = -1; s <= 1; s += 2) {
      const a = tilt + .076*Math.sin(seed+i+s);
      const length = size*burst*(incoming ? 1.62 : 1.17)*(1-.17*Math.abs(row));
      const dx = s*length*Math.cos(a), lift = length*Math.sin(a);
      const dy = Math.max(-.61,.74*lift), dz = .68*lift-.06*row;
      const sy = b.project(dy,dz), half = .5*Math.hypot(dx,sy);
      const angle = Math.atan2(sy,dx);
      const width = (.195-.027*Math.abs(row))*size;
      const x = s*root, mx = x+.5*dx;
      b.stamp(incoming ? Shape.Needle : Shape.Crystal,mx,.5*dy,.5*dz,half,width,
        incoming ? angle+Math.PI : angle,pigment,.93*alpha);
      if (b.budget >= 16) {
        if (!incoming && !i) {
          b.stamp(etchOf(pen),mx,.5*dy,.5*dz,half,.84*width,angle,pen.ink,.87*alpha,phase);
        } else {
          b.line(x,.01,0,x+dx,dy,dz,.067,.009,tip,.95*alpha,pigment,.45*alpha);
        }
      }
      if (b.budget >= 40) {
        const scale = .136+.19*(1-Math.abs(row)*.34);
        b.stamp(incoming ? Shape.Crystal : Shape.Flare,x+dx,dy,dz,
          .82*scale,scale,angle,tip,alpha*.83,phase);
      }
    }
  }
}

/** 低处飞起的细绶翻过长芒，在两侧各绕半圈。首尾先后掠过同一条空间曲线。 */
function ribbons(b: Brush, h: Hit): void {
  const { t, size, incoming, pen } = h;
  const tail = smooth((t-.38)/.41), head = spread((t-.13)/.37);
  if (head <= tail) return;
  const alpha = smooth((head-tail)*2.4);
  const steps = b.budget >= 94 ? 9 : 6;
  const strands = b.budget >= 94 ? 2 : 1;
  for (let side = -1; side <= 1; side += 2) {
    for (let k = 0; k < strands; k++) {
      const color = incoming ? (k ? VERMILION : RED) : k ? GOLD : pen.ink;
      const trim = incoming ? VERMILION : k ? PALE_GOLD : pen.light;
      let x = 0, y = 0, z = 0, width = 0, join = -1;
      for (let j = 0; j <= steps; j++) {
        const u = tail+(head-tail)*j/steps;
        const arc = incoming ? 1-u : u;
        const bow = Math.sin(Math.PI*arc);
        const twist = Math.sin(6.28*arc+.41*side);
        const px = side*(.92+size*(1.27*bow+.29*arc+.18*k*twist));
        const py = -.43+1.72*arc-.21*twist;
        const pz = -.41+1.16*arc+(k ? -.5 : .42)*bow;
        const w = (.015+(k ? .043 : .103)*bow)*alpha;
        if (j) join = b.line(x,y,z,px,py,pz,width,w,color,.69*alpha,
          j === steps ? trim : color,.81*alpha,join);
        x = px; y = py; z = pz; width = w;
      }
      b.stamp(Shape.Flare,x,y,z,.16,.28,.3*side,trim,.86*alpha,t);
    }
  }
}

/** 金箔和红晶在不同时间脱落。水平减速、竖直抛落，翻面时投影变薄，末端只剩一点边光。 */
function fragments(b: Brush, h: Hit): void {
  const { incoming, pen, seed, t } = h;
  const count = b.rich ? 20 : b.budget >= 24 ? 10 : 4;
  for (let i = 0; i < count; i++) {
    const k = hash01(seed+i), delay = .112+.224*k;
    const u = (t-delay)/(1-delay);
    if (u <= 0) continue;
    const side = i%2 ? 1 : -1;
    const v = hash01(3*seed+i);
    const x = side*(.89+(.63+1.76*v)*spread(u));
    const y = -.67*u+(2.4+4.8*k)*u*(1-u);
    const z = (2.8*hash01(5*seed+i)-1.4)*u;
    const alpha = smooth(8*u)*smooth(3.1*(1-u));
    const pitch = seed+2.4*i+side*u*(3+5*v);
    const span = (.066+.135*k)*(.66+.34*alpha);
    const thin = .19+.36*Math.abs(Math.cos(9*u+i));
    const color = incoming ? (i%3 ? RED : VERMILION) : i%3 ? PALE_GOLD : pen.light;
    const shape = i%3 ? Shape.Crystal : incoming ? Shape.Drop : pen.speck;
    b.stamp(shape,x,y,z,span,span*thin,pitch,color,.92*alpha);
    if (b.rich && i%3 === 0) {
      b.stamp(Shape.Flare,x,y,z,span*1.68,span*1.75,pitch,color,.61*alpha,u);
    }
  }
}
