import { hash01 } from "../TrailSampler";
import { CHAIN_CONTACT_Y } from "../elements";
import type { VfxField, VfxVec3, VfxWeave } from "../types";
import type { VfxBudgetConfig } from "../limits";
import { InkBatch, Shape } from "./InkBatch";
import { drawWeaverSeal } from "./WeaverSeals";
import { etchOf, fieldInk, infusions, inkFor, lightOf, palette, signature, TAU, type Signature } from "./SpellInk";

const lifetime = { hit: .51, cast: .155, trigger: .37, explosion: .8, chain: .27, beam: .21 };
// 前 40 毫秒保留受击处短闪，随后复用同一片的额度照亮脚下。
const CONTACT_FLASH = .04;
export type PulseKind = keyof typeof lifetime;
type Ink = ReturnType<typeof inkFor>;

/** 由固定两端构造分支闪电。只对中段做噪声偏移，电弧永远落到真实命中点。 */
function arc(b: InkBatch, x: number,y: number,z: number, tx: number,ty: number,tz: number,
             c: Ink, seed: number, a: number, detail: number, progress: number): void {
  const dx = tx-x, dy = ty-y, dz = tz-z;
  if (!dx && !dy && !dz) return;
  const len = Math.max(.001,Math.hypot(dx,dz));
  // 折线逐段占两片。批次已有大量地纹或尾迹时，先省分叉，给后绘的弹心留空间。
  const fine = detail > .45 && b.quads < b.capacity*.41;
  const steps = Math.min(fine ? 18 : 8, Math.max(3,Math.ceil(len*3.8)));
  let px = x, py = y, pz = z;
  let joint = -1, filament = -1;
  const gold = c === palette.lightning;
  // 主弧的折点随同一颗种子小幅摆动。脉冲沿着连锁方向通过，不逐帧重抽整条路径。
  const scale = .87+(.15+.02*(b.stage ?? 0))*(b.gain ?? 1);
  // 最急的可接折角最多拉宽 sqrt(2/.58) 倍。留出 .096 的向下扰动，
  // 让从脚底抬到 .75 的连锁在脉冲峰值和不同机位下仍有离地间隙。
  const width = Math.min((gold ? .24 : .202)*scale,.237/Math.max(.1,Math.abs(b.upY)));
  const core = (gold ? .076 : .064)*scale;
  const pulse = Math.min(1,progress*1.85);
  let previous = 1;
  for (let i=1; i<=steps; i++) {
    const t = i/steps, k = i === steps ? 0 : Math.min(.8,len*.25)*Math.sin(Math.PI*t);
    const bend = hash01(seed+i)-.5;
    const sway = (bend+.114*Math.sin(seed+12*t-progress*16))*k;
    const heat = Math.max(0,1-4.2*Math.abs(t-pulse));
    const wide = 1+.17*heat;
    const nx = x+dx*t+sway*dz/len, ny = y+dy*t+k*(.5*hash01(seed-i)-.12), nz = z+dz*t-sway*dx/len;
    // 外晕沿折角共边，内线由固定的真实端点收窄。末端不会越过目标。
    const next = b.quads;
    b.line(px,py,pz,nx,ny,nz,width*previous,width*wide,c.ink,.84*a,c.ink,.84*a,joint);
    joint = next < b.quads ? next : -1;
    const wire = b.quads;
    b.line(px,py,pz,nx,ny,nz,core*previous,core*wide,previous>1.05 ? c.glint : c.light,a,
      wide>1.05 ? c.glint : c.light,a,filament);
    filament = wire < b.quads ? wire : -1;
    previous = wide;
    if (fine && i%4 === 2 && i<steps) {
      // 整条支叉从主弧折点分出。副枝只占原有的两片，不改变主弧的高度和端点。
      const offset = (bend<0 ? -1 : 1)*(.26+Math.abs(sway)*1.33)*scale;
      const ox = offset*dz/len+.139*dx/len, oz = -offset*dx/len+.139*dz/len;
      const screenY = .22*b.upY+oz*b.upZ;
      const extent = Math.hypot(ox,screenY);
      b.stamp(Shape.Fork,nx+.5*ox,ny+.11,nz+.5*oz,.56*extent,.16*scale+.08*extent,
        Math.atan2(screenY,ox),c.light,.94*a,false,seed*.2+i*.343+progress);
      const gleam = scale*(.234+.177*heat);
      b.stamp(Shape.Flare,nx,ny,nz,gleam,gleam*1.21,.3*seed,c.light,.61*a,false,t);
    }
    px = nx; py = ny; pz = nz;
  }
}

