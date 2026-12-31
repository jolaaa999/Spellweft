import { Buffer, Constants, Mesh, ShaderMaterial, type Scene } from "../../render/runtime";
import type { VfxVec3 } from "../types";
import { etchedInk } from "./EtchedInk";
import { firstLight } from "./FirstLight";
import { flux } from "./Flux";

/** 全部光流用一张动态网格。图形只由局部坐标生成，零图片请求。 */
export enum Shape {
  Glow, Thread, Pearl, Star, Crystal, Petal, Circle, Seal,
  Flame, Bolt, Snow, Crescent, Vortex, Blossom,
  Dust, Mist, Storm, Venom, Plume,
  Needle, Hammer, Kite, Wheel, Seed, Drop, Fuse, Husk, Clasp,
  // 旧编号保持不变。内刻和地面细纹把相位放在标记的小数部分，无新增顶点属性。
  Cinder, IceVein, Discharge, Bramble, Aster, Aperture,
  Hearth, Floe, Toxin, Thunder, Sink, Remedy,
  Flare, Fork, Bloom,
  Sunburst, Thunderhead, RimeLance, AirCut, Pinion,
  ImpactFan, BreakFan, Speck, Splinter,
  // 两组同序，52–56 是行进投光，57–61 是撞击余迹。64 起留给杖端标记。
  EmberLight, FrostLight, StormLight, VenomLight, AstralLight,
  EmberTrace, FrostTrace, StormTrace, VenomTrace, AstralTrace,
}
const STRIDE = 10;
const QUADS = 4096;

const vertexSource = `
precision highp float;
attribute vec3 position;
attribute vec3 uv;
attribute vec4 color;
uniform mat4 worldViewProjection;
varying vec4 ink;
varying vec4 tint;
#ifdef FLIGHT_INK
varying vec2 floorXZ;
#endif
void main(void) {
#ifdef FLIGHT_INK
  // 此动态网格直接接收世界坐标。以地面为基准，让同一块碎石在不同投光中保持原位。
  floorXZ = position.xz;
#endif
  gl_Position = worldViewProjection * vec4(position,1.);
  // 普通四角 X 是 ±1。实体弹的四角用 ±2 携带标记，在插值之前还原坐标。
  // 复用现有顶点，不增加纹理、顶点流或绘制批次。四角的 w 完全一致。
  // Y 的绝对值携带弹体材质或地面内纹及其循环相位。普通笔触始终为 1。
  // ±3 只用于短命的崩解笔触，仍与装饰共用密度衰减。
  // ±(4+密度) 只用于真实地面场，解码为 -2-密度。飞行碎片与短时爆炸均不走该路径。
  float span=abs(uv.x);
  float tag=span>3.5 ? 2.-span : span>2.5 ? -1. : step(1.5,span)*abs(uv.y);
  ink = vec4(clamp(uv.xy,-1.,1.),uv.z,tag);
  if(ink.z>=64.){
    ink.z-=64.;
    if(gl_Position.w>1.2) gl_Position.z-=.378/max(1.,gl_Position.w-1.9);
  }
  // 外沿和旧的范围读取仍用 uv.z，片元只需要场内图案与相位。
  if (span>3.5) ink.z=abs(uv.y);
  tint = color;
}`;

