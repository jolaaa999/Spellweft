import { DEFAULT_MAX_STEP, MAX_FRAME_DT, SPEED_STEP_MARGIN, hash01 } from "../TrailSampler";
import type { VfxProjectileState, VfxTier, VfxWeave } from "../types";
import type { LinkFrame } from "../../game/draft/resonance/types";
import { InkBatch, Shape } from "./InkBatch";
import { plumage } from "./Plumage";
import { etchOf, fieldInk, infusions, inkFor, palette, signature, TAU, type Signature } from "./SpellInk";

export { etchOf, fieldInk, infusions, inkFor, palette, TAU } from "./SpellInk";

function elementMark(element: string): Shape {
  switch (element) {
    case "fire": return Shape.Flame;
    case "ice": return Shape.Crystal;
    case "lightning": return Shape.Bolt;
    case "poison": return Shape.Petal;
    default: return Shape.Pearl;
  }
}

/** 先认实际弹道，再认载体。基础卡即使没有织法修正，也有自己的剪影。 */
export function silhouette(id: string, element: string, w?: VfxWeave): Shape {
  switch (w?.motion) {
    case "return": return Shape.Kite;
    case "orbit": return Shape.Wheel;
    case "mine": return Shape.Seed;
    case "beam": return Shape.Needle;
  }
  if (w?.dig || (w?.push ?? 0) >= 2) return Shape.Hammer;
  if (w?.motion === "accelerate") return Shape.Needle;
  if (w?.bounces) return Shape.Wheel;
  if (id === "skill.frost.shard") return Shape.Kite;
  if (id === "skill.storm.fork") return Shape.Bolt;
  if (id === "skill.ember.spark") return Shape.Flame;
  if (w?.medium) return Shape.Drop;
  if (w?.split || w?.field === "mend") return Shape.Seed;
  if (w?.pierce) return Shape.Needle;
  switch (id) {
    case "spell.spitter": return Shape.Drop;
    case "spell.rubber": return Shape.Wheel;
    case "spell.heavy": case "spell.quarry": return Shape.Hammer;
    case "spell.spore": return Shape.Seed;
    case "spell.spark_bolt": case "spell.thorn": case "spell.icicle": return Shape.Needle;
    default: return elementMark(element);
  }
}

const HISTORY = 30;
// 间断阈值跟 WakeMeter 保持一致。连贯运动时可让低速弹的有色尾尖多保留几帧。
const BREAK_AFTER = .28;
const TAIL_LIFE = .203;
export const COST = { full: 14, lite: 5, minimal: 0 };

/** 主流的相邻片段共享端点色，不再每小段从头重播一次渐变。 */
function shade(a: number, b: number, t: number): number {
  const u = 1-t;
  const r = (a >>> 16)*u + (b >>> 16)*t;
  const g = ((a >> 8) & 255)*u + ((b >> 8) & 255)*t;
  return (r << 16) | (g << 8) | ((a & 255)*u + (b & 255)*t);
}

/** 一个弹体一个可回收轨迹。只记模拟给出的真实坐标，轨迹装饰随年龄偏移，核心绝不偏移。 */
export class SpellFlight {
  private readonly path = new Float32Array(4 * HISTORY);
  private head = 0;
  private length = 0;
  private angle = 0;
  private slope = 0;
  private radius = .25;
  private seed = 0;
  private motion: VfxWeave["motion"];
  medium: VfxWeave["medium"];
  shape = Shape.Pearl;
  private shell?: Shape;
  private progress = 0;
  private homing = false;
  private chain = 0;
  private split = 0;
  private leech = false;
  private pierce = false;
  private accent = 0;
  private pen = palette.arcane;
  private art?: Signature;
  private lastAge = 0;
  private lastTime = 0;
  private lastSpeed = 0;
  private linked = false;
  element = "";
  spellId = "";
  tier: VfxTier = "minimal";
  stamp = 0;
  active = false;
  readonly weight = 1;
  overlap = 0;
  headCopies = 0;

  /** 同心但不同轨道、不同形状或不同元素的弹头仍各自保留主色。 */
  sameHead(other: SpellFlight): boolean {
    return this.spellId === other.spellId && this.element === other.element &&
      this.shape === other.shape && this.medium === other.medium && this.radius === other.radius &&
      this.angle === other.angle && this.slope === other.slope && this.y === other.y && this.z === other.z &&
      this.shape !== Shape.Wheel && this.shape !== Shape.Seed;
  }

  get x() { return this.path[this.head]; }
  get y() { return this.path[this.head+1]; }
  get z() { return this.path[this.head+2]; }
  get reach() { return this.radius*1.56; }

  get heading(): number | undefined {
    return this.active && this.lastSpeed > .01 ? this.angle : undefined;
  }