/** 短命效果只存一次性事件的数值副本。不创建逐粒子对象，位置由出生时间、初速度和加速度求值。 */
export class SpellPulse {
  x = 0;
  y = 0;
  z = 0;
  weight = 1;
  leading = true;
  overlap = 0;
  get reach() { return Math.min(2,this.radius*.77); }
  private fx = 0;
  private fy = 0;
  private fz = 0;
  private radius = 0;
  private pen = palette.arcane;
  private art?: Signature;
  private start = -1;
  private trace = false;
  target?: number;
  get pending(): boolean { return this.start<0; }
  private throwScale = 1;
  private seed = 0;
  private apertures = 1;
  private heading?: number;
  private shape?: Shape;
  private medium?: VfxWeave["medium"];
  kind: PulseKind = "hit";

  init(kind: PulseKind, pos: VfxVec3, element: string | undefined | null, radius: number, seed: number,
       from?: VfxVec3, heading?: number, shape?: Shape, medium?: VfxWeave["medium"], amount = 1, spellId?: string, target?: number): void {
    this.kind = kind;
    this.target = target;
    this.trace = kind === "hit" && target !== undefined;
    this.x = pos.x; this.y = pos.y; this.z = pos.z;
    this.fx = from?.x ?? pos.x;
    this.fy = from?.y ?? pos.y;
    this.fz = from?.z ?? pos.z;
    // 连锁传入的是对手脚底坐标，抬高到受击处可避免下垂的电弧没入地板。
    if (kind === "chain") {
      this.y = Math.max(CHAIN_CONTACT_Y, this.y);
      this.fy = Math.max(CHAIN_CONTACT_Y, this.fy);
    }
    this.art = kind === "hit" ? signature(spellId,element) : undefined;
    this.pen = this.art?.pen ?? inkFor(element);
    this.heading = heading;
    this.shape = shape;
    this.medium = medium;
    // 发射数来自实际事件。快速连发时仍只需一次绘制，极端构筑把八发以上合并为一圈。
    this.apertures = Number.isFinite(amount) ? Math.min(8,Math.max(1,Math.floor(amount))) : 1;
    this.radius = radius;
    this.start = -1;
    this.throwScale = 1;
    this.seed = hash01(seed)*TAU;
  }

  prepare(now: number): void {
    // 尾声的碎片不能一直压暗同点的下一轮命中。
    const life = this.start < 0 ? 1 : Math.max(0,1-(now-this.start)/lifetime[this.kind]);
    this.weight = life*life;
    this.leading = true;
  }

  /** 地表短痕在所有场边之前绘制。被新一击替换后不再重现，不另建余迹队列。 */
  afterlight(b: InkBatch, now: number, pressure: number): void {
    if (!this.leading) this.trace = false;
    if (!this.trace || this.pending) return;
    const t = (now-this.start-CONTACT_FLASH)/.36;
    if (t <= 0 || t >= 1) return;
    const heavy = this.shape === Shape.Hammer;
    const h = Math.max(0,this.y);
    const energy = (heavy ? 1.15 : 1)+.035*b.stage;
    const span = (.98+.11*Math.min(2,h))*energy;
    const fade = Math.min(1,12*t)*(1-t)*(1-.46*t);
    const level = (b.reduced ? .23 : b.vivid ? .61 : .54)*energy*fade;
    const alpha = level*(1-.47*pressure)*b.groundVisibility(this.x,this.z)/((1+.26*h*h)*(1+this.overlap));
    const kind = lightOf(this.pen)+(Shape.EmberTrace-Shape.EmberLight);
    b.stamp(kind,this.x,.056,this.z,span*1.2,span*(heavy ? .96 : .78),
      this.heading ?? this.seed,this.pen.ink,alpha,true,b.reduced ? 0 : t);
  }

  /** 只作用于短暂的光和碎屑。越拥挤越靠近原尺寸，所有落地边界单独取模拟半径。 */
  private accentScale(b: InkBatch): number {
    return 1+(.092+.024*(b.stage ?? 0))/(1+.86*this.overlap);
  }