// 预乘混色让芯部有覆盖力、外围发光而不糊成白团。笔触从负端到正端取 [-1,1]。
const fragmentSource = `
precision highp float;
varying vec4 ink;
varying vec4 tint;
float bell(float x) { float f = max(0.,1.-x); return f*f; }
float rim(float d, float width) { return 1.-smoothstep(0.,width,abs(d)); }
${etchedInk}
#ifdef FLIGHT_INK
varying vec2 floorXZ;
${firstLight}
${flux}
#endif
void main(void) {
  vec2 p = ink.xy, q = abs(p);
  float k = ink.z, r = length(q);
  if (k>18.99995) k+=.00001;
#ifdef WEBGL2
  // 在分支外估算屏幕像素的局部宽度，小弹头的棱边也保持连续。
  float edgeAA = clamp(.39*length(fwidth(p)),.026,.132);
#else
  float edgeAA = .057;
#endif
#ifdef FLIGHT_INK
#ifdef WEBGL2
  vec2 xStep=dFdx(p), yStep=dFdy(p);
#else
  vec2 xStep=vec2(0.), yStep=vec2(0.);
#endif
  if (ink.w>.5) {
    gl_FragColor=spellGrains(grainCell(p,xStep,yStep,1.),k,ink.w,tint,edgeAA);
    return;
  }
  if (ink.w < -1.5) {
    if (r >= 1.) {
      gl_FragColor = vec4(0.);
      return;
    }
  } else if (ink.w<-.5) {
    gl_FragColor=chipShower(grainCell(p,xStep,yStep,.65),k,tint);
    return;
  }
  if (k>=52.) {
    gl_FragColor=groundLight(p,floorXZ,k,tint);
    return;
  }
  if (k>=50.) {
    gl_FragColor=flyingChip(p,k,tint);
    return;
  }
  if (k>=48.) {
    // 碎片扇和弹头使用同一粒度。扇形之外完全透出目标与地面。
    p=grainCell(p,xStep,yStep,.75).xy;
    q=abs(p);r=length(q);
  }
#endif
  float opacity = .16, hot = 0., intensity = 0., shade = 1.;
  if (k < .5) {
    // 窄亮芯和有色半影分开衰减，四边自然归零。
    intensity = bell(r*r)*(.53*bell(1.46*r)+.47*bell(.55*r));
    opacity = .035;
  } else if(k < 1.5) {
    float t = q.y;
    intensity = .44*bell(t*t)+.28*bell(t)+.34*(1.-smoothstep(.04,.4,t));
    hot = .46*bell(t*4.1);
    opacity = .65;
  } else if(k < 2.5) {
    float light = length(p-vec2(.21,.18));
    intensity = .6*bell(.96*r) + .74*(1.-smoothstep(.4,.58,r)) + .28*rim(r-.53,.13);
    hot = .43*(1.-smoothstep(.02,.49,r)) + .52*rim(light,.21);
    opacity = .93;
  } else if(k < 3.5) {
    float d = q.x+q.y+q.x*q.y*13.;
    intensity = bell(.88*d) + .55*(1.-smoothstep(.18,.9,d));
    hot = .85*bell(r);
    opacity = .53;
  } else if(k < 4.5) {
    float d = q.x+q.y;
    intensity = (1.-smoothstep(.83,1.,d))*(.73+.27*step(0.,p.x*p.y));
    hot = .66*rim(p.y,.43)+.18*step(0.,p.x);
    opacity = .88;
  } else if(k < 5.5) {
    float fold = p.y-.21*(1.-q.x*q.x);
    float d = abs(fold)*1.29+p.x*p.x;
    intensity = (1.-smoothstep(.76,.98,d))*(.7+.3*step(0.,fold));
    hot = .55*rim(fold,.2)+.22*(1.-q.x);
    opacity = .78;
  } else if (k > 7.5 && k < 11.5) {
    // 小粒子保持实心轮廓，即使只有几像素，也能凭形状分辨元素。
    if (k < 8.5) {
      // 火舌的前缘饱满，尾部收成弯钩，并在背风侧分出较短的一束。
      float t = .5+.5*p.x;
      float curve = .34*sin(6.*t)*(1.-t);
      float along = (t-.59)/(t<.59 ? .59 : .41);
      float d = abs(p.y-curve)*1.29 + along*along;
      float tongue = abs(p.y+.56-.64*t)+abs(t-.45)*1.13;
      intensity = 1.-smoothstep(.71,.97,min(d,tongue*2.));
      hot = .85*bell(length(vec2((t-.69)*2.,p.y+.04)));
      opacity = .8;
    } else if (k < 9.5) {
      // 细折线带一层蓝紫色衰减边缘，缩小后仍有连续的亮芯。
      float tooth = p.x*.75 - .42*sign(p.x);
      float edge = abs(p.y-tooth);
      float d = min(edge, q.x*2.+max(0.,q.y-.42));
      float fork = rim(abs(p.y+tooth*.58-.19)-.07,.094)*bell(q.x*.76);
      intensity = (rim(d,.18)+.41*rim(d,.39)+.79*fork)*(1.-smoothstep(.72,1.,q.x));
      hot = .81*rim(d,.083)+.46*fork;
      opacity = .63;
    } else if (k < 10.5) {
      // 折叠到六分之一扇区，冰花的三根主轴共用一对短棱。
      float sector = mod(atan(p.y,p.x+.00001)+.523599,1.047198)-.523599;
      vec2 h = r*vec2(cos(sector),abs(sin(sector)));
      float side = abs(h.x-h.y-.36)+max(0.,h.y-.2);
      float d = min(h.y,side);
      intensity = rim(d,.145)*(1.-smoothstep(.7,1.,r))+.48*bell(r);
      hot = .8*rim(d,.077);
      opacity = .7;
    } else {
      float gap = length(p-vec2(.04,.37));
      float shell = 1.-smoothstep(.78,.93,r);
      intensity = shell*smoothstep(.63,.83,gap)+.21*rim(r-.82,.17);
      hot = .7*rim(gap-.81,.25);
      opacity = .74;
    }
  } else if (k > 27.5) {
    vec3 glyph;
#ifdef FLIGHT_INK
    if (k >= 48.) glyph = splinters(p,fract(k),k >= 49.,edgeAA);
    else if (k >= 43.) glyph = firstLight(p,k,edgeAA);
    else {
      bool field=ink.w < -1.5;
      vec2 cell=floor(p*38.+.5);
      vec2 at=field ? cell*(1./38.) : p;
      glyph=etching(at,k,field ? length(at) : r);
      if (field) {
        float pixel=.5*(length(xStep)+length(yStep));
        gl_FragColor=groundSeal(cell,r,k,glyph,tint,-ink.w-2.,pixel);
        return;
      }
    }
#else
    glyph = etching(p,k,r);
#endif
    intensity = glyph.x;
    hot = glyph.y;
    shade = glyph.z;
    // 场的色面与弹芯使用相同的预乘覆盖。密度、寿命与镂空由地纹自身控制。
    opacity = .84;
  } else if (k >= 19.) {
    // 轮廓内直接画出暗边、主色切面和受光棱。在浅色地面上也能读出负形。
    float d;
    if (k < 25.) {
      float spine=0., glints=0., glass=.37;
      if (k < 19.5) {
        // 横截面在靠后的肩部最宽。两支尾羽在针尖前收束到同一根发光脊。
        float shoulder = min(.58*(1.-p.x),.71+.38*(p.x+.33));
        float shaft = max(q.y-shoulder,-.52-p.x-.54*q.y);
        float barb = abs(q.y-.17+.68*p.x)+.39*q.x-.47;
        d=max(q.x-.972,min(shaft,barb));
        float seam = abs(q.y-.378*(1.-p.x));
        float fold = rim(q.y+.69*p.x-.13,.058);
        spine = rim(q.y,.105)+.55*rim(seam,.058)+.44*fold;
        glints = rim(p.x+.35*p.y-.24,.106)*rim(seam,.154);
        hot=.71*rim(p.y,.098)+.21*rim(seam,.07)+.095*step(.05,p.y);
        glass=.19+.19*step(q.y,.31*(1.-p.x));
      } else if (k < 20.5) {
        // 碎岩弹像一枚厚实的弧面冲头。两块护翼以倾斜棱线分隔，背部开口露出尾焰。
        float nose = .903-.69*q.y*q.y;
        float shell = max(p.x-nose,max(q.y-.86,.053+.24*q.y-p.x));
        float fin = max(abs(q.y-.55+.21*p.x)-.16,abs(p.x+.06)-.52);
        float shank = q.y+.47*abs(p.x+.25)-.334;
        d=min(min(fin,shank),shell);
        hot = .46*rim(p.x-nose+.175,.111)+.43*rim(shank+.13,.083);
        hot += .28*rim(fin+.1,.075) + .27*step(.26,p.y)*step(.32,p.x);
        spine=.55*rim(p.x-nose+.175,.119)+.51*rim(shank+.075,.053);
        glass=.49;
      } else if (k < 21.5) {
        // 折返的弯刃只在前半部合拢。
        float curve = .85-1.59*q.y*q.y;
        float bend=curve-p.x;
        float swept=.77-.62*q.y;
        d=max(max(-bend,bend-swept),q.y-.975);
        float fork=rim(bend-.41*swept,.071);
        spine = rim(bend-.103,.083)+.46*fork;
        glints = .63*rim(q.y-.39,.112)*rim(bend-.185,.2);
        hot = .72*rim(bend-.075,.13)+.47*fork*bell(.92*q.y);
        glass = .11+.151*step(swept*.53,bend);
      } else if (k < 22.5) {
        // 三片偏心叶组成绕行、反弹的旋轮，叶间留出缝隙。
        float a = atan(p.y,p.x+.00001);
        float blade = .65+.23*cos(3.*a+3.*r);
        d = min(r-.54,max(r-.96,abs(r-blade)-.18));
        hot = .65*rim(r-blade-.047,.119) + .62*bell(r*2.);
        spine = .72*rim(r-.37,.061)+.6*rim(r-blade-.09,.067);
        glints = .82*rim(r-.48,.107)*rim(cos(3.*a+1.3),.49);
        glass=.16+.29*bell(r*1.45);
      } else if (k < 23.5) {
        float a = atan(p.y,p.x+.00001);
        // 分裂核由六簇向心的晶梭组成。亮面与边缘分开，梭与梭之间露出地面。
        float fold = mod(a+.5235988,1.0471976)-.5235988;
        float along = r*cos(fold);
        float across = r*abs(sin(fold));
        float facet = across+.47*abs(along-.49)-.209;
        d = min(r-.241,max(.112-along,facet));
        spine = .91*rim(across,.045)+.66*rim(r-.251,.05);
        glints = .88*rim(along-.57,.074)*rim(across,.11);
        hot = .43*rim(across,.069)+.82*bell(r*2.19)+.24*step(.01,fold);
        glass=.186+.21*step(.0,fold);
      } else {
        // 迎风端较圆，尾尖收窄。保留一条偏轴反光。
        d = length(vec2(p.x,p.y*(1.16-.53*p.x)))-.91;
        hot = .65*rim(d+.23,.13)*smoothstep(.0,.41,p.y)+.25*bell(r);
      }
      // 最外一圈压低饱和亮度但仍透出场景，不在弹头四周铺一圈黑描边。
      float body = 1.-smoothstep(-edgeAA,edgeAA,d);
      intensity = body*.96+.16*rim(d,.135);
      float bevel = 1.-smoothstep(-.17,-.028,d);
      if (k > 23.5) {
        // 透光的孢液。反光和冷色小边缘随液滴一起旋转，短片段没有黑线。
        float glint = bell(length((p-vec2(.23,.32))*vec2(3.3,4.9)));
        intensity = body*(.53+.32*bevel)+.26*rim(d+.05,.18)+glint*.47;
        hot += .52*glint+.14*rim(d+.085,.099);
        shade = .90+.10*bevel;
        opacity = .85;
      } else {
        // 单片低配弹体也带透光边、背光刻面和窄高光。
        float lip=rim(d+.045,.079);
        float penumbra=rim(d,.23);
        intensity = body*(glass+.75*spine+.62*glints)+.51*lip+.19*penumbra;
        hot += .21*lip+.67*glints;
        shade = .77+.13*bevel+.1*step(.0,p.y);
        opacity = .76;
      }
    } else {
      // 计时壳逐段收短，消散壳渐渐收拢，命中扣以左右两枚菱角夹住弹心。
      float a = atan(p.y,p.x+.00001);
      if (k < 26.) {
        float progress = k-25.;
        float turn = fract(.25-a*.159155);
        float link = 1.-smoothstep(.026,.071,abs(r-.83));
        float notch = smoothstep(.69,.97,cos(8.*a));
        float lit = step(progress,turn);
        float spark = rim(fract(turn-progress+.5)-.5,.051)*rim(r-.83,.15);
        intensity = (link+.79*notch*rim(r-.79,.137))*(.19+.81*lit) + spark;
        hot = .63*spark;
      } else if (k < 27.) {
        float progress = k-26.;
        float bud = .765+.11*cos(5.*a);
        float split = smoothstep(-.92+.85*progress,-.56+.85*progress,cos(5.*a));
        intensity = (rim(r-bud,.086)+.57*rim(r-.665,.057)*progress)*split;
        hot = (.26+.46*progress)*rim(r-.84,.11);
      } else {
        intensity = rim(q.x+.58*q.y-.79,.105)*(1.-smoothstep(.38,.66,q.y));
        intensity += .83*(1.-smoothstep(.099,.17,q.y+abs(q.x-.8)));
        hot = .47*rim(q.y,.22);
      }
      opacity = .89;
    }
  } else if (k>17.5) {
    // 火舌从宽焰根分出短支流。uv.z 的小数部分是颗粒相位，暂停时固定。
    float t=.5+.5*p.x, turn=6.283185*(k-18.);
    float bend=.19*sin(9.*t-turn)+.13*sin(5.*t-turn*2.);
    float curl=p.y-bend*(.28+t);
    float neck=1.-t;
    float edge=abs(curl)-neck*(.70+.12*sin(turn-12.*t));
    float fork=abs(p.y+.47-.18*sin(t*11.-turn))-.26*(1.-1.46*t);
    float fold=abs(p.y-.46+.16*sin(t*10.-turn*2.))-.23*(1.-1.96*t);
    float d=min(edge,min(fork,fold));
    float tip=smoothstep(.0,.18,t)*(1.-smoothstep(.86,1.,t));
    float core=1.-smoothstep(-.18,.045,d+.13+.36*t);
    intensity=tip*(.74*(1.-smoothstep(-.061,.083,d))+.35*core);
    hot=.42*core*(1.-t);
    opacity=.73;
  } else if (k>13.5 && k<15.5) {
    if (k<14.5) {
      // 在前锋后方留下一圈破碎扬尘。内侧中空，避免涂白整个命中区。
      float a = atan(p.y,p.x+.00001);
      float fold = sin(9.*a)+.65*sin(17.*a);
      float band = r-.82-.033*fold;
      intensity = (.19*rim(band,.15)+.58*rim(band-.063,.054))*(.78+.22*sin(26.*a+fold));
      intensity *= 1.-smoothstep(.95,1.,r);
      opacity = .47;
    } else {
      // 毒雾由三团大小错开的软边轮廓组成，不盖住地面预警。
      float vapor = min(length(p-vec2(-.26,.04)),length(p-vec2(.28,-.13))*1.12);
      vapor = min(vapor,length(p-vec2(.1,.26))*1.24);
      intensity = .56*bell(vapor*1.51)+.21*rim(vapor-.31,.26);
      opacity = .55;
    }
  } else {
    // Circle 和 Seal 也供短命冲击、浮空符印使用，保留它们原来的线宽。
    float a = atan(p.y,p.x+.00001);
    intensity = rim(r-.979,.022)+.23*rim(r-.97,.125);
    opacity = .4;
    if(k > 11.5) {
      // 专用场印的亮痕贴着边界内侧。金色导电折角、毒囊、向心弧和花萼
      // 只给内层补一笔异色，避免在法阵之间再画一圈近似判定边界。
      opacity = .78;
      intensity = rim(r-.977,.024)+.18*rim(r-.957,.082);
      if(k > 15.5) {
        if (k<16.5) {
          float saw = fract(a*1.27323954);
          intensity += .76*rim(r-.53-.28*saw,.027)*smoothstep(.04,.15,saw);
          intensity += .74*rim(r-.887,.021)*smoothstep(-.22,.24,cos(8.*a));
        } else {
          intensity += .34*rim(r-.65-.13*sin(3.*a),.041);
          intensity += .63*rim(r-.864,.046)*smoothstep(.62,.96,cos(14.*a));
        }
      } else if (k < 12.5) {
        float arm = fract(3.*a*.15915494+1.26*r);
        intensity += .42*rim(arm-.5,.062)*smoothstep(.18,.36,r)*(1.-smoothstep(.73,.92,r));
        intensity += .61*rim(r-.889,.021)*smoothstep(-.5,.67,cos(9.*a));
      } else {
        intensity += .48*rim(r-.62-.19*cos(5.*a),.031);
        intensity += .62*rim(r-.89,.025)*smoothstep(-.63,.52,cos(10.*a));
      }
    } else if(k > 6.5) {
      float cuts = smoothstep(-.62,-.48,cos(6.*a));
      float petal = .68+.15*cos(6.*a);
      intensity += .58*rim(r-.90,.016)*cuts+.58*rim(r-petal,.024);
      intensity += .3*rim(r-.80,.056)*smoothstep(.73,.94,cos(36.*a));
      intensity += .08*bell(r);
    }
    // 六种轮廓都裁在真实半径内，避免四边形的角落漏出一截外晕。
    intensity *= 1.-smoothstep(.993,1.,r);
  }
  float s = intensity*tint.a;
#ifdef FLIGHT_INK
  // 预乘覆盖，所有色道都受覆盖率约束。无论多少发叠在同一点也不会累加成白屏。
  float alpha = min(.99,s*(.46+.54*opacity));
  // 亮部仍保留本元素色相，火焰不偏蓝，冰刺不显黄。颜色始终按覆盖率预乘。
  vec3 glint = mix(sqrt(max(tint.rgb,vec3(0.))),vec3(1.),.65);
  vec3 pigment = mix(tint.rgb,glint,clamp(hot,0.,.73));
  gl_FragColor = vec4(pigment*shade*alpha,alpha);
#else
  gl_FragColor = vec4(mix(tint.rgb,vec3(1.),hot)*s,min(.98,s*opacity));
#endif
}`;