  reset(p: VfxProjectileState): void {
    this.head = this.length = this.lastAge = this.lastSpeed = 0;
    this.active = true;
    this.element = p.element;
    this.spellId = p.spellId;
    this.linked = p.spellId.startsWith("weft.");
    this.art = signature(p.spellId,p.element);
    this.pen = this.art?.pen ?? inkFor(p.element);
    let hash = 0;
    for (let i=0; i<p.spellId.length; i++) hash = Math.imul(hash, 31) + p.spellId.charCodeAt(i);
    this.seed = hash01((hash+p.id) % 100000) * TAU;
    this.angle = this.seed;
    this.slope = 0;
    this.overlap = this.headCopies = 0;
    const field = p.weave?.field;
    this.accent = p.weave?.leech ? 0xff6595 : field ? fieldInk[field].light
      : shade(this.pen.ink,this.pen.light,.38+.51*hash01(hash % 100000));
  }

  /** 只显示载体此刻仍有的载荷。计时与消散进度跟模拟年龄走，释放后不再发亮。 */
  private readCarrier(p: VfxProjectileState): void {
    const w = p.weave;
    this.motion = w?.motion;
    this.medium = w?.medium;
    this.shape = silhouette(p.spellId,p.element,w);
    this.homing = p.homing;
    this.split = w?.split ?? 0;
    this.chain = w?.chain ?? 0;
    this.leech = !!w?.leech;
    this.pierce = !!w?.pierce;
    this.shell = undefined;
    this.progress = 0;
    const payload = p.payload;
    if (!payload || p.triggered) return;
    this.shell = Shape.Clasp;
    if (typeof payload !== "object" || !("conditions" in payload) || !Array.isArray(payload.conditions)) return;
    for (const condition of payload.conditions) {
      if (condition?.kind === "timer" && Number.isFinite(condition.atSeconds) && condition.atSeconds > 0) {
        this.shell = Shape.Fuse;
        this.progress = Math.min(1,p.age/condition.atSeconds);
        return;
      }
      if (condition?.kind === "expire") {
        this.shell = Shape.Husk;
        this.progress = p.lifetime && p.lifetime > 0 ? Math.min(1,p.age/p.lifetime) : 0;
      }
    }
  }

  sample(p: VfxProjectileState, time: number): void {
    this.readCarrier(p);
    const {x,y,z} = p.position, v = p.velocity;
    const speed = Math.hypot(v.x,v.y,v.z);
    if (speed > .01) {
      this.angle = Math.atan2(v.z,v.x);
      this.slope = v.y/Math.max(.01,Math.hypot(v.x,v.z));
    }
    this.radius = Math.min(.7, Math.max(.2,p.radius));
    const path = this.path, head = this.head;
    let next = this.length > 0;
    if (this.length) {
      // 掉帧和高刷屏下两次 render 的时间差不代表弹丸实际前进了几个模拟步。
      const dt = Math.min(MAX_FRAME_DT, Math.max(time-this.lastTime,p.age-this.lastAge));
      const limit = Math.min(DEFAULT_MAX_STEP, Math.max(.35, Math.max(speed,this.lastSpeed)*dt*SPEED_STEP_MARGIN));
      const distance = Math.hypot(x-path[head], y-path[head+1], z-path[head+2]);
      if (distance > limit || p.age < this.lastAge || time-this.lastTime > BREAK_AFTER) {
        this.length = 0;
        next = false;
      } else if (distance < .0001) {
        // 地雷停驻或渲染帧之间未推进模拟。不能把最后一截尾迹的出生时间反复刷新。
        this.lastAge = p.age;
        this.lastSpeed = speed;
        return;
      } else {
        // 最后一段可以伸长，前一个锚点不移动。慢弹的小步也能累计到下次采样距离。
        const base = (head+path.length-4)%path.length;
        next = dt >= .0001 && (this.length < 2 ||
          Math.hypot(path[head]-path[base],path[head+1]-path[base+1],path[head+2]-path[base+2]) >= .085);
      }
    }
    if (next) this.head = (head + 4) % path.length;
    if (next || !this.length) this.length = Math.min(HISTORY, this.length + 1);
    path[this.head] = x;
    path[this.head+1] = y;
    path[this.head+2] = z;
    path[this.head+3] = this.lastTime = time;
    this.lastAge = p.age;
    this.lastSpeed = speed;
  }

  expired(now: number): boolean {
    return !this.active && (this.tier === "minimal" || this.length < 2 || now-this.lastTime > TAIL_LIFE);
  }

