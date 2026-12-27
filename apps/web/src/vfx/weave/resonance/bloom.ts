import type { LinkFrame } from "../../../game/draft/resonance/types";
import { hash01 } from "../../TrailSampler";
import { Shape } from "../InkBatch";
import { etchOf, inkFor, TAU } from "../SpellFlight";
import { clamp, smooth, spread, type Brush, type Pulse } from "./brush";

/** 蓄势停在肩膀外侧。第一层是种子，第二层展开一对副羽，第三层依充能点亮羽梢。 */
export function charge(b: Brush, frame: LinkFrame, now: number): void {
  const { tier, charge: f, yaw } = frame;
  const main = inkFor(frame.element), alt = inkFor(frame.accent);
  for (let side = -1; side <= 1; side += 2) {
    const pen = side > 0 ? main : alt, rim = side > 0 ? alt : main;
    const phase = now*2.6 + .42*side;
    const x = side*(.94 + .08*Math.cos(phase) + .13*f);
    const y = 1.27 + .12*Math.sin(phase);
    const z = .12 + .13*side*Math.sin(yaw) + .14*Math.cos(phase);
    const size = .134 + .023*tier + .062*f;
    const lean = side*.28 + .18*Math.sin(phase);
    if (b.rich) b.stamp(Shape.Glow,x,y,z,size*2.6,size*2.7,0,pen.ink,.6);
    b.stamp(Shape.Crystal,x,y,z,size,size*.53,1.57-lean,pen.light,.9);
    if (b.rich || tier < 3) b.stamp(etchOf(pen),x,y,z,size*1.24,size*.93,1.57-lean,pen.ink,.94,now*.52);
    const count = tier < 2 ? 0 : tier === 2 ? 1 : 3;
    for (let i = 0; i < count; i++) {
      const lit = clamp(3*f-i);
      const lift = .76 - .44*i + .11*Math.cos(phase - i*.54);
      const span = (.22 + .132*lit + .035*tier)*(1-i*.13);
      const dx = side*span*Math.cos(lift), dy = span*Math.sin(lift);
      const dz = .37*dy, sy = b.project(dy,dz);
      const px = x + dx + .11*side, py = y+dy + .16 - .18*i;
      const quill = tier === 3 && b.rich && lit > .02;
      b.stamp(quill ? Shape.Pinion : Shape.Petal,px,py,z+dz,Math.hypot(dx,sy),.075 + (quill ? .119 : .055)*lit,
        Math.atan2(sy,dx),i === 1 ? rim.ink : pen.ink,.67 + .29*lit,now*.62);
      if (b.rich) b.line(px-dx,py-dy,z, px+dx,py+dy,z+2*dz,
        .062,.01,rim.light,.72,pen.glint,.5 + .5*lit);
      if (b.rich && lit > 0) b.stamp(Shape.Flare,px+dx,py+dy,z+2*dz,.16,.2,lean,rim.light,.87*lit,phase);
    }
    if (b.rich || tier === 3) {
      const u = (now*.85 + .5 + .28*side)%1, k = Math.sin(Math.PI*u);
      b.stamp(rim.speck,x+side*.22*k,y-.61+.42*u,z,
        .091*k,.053*k,1.57-side*u,rim.light,k*.95);
    }
  }
}