  /**
   * 直击是有方向的短促碎裂。第一簇随入射方向飞出，第二簇错开几帧回卷。
   * 只用上一帧真实速度取方向，同帧产生并结束的弹体按事件种子展开。
   */
  private strike(b: InkBatch, age: number, t: number, quality: number): number {
    const {x,y,z,pen:c,seed} = this;
    const mark = this.art?.shape;
    const solar = mark === Shape.Sunburst, fork = mark === Shape.Thunderhead;
    const fire = c === palette.fire, ice = c === palette.ice || mark === Shape.RimeLance;
    const spark = c === palette.lightning || fork;
    const leaf = c === palette.poison, astral = c === palette.arcane;
    const heavy = this.shape === Shape.Hammer, needle = this.shape === Shape.Needle;
    const spinCut = this.shape === Shape.Kite || this.shape === Shape.Wheel;
    const medium = this.medium && infusions[this.medium];
    const heading = this.heading ?? seed;
    const facing = Math.atan2(Math.sin(heading)*b.upZ,Math.cos(heading));
    const a = 1-t, flash = a*a*a*a;
    const sign = solar ? Shape.Flare : fire ? Shape.Flame : ice ? Shape.Snow : spark ? Shape.Bolt : leaf ? Shape.Petal : Shape.Crescent;
    const whiteHeat = fire ? 0xffb230 : c.light;
    const accentScale = this.accentScale(b);
    const spray = 1+.62*(accentScale-1);
    // 短促点亮，避免连续普攻在受击目标上长期叠白。后段只亮外围碎片。
    if (this.target === undefined || age < CONTACT_FLASH)
      b.stamp(Shape.Glow,x,y,z,(heavy ? 1.24 : .91)*spray,.76*spray,facing,c.ink,.44*flash);
    const entry = heavy ? facing+Math.PI*.5 : solar ? facing+.33 : facing;
    // 先给方向明确的硬切，再散开。只保护一条短促的亮脊，不提高周围光晕或碎片的饱和度。
    const gain = b.gain;
    if (this.leading && !b.reduced && age < .114)
      b.gain = Math.max(gain,.87*Math.min(1,(.114-age)/.044));
    const snap = b.reduced ? flash : flash*(1+.52*Math.min(1,age/.046));
    // 用原来脚下的一片圆晕换掉落点上的均匀反光。近距离齐射仅最近一次产生穿出扇。
    if (this.leading && !b.reduced && age<.169) {
      const sweep=age/.169;
      const stretch = (needle ? 1.96 : heavy ? 1.82 : 1.51)*accentScale;
      b.stamp(Shape.ImpactFan,x,y,z,stretch,(heavy ? 1.59 : needle ? .94 : 1.12)*spray,
        facing,solar || fire ? 0xffd34d : c.light,(1-sweep*sweep)*(quality>.45 ? .95 : .73),false,sweep);
    }
    b.stamp(Shape.Flare,x,y,z,(needle ? 1.24 : heavy ? 1.03 : .86)*accentScale,(needle ? .27 : .41)*spray,
      entry+.08,whiteHeat,(b.reduced ? .51 : .89)*snap,false,seed/TAU+t,"chips");
    b.gain = gain;
    if (heavy || spinCut) {
      // 前方短促弧痕强调重击方向。轮刃的两道切口沿圆周收束。
      const r = (.43+(heavy ? .92 : .63)*(1-flash))*spray;
      b.stamp(heavy ? Shape.Kite : Shape.Crescent,x,y,z,r*.84,r*.77,facing+(heavy ? 0 : 1.57+t*4),
        heavy ? c.ink : c.light,.73*a*a,false,t,"chips");
      if (quality>.45 && spinCut) b.stamp(Shape.Crescent,x,y,z,r*.8,r*.8,facing-1.57+t*4,c.ink,a*a,false,t,"chips");
    }
    if (t<.4) {
      // 首击绽出弹心同源的元素纹，不同角度、不同介质也能认出母法术。
      const scale = (.45+.45*(1-flash))*accentScale;
      const spin = solar ? .86*t : ice ? .18*t : astral ? -1.8*t : leaf ? .98*t : 0;
      const heat = 1-t/.4;
      b.stamp(etchOf(c),x,y,z,scale*.81,scale*(fire ? .54 : leaf ? .68 : .798),facing+spin,
        mark !== undefined || fire ? c.ink : c.light,.837*heat,false,b.reduced ? 0 : t*2.4+seed/TAU,"chips");
      if (quality>.45 && this.overlap<1.5 && b.quads<b.capacity*.45) {
        // 没有新增飞行体。两瓣沿撞击面翻起，中央的短亮芯在碎片散开之前退去。
        const turn = seed*.017+.177*Math.sin(seed);
        // 所有直接命中都沿上一采样的入射轴压开一道短弧；同一步生灭时没有可信轴线。
        if (this.heading !== undefined && !spinCut && !heavy) {
          const d = scale*(.17+.48*(1-flash));
          const u = Math.cos(facing)*d, v = Math.sin(facing)*d;
          const rx = scale*(solar ? .66 : ice ? .32 : .49);
          const ry = scale*(b.vivid ? .95 : .76);
          b.stamp(Shape.AirCut,x+u,y+v*b.upY,z+v*b.upZ,rx,ry,facing,c.light,.874*heat,false,t*2,"chips");
          if (b.vivid && t>.042) {
            b.stamp(Shape.AirCut,x-u*.64,y-v*b.upY,z-v*b.upZ,rx*.92,ry*1.19,
              facing+Math.PI,c.ink,.78*heat,false,t*2,"chips");
          }
        }
        for (let side=-1; side<=1; side+=2) {
          const wing = facing+side*(solar ? 1.17 : fork ? 1.39 : ice ? .562 : heavy ? 1.38 : .818)+turn;
          const reach = scale*(fork ? .69 : ice ? .641 : .46);
          const ux = Math.cos(wing)*reach, uy = Math.sin(wing)*reach;
          const kind = solar ? Shape.Pinion : fire ? Shape.Cinder : ice ? Shape.IceVein :
            spark ? Shape.Fork : leaf ? Shape.Bramble : Shape.Flare;
          b.stamp(kind,x+ux,y+uy*b.upY,z+uy*b.upZ,scale*(fork ? .86 : .691),scale*(spark ? .382 : .227),
            wing+side*t,side<0 ? c.ink : whiteHeat,.879*heat,false,seed/TAU+.47*side+t*2,"chips");
        }
      }
    }
    // 满载时撤掉直击和爆破附带的短弧。真正的连锁仍由两端位置绘制。
    if (spark && !fork && quality>.45 && t<.39 && b.quads<b.capacity*.5 && this.overlap<3) {
      for(let i=0;i<2;i++){
        const angle = heading+(i ? 1 : -1)*(.67+.23*Math.sin(seed+i));
        const reach = (.69+.7*(1-flash))*this.throwScale;
        arc(b,x,y,z,x+Math.cos(angle)*reach,y+.14,z+Math.sin(angle)*reach,c,seed+i,1-t/.39,.3,t/.39);
      }
    }

    const count = Math.ceil(9*quality/(1+.42*this.overlap));
    let emitted = 0;
    for (let i=0; i<count; i++) {
      const spin = hash01(seed+i*7), energy = hash01(seed-i*5);
      const accent = i===0;
      const delay = accent ? 0 : .17*spin;
      if (t < delay) continue;
      emitted++;
      const phase = Math.max(0,(t-delay)/(1-delay));
      const fade = 1-phase;
      const travel = 1-fade*fade*fade;
      const twist = solar ? 1.24*phase : spinCut ? phase*2.64 : leaf ? phase*.94 : astral ? phase*1.71 : fire ? .18*Math.sin(6*phase+spin*TAU) : .09*phase;
      // 首簇随入射向前穿出，两侧碎片和反向剥落保留明确的接触点。
      const cone = this.heading !== undefined && !b.reduced && !spinCut && i<3;
      const sector = cone ? (i===0 ? 0 : i===1 ? .54 : -.43) : i*2.39996;
      const theta = heading + sector + (cone ? .29 : .46)*(spin-.5) + twist;
      // 非对称扇面。以击中点为原点，前向偏移不能用于修改命中中心或范畴。
      const push = travel*(solar ? .483 : fork ? .26 : needle ? .943 : ice ? .65 : .46)*this.throwScale;
      const d = (.52+.73*energy)*travel*(heavy ? 1.25 : solar ? .983 : needle ? .52 : 1)*this.throwScale*(cone ? 1.28 : 1);
      const dx = d*Math.cos(theta)+push*Math.cos(heading), dz = d*Math.sin(theta)+push*Math.sin(heading);
      const elapsed = phase*lifetime.hit;
      const lift = elapsed*((fire ? 2.31 : 1.53)+spin*2.3-elapsed*(fire ? 2.6 : ice ? 10.8 : 6));
      const px = x+dx, py = Math.max(.1,y+lift), pz = z+dz;
      const size = (accent ? .236+.089*spin : .077+.067*spin)*Math.sqrt(fade)*(heavy ? 1.16 : 1)*spray;
      const tilt = Math.atan2(dz*b.upZ+lift*b.upY,dx);
      const drop = medium && i%3===1 && !accent;
      const color = drop ? medium.color : fire ? (phase>.67 ? 0xff6a18 : accent ? 0xff9413 : spin>.49 ? whiteHeat : c.light)
        : accent ? c.light : spin>.6 ? c.glint : c.ink;
      const kind = drop ? medium.shape : accent ? sign :
        i%3===2 || (leaf && !cone) ? Shape.Speck : Shape.Splinter;
      const block = kind===Shape.Speck;
      if (i%2 && phase>.02 && phase<.62 && quality>.45) {
        const lag = Math.min(.31,(1-phase)*(cone ? .26 : .17));
        const scale = size*.35;
        b.stamp(Shape.Speck,px-lag*dx,Math.max(.08,py-lag*lift),pz-lag*dz,
          scale,scale,0,fire ? 0xff8c28 : c.ink,.85*fade,false,phase);
      }
      const angle = tilt + (ice ? .2 : fire ? .42 : 1.82)*phase*(spin-.5);
      const flicker = spark && !b.reduced ? .79+.21*Math.sin(61*age+spin*TAU) : 1;
      const stretch = drop ? .927 : accent ? 1.16 : block ? .53 : .94+1.14*fade;
      const width = drop ? .624 : accent ? (fire ? .31 : .68) : block ? .53 : .43;
      b.stamp(kind,px,py,pz,size*stretch,size*width,block ? 0 : angle,
        color,flicker*Math.min(1,Math.sqrt(fade)*(.31+2.8*travel)),false,spin+phase*1.7,
        accent || drop ? "chips" : false);
    }
    return emitted;
  }

