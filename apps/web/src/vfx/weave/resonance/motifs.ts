import { hash01 } from "../../TrailSampler";
import { Shape } from "../InkBatch";
import { etchOf, TAU } from "../SpellFlight";
import { clamp, smooth, spread, type Brush, type Pulse } from "./brush";

/** 花苞从击中处冲开，重瓣先落，薄瓣转过半面后被余风卷走。 */
export function petal(b: Brush, p: Pulse): void {
  const { t, radius: r, seed, main, alt } = p;
  // 拥挤时省去隔瓣，保留下来的六瓣仍沿原轨迹飞行。
  for (let i = 0; i < 12; i += b.rich ? 1 : 2) {
    const k = hash01(seed+i), u = clamp((t+.052-(i%6 ? .18*k : 0))*1.21);
    const fade = smooth(u*7)*smooth((1-u)*3.8);
    if (fade === 0) continue;
    const a = p.yaw + TAU*i/12 + u*(.35+.34*k);
    const dx = Math.sin(a), dz = Math.cos(a);
    const d = r*(.17+(.51+.22*k)*spread(u*.89));
    const x = d*dx, y = .25+u*(1-u)*(4.5+3.1*k), z = d*dz;
    const pen = i%4 < 2 ? main : alt, rim = i%4 < 2 ? alt : main;
    const tilt = Math.atan2(b.project(1.28-2*u,dz),dx) + .33*Math.sin(9*u+i);
    const span = (.25+.087*r)*(.79+.21*k);
    if (b.rich || b.budget >= 22) b.line(x-.33*dx,Math.max(.12,y-.42*(1-2*u)),z-.33*dz,x,y,z,
      .014,.105,rim.ink,.08*fade,pen.light,.86*fade);
    b.stamp(Shape.Petal,x,y,z,span,span*(.39+.18*Math.cos(10*u+i)),tilt,pen.ink,fade);
    if (b.rich) b.stamp(Shape.Petal,x,y+.041,z,span*.84,span*.14,tilt,rim.light,.84*fade);
  }
  const count = b.rich ? 8 + p.tier*4 : 7;
  for (let i = 0; i < count; i++) {
    const k = hash01(seed-17*i), delay = .13+.28*k;
    const u = (t-delay)/(1-delay);
    if (u <= 0) continue;
    const a = seed + i*2.39996 + u*.66;
    const d = r*(.23+(.41+.31*k)*u), q = Math.sin(Math.PI*u);
    const x = d*Math.sin(a)+.14*Math.sin(11*u), z = d*Math.cos(a);
    const y = .19+(.68+k)*(1-u)+3.8*u*(1-u);
    const pen = i%2 ? main : alt;
    b.stamp(i%4 ? Shape.Petal : pen.speck,x,y,z,.19*q,.083*q,a+u*6,pen.light,.96*q,u);
  }
}

/** 主干与分枝共享折点。第二次脉冲沿旧枝再点亮，分叉本身不代表命中目标。 */
export function fork(b: Brush, p: Pulse): void {
  const { t, radius: r, seed, main, alt } = p;
  const n = b.rich ? 7 : b.budget >= 21 ? 5 : 3;
  for (let arm = 0; arm < 3; arm++) {
    const u = clamp(t+.042-.079*arm);
    if (!u) continue;
    const pen = arm === 1 ? alt : main, tip = arm === 1 ? main : alt;
    const a = p.yaw+arm*TAU/3+.16*Math.sin(seed+arm);
    const dx = Math.sin(a), dz = Math.cos(a);
    const reach = r*(.21+.76*spread(u*3.9));
    const flash = .49+.5*Math.exp(-81*(u-.47)**2)+.51*(1-smooth(u*3.8));
    const fade = flash*smooth((1-t)*3.1);
    let x = dx*.17, y = .68, z = dz*.17, border = -1, core = -1;
    for (let i = 1; i <= n; i++) {
      const v = i/n, k = hash01(seed + i + 17*arm);
      const drift = Math.sin(Math.PI*v)*(.084*Math.sin(24*u+13*k) + (k-.5)*.52);
      const d = reach*v;
      const nx = d*dx + dz*drift, nz = d*dz - dx*drift;
      const ny = .68+.34*Math.sin(Math.PI*v)+drift*.65;
      if (b.rich) border = b.line(x,y,z,nx,ny,nz,.205,.205,pen.ink,.68*fade,pen.ink,.72*fade,border);
      core = b.line(x,y,z,nx,ny,nz,.092,.092,pen.light,fade,tip.light,fade,core);
      if (i%3 === 2 && i < n && (b.rich || b.budget >= 20)) {
        const sign = i === 2 ? 1 : -1;
        const sx = .56*sign*dz+.23*dx, sz = -.56*sign*dx+.23*dz;
        const sy = b.project(.31,sz);
        b.stamp(Shape.Fork,nx+sx*.5,ny+.155,nz+sz*.5,.61*Math.hypot(sx,sy),.29,
          Math.atan2(sy,sx),tip.ink,.91*fade,u+seed+i);
      }
      x = nx; y = ny; z = nz;
    }
    b.stamp(Shape.Flare,x,y,z,.43,.37,a,tip.light,.98*fade,u);
    if (b.rich) b.stamp(Shape.Fork,x,y+.02,z,.39,.34,a+u,tip.ink,.89*fade,2*u);
  }
}