  /** 先铺柔光，最后绘制实心轮廓。尾流和命中产生的笔触不能覆盖仍在飞行的弹心。 */
  halo(batch: InkBatch, now: number, pressure = 0): void {
    if (this.tier === "minimal") return;
    const { x,y,z,pen:c,radius:r } = this;
    // 首帧或断点只画局部光晕。轮廓成长幅度大于柔光，避免把场景一起照白。
    const aura = this.length > 1 ? (.06+.012*(batch.stage ?? 0))/(1+this.overlap) : 0;
    const pulse = (1+aura)*(batch.reduced ? 1 : 1+.071*Math.sin(this.seed+now*11));
    const heavy = this.shape === Shape.Hammer;
    const speed = Math.min(1,this.lastSpeed/60);
    const cross = heavy ? 2.14 : 1.91-.33*speed;
    const tilt = Math.atan2(Math.sin(this.angle)*batch.upZ+this.slope*batch.upY,Math.cos(this.angle));
    batch.stamp(Shape.Glow,x,y,z,(2.21+.39*speed)*r*pulse,cross*r*pulse,tilt,c.ink,(heavy ? .65 : .54)*(1-.48*pressure));
    if (pressure < .58 && (this.tier === "full" || heavy)) {
      // 弹体越高，地面散光越宽、越淡。投影不带瞄准预判，只追随真实位置。
      const h = Math.min(2,Math.max(0,y));
      const footprint = (1.68+.32*h)*r;
      batch.stamp(Shape.Glow,x,.056,z,footprint,footprint,0,c.ink,.33-.093*h,true);
    }
    if (this.motion === "mine") batch.stamp(Shape.Seal,x,.067,z,1.85*r,1.85*r,now*.83,this.accent,.69,true);
  }

  /** 简化档仅取最近数个真实采样点。双线在前缘交会，减速、瞬移或停驻时撤去。 */
  glimmer(batch:InkBatch, now:number):void {
    if (this.tier!=="minimal" || !this.active || this.length<2 || this.lastSpeed<.1 || this.overlap>2.8) return;
    const fade=1-Math.max(0,now-this.lastTime)/.112;
    if (fade<=0) return;
    const last=(this.head+this.path.length-4*Math.min(5,this.length-1))%this.path.length;
    const {x,y,z,pen:c}=this;
    const dx=this.path[last]-x,dy=this.path[last+1]-y,dz=this.path[last+2]-z;
    const span=Math.hypot(dx,dy,dz);
    if (span<.095) return;
    const part=Math.min(1,1.15/span);
    const w=this.radius*(.51+.016*batch.stage);
    batch.line(x,y,z,x+dx*part,y+dy*part,z+dz*part,w,.018,c.ink,.81*fade,c.tail,.022);
    const t=part*.78;
    batch.line(x,y,z,x+dx*t,y+dy*t,z+dz*t,w*.32,.004,c.glint,.94*fade,c.light,.087);
  }