  draw(b: InkBatch, now: number, quality: number, budget: VfxBudgetConfig): number {
    if (this.start < 0) {
      // 只在首次绘制时读出抛射力度。后续命中可以压低亮度和尺寸，
      // 不会把已经飞出去的碎片拉回爆心，也不会改变冰粒的落地时刻。
      this.start = now;
      this.throwScale = 1+.62*(this.accentScale(b)-1);
    }
    const age = now - this.start, t = age/lifetime[this.kind];
    if(t >= 1) return -1;
    if (this.kind === "hit") return this.strike(b,age,t,quality);
    const {x,y,z,pen:c,seed,radius:r} = this;
    const medium = this.medium && infusions[this.medium];
    const a = 1-t, flash = a*a*a, spread = 1-flash;
    const full = quality > .45;
    const scale = this.accentScale(b);
    const size = r*(.37+.63*spread);
    if (this.kind === "chain" || this.kind === "beam") {
      let emitted = 0;
      if (this.kind === "beam") {
        const dx = x-this.fx, dy = y-this.fy, dz = z-this.fz;
        // 折光点面向相机，沿屏幕投影限长。纵深方向也不会越过束线两端。
        const projected = dy*b.upY+dz*b.upZ;
        const facing = Math.atan2(projected,dx);
        const length = Math.hypot(dx,projected);
        // 明亮窄脊先贯通，外层色带稍后收束。低档仍只用两条线。
        const width = scale*a*(.87+.13*flash);
        b.line(this.fx,this.fy,this.fz,x,y,z,.469*width,.323*width,c.tail,.91*a,c.ink,a);
        b.line(this.fx,this.fy,this.fz,x,y,z,.135*width,.091*width,c.light,a,c.glint,a);
        if (full && length > .001) {
          const shape = c === palette.fire ? Shape.Flame : c === palette.lightning ? Shape.Bolt
            : c === palette.poison ? Shape.Petal : c === palette.ice ? Shape.Crystal : Shape.Kite;
          for (let i=0; i<5; i++) {
            // 五个折光点各自在一段内前进；不回绕，不越过实际截断处。
            const f = .065+.182*i+.142*spread;
            b.stamp(shape,this.fx+dx*f,this.fy+dy*f,this.fz+dz*f,
              Math.min(.414*scale,length*.055),.297*a*scale,facing,i%2 ? c.light : c.ink,a,false,t,"chips");
            if (b.quads<b.capacity*.51 && !(i%2)) {
              const ray = c===palette.lightning ? Shape.Fork : Shape.Flare;
              b.stamp(ray,this.fx+dx*f,this.fy+dy*f,this.fz+dz*f,
                Math.min(.51*scale,length*.055),.481*a*scale,facing,c.light,.747*a,false,t+.14*i,"chips");
            }
            emitted++;
          }
          // 收束的亮脊只沿真实光束移动。局部风弧宽度也限制在投影两端以内。
          if (b.quads<b.capacity*.46 && this.overlap < 2) {
            const f = .167 + .661*spread;
            const aperture = Math.min(length*.096,.38*scale);
            b.stamp(Shape.AirCut,this.fx+dx*f,this.fy+dy*f,this.fz+dz*f,
              aperture,aperture*(b.vivid ? 1.99 : 1.57),facing,c.glint,.89*a,false,t,"chips");
          }
        }
      } else {
        const flicker = b.reduced ? .8 : .84+.16*Math.cos(age*66+seed);
        arc(b,this.fx,this.fy,this.fz,x,y,z,c,seed,a*flicker,quality,t);
      }
      b.stamp(Shape.Flare,x,y,z,1.16*a*scale,.93*a*scale,seed,c.light,a,false,t,"chips");
      b.stamp(Shape.Glow,x,y,z,scale,scale,0,c.ink,a);
      return emitted;
    }

    const cast = this.kind === "cast", burst = this.kind === "explosion", trigger = this.kind === "trigger";
    const ring = r*(.18+.82*spread);
    if (burst) {
      // 地面脚印只表明真实作用半径。扩散尘锋另行衰减，不让垂直光圈遮住敌人。
      b.stamp(Shape.Circle,x,.061,z,r,r,0,c.light,.344*a,true);
      b.stamp(Shape.Dust,x,.076,z,ring,ring,seed+spread*.15,c.light,.938*a,true);
      if (full) b.stamp(Shape.Glow,x,.068,z,r,r,0,c.ink,.58*a,true);
    }
    if (cast || trigger) {
      // 扳扣释放时，光环按载荷数裂开。瓣片只标记释放，不外推子弹的实际落点。
      const start = this.heading === undefined ? seed : Math.atan2(Math.sin(this.heading)*b.upZ,Math.cos(this.heading));
      const turn = start + spread*(trigger ? .52 : -.41);
      const teeth = (this.apertures-1 + t*.996)/8;
      const iris = r*scale*(.29+.44*spread);
      b.stamp(Shape.Aperture,x,trigger ? y : .061,z,iris,iris,turn,c.light,(cast ? .39 : .76)*a*a,!trigger,teeth);
      const petals = Math.min(full ? (trigger ? 8 : 5) : 3, this.apertures * 2 + 1);
      for (let i=0; i<petals; i++) {
        const theta = turn+i*TAU/petals+spread*(trigger ? 1.13 : -.3);
        const d = iris*(trigger ? .94 : .57);
        const drop = trigger && medium && i%2;
        b.stamp(drop ? medium.shape : trigger ? c.speck : Shape.Crystal,
          x+Math.cos(theta)*d,y+Math.sin(theta)*d*b.upY,z+Math.sin(theta)*d*b.upZ,
          r*scale*(trigger ? .38 : .27)*a,r*scale*(drop ? .21 : .112),theta+.64*a,
          drop ? medium.color : i%2 ? c.light : c.glint,a,false,t,"chips");
      }
      b.stamp(Shape.Glow,x,y,z,r*scale,r*scale,0,c.ink,.62*a);
      b.stamp(etchOf(c),x,y,z,r*scale*.85*a,r*scale*.65*a,turn,c.light,.87*flash,false,t,"chips");
      return petals;
    }

    // 爆燃从模拟中心绽开，先亮内核，再向已知范围推进。不在同一点叠满大面积白光。
    const spray = 1+.61*(scale-1);
    const focus = Math.min(1.21,r*.58)*spray;
    b.stamp(Shape.Glow,x,y,z,focus*1.67,focus*1.67,0,c.ink,.793*a*a);
    b.stamp(Shape.Flare,x,y,z,focus*1.97,focus*1.16,seed+spread*.2,c.light,.87*flash,false,t,"chips");
    const face = this.heading === undefined ? seed : Math.atan2(Math.sin(this.heading)*b.upZ,Math.cos(this.heading));
    const ice = c === palette.ice, fire = c === palette.fire, electric = c === palette.lightning;
    const bud = fire || c === palette.poison;
    const heart = focus*(.51+.79*spread);
    b.stamp(bud ? Shape.Bloom : etchOf(c),x,y,z,heart,heart*(bud ? .91 : .72),
      face,fire ? 0xff7310 : bud ? c.ink : c.light,.943*a*a,false,t,"chips");
    if (full && b.quads<b.capacity*.45 && this.overlap<2 && t<.52) {
      // 外壳从低处展开；内核先亮再退，相邻爆破只保留各自的颜色。
      const h = (1-t/.52)*heart*(1+.25*Math.sin(t*6));
      const shape = fire ? Shape.Cinder : ice ? Shape.Snow : electric ? Shape.Discharge : etchOf(c);
      b.stamp(shape,x,y+focus*.157*spread,z,h*.957,h*.715,
        fire ? Math.PI*.5+.23*Math.cos(seed) : face,fire ? 0xffda50 : c.light,.983*(1-t/.52),false,t*1.97,"chips");
    }
    if (full && this.overlap<1.5 && t>.06 && t<.51 && b.quads<b.capacity*.44) {
      // 从落地尘锋内侧翻起两道带色料的薄浪。外沿始终收在真实半径里，中央快速留白。
      const pulse = (t-.06)/.45, crest = Math.sin(pulse*Math.PI);
      const reach = ring*.63, edge = Math.min(.48,ring*.173);
      for (let side=-1; side<=1; side+=2) {
        const a = face+side*(1.54+.69*pulse);
        const dx = Math.cos(a), dz = Math.sin(a), lift = edge*crest;
        b.stamp(Shape.AirCut,x+dx*reach,.09+lift,z+dz*reach,edge,1.52*edge,
          Math.atan2(dz*b.upZ+.36*b.upY,dx),side<0 ? c.light : c.ink,crest*(b.vivid ? .89 : .71),false,pulse);
      }
    }
    if (electric && full && t < .46 && b.quads<b.capacity*.5 && this.overlap<3) {
      for (let j=0; j<3; j++) {
        const dir = seed+j*TAU/3;
        arc(b,x,y,z,x+Math.cos(dir)*size,y+.2,z+Math.sin(dir)*size,c,seed+j,1-t/.46,.38,t/.46);
      }
    }
    const count = Math.min(budget.maxExplosionDebris, Math.ceil(20*quality/(1+.48*this.overlap)));
    let emitted = 0;
    for (let i=0; i<count; i++) {
      // 黄金角散布，按事件种子改变切向初速度和落地时刻。
      const spin = hash01(seed+i*7), theta = seed+2.39996*i+.27*spin;
      const delay = i%5 === 0 ? 0 : .03+.15*spin;
      if (t < delay) continue;
      emitted++;
      const elapsed = (t-delay)*lifetime.explosion;
      const fraction = (t-delay)/(1-delay);
      const travel = 1-(1-fraction)**3;
      const velocity = .51+.46*hash01(i*3+seed);
      const drift = c === palette.poison ? Math.sin(t*6+theta)*.27 : fire ? Math.sin(t*5+theta)*.13 : 0;
      const d = r*(.13+.87*travel)*velocity, dx = Math.cos(theta+drift), dz = Math.sin(theta+drift);
      const gravity = fire ? 2.1 : ice ? 8.8 : 5.3;
      const rise = 1.7+spin*3.1+.69*(this.throwScale-1);
      const lift = rise*elapsed-gravity*elapsed*elapsed;
      let height = y+lift;
      if (ice && height<.09) {
        // 冰霰落在地面后只反跳一次。系数为纵向入射速度的 28%。
        const incoming = Math.sqrt(rise*rise+4*gravity*Math.max(0,y-.09));
        const after = elapsed-(rise+incoming)/(2*gravity);
        height = .09+Math.max(0,after*(.28*incoming-gravity*after));
      }
      height = Math.max(.09,height);
      const rx = Math.min(.312,r*.144)*(.49+.911*spin)*(.41+.59*a)*spray;
      const ry = c === palette.arcane || electric ? rx*.78 : rx*.419;
      const px = x+d*dx, pz = z+d*dz;
      if(full && i%2 && t<.58) {
        if (i%6===1) {
          // 每第三条碎片拖线改画一团主形。团簇跟随同一枚碎片的方向、腾升和收尾。
          const f = Math.min(1,fraction/.51), fan = Math.sin(Math.PI*Math.sqrt(f));
          const offset = .606*d, rise = Math.max(.081,y+lift*.663);
          const size = Math.min(.426*r,1.126)*(.478+.386*spin+.217*fan)*spray;
          const phi = Math.atan2(dz*b.upZ+lift*b.upY,dx);
          const plume = fire && i%4!==1;
          const shape = plume ? Shape.Cinder : bud ? Shape.Bloom : electric ? Shape.Fork : ice ? Shape.IceVein : Shape.Aster;
          const color = fire ? (plume ? 0xffb722 : 0xff4b13) : ice || electric ? c.light : c.ink;
          b.stamp(shape,x+dx*offset,rise,z+dz*offset,size*(plume ? 1.176 : 1),
            size*(plume ? .634 : ice ? .411 : electric ? .574 : .918),phi+.18*spin,color,.951*fan,false,f*.999,"chips");
        } else {
          const drag = Math.min(d,.3*r*flash*spray);
          b.line(px,height,pz,px-drag*dx,height-lift*.17,pz-drag*dz,rx*(fire ? .214 : .361),.005,
            fire ? 0xffeb89 : c.light,a,c.tail,a*.24);
        }
      }
      const drop = medium && i%3===1;
      // 速度越快，熔屑越细长。少量炽红焰尖之间穿插金丝和碎星，冷却时收短。
      const shard = drop ? medium.shape : fire ? i%7===0 ? Shape.Flame : i%3===1 ? Shape.Cinder : Shape.Flare
        : ice ? i%5===0 ? Shape.Snow : Shape.IceVein : electric && i%3===1 ? Shape.Fork : c.speck;
      const tint = drop ? medium.color : fire ? t>.58 ? 0xff7515 : shard===Shape.Flame ? 0xff6917
        : i%3 ? 0xffc324 : 0xffed98 : i%3 ? c.light : c.glint;
      const heading = Math.atan2(dz*b.upZ+(rise-2*gravity*elapsed)*b.upY*.19,dx);
      const length = fire && !drop ? rx*(1.04+.769*(1-fraction)) : rx;
      const width = drop ? rx*.696 : shard===Shape.Snow ? rx : fire ? rx*(shard===Shape.Flame ? .193 : .406) : ry;
      b.stamp(shard,px,height,pz,length,width,heading+t*(spin-.5)*(fire ? 1.38 : 4),
        tint,Math.sqrt(a)*(.74+.26*a),false,spin+fraction,"chips");
    }
    return emitted;
  }
}