/** 流星在半径内分散着地，拖尾收至落点后才弹出碎屑。 */
export function rain(b: Brush, p: Pulse): void {
  const { t, radius: r, seed, main, alt } = p;
  const stride = b.rich ? 1 : b.budget >= 26 ? 2 : 3;
  const lean = .31+.16*Math.sin(p.yaw);
  for (let i = 0; i < 11; i += stride) {
    const k = hash01(seed+i), delay = .54*i/11;
    const u = (t-delay)/(.31+.09*k);
    if (u < 0) break;
    const pen = i%4 < 2 ? main : alt, tip = i%4 < 2 ? alt : main;
    const a = p.yaw + i*2.39996 + seed;
    const d = r*(.23+.65*Math.sqrt(k));
    const x = Math.sin(a)*d, z = Math.cos(a)*d;
    if (u < 1) {
      const h = (2.6+k)*(1-u*u);
      const px = x-lean*h, py = .19+h, pz = z+.24*h;
      const length = .53+1.26*u, fade = smooth(.38+4*u);
      b.line(px-length*lean,py+length,pz+.24*length, px,py,pz,
        .019,.19,pen.ink,0,tip.light,.9*fade);
      b.stamp(Shape.Flare,px,py,pz,.36,.49,.34,pen.light,.98*fade,u);
      if (b.rich) b.stamp(etchOf(pen),px,py,pz,.27,.19,Math.atan2(-b.project(1,.24),lean),pen.ink,fade,u);
    } else {
      const v = clamp((t-delay-.31-.09*k)/(1-delay-.31-.09*k)*1.71);
      const fade = 1-smooth(v);
      b.stamp(Shape.Flare,x,.22,z,.56+.33*v,.53,-.24,tip.light,fade,v);
      if (b.rich) b.stamp(Shape.Bloom,x,.17,z,.61,.52,a,pen.ink,.77*fade,v,true);
      for (let s = -1; s <= 1; s += 2) {
        b.stamp(pen.speck,x+s*v*.67,.19+2.46*v*(1-v),z,
          .14,.066,s*.88+v*2,pen.light,fade);
      }
    }
  }
}

/** 低伏的风眼，亮脊由外向内卷，脊间露出真实地表。 */
export function well(b: Brush, p: Pulse): void {
  const { t, radius: r, main, alt } = p;
  const n = b.rich ? 12 : b.budget >= 26 ? 6 : 4;
  const span = r*(.34+.66*spread(t*3.8))*(1-.56*smooth((t-.53)*2.13));
  const fade = smooth((1-t)*3.2);
  for (let arm = 0; arm < 3; arm++) {
    const pen = arm === 1 ? alt : main, rim = arm === 1 ? main : alt;
    const a = p.yaw + p.seed + TAU*arm/3 + 4.27*t;
    let x = 0, y = 0, z = 0, w = 0, join = -1;
    for (let i = 0; i <= n; i++) {
      const u = i/n, d = span*(.15+.81*u);
      const angle = a-2.31*u;
      const nx = d*Math.sin(angle), nz = d*Math.cos(angle), ny = .14+.28*u*u;
      const width = .037+.183*Math.sin(Math.PI*u);
      if (i) join = b.line(x,y,z,nx,ny,nz,w,width,
        i <= 2 ? rim.light : pen.ink,.92*fade,pen.ink,(.93-.42*u)*fade,join);
      x = nx; y = ny; z = nz; w = width;
    }
    const count = b.rich ? 2+p.tier : b.budget >= 21 ? 2 : 1;
    for (let i = 0; i < count; i++) {
      const u = 1-((1.62*t+i/count+.08*arm)%1);
      const angle = a-2.31*u+.22, d = span*(.15+.8*u);
      const q = Math.sin(Math.PI*u);
      b.stamp(i%2 ? Shape.Crescent : Shape.Crystal,d*Math.sin(angle),.18+.71*u,d*Math.cos(angle),
        .24*q,.123*q,-angle,rim.light,fade*q);
    }
  }
}