  core(batch: InkBatch, now: number, chord: LinkFrame | null = null, pressure = 0): void {
    const { x,y,z,pen:c,radius:r,shape } = this;
    const angle = Math.atan2(Math.sin(this.angle)*batch.upZ+this.slope*batch.upY,Math.cos(this.angle));
    const phase = this.seed + (batch.reduced ? 0 : now*6);
    const speed = Math.min(1,this.lastSpeed/72);
    const minimal = this.tier === "minimal", full = this.tier === "full";
    const medium = this.medium && infusions[this.medium];
    const wheel = shape === Shape.Wheel, kite = shape === Shape.Kite;
    const needle = shape === Shape.Needle, hammer = shape === Shape.Hammer;
    const pod = shape === Shape.Seed, drop = shape === Shape.Drop;
    const spark = this.element === "lightning", flame = c === palette.fire, ice = this.element === "ice";
    const dart = needle && spark, bolt = shape === Shape.Bolt;
    const ray = this.spellId === "gift.skill.nova";
    const jet = flame && (shape === Shape.Flame || needle);
    const briar = c===palette.poison && (pod || needle || shape===Shape.Petal);
    const turn = wheel ? phase*1.66 : pod ? phase*.41 : angle;
    const swirl = this.seed/TAU+(batch.reduced ? 0 : this.lastAge*(spark ? 2.61 : this.homing ? 2.8 : 1.9));
    // 法术身份不覆盖弹道修正。改成水滴、旋轮、重锤等时，基础牌仅在内部发光。
    const head = needle || bolt ? this.art?.shape : undefined;
    const solar = head === Shape.Sunburst, fork = head === Shape.Thunderhead, lance = head === Shape.RimeLance;
    // 对应 Flux 的焰、冰、雷、毒、奥术与治愈分支。回旋、反弹和介质只能改形，不能改元素。
    const material = solar || flame ? 1 : ice ? 2 : spark ? 3 : this.element === "poison" ? 4 : c===palette.mend ? 6 : 5;
    // 完全重合且同向的副本只加少量颜色。第一枚保持原覆盖，一旦分离各自恢复。
    const coat = 1 / ((1 + this.headCopies) * (1 + this.headCopies));
    // 连发时只收起边饰。弹心保持实色和模拟坐标，宽度不借共鸣阶位反复放大。
    const stage = batch.stage ?? 0;
    const bloom = minimal ? 1 : 1+.061/(1+this.overlap);
    // 压力高时让装饰先退。细冰梭和回旋刃仍维持可辨识的宽度。
    const scale = (1.13 + .031*stage - .042*pressure)/(1+.022*Math.min(3,this.overlap));
    const w = r*bloom*scale*(ray ? .866 : briar ? .85 : needle && ice ? .9 : 1);
    // 起手先挤压，约 80ms 拉至峰值，160ms 恢复。只伸缩轮廓，不外推真实弹心。
    const launch = !batch.reduced && !minimal && this.lastAge<.16 && this.lastSpeed>.01 && !wheel && !pod
      ? Math.sin(this.lastAge*19.635)*(.052+.083*speed) : 0;
    const length = (solar ? 1.74+.77*speed : fork ? 2.16+.78*speed : lance ? 2.14+1.23*speed
      : ray ? 1.984+.097*Math.sin(phase) : needle ? 1.83+1.32*speed : hammer ? 1.52+.28*speed
      : kite ? 1.28 : pod || wheel ? 1.55 : bolt ? 2.06+.43*speed : 1.64+.44*speed)*(1+launch);
    const width = (solar ? 1.51 : fork ? 1.66 : lance ? 1.076 : ray ? .829
      : dart ? 1.24 : needle ? ice ? .966 : .827 : kite ? 1.59 : pod || wheel ? 1.49
      : hammer ? 1.32 : drop || shape === Shape.Pearl ? 1.36 : bolt ? 1.43 : 1.15)*(1-.61*launch);
    // 底色与内刻分开。低档的单片电光沿用亮色，其他实体保留饱和的元素色。
    const tone = drop && medium ? medium.color : minimal && (dart || bolt) ? c.light : c.ink;
    const detail = full && pressure < .75 && this.overlap < 2 && batch.quads < batch.capacity*.59;
    // 低画质仅在前两枚轻量弹上保留绚丽档的主高光和一层掠风，不给极简档追加顶点。
    const shine = detail || (batch.vivid && !minimal && pressure < .58 && this.overlap < 1.5 && batch.quads < batch.capacity*.41);
    const forward = Math.cos(angle), vertical = Math.sin(angle);
    if (detail && flame && !ray && this.length > 1 && this.lastSpeed > .01) {
      // 低温红焰包住高温焰芯。两股喷焰都朝向尾流，回旋时随实际朝向翻转。
      const back = w*(1.46+.141*Math.sin(phase*2.1));
      const lift = w*.29*Math.sin(phase*2.24);
      const u = -back*forward-lift*vertical, v = -back*vertical+lift*forward;
      batch.stamp(Shape.Plume,x+u,y+v*batch.upY,z+v*batch.upZ,back*1.19,w*.812,
        angle+Math.PI+.126*Math.sin(phase*1.37),c.tail,.472,false,swirl*1.48);
      batch.stamp(Shape.Cinder,x+u*.83,y+v*.83*batch.upY,z+v*.83*batch.upZ,back*1.23,w*.717,
        angle-.16*Math.cos(phase*1.93),0xff8316,.904,false,swirl+.28);
    }
    if (chord?.tier && this.linked && this.lastAge < .126 && detail && !batch.reduced && !ray && this.overlap < 1.3 && this.lastSpeed > .01 && this.length > 1) {
      plumage(batch,chord,c,this.element,this.linked,x,y,z,angle,w*.62,width,this.seed/TAU+now*1.23);
    }
    if (batch.vivid && shine && this.lastAge < .205 && !ray && !wheel && !pod && this.length > 1 && this.lastSpeed > .1 && this.overlap < 1.6) {
      // 仅起飞时闪过一枚薄刃，随后消散，给连射留出负空间。
      const age = this.lastAge/.205, beat = Math.sin(age*Math.PI);
      const d = -w*(.26+1.52*age);
      batch.stamp(Shape.AirCut,x+forward*d,y+vertical*d*batch.upY,z+vertical*d*batch.upZ,
        w*(.54+.26*age),w*width*(.58+.42*age),angle,c.ink,.52*beat,false,age);
    }
    // 薄壳、热芯和折光脊沿同一弹位。十二枚径向火矢在最低档也各用一片流动火丝。
    if (head !== undefined) {
      batch.stamp(head,x,y,z,w*length,w*width,angle,c.ink,.994*coat,false,swirl,true,material);
    } else if (jet) {
      batch.stamp(Shape.Cinder,x,y,z,w*length,w*width,angle,
        ray ? 0xff9713 : minimal ? 0xff7812 : 0xff420c,.998*coat,false,swirl,true,material);
    } else if (briar) {
      batch.stamp(Shape.Bramble,x,y,z,w*length,w*width,angle,
        minimal ? 0x8aeb34 : 0x14e88b,.99*coat,false,swirl,true,material);
    } else {
      batch.stamp(shape,x,y,z,w*length,w*width,turn,tone,.992*coat,false,swirl,true,material);
    }
    if (!minimal || (drop && medium)) {
      const wide = hammer || wheel || pod;
      const cut = drop && medium ? c.ink : jet ? 0xffcd37 : briar ? 0xc4ff3d : spark || ice || flame ? c.light : c.glint;
      const axial = jet ? length*.773 : briar ? length*.779 : needle ? 1.61+1.14*speed
        : bolt ? length*1.04 : wide ? 1.12 : kite ? .89 : 1.16;
      const cross = jet ? width*.642 : briar ? width*.711 : dart ? .84 : needle && ice ? .823 : needle ? .49
        : bolt ? 1.19 : wide ? .98 : kite ? 1.08 : .839;
      const twist = jet ? .094*Math.sin(phase*1.77) : briar ? .186*Math.sin(phase) : 0;
      if (solar) {
        // 星核留在原位，燃亮的弧锋随真实速度向前压，避免把火花弹画成第二道雷。
        const nose = w*(.86+.21*speed);
        batch.stamp(Shape.AirCut,x+nose*forward,y+nose*vertical*batch.upY,z+nose*vertical*batch.upZ,
          w*.668,w*1.17,angle,c.light,.92,false,swirl);
      } else if (fork || lance) {
        batch.stamp(fork ? Shape.Discharge : Shape.IceVein,x,y,z,w*length*.914,w*width*(fork ? .75 : .47),
          angle,c.light,.782,false,swirl);
      } else {
        batch.stamp(etchOf(c),x,y,z,w*axial,w*cross,angle+twist,cut,.74,false,swirl+(jet || briar ? .26 : 0));
      }

      if (shine && (spark || ice || flame || briar || c === palette.arcane)) {
        // 星芒不转成圆圈。火花弹以金色纵横芒为主，雷弧仅在分叉处保留小亮点。
        const crest = solar ? 1.54 : fork ? .841 : lance ? .99 : dart ? 1.71 : bolt ? 1.08
          : ice ? .825 : briar ? .574 : flame ? 1.031 : .91;
        const pulse = (batch.vivid ? .91 : .71)+.078*Math.sin(phase*2.13);
        const dx = w*(lance ? .39+.87*Math.sin(phase*1.54) : dart ? .07 : ice ? .235 : flame || briar ? .192 : 0);
        batch.stamp(Shape.Flare,x+dx*forward,y+dx*vertical*batch.upY,z+dx*vertical*batch.upZ,
          w*crest*pulse,w*crest*(dart ? 1.13 : flame ? .477 : .81),angle+(dart ? .43 : .14)+.09*Math.sin(phase),
          dart && !solar ? c.light : jet ? 0xfff3ad : c.glint,dart || jet ? .982 : .819,false,swirl);
      }
      if (pressure < .68 && !minimal && !ray && (this.split || this.homing || this.chain || this.leech || (full && (ice || bolt || this.pierce)))) {
        // 修正沿弹头背风面改变剪影。裂种增加外瓣，连锁形成电爪，穿刺拉出一对平行锋。
        const fork = !this.split && (this.chain > 0 || bolt);
        const arm = this.split ? Shape.Petal : fork ? Shape.Fork : this.leech ? Shape.Crescent
          : ice ? Shape.IceVein : jet ? Shape.Cinder : briar ? Shape.Bramble : Shape.Crystal;
        const pairs = detail && this.split >= 4 && pressure < .18 ? 2 : 1;
        for (let i=0; i<pairs; i++) {
          for (let s=-1; s<=1; s+=2) {
            const spread = this.homing ? .51 : this.split ? .55+i*.58 : fork ? .69+.045*Math.min(this.chain,5)
              : this.leech ? .74 : ice ? .537 : .279;
            const t = angle + s*(spread+.089*Math.sin(phase*1.7+s*.31));
            const back = w*(needle ? 1.12 : fork ? .97 : .89);
            const u = -back*Math.cos(t), v = -back*Math.sin(t);
            const long = fork ? (s<0 ? .85 : 1.074) : ice && needle ? .91+.116*s : needle ? .83 : .74;
            const lateral = fork ? .533 : this.leech ? .42 : ice ? .267 : .232;
            const ink = this.leech ? 0xff5284 : this.split ? this.accent : fork && s < 0 ? c.ink : c.light;
            batch.stamp(arm,x+u,y+v*batch.upY,z+v*batch.upZ,long*w,lateral*w,
              t+s*(fork ? .016 : .164),ink,.94,false,swirl+s*.217);
          }
        }
      }
    }
    if (medium && (!minimal || !drop)) {
      for (let i=0; i<(full && pressure < .3 ? 2 : 1); i++) {
        const t = phase*1.41+i*Math.PI;
        const u = Math.cos(t)*w*1.67, v = Math.sin(t)*w*1.37;
        batch.stamp(medium.shape,x+u,y+v*batch.upY,z+v*batch.upZ,w*.64,w*.47,t+Math.PI*.5,medium.color,.94);
      }
    }
    if (this.shell !== undefined) {
      const timed = this.shell === Shape.Fuse;
      const size = w*(this.shell === Shape.Husk ? 2.37-.63*this.progress : needle ? 2.61 : 2.17);
      batch.stamp(this.shell,x,y,z,size,size,timed ? 0 : this.shell === Shape.Husk ? phase*.45 : angle+Math.PI*.5,
        timed ? 0xffd875 : c.glint,.86+.11*(timed ? this.progress : Math.cos(phase)*.5+.5),false,this.progress);
    }
  }