/** 双层盛放先向内提笔，再依次展开六片低掠长瓣、六片反旋的高瓣，呼应十二道星芒。 */
export function finale(b: Brush, p: Pulse): void {
  const { t, main, alt, radius: r, seed } = p;
  const axis = p.yaw + .14*Math.sin(seed);
  // 开场的两枚梭尖向上折起，给同帧的飞弹和脚下留出空隙。
  const bud = 1-smooth((t-.085)/.16);
  if (bud > 0) {
    for (let s = -1; s <= 1; s += 2) {
      const pen = s > 0 ? main : alt, h = spread(t*6);
      const x = s*(.47-.21*h)*r, y = .55 + 1.23*h;
      b.stamp(Shape.Petal,x,y,.17,.76,.225,1.57+.74*s*(1-h),pen.ink,bud*.83);
      if (b.budget >= 32) b.stamp(Shape.Flare,x,y,.17,.41,.66,.34*s,pen.light,bud,.72*h);
    }
  }
  // 同一花瓣两条边共享根与尖。低档保留整朵花，用单条弯曲的主脉替代两道边。
  const steps = b.rich ? (b.budget >= 224 ? 6 : b.budget >= 200 ? 5 : 4)
    : b.budget >= 96 ? 5 : b.budget >= 64 ? 3 : b.budget >= 56 ? 2 : b.budget >= 44 ? 1 : 0;
  for (let wave = 0; wave < 2; wave++) {
    const dir = wave ? -1 : 1, body = wave ? alt : main, tip = wave ? main : alt;
    for (let i = 0; i < 6; i++) {
      const age = (t-.223*wave-.026*(i%3))/(wave ? .71 : .655);
      if (age <= 0 || age >= 1) continue;
      const fade = smooth(age*9)*smooth((1-age)*3.7);
      const head = spread(age*1.72), tail = smooth((age-.43)*1.76);
      const turn = axis + (i+.5*wave)*TAU/6 + dir*(age*.94-.5);
      const lift = (wave ? 1.53 : .56)*(.9+.1*Math.sin(seed+i));
      for (let edge = 0; steps > 0 && edge < (b.rich ? 2 : 1); edge++) {
        let x = 0, y = 0, z = 0, width = 0, join = -1;
        const color = edge ? tip.ink : body.ink;
        for (let j = 0; j <= steps; j++) {
          const u = tail+(head-tail)*j/steps;
          const q = Math.sin(Math.PI*u);
          const a = turn + dir*(.76*u + (b.rich ? (edge ? -.17 : .17)*q : 0));
          const d = r*(.18+.79*u);
          const nx = d*Math.sin(a), nz = d*Math.cos(a);
          const ny = .19 + lift*(q + .58*u) + .61*tail + .21*edge*q;
          const w = (.071 + q*(edge ? .066 : .125))*(.5+.5*fade);
          if (j) join = b.line(x,y,z,nx,ny,nz,width,w,color,.79*fade,
            j === steps ? tip.light : color,.94*fade,join);
          x = nx; y = ny; z = nz; width = w;
        }
      }
      const mid = tail + .61*(head-tail), a = turn + dir*.76*mid;
      const d = r*(.18+.79*mid), hull = Math.sin(Math.PI*mid);
      const y = .19 + lift*(hull+.58*mid)+.61*tail;
      const length = r*.234*(head-tail);
      const angle = a+dir*.55;
      const pitch = Math.atan2(b.project(0,Math.cos(angle)),Math.sin(angle));
      b.stamp(wave && b.rich ? Shape.Pinion : Shape.Petal,Math.sin(a)*d,y,Math.cos(a)*d,length,
        (.1+r*.075)*hull,pitch,body.light,(steps ? .47 : .88)*fade,age);
      const point = turn+dir*.76*head, reach = r*(.18+.79*head);
      const px = Math.sin(point)*reach, pz = Math.cos(point)*reach;
      const py = .19 + lift*(Math.sin(Math.PI*head)+.58*head)+.61*tail;
      if (b.budget >= 28) b.stamp(Shape.Flare,px,py,pz,.48,.64,pitch,tip.light,fade,age);
      if (b.rich) b.stamp(etchOf(tip),px,py,pz,.42,.265,pitch,tip.ink,fade*.95,age);
    }
  }
  if (b.rich) {
    sweeps(b,p,axis,b.budget >= 200 ? 14 : 7);
    // 留出余量才演第三拍。前两层的十二片主花瓣优先完整，局部高光遵守同一批次的上限。
    if (b.budget >= 230) crest(b,p,axis);
  }

  // 从两层花尖分批脱落，各自抛起、翻面、下坠。最后留下的是零星金屑。
  const count = b.rich ? (b.budget >= 244 ? 28 : 10) : b.budget >= 72 ? 8 : 4;
  for (let i = 0; i < count; i++) {
    const k = hash01(i+seed), delay = .19+.37*k;
    const u = (t-delay)/(1-delay);
    if (u <= 0) continue;
    const angle = axis + i*2.39996 + (i%2 ? -.53 : .53)*u;
    const d = r*(.51+(.27+.2*k)*spread(u*1.69));
    const x = d*Math.sin(angle), z = d*Math.cos(angle);
    const y = .32+(.57+k)*(1-u) + u*(1-u)*(3.6+k*4);
    const flutter = Math.sin(Math.PI*u), pen = i%2 ? main : alt;
    const size = (.12 + .184*k)*flutter;
    b.stamp(i%3 ? Shape.Petal : Shape.Flare,x,y,z,size,size*(.33+.26*Math.cos(11*u+i)),
      angle+5*u,pen.light,flutter*.94,u);
    if (b.rich && b.budget >= 270) b.stamp(pen.speck,x,y-.34*flutter,z,size*.5,size*.37,angle,pen.glint,flutter);
  }
}