/** 双翼从肩外竖起，再逐根扇开。每片羽毛的根、梢都在世界空间。 */
export function wing(b: Brush, p: Pulse): void {
  const { t, radius: r, main, alt } = p;
  const n = b.rich ? 7 : 4;
  for (let side = -1; side <= 1; side += 2) {
    const pen = side > 0 ? main : alt, vein = side > 0 ? alt : main;
    const skew = .21*side*Math.sin(p.yaw);
    for (let i = 0; i < n; i++) {
      const u = i/(n-1), age = clamp(t+.045-.144*u);
      const open = spread(age*2.74), fade = smooth(age*8)*smooth((1-t)*3.52);
      const x = side*(.62 + .28*open + .13*u);
      const y = .87+.46*open-.38*u+.28*t;
      const z = .12+skew+.16*open;
      const dx = side*Math.max(.24,r-Math.abs(x))*(.18+.8*open)*(.93-.31*u*u);
      const dy = .53+open*(.54-1.81*u)+.16*Math.cos(6*t-u);
      const dz = .36*(1-u)+skew;
      const sy = b.project(dy,dz);
      const length = Math.hypot(dx,sy), angle = Math.atan2(sy,dx);
      const px = x+dx*.5, py = y+dy*.5, pz = z+dz*.5;
      b.stamp(Shape.Petal,px,py,pz,length*.59,.169+.057*open,angle,
        i%3 === 1 ? vein.ink : pen.ink,.84*fade);
      b.line(x,y,z,x+dx,y+dy,z+dz,.084,.012,vein.light,.82*fade,pen.glint,fade);
      if (b.rich) {
        b.stamp(Shape.Petal,px-.16*dx,py-.16*dy,pz-.16*dz,length*.29,.114,angle,pen.light,fade*.7);
        if (p.tier >= 2 || i%2 === 0)
          b.stamp(i%2 ? vein.speck : Shape.Flare,x+dx,y+dy,z+dz,.16,.224,angle,vein.light,fade,age);
      }
    }
  }
}

/** 谷底和相邻齿共享顶点，中峰高、侧峰外倾。退场时宝石从冠尖脱离。 */
export function crown(b: Brush, p: Pulse): void {
  const { t, radius: r, main, alt } = p;
  const open = spread(.08+t*2.91), release = smooth((t-.53)*2.1);
  const span = .324*r*(.48+.52*open);
  const base = .64+.57*open+.46*release;
  const tilt = .133*Math.sin(p.yaw);
  const fade = smooth((1-t)*3);
  for (let i = -2; i <= 2; i++) {
    const k = Math.abs(i), pen = k === 1 ? alt : main, rim = k === 1 ? main : alt;
    const lift = spread((t+.08-.058*k)*3.36);
    if (!lift) continue;
    const left = i-.5, right = i+.5;
    const ly = base+.042*left*left, ry = base+.042*right*right;
    const lz = .26+.054*left*left+left*tilt, rz = .26+.054*right*right+right*tilt;
    const x = i*span*1.13, z = .43+.054*i*i+i*tilt;
    const y = base+(k === 0 ? 1.67 : k === 1 ? .95 : 1.39)*lift;
    const a = fade*lift;
    b.line(left*span,ly,lz,x,y,z,.16,.053,pen.ink,a,rim.light,a);
    b.line(x,y,z,right*span,ry,rz,.053,.139,rim.light,a,pen.ink,a);
    if (b.budget >= 20) b.line(left*span,ly,lz,right*span,ry,rz,.083,.083,rim.light,a);
    const gx = x*(1+.23*release), gy = y+.61*release;
    b.stamp(Shape.Crystal,gx,gy,z,.266,.164,1.57-i*.14,rim.light,a);
    if (b.rich) {
      b.stamp(Shape.Flare,gx,gy,z,.345,.49,.36,pen.light,.9*a,t);
      b.stamp(etchOf(pen),i*span,base+.23,z,.361,.218,1.57-i*.16,pen.ink,.89*a,t);
      if (p.tier >= 2) b.stamp(Shape.Petal,x,base+.51*lift,z,.31,.073,1.57-i*.16,rim.light,.72*a);
    }
  }
}