  /** 双股偏移以真轨迹为轴，宽度沿路程与年龄同时衰减，尾尖不倒穿瞬移断点。 */
  trail(batch: InkBatch, now: number, detail: number, pressure = 0): number {
    const full = this.tier === "full" && detail > .45;
    const stage = batch.stage ?? 0;
    const clarity = 1/(1+.45*this.overlap);
    const c = this.pen, r = this.radius*(.74+.04*stage*clarity)*(1-.35*pressure), path = this.path;
    const spark = this.element === "lightning", fire = c === palette.fire, ice = this.element === "ice";
    const leaf = c === palette.poison;
    const solar = this.art?.shape === Shape.Sunburst;
    const lance = this.art?.shape === Shape.RimeLance;
    const fork = this.art?.shape === Shape.Thunderhead;
    const helix = this.motion === "helix", wave = this.motion === "wave";
    const medium = this.medium && infusions[this.medium];
    const needle = this.shape === Shape.Needle, hammer = this.shape === Shape.Hammer;
    const braid = helix || (!medium && !hammer && c === palette.arcane);
    const ageLimit = (TAIL_LIFE-.016+.005*stage)*(full ? 1 : .74)*(1-.37*pressure);
    // 极速低帧轨迹仍留一段供瞄准。普通飞弹的尾流收在约 2 米内。
    const travel = Math.min(5.92, 1.24 + this.lastSpeed*.04);
    const maxLength = travel * (full ? 1 : .78) * (1-.32*pressure);
    const width = r*(hammer ? 1.07 : solar ? .939 : spark ? needle ? .846 : 1.06 : ice ? .799 : fire ? needle ? .695 : .968 : .831);
    const elapsed = Math.max(0,now-this.lastTime)/ageLimit;
    const initial = (1-elapsed)*(1+.36*elapsed);
    if (initial <= 0 || this.length < 2) return 0;
    let px = this.x, py = this.y, pz = this.z, born = this.lastTime;
    let ax = px, ay = py, az = pz, sx = 0, sy = 0, sz = 0;
    let dist = 0, prev = initial, particles = 0, joint = -1;
    let filament = -1, border = -1;
    let tint = spark || ice ? c.ink : c.light, startWidth = width*prev;
    // 以渐变区分主股和亮线。色带较宽时只柔化外缘，保留亮线的对比。
    const coverage = fire ? .84 : leaf ? .82 : .91;
    const tail = medium?.color ?? (ice && !lance ? 0x6341ff : leaf ? 0x00b4c8 : c.tail);
    const quota = full ? COST.full : COST.lite;
    for (let n=1, read=1; read<this.length && n<HISTORY; n++) {
      // 仅在已有采样间补段。高速弹掉帧时也能留下色阶、火星和编织结构。
      const i = (this.head+path.length-4*read)%path.length;
      const span = Math.hypot(path[i]-px,path[i+1]-py,path[i+2]-pz);
      const part = span > .72 ? .72/span : 1;
      const x = px+(path[i]-px)*part, y = py+(path[i+1]-py)*part, z = pz+(path[i+2]-pz)*part;
      const birth = born+(path[i+3]-born)*part;
      if (part === 1) read++;
      const dx = x-px, dy = y-py, dz = z-pz;
      const segment = Math.hypot(dx,dy,dz);
      const age = Math.max(0,now-birth);
      const fraction = Math.max(age/ageLimit, (dist+segment)/maxLength);
      if (fraction > 1 && dist >= maxLength) break;
      const limit = Math.min(1,(maxLength-dist)/Math.max(.001,segment));
      const alpha = read === this.length ? 0 : Math.max(0,(1-fraction)*(1+.36*fraction));
      const tx = px+dx*limit, ty = py+dy*limit, tz = pz+dz*limit;
      const side = Math.max(.001,Math.hypot(dx,dz));
      dist += segment*limit;
      const phase = dist*(helix ? 3.4 : wave ? 1.9 : solar ? 1.44 : braid ? 2.7 : 3.6)
        - now*(batch.reduced ? 0 : solar ? 6.98 : braid ? 9 : 12) + this.seed;
      const roll = Math.min(1,dist*1.8) * r;
      const eddy = Math.sin(phase*.81)+.45*Math.cos(phase*1.34+dist);
      // 采样点出生时的电叉固定在历史路径上。不再每隔几帧把整条尾迹随机换位。
      const discharge = spark && !solar ? hash01(Math.floor(birth*96)+this.seed*31)-.5 : 0;
      const jitter = solar ? Math.sin(phase)*.066 : spark ? discharge*(needle ? 1.09 : fork ? 2.23 : 1.94)*(1-age*.95)
        : ice ? 0 : eddy*(fire ? .33 : .17);
      const bx = tx+dz/side*roll*jitter, bz = tz-dx/side*roll*jitter;
      const by = ty+(fire ? age*(1.17+eddy*.38) : 0);
      const next = spark || ice ? shade(tail,c.ink,alpha*alpha)
        : alpha > .67 ? shade(c.ink,c.light,(alpha-.67)/.33) : shade(tail,c.ink,alpha/.67);
      const segmentIndex = batch.quads;
      const endWidth = width*alpha*(fire ? 1+.12*eddy : spark ? 1+.29*discharge : 1);
      batch.line(ax,ay,az,bx,by,bz,startWidth,endWidth,tint,prev*coverage,next,alpha*coverage,joint);
      startWidth = endWidth;
      joint = batch.quads > segmentIndex ? segmentIndex : -1;
      tint = next;
      if (full) {
        const orbit = roll*(helix ? 1.31 : wave ? 1.14 : braid ? .98 : solar ? .98+.19*stage : ice ? .67 : .84);
        const lateral = orbit*(helix || wave ? Math.cos(phase) : ice ? (.5+.5*alpha) : fire ? .55+.48*eddy : Math.cos(phase));
        const ox = lateral*dz/side, oz = -lateral*dx/side;
        const oy = helix ? orbit*Math.sin(phase) : ice ? 0 : orbit*(fire ? .62+.34*Math.sin(phase) : .8*Math.sin(phase));
        if (helix || wave || medium) {
          // 螺旋双股交错，波纹单股起伏；介质专用的色脉不改变母弹的元素。
          batch.line(ax+sx,ay+sy,az+sz,bx+ox,by+oy,bz+oz,r*.34*prev,r*.31*alpha,
            medium?.color ?? this.accent,prev,c.glint,alpha*.8);
          if (helix) batch.line(ax-sx,ay-sy,az-sz,bx-ox,by-oy,bz-oz,r*.27*prev,r*.24*alpha,
            c.light,prev*.94,c.ink,alpha*.62);
        } else if (solar) {
          // 暖色彗尾的主光丝压住轴线，副丝在外沿穿进穿出。两者分别缝合，不共用折点。
          const end = batch.quads;
          batch.line(ax,ay,az,bx,by,bz,r*.312*prev,r*.312*alpha,c.glint,.97*prev,c.light,.94*alpha,filament);
          filament = batch.quads > end ? end : -1;
          const edge = batch.quads;
          batch.line(ax+sx,ay+sy,az+sz,bx+ox,by+oy,bz+oz,
            r*.189*prev,r*.189*alpha,c.light,.88*prev,c.light,.88*alpha,border);
          border = batch.quads > edge ? edge : -1;
        } else if (spark) {
          // 紫电宽边与亮色导线共用折点。分叉锚在旧轨迹上，接缝共享，正反折返不越过弹位。
          const end = batch.quads;
          const gate = (needle ? .251 : fork ? .268 : .213)*r;
          batch.line(ax,ay,az,bx,by,bz,gate*prev,gate*alpha,c.light,.962*prev,c.light,.962*alpha,filament);
          filament = batch.quads > end ? end : -1;
          if (n%3===1 && alpha>.057) {
            const sign = discharge > 0 ? 1 : -1;
            const reach = sign*roll*(fork ? 2.37 : 1.94);
            const mx = dz/side*reach, mz = -dx/side*reach;
            const my = .34*roll*Math.sin(phase);
            const a = Math.atan2((dz+mz)*batch.upZ+(dy+my)*batch.upY,dx+mx);
            const extent = Math.hypot(dx+mx,(dz+mz)*batch.upZ+(dy+my)*batch.upY);
            batch.stamp(Shape.Fork,(ax+bx+mx)*.5,(ay+by+my)*.5,(az+bz+mz)*.5,
              .59*extent,r*(.53+.42*alpha),a,n%2 ? c.light : c.ink,.85*prev,false,birth*3.8+this.seed);
          }
        } else if (ice) {
          // 一条淡青折光脊配间隔出现的深蓝冰片，两边长度不同，避免近看像等距鱼骨。
          const end = batch.quads;
          batch.line(ax,ay,az,bx,by,bz,.214*r*prev,.214*r*alpha,c.light,.91*prev,c.light,.91*alpha,filament);
          filament = batch.quads > end ? end : -1;
          if (n%2 && alpha>.04) {
            const turn = hash01(Math.floor(birth*96)+this.seed);
            const sign = turn>.47 ? 1 : -1;
            const tilt = Math.atan2(-dz*batch.upZ-dy*batch.upY,-dx);
            const len = r*(.67+.42*turn)*Math.sqrt(alpha);
            const spread = lance ? 1+age*3.82 : 1;
            const height = lance ? age*(2.14-11.4*age) : 0;
            batch.stamp(lance ? Shape.RimeLance : Shape.IceVein,bx+sign*ox*spread,by+.11*roll+height,
              bz+sign*oz*spread,len,len*.42,tilt+sign*(.29+.21*turn+height),
              turn>.37 ? c.light : c.ink,.94*prev,false,birth*.9);
          }
        } else if (hammer || this.shape === Shape.Kite) {
          const wing = r*(hammer ? .88 : 1.22)*alpha;
          if (!hammer || n%2) for (let sign=-1; sign<=1; sign+=2) {
            const ux = sign*dz/side, uz = -sign*dx/side;
            const taper = hammer ? .48 : .86;
            batch.line(ax+wing*ux,ay,az+wing*uz,bx+wing*ux*taper,by,bz+wing*uz*taper,
              r*(hammer ? .39 : .28)*prev,hammer ? 0 : r*.23*alpha,this.accent,prev,c.light,alpha*.68);
          }
        } else if (fire) {
          // 亮芯流向较冷的卷尾。沿历史位置把持续焰舌向上翻起，冷却后让出中心。
          const separation = .136+.055*Math.cos(phase);
          batch.line(ax+sx,ay+sy,az+sz,bx+ox,by+oy,bz+oz,
            r*separation*prev,r*separation*alpha,0xffffb2,.945*prev,0xff9f16,.869*alpha);
          if (n%2===1 && alpha>.059) {
            const tilt = Math.atan2(-dz*batch.upZ-dy*batch.upY-.161*batch.upY,-dx);
            const len = r*(1.06+.35*eddy)*Math.sqrt(alpha);
            batch.stamp(Shape.Cinder,bx-ox*.74,by+oy*.68,bz-oz*.74,len,len*.414,
              tilt+.327*eddy,n%4===1 ? 0xff7411 : c.light,.918*prev,false,birth*3.7+age*2.12);
          }
        } else if (leaf) {
          // 叶芽从同一条藤芯错开翻面。离开弹头后随气旋卷起，交替露出青绿背面。
          const axis = Math.atan2(-dz*batch.upZ-dy*batch.upY,-dx);
          const twist = .54*Math.sin(phase);
          const side = n%4<2 ? -1 : 1;
          const stem = r*(.66+.54*alpha)*Math.sqrt(alpha);
          batch.line(ax+sx,ay+sy,az+sz,bx+ox,by+oy,bz+oz,r*.212*prev,r*.212*alpha,c.light,.84*prev,c.ink,.82*alpha);
          if (n%2 || needle) batch.stamp(Shape.Petal,bx+side*ox,by+oy,bz+side*oz,
            stem,stem*(.17+.54*Math.abs(twist)),axis+side*(.56+twist),side>0 ? c.light : c.glint,.89*alpha);
        } else {
          batch.line(ax+sx,ay+sy,az+sz,bx+ox,by+oy,bz+oz,r*.36*prev,r*.246*alpha,c.light,prev*.84,c.glint,alpha*.65);
          if (braid || needle) {
            batch.line(ax-sx,ay-sy,az-sz,bx-ox,by-oy,bz-oz,r*.227*prev,r*.17*alpha,
              c.glint,prev*.78,this.accent,alpha*.56);
          }
        }
        sx = ox; sy = oy; sz = oz;
      }
      if (particles < quota && alpha>.04 && (full || n%2)) {
        // 出生位置与散射方向绑定历史采样，不跟随头部平移。冰屑受重力，火星上浮，叶片翻滚。
        const drift = (hash01(Math.floor(birth*180)+this.seed)-.5)*2;
        const off = drift*(r*.65+age*2.6);
        const size = (.06+.074*Math.abs(drift))*Math.sqrt(alpha)*(1+.04*stage*clarity);
        const lift = fire ? (2.6+drift)*age : ice ? -6*age*age : Math.sin(phase)*age*1.23;
        const tilt = Math.atan2(-dz*batch.upZ,-dx);
        const a = ice ? tilt+drift*.84 : fire ? tilt+drift*.52 : leaf ? tilt+phase*.45 : phase*.75;
        const drop = medium && n%2===1;
        const fleck = drop ? medium.shape : hammer ? Shape.Crystal : fire ? n%4===3 ? Shape.Flame : Shape.Flare
          : ice && n%5===0 ? Shape.Snow : solar && n%3 === 1 ? Shape.Crystal
          : leaf && n%2 ? Shape.Star : c.speck;
        const thin = fleck===Shape.Crystal || (leaf && !drop);
        const color = drop ? medium.color : fire ? (n%3 ? 0xffe75c : 0xff9f24)
          : n%3===1 ? this.accent : drift>0 ? c.glint : c.light;
        const length = fire && !drop ? 1.42+1.18*Math.min(1,this.lastSpeed/36) : thin ? 1.372 : 1.18;
        const breadth = fire && !drop ? fleck===Shape.Flame ? .19 : .654 : thin ? .457 : 1.13;
        batch.stamp(fleck,tx+off*dz/side,ty+lift,tz-off*dx/side,size*length,
          size*breadth,a,color,Math.sqrt(alpha)*.961,false,birth*4.13);
        particles++;
      }
      if (alpha <= 0) break;
      ax = bx; ay = by; az = bz;
      px = x; py = y; pz = z; born = birth;
      prev = alpha;
    }
    return particles;
  }
}