/** 第三拍在外环交替挑起主、副元素。所有光都向边缘退散，避开角色和准星。 */
function crest(b: Brush,p: Pulse,axis: number): void {
  const r = p.radius;
  for (let i=0; i<6; i++) {
    const side = i%2 ? -1 : 1;
    const age = (p.t-.379-(i%2)*.106)/.411;
    if (age <= 0 || age >= 1) continue;
    const t = spread(age), swell = Math.sin(Math.PI*age);
    const a = axis + (i+.25)*TAU/6 + side*(.13+.61*t);
    const d = r*(.41+.437*t);
    const x = d*Math.sin(a), z = d*Math.cos(a);
    const y = .26 + swell*(side > 0 ? 1.67 : 2.26);
    const pen = side > 0 ? p.main : p.alt;
    const rim = side > 0 ? p.alt : p.main;
    const length = Math.min(.99,r*.24)*Math.sqrt(swell);
    const pitch = Math.atan2(b.project(.61*(1-age),Math.cos(a)),Math.sin(a));
    b.stamp(Shape.AirCut,x,y,z,length*.57,length,pitch,pen.ink,.84*swell,age);
    b.stamp(etchOf(rim),x,y,z,length*.79,length*.46,pitch+side*.56,rim.light,.83*swell,age);
    if (b.vivid) {
      const flare = length*(1-.68*age);
      b.stamp(Shape.Flare,x,y+.161,z,flare,flare*1.46,pitch+.19,pen.glint,.92*swell,age);
    }
  }
}

/** 两道飞起的长绸穿过瓣间空隙，梢端更高，颜色在半途交给另一元素。 */
function sweeps(b: Brush, p: Pulse, axis: number, steps: number): void {
  for (let pass = 0; pass < 2; pass++) {
    const t = (p.t-.234*pass)/.63;
    if (t <= 0 || t >= 1) continue;
    const fade = smooth(8*t)*smooth(4*(1-t));
    const pen = pass ? p.alt : p.main, tip = pass ? p.main : p.alt;
    const dir = pass ? -1 : 1;
    let x = 0, y = 0, z = 0, join = -1, width = 0;
    for (let i = 0; i <= steps; i++) {
      const u = i/steps;
      const a = axis + pass*Math.PI + dir*(4.8*t-2.32*(1-u));
      const d = p.radius*(.28+.63*spread(t*2)*u);
      const ny = .29 + u*(1.61+.69*Math.sin(4*t+u));
      const nx = Math.sin(a)*d, nz = Math.cos(a)*d;
      const w = .031+.194*Math.sin(Math.PI*u);
      if (i) join = b.line(x,y,z,nx,ny,nz,width,w,
        u > .58 ? tip.light : pen.ink,fade*u,u < .58 ? pen.ink : tip.light,.92*fade*u,join);
      x = nx; y = ny; z = nz; width = w;
    }
    b.stamp(Shape.Flare,x,y,z,.44,.69,axis,pen.light,fade,t);
  }
}