export class InkBatch {
  private readonly mesh: Mesh;
  private readonly material: ShaderMaterial;
  private readonly buffer: Buffer;
  private readonly data: Float32Array;
  quads = 0;
  dropped = 0;
  gain = 1;
  /** 联动表现层次。只由实战或试演的本帧配置指定，不参与弹体碰撞。 */
  stage: 0 | 1 | 2 | 3 = 0;
  onWand = false;
  reduced = false;
  vivid = false;
  /** 只在玩家法术装饰阶段启用，危险提示、暴击和地面范围不经过该衰减。 */
  cover = 0;
  private actor?: VfxVec3;
  // 两个实战视角均为固定方位角，屏幕右轴即世界 +X。
  upY = 0.64;
  upZ = 0.77;

  constructor(scene: Scene, readonly capacity = QUADS, name = "vfx.weave") {
    this.data = new Float32Array(capacity * 4 * STRIDE);
    const mesh = this.mesh = new Mesh(name, scene);
    mesh.isVisible = false;
    mesh.isPickable = false;
    mesh.alwaysSelectAsActiveMesh = true;
    mesh.doNotSyncBoundingInfo = true;
    mesh.alphaIndex = 3;
    const mat = this.material = new ShaderMaterial(name, scene, { vertexSource, fragmentSource }, {
      attributes: ["position", "uv", "color"], uniforms: ["worldViewProjection"], needAlphaBlending: true,
      defines: name === "vfx.weave" ? ["#define FLIGHT_INK"] : [],
    });
    mat.backFaceCulling = false;
    mat.disableDepthWrite = true;
    mat.alphaMode = Constants.ALPHA_PREMULTIPLIED_PORTERDUFF;
    mesh.material = mat;
    this.buffer = new Buffer(scene.getEngine(), this.data, true, STRIDE);
    mesh.setVerticesBuffer(this.buffer.createVertexBuffer("position", 0, 3));
    mesh.setVerticesBuffer(this.buffer.createVertexBuffer("uv", 3, 3));
    mesh.setVerticesBuffer(this.buffer.createVertexBuffer("color", 6, 4));
    const indices = new Uint16Array(capacity * 6);
    for (let i = 0; i < capacity; i++) {
      const off = i * 6, v = i * 4;
      indices[off] = v;
      indices[off+1] = v + 1;
      indices[off+2] = v + 2;
      indices[off+3] = v + 2;
      indices[off+4] = v + 1;
      indices[off+5] = v + 3;
    }
    mesh.setIndices(indices);
    // 缩短 indexCount 后子网格会脱离全局包围盒。透明排序仍会读它，即使始终参与绘制。
    mesh.subMeshes[0].setBoundingInfo(mesh.getBoundingInfo());
  }