/** 双股上升，前后半圈分别使用明部与背光色，梭尖离开后根部依次收起。 */
export function spiral(b: Brush, p: Pulse): void {
  const { t, radius: r, main, alt } = p;
  const n = b.rich ? 16 : b.budget >= 24 ? 9 : 6;
  const fade = smooth((1-t)*4.4);
  for (let arm = 0; arm < 2; arm++) {
    const pen = arm ? alt : main, rim = arm ? main : alt;
    const head = .13+.87*spread((t-.056*arm)*1.63);
    const tail = smooth((t-.32)*1.47);
    let x = 0, y = 0, z = 0, w = 0, join = -1;
    for (let j = 0; j <= n; j++) {
      const u = tail+(head-tail)*j/n;
      const a = p.yaw+arm*Math.PI+3.45*t+6.43*u;
      const d = r*(.33+.46*Math.sin(Math.PI*u));
      const nx = d*Math.sin(a), ny = .19+2.97*u, nz = d*Math.cos(a);
      const width = .041+.174*Math.sin(Math.PI*j/n);
      const color = nz > 0 ? pen.tail : pen.ink;
      if (j) join = b.line(x,y,z,nx,ny,nz,w,width,color,.74*fade,
        j === n ? rim.light : color,.96*fade,join);
      if (b.rich && j%3 === 2) {
        b.stamp(Shape.Petal,nx,ny,nz,.253,.084,-a,rim.light,.88*fade,t);
        if (p.tier >= 2) b.stamp(pen.speck,nx*.82,ny+.17,nz*.82,.123,.069,a,pen.light,fade);
      }
      x = nx; y = ny; z = nz; w = width;
    }
    b.stamp(Shape.Flare,x,y,z,.41,.37,t,rim.light,fade,t);
    if (b.budget >= 20) b.stamp(etchOf(pen),x,y,z,.27,.25,2*t,pen.ink,fade,t);
  }
}

/** 半幅护帷沿两侧落下。面向镜头的一侧留空，弧梁与垂穗之间看得见敌弹。 */
export function veil(b: Brush, p: Pulse): void {
  const { t, radius: r, main, alt } = p;
  const n = b.rich && b.budget >= 64 ? 12 : 6;
  const fade = smooth((1-t)*3.27);
  const swell = .58+.38*spread(.07+3.26*t);
  let x = 0, y = 0, z = 0, join = -1;
  for (let i = 0; i <= n; i++) {
    const u = 2*i/n-1;
    const a = u*1.98+.11*Math.sin(p.yaw);
    const rise = spread((t+.1-.12*Math.abs(u))*3.5);
    const fall = spread((t-.064-.108*Math.abs(u))*3.6);
    const nx = Math.sin(a)*r*swell, nz = Math.cos(a)*r*swell;
    const ny = .26+rise*(1.27+.52*Math.cos(3.1*Math.PI*u)+.14*Math.sin(7*t));
    const pen = i%2 ? main : alt, rim = i%2 ? alt : main;
    if (i) join = b.line(x,y,z,nx,ny,nz,.114,.114,pen.ink,fade,rim.light,fade,join);
    const h = (ny-.16)*fall;
    if (h > 0) {
      b.line(nx,ny,nz,nx,ny-h,nz,.102,.018,pen.light,fade*.85,rim.ink,.3*fade);
      if (b.budget >= 20 || i%2 === 1)
        b.stamp(Shape.Crystal,nx,ny-h,nz,.183,.108,1.57,rim.light,fade*fall);
      if (b.rich) b.stamp(Shape.Kite,nx,ny-.26*h,nz,.116,.23,a,pen.ink,.77*fade);
    }
    if (b.rich) b.stamp(Shape.Flare,nx,ny,nz,.24,.25,a,rim.light,fade*rise,t);
    x = nx; y = ny; z = nz;
  }
}