const fieldMotion = {
  burn:    { outline: Shape.Circle,  pattern: Shape.Hearth,  speed: .61 },
  frost:   { outline: Shape.Seal,    pattern: Shape.Floe,    speed: .36 },
  venom:   { outline: Shape.Venom,   pattern: Shape.Toxin,   speed: .43 },
  storm:   { outline: Shape.Storm,   pattern: Shape.Thunder, speed: 1.18 },
  gravity: { outline: Shape.Vortex,  pattern: Shape.Sink,    speed: .84 },
  mend:    { outline: Shape.Blossom, pattern: Shape.Remedy,  speed: .33 },
} as const;

/** 作用半径完全来自战斗快照。坍缩的引力环、向上生长的治愈花和折线风暴各有独立动势。 */
export function fieldSeal(b: InkBatch, f: VfxField, quality: number, clarity: number, pressure = 0): void {
  const {x,z} = f.position, r = f.radius, age = f.age;
  const c = fieldInk[f.kind], inward = f.kind === "gravity";
  const motion = fieldMotion[f.kind], seed = hash01(f.id);
  const phase = seed*TAU+age*(inward ? -1.9 : .64);
  const left = Math.min(1, Math.max(0, (f.lifetime-age)*4));
  if (!left) return;
  const fade = left*left*(3-2*left);
  // clarity² 是局部重叠数的倒数。叠放时先减薄铺色，窄边单独保底。
  // 边界和地纹共用同一片，末段只退亮度。低动态下内纹固定，保留真实到期时间。
  const edge = (.50+.47*clarity*clarity)*fade;
  const fill = (.26+.36*clarity)*clarity*(1-.38*pressure);
  const a = .84*clarity*fade*(1-.48*pressure);
  const fieldPhase = seed+(b.reduced ? 0 : age*motion.speed);
  b.stamp(motion.outline,x,.074,z,r,r,0,c.light,edge,true,fieldPhase,motion,fill);
  // 刚落地先报范围。持续期保留场型和准确外沿，让后续飞弹与敌人穿行。
  const onset = Math.max(0,1-age/.39);
  drawWeaverSeal(b, f, quality, clarity*(.58+.34*onset)*(1-.41*pressure));
  const count = quality*clarity > .45 ? (pressure > .5 ? 3 : 5) : 2;
  const scale = .76+.19*onset;
  for (let i=0; i<count; i++) {
    const t = (age*(inward ? 1.15 : .84)+i*.618)%1;
    const roll = hash01(i+f.id);
    const dir = phase+i*TAU/count+(inward ? -t*2.1 : .086*Math.sin(6*t+i));
    const radius = r*(inward ? .856*(1-t) : .425+.315*roll);
    const size = Math.min(.369,r*.142)*Math.sin(Math.PI*t)*(.789+.34*roll)*scale;
    const px = x+Math.cos(dir)*radius, pz = z+Math.sin(dir)*radius;
    const height = f.kind === "frost" ? .16 : .13+t*(f.kind === "mend" ? 1.34 : .66);
    if (f.kind==="venom" && i%2===0) {
      const mist = Math.min(.29*r,.88)*(.63+.37*t);
      b.stamp(Shape.Mist,px,.11+.31*t,pz,mist,mist*.67,dir*.36,c.light,a*.74*Math.sin(Math.PI*t));
      continue;
    }
    if (f.kind === "storm" && i === 0 && quality*clarity > .45) {
      const charge = .5+.5*Math.sin(age*12+f.id);
      arc(b,px,height+.36,pz,px-.34*radius*Math.cos(dir),.15,pz-.34*radius*Math.sin(dir),
        c,f.id,a*(.51+.49*charge),.3,(age*1.18)%1);
    }
    const flame = f.kind==="burn", ice = f.kind==="frost", spark = f.kind==="storm";
    const fleck = ice ? i%3===0 ? Shape.Snow : Shape.IceVein : flame ? i%3 ? Shape.Cinder : Shape.Plume
      : inward && i%3===0 ? Shape.Crescent : spark ? i%2 ? Shape.Fork : Shape.Flare : c.speck;
    const angle = flame ? Math.PI*.5+.411*Math.sin(dir+t*5) : f.kind==="mend" ? .35*Math.sin(dir+t)
      : ice ? 1.57-.571*Math.cos(dir) : dir+(inward ? 1.57 : 0);
    const hh = flame ? .12+size*1.42 : ice ? .11+size*.71 : height;
    const tint = flame ? (i%2 ? c.ink : c.light) : ice || spark || inward ? (i%3 ? c.light : c.glint) : c.glint;
    b.stamp(fleck,px,hh,pz,size*(flame ? 1.91 : spark ? 1.658 : 1.33),
      size*(inward || fleck===Shape.Snow ? 1.18 : flame ? .816 : .67),angle,tint,a,false,t+roll,"chips");
    if (f.kind === "mend") b.stamp(Shape.Petal,px,height,pz,size*1.3,size*.5,Math.PI/2,c.light,a,false,t,"chips");
  }
}