  /** 隐藏批次没有顶点时 Babylon 会跳过材质准备，首发前显式请求同一子网格的真实着色器。 */
  ready():boolean {
    return this.material.isReadyForSubMesh(this.mesh,this.mesh.subMeshes[0],false);
  }

  begin(actor?: VfxVec3): void {
    this.actor = actor;
    this.cover = 0;
    this.quads = this.dropped = 0;
    this.gain = 1;
    this.onWand = false;
    const m = this.mesh.getScene().activeCamera?.getViewMatrix().m;
    if (m) {
      this.upY = m[5];
      this.upZ = m[9];
    }
  }

  /** 按当前视角投影到肩部。中心区压低色雾，外圈平滑恢复，避免快跑经过时突闪。 */
  private visibility(x: number, y: number, z: number): number {
    const actor = this.actor;
    if (!actor) return 1;
    const dx = x-actor.x;
    if (Math.abs(dx) >= 1.39) return 1;
    const dy = (y-actor.y-.92)*this.upY + (z-actor.z)*this.upZ;
    const t = Math.max(0,1-.52*dx*dx-.39*dy*dy);
    return 1-this.cover*t*t*(3-2*t);
  }

  /** 仅用于装饰投光。近身优先让出主角脚下的走位空间，场边和危险信号不经过这里。 */
  groundVisibility(x: number, z: number): number {
    if (!this.actor) return 1;
    const dx = x-this.actor.x, dz = z-this.actor.z;
    const t = Math.min(1, .36*(dx*dx+dz*dz));
    return .18+.82*t*t*(3-2*t);
  }

