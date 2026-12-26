import { hash01 } from "../TrailSampler";
import type { VfxField } from "../types";
import { Shape, type InkBatch } from "./InkBatch";

const TAU = Math.PI * 2;
const smooth = (v: number) => {
  const t = Math.min(1, Math.max(0, v));
  return t * t * (3 - 2 * t);
};

/**
 * 大招的持留纹章。取真实场的世界坐标、半径和模拟年龄，暂停与恢复均无需另建时钟。
 * 加成只花当前光流批次的富余容量。核心飞行、命中和预警的限额保持不变。
 */
export function drawWeaverSeal(b: InkBatch, f: VfxField, quality: number, visibility: number): void {
  // 场先于飞行与命中提交。每道纹章最多 45 片，抢先占满会截掉后绘的弹心和触发壳。
  if (!f.spellId?.startsWith("skill.") || b.quads + 45 > b.capacity * .09) return;
  const { x, z } = f.position;
  const t = f.age;
  const r = f.radius;
  const fade = smooth((f.lifetime - t) / .34) * visibility;
  const seed = hash01(f.id) * TAU;
  const high = quality * visibility >= .56;
  const growth = smooth(.27 + t * 3.5);
  // 不推远场内的落点。升阶只加厚迎光棱、立起的冰晶和喷焰。
  const scale = 1 + (.27 + .063 * (b.stage ?? 0)) * visibility;
  if (f.kind === "frost") {
    // 六棱冰花。沿结晶轴生出成对分叉，边缘短暂立起冰晶。
    const height = .111;
    // 地纹已有六条主裂隙，额外的雪花只压一道冷色阴影，亮处留给立起的冰晶。
    b.stamp(Shape.Snow, x, height, z, .61 * r * growth, .61 * r * growth, seed, 0x1674ca, .37 * fade, true);
    for (let i = 0; i < 6; i++) {
      const a = seed + i * TAU / 6;
      const dx = Math.cos(a), dz = Math.sin(a);
      const reach = r * growth * .79;
      const px = x + dx * reach, pz = z + dz * reach;
      const rise = smooth((t - .13) * 5 - (i % 2) * .5) * smooth((f.lifetime - t) * 2);
      const tip = Math.min(.436*r,(.63+.57*hash01(f.id+i*13))*scale);
      const glint = .64+.36*Math.cos(8.4*t+i*2.0944);
      b.line(x + dx * reach * .19, height, z + dz * reach * .19, px, height, pz,
        .076*scale, .019*scale, 0x2778f6, fade * .91, 0xb5ffff, fade);
      if (high) {
        for (let side = -1; side <= 1; side += 2) {
          const ax = x + dx * reach * .51, az = z + dz * reach * .51;
          b.line(ax, height, az, ax + (dx - side * dz) * reach * .2, height, az + (dz + side * dx) * reach * .2,
          .047*scale, .013*scale, 0xc9ffff, fade * .92, 0x65dafd, fade * .81);
        }
        b.stamp(Shape.Glow, px, height, pz, .159*r, .129*r, a, 0x39bdff, fade * .53 * rise, true);
      }
      const h = tip * rise;
      const angle = 1.57 - dx*.48;
      b.stamp(Shape.IceVein,px,height+h*.56,pz,h*.784,h*.352,angle,0x67ddff,fade*.948,false,t*.746+i*.31);
      if (high) {
        // 每族是一条主脊和一枚侧晶，先长晶体再点亮尖端，末段向根部缩合。
        b.stamp(Shape.IceVein,px-.103*h*dx,height+.261*h,pz-.081*h*dz,
          h*.414,h*.194,angle+(i%2 ? .59 : -.59),0x368bf2,fade*.893,false,t*.671+i*.27);
        b.stamp(Shape.Flare,px+h*.27*dx,height+h*.946,pz,
          .219*h,.311*h,.4,0xd7fcff,fade*glint,false,t);
      }
    }
    return;
  }
  if (f.kind === "storm") {
    // 地面是风眼，三条弧臂将离散雷击引到半径内的点。相位用场年龄对齐已有脉冲。
    const count = high ? 7 : 4;
    const phase = t * 2.1 + seed;
    // 旋臂下方只铺薄薄的靛色。外沿与雷击位置仍由主场和原来的落雷轨迹给出。
    b.stamp(Shape.Thunder,x,.09,z,r*.81*growth,r*.81*growth,phase,0x4622c4,fade*.31,true,t*.81);
    for (let arm = 0; arm < 3; arm++) {
      let a = phase + arm * TAU / 3;
      const start = Math.min(.16,r*.08);
      let px = x + start * Math.cos(a), pz = z + start * Math.sin(a);
      let joint = -1;
      for (let j = 1; j <= count; j++) {
        const u = j / count;
        a += 1.9 / count;
        const extent = r * (.08 + u * .82) * growth;
        const nx = x + Math.cos(a) * extent, nz = z + Math.sin(a) * extent;
        const prev = b.quads;
        b.line(px,.13,pz,nx,.13,nz,.185*(1-u+1/count)+.02,.185*(1-u)+.02,
          0x633def,(.451+u*.42)*fade,0xffd24a,fade*.928,joint);
        joint = b.quads>prev ? prev : -1;
        px = nx; pz = nz;
      }
      b.stamp(Shape.Flare,px,.23,pz,.267*scale,.317*scale,a,0xffdf74,fade*.916,false,t+arm);
    }
    // 脉冲的实际周期为 0.7 秒，第一帧从地面向上点亮而不是跨界判定命中。
    const step = Math.floor((t + 1e-7) / .7);
    const charge = smooth(1 - (t - step * .7) * 3.5);
    if (charge > 0) {
      const phaseId = f.id + step * 411;
      const aim = seed + step * 2.4;
      const footX = x + Math.cos(aim) * r * .36, footZ = z + Math.sin(aim) * r * .36;
      let bx = footX, bz = footZ;
      b.stamp(Shape.Glow, bx, .2, bz, .83, .55, 0, 0xf5b945, charge * fade);
      for (let j = 0; j < count; j++) {
        // 每个折点都从固定的落雷位置求值，不让多段偏移累加到场外。
        const span = Math.min(.31*r, .88) * (.53 + .47 * j/count);
        const nx = footX + (hash01(phaseId + 17 * j) - .56) * span;
        const nz = footZ + (hash01(phaseId + 52 * j) - .5) * span*.72;
        const y = .16 + 4.1 * j / count;
        const next = y + 4.1 / count;
        if (high) {
          b.line(bx,y,bz,nx,next,nz,.284*scale,.221*scale,0x6d39f7,charge*fade*.822);
          if (j%2===1) {
            // 支叉落在风眼内。主弧一直保留原来的高度、步数和折点。
            const s = Math.min(.64*scale,.25*r);
            b.stamp(Shape.Fork,nx+(j%4===1 ? -.49 : .49)*s,next-.218*s,nz,s*.68,s*.471,
              j%4===1 ? .382 : 2.76,0xffc249,charge*fade*.91,false,phaseId*.37+t*2.72);
          }
        }
        b.line(bx,y,bz,nx,next,nz,.083*scale,.059*scale,0xffcb47,charge*fade,0xffeec5,charge*fade*(1-j/count));
        bx = nx; bz = nz;
      }
    }
    return;
  }
  if (f.kind !== "burn") return;
  // 灼烧沿扭曲裂隙向外蔓延，喷出的熔屑在重力作用下回落。
  const edges = high ? 9 : 5;
  for (let i = 0; i < edges; i++) {
    const a = seed + i * TAU / edges;
    const dx = Math.cos(a), dz = Math.sin(a);
    const u = hash01(f.id + i * 61);
    const reach = r * growth * (.519 + u * .204);
    const midX = x + (dx * .56 - dz * .14) * reach, midZ = z + (dz * .56 + dx * .14) * reach;
    const px = x + dx * reach, pz = z + dz * reach;
    const heat = (.72 + .19 * Math.sin(t * 8 + i)) * fade;
    const start = Math.min(.15,r*.062), first = b.quads;
    b.line(x+dx*start,.125,z+dz*start,midX,.125,midZ,.092,.061,0x913407,heat,0xffd95a,heat);
    b.line(midX,.125,midZ,px,.125,pz,.061,.019,0xffd95a,heat,0xff8218,.816*heat,b.quads>first ? first : -1);
    const s = (t * 1.52 + u + i * .47) % 1;
    const y = .16 + s * (1 - s) * (3.2 + 2 * u);
    const drift = r*.119*s;
    const gust = .72+.28*Math.sin(t*8.9+i);
    const h = Math.min(.282*r,.92*scale)*(1-s);
    if (high) {
      b.stamp(Shape.Bloom,px,.147,pz,.202*r,.159*r,a,0xff5c13,heat*.788,true,.347*gust);
      const ember = Math.sin(Math.PI*s);
      b.stamp(Shape.Flare,px+dx*drift,y+.388*ember,pz+dz*drift,
        .114*ember*scale,.283*ember*scale,a+.7*s,0xffe16d,.948*heat*ember,false,s);
    }
    const jet = i%3!==0;
    b.stamp(jet ? Shape.Cinder : Shape.Plume,px+dx*drift,y,pz+dz*drift,h,h*(jet ? .53 : .367),
      1.57-dx*.582+.179*Math.sin(t*6+i),jet ? 0xffac18 : 0xff6c13,heat*(1-s*s),false,1.37*s+u);
  }
}