  private vertex(i: number, x: number,y: number,z: number, u: number,v: number,k: Shape, c: number, a: number): void {
    const data = this.data;
    data[i] = x;
    data[i+1] = y;
    data[i+2] = z;
    data[i+3] = u;
    data[i+4] = v;
    data[i+5] = this.onWand ? k+64 : k;
    data[i+6] = (c >>> 16) / 255;
    data[i+7] = ((c >> 8) & 255) / 255;
    data[i+8] = (c & 255) / 255;
    data[i+9] = a;
  }

  /** rx、ry 是半轴。法阵平铺在地面，其余笔触始终面向镜头。 */
  stamp(shape: Shape, x: number,y: number,z: number, rx: number,ry: number,
        angle: number, color: number, alpha: number, ground = false, phase = 0, fill: boolean | "chips" | { readonly pattern: Shape } = false, material = 5): void {
    if (shape >= Shape.Cinder) shape += Math.min(.9999, phase - Math.floor(phase));
    if (shape === Shape.Plume) shape += Math.min(.9999, phase - Math.floor(phase));
    if (shape === Shape.Fuse || shape === Shape.Husk) shape += Math.min(.9999,Math.max(0,phase));
    if (this.cover && !ground) alpha *= this.visibility(x,y,z);
    // 只有每枚弹的第一层享有独立覆盖率，近身避让仍在上一步生效。
    const solidHead = fill===true;
    // 地面复用不可变的图案配置，外沿形态不加相位。material 在这里表示地纹密度。
    const field = typeof fill === "object";
    const extent = field ? 4+Math.max(0,Math.min(1,material))
      : fill==="chips" ? 3 : solidHead ? 2 : 1;
    const surface = (field || solidHead)
      ? (field ? fill.pattern : material) + Math.min(.9999, phase-Math.floor(phase)) : 1;
    if (!solidHead) alpha *= this.gain;
    // 同轨副本可能很淡，仍需保留每枚飞弹的几何与方向。透明裁剪只淘汰装饰。
    if (alpha <= 0 || (!solidHead && alpha < .008) || rx <= 0 || ry <= 0) return;
    if (this.quads >= this.capacity) { this.dropped++; return; }
    const cos = Math.cos(angle), sin = Math.sin(angle);
    const i = this.quads++ * 4 * STRIDE;
    const ux = rx*cos, uy = rx*sin, vx = -ry*sin, vy = ry*cos;
    const sy = ground ? 0 : this.upY, sz = ground ? 1 : this.upZ;
    this.vertex(i, x-ux-vx, y-(uy+vy)*sy, z-(uy+vy)*sz, -extent,-surface,shape,color,alpha);
    this.vertex(i+10, x+ux-vx, y+(uy-vy)*sy, z+(uy-vy)*sz, extent,-surface,shape,color,alpha);
    this.vertex(i+20, x-ux+vx, y-(uy-vy)*sy, z-(uy-vy)*sz, -extent,surface,shape,color,alpha);
    this.vertex(i+30, x+ux+vx, y+(uy+vy)*sy, z+(uy+vy)*sz, extent,surface,shape,color,alpha);
  }

  /** 两端独立宽度、色调与不透明度。join 是同一条尾迹前一段的四边形编号。 */
  line(x: number,y: number,z: number, bx: number,by: number,bz: number,
       w: number, w2: number, color: number, a: number, color2 = color, a2 = a, join = -1): void {
    if (this.quads >= this.capacity) { this.dropped++; return; }
    if (this.cover) {
      a *= this.visibility(x,y,z);
      a2 *= this.visibility(bx,by,bz);
    }
    a *= this.gain;
    a2 *= this.gain;
    const dx = bx-x, dy = (by-y)*this.upY + (bz-z)*this.upZ;
    const length = Math.sqrt(dx*dx+dy*dy);
    if (length < .0001) return;
    const sx = -dy/length, sy = dx/length*this.upY, sz = dx/length*this.upZ;
    const i = this.quads++ * 4 * STRIDE;
    let wx = sx*w, wy = sy*w, wz = sz*w;
    if (join >= 0 && w > .0001) {
      // 取两段屏幕法线的角平分线。共用接缝的两个顶点，急转折返则断开以免拉出长刺。
      const d = this.data, j = join*4*STRIDE+20;
      const ux = .5*(d[j+10]-d[j]), uy = .5*(d[j+11]-d[j+1]), uz = .5*(d[j+12]-d[j+2]);
      const denom = 1+(ux*sx+uy*sy+uz*sz)/w;
      if (denom > .58) {
        wx = (wx+ux)/denom;
        wy = (wy+uy)/denom;
        wz = (wz+uz)/denom;
        d[j] = x-wx; d[j+1] = y-wy; d[j+2] = z-wz;
        d[j+10] = x+wx; d[j+11] = y+wy; d[j+12] = z+wz;
      }
    }
    this.vertex(i, x-wx, y-wy, z-wz, -1,-1,Shape.Thread,color,a);
    this.vertex(i+10, x+wx, y+wy, z+wz, -1,1,Shape.Thread,color,a);
    this.vertex(i+20, bx-sx*w2, by-sy*w2, bz-sz*w2, 1,-1,Shape.Thread,color2,a2);
    this.vertex(i+30, bx+sx*w2, by+sy*w2, bz+sz*w2, 1,1,Shape.Thread,color2,a2);
  }

  flush(): void {
    this.mesh.isVisible = this.quads > 0;
    this.mesh.subMeshes[0].indexCount = this.quads * 6;
    // 保留 Buffer 的 CPU 镜像以便图形上下文恢复，只上传使用中的前缀。
    const gpu = this.buffer.getBuffer();
    if (gpu && this.quads) this.mesh.getEngine().updateDynamicVertexBuffer(gpu, this.data, 0, this.quads*4*STRIDE*4);
  }

  dispose(): void {
    this.mesh.dispose();
    this.buffer.dispose();
    this.material.dispose();
  }
}
