import { Mesh, VertexData, type Scene } from "../../render/runtime";
import { BattleInk } from "./ink";

export const enum Mark {
  Aim, Barrage, Charge, MeleeSite, SlamSite, RangedSite, MeleeRim, SlamRim, RangedRim,
}

/** 让轮廓最外沿恰好处在半径 0.5，缩放时不把环的厚度叠加到战斗半径。 */
export function annulus(scene: Scene, sides: number): Mesh {
  const data = new VertexData();
  const vertices: number[] = [];
  const indices: number[] = [];
  for (let i = 0; i < sides; i++) {
    const angle = Math.PI * 2 * i / sides;
    const c = Math.cos(angle), s = Math.sin(angle);
    vertices.push(c * .5, 0, s * .5, c * .386, 0, s * .386);
    const a = i * 2, b = (i + 1) % sides * 2;
    indices.push(a, a + 1, b, b, a + 1, b + 1);
  }
  data.positions = vertices;
  data.indices = indices;
  const mesh = new Mesh("telegraph.ring.template", scene);
  data.applyToMesh(mesh);
  return mesh;
}

const vertex = `
precision highp float;
attribute vec3 position;
uniform mat4 worldViewProjection;
uniform vec4 mark;
varying vec2 localPoint;
void main(void) {
  // 圆盘原始顶点在 XY 平面，平地射线和环带位于 XZ 平面。
  localPoint = 2.0 * ((mark.z > 2.5 && mark.z < 5.5) ? position.xy : position.xz);
  gl_Position = worldViewProjection * vec4(position, 1.0);
}
`;

// mark = 蓄力进度、预警长度或半径、形态、标志（1 允许装饰运动，2 暴击）。
// 低反差阴影压在亮线下，草地、熔岩和冰面都能读出外沿。
const fragment = `
precision highp float;
varying vec2 localPoint;
uniform vec4 mark;
const float TAU = 6.28318530718;
const vec3 wine = vec3(.172,.009,.058);
const vec3 scarlet = vec3(1.,.044,.165);
const vec3 ivory = vec3(1.,.95,.716);
float lineAt(float distanceToLine, float halfWidth, float aa) {
  return 1.0 - smoothstep(halfWidth, halfWidth + aa, abs(distanceToLine));
}
float repeatDist(float phase) { return abs(fract(phase + .5) - .5); }

vec4 lane(vec2 p, float t, float reach, float mode) {
  float x = abs(p.x);
  float u = (p.y + 1.) * .5;
  bool charge = mode > 1.5;
  bool spray = mode > .5 && !charge;
  vec3 dark = charge ? vec3(.30,.06,.018) : vec3(.26,.018,.084);
  vec3 paint = charge ? vec3(1.,.36,.055) : vec3(1.,.115,.355);
  vec3 tip = charge ? vec3(1.,.905,.41) : vec3(1.,.78,.66);
  float arming = smoothstep(.62,.985,t);
  float aa = charge ? .046 : .106;
  float front = 1. - smoothstep(t - .025,t + .055,u);
  float core = lineAt(x,charge ? .035 : .081,aa);
  float rail = lineAt(x - .799,charge ? .045 : .014,aa);
  float gait = u * clamp(reach * (charge ? .64 : .54), 2., 10.);
  float phase = gait - mod(mark.w,2.) * t;
  float tick = repeatDist(phase);
  float periodic = 1. - smoothstep(.29,.42,tick);
  // 尖端朝局部 +Z。冲锋宽轨和远射细线除了颜色，还靠箭头密度区分。
  float chevron = phase + x * (charge ? .34 : .23);
  float head = repeatDist(chevron);
  float arrow = lineAt(head,.051,.041) * (1. - smoothstep(.61,.8,x));
  float glide = lineAt(u - (.936 * t + .027),.014,.048);
  // 弹幕直线在起点交汇。射线要尽早可见，但不能在源点堆出白团。
  float anchor = spray ? mix(.13,1.,smoothstep(.005,.16,u)) : 1.;
  float end = 1. - smoothstep(.964,1.,u);
  if (mark.w > 1.5) {
    // 成对的前锋和背刃共用暗底。即使关掉装饰运动，双箭也从蓄力第一帧就存在。
    float pair = min(head,repeatDist(chevron+.181));
    float tooth = lineAt(pair,.031,.036) * (1.-smoothstep(.665,.86,x));
    float cut = lineAt(pair,.067,.032) * (1.-smoothstep(.78,.96,x));
    float shaft = max(core*.66,rail*(charge ? 1. : .48+.52*periodic));
    float stroke = max(tooth,shaft*(1.-cut));
    float backing = max(cut,lineAt(x-.804,.102,aa));
    float alpha = min(.98,.102+.097*front+.52*backing+.8*stroke)*anchor*end;
    vec3 rgb = mix(wine,scarlet,min(1.,.22*front+.63*shaft+.27*arming));
    rgb = mix(rgb,wine,cut);
    rgb = mix(rgb,ivory,tooth*(.74+.17*front+.09*arming));
    return vec4(rgb*alpha,alpha);
  }
  float track = max(arrow, max(rail * (charge ? 1. : .59 * periodic), core * (charge ? .51 : .93)));
  float border = (1. - smoothstep(.84,1.,x)) * (.14 + .07 * front);
  float bed = (1. - smoothstep(.18,.86,x)) * (.055 + .121 * front + .066 * arming);
  float lum = min(1., .48 * core + .37 * front + .82 * arrow + .6 * glide + .32 * arming);
  vec3 rgb = mix(dark, paint, min(1., bed * 3. + .91 * track));
  rgb = mix(rgb,tip,track * lum * (.56 + .44 * front));
  float alpha = min(.97, border + bed + track * (.42 + .2 * front + .18 * arming));
  alpha *= anchor * end;
  return vec4((rgb + paint * (.17 * glide + .08 * arming)) * alpha,alpha);
}

// 只在原有环带内侧刻出成对长牙。留出深色凹槽，浅色地表上也能读出两根尖端。
vec4 fangedRim(float r, float a, float filled, float arm, float feather, bool slam) {
  float cell = repeatDist(a * (slam ? 12. : 8.));
  float side = abs(cell-.116);
  float d = max(.736*(r-.945),side-.535*(r-.786));
  float tooth = 1.-smoothstep(-.008,feather,d);
  float socket = 1.-smoothstep(.024,.024+feather,d);
  float bevel = lineAt(d+.015,.007,feather);
  float edge = lineAt(r-.963,.016,feather);
  float band = lineAt(r-.958,.044,feather);
  float clock = lineAt(r-.878,.013,feather)*smoothstep(.244,.281,cell);
  float marker = lineAt(cell-.5,.023,.036)*lineAt(r-.921,.044,feather);
  float alpha = min(.99,.85*max(socket,band)+.88*clock+.82*marker+.38*tooth);
  vec3 rgb = mix(wine,scarlet,clock*(.83+.17*arm));
  rgb = mix(rgb,ivory,max(marker,clock*filled));
  rgb = mix(rgb,wine,socket);
  vec3 enamel = mix(scarlet,ivory,min(1.,.48+.23*filled+.18*arm+.34*bevel));
  // 牙根不能截断最外侧的红线，整圈始终标出攻击边界。
  rgb = mix(mix(rgb,enamel,tooth),scarlet,edge);
  return vec4(rgb*alpha,alpha);
}

vec4 zone(vec2 p, float t, float radius, float mode) {
  bool perimeter = mode > 5.5;
  float role = perimeter ? mode - 3. : mode;
  bool slam = abs(role - 4.) < .5;
  vec3 dark = slam ? vec3(.182,.05,.31) : vec3(.29,.053,.03);
  vec3 paint = slam ? vec3(.803,.366,1.) : vec3(1.,.411,.096);
  vec3 light = slam ? vec3(1.,.885,1.) : vec3(1.,.932,.56);
  if (role > 4.5) {
    dark = vec3(.321,.022,.088);
    paint = vec3(1.,.236,.375);
    light = vec3(1.,.832,.727);
  }
  bool critical = mark.w > 1.5;
  if (critical) {
    dark = wine;
    paint = scarlet;
    light = ivory;
  }
  float r = length(p), arm = smoothstep(.68,1.,t);
  float feather = clamp(.027/radius,.004,.026);
  vec4 result = vec4(0.);
  if (!perimeter) {
    float d = max(abs(p.x),abs(p.y)) + .61 * min(abs(p.x),abs(p.y));
    float lock = lineAt(d-.113,.009,feather);
    float crosshair = lineAt(min(abs(p.x),abs(p.y)),.003,feather) *
      smoothstep(.054,.095,r) * (1. - smoothstep(.142,.178,r));
    float motion = mod(mark.w,2.);
    float sweep = mix(.53,.812,t) * motion;
    float wave = lineAt(r-sweep,.005,feather) * motion;
    float engrave = max(lock,crosshair);
    float shimmer = .5 + .5 * sin(16. * r - t * TAU * motion);
    float base = .065 + .10*r*r + .078*arm + .031*shimmer;
    float alpha = base + .47*engrave + .185*wave;
    vec3 ink = mix(dark,paint,.23 + .43*r + .24*arm);
    result = vec4(mix(ink,light,.8*engrave+.46*wave) * alpha,alpha);
  } else {
    // 外缘从第一帧起就等于真实范围。内侧刻度按剩余时间依次点亮。
    float a = fract(atan(p.x,p.y) / TAU + 1.);
    float filled = 1. - smoothstep(t - .002,t + .005,a);
    if (critical) return fangedRim(r,a,filled,arm,feather,slam);
    float markStep = repeatDist(a * (slam ? 32. : 16.));
    float cardinal = repeatDist(a * 4.);
    float crest = lineAt(abs(r-.899) + cardinal * 2.49 - .071,.010,feather);
    float notch = lineAt(markStep,.048,.054) * smoothstep(.85,.89,r);
    float band = lineAt(r - .966,.043,feather);
    float trace = lineAt(r - .969,.009 + .007 * arm,feather);
    float clock = lineAt(r - .896,.010,feather);
    float ink = max(max(crest,notch),max(trace,clock * (.52 + filled * .48)));
    float shadow = max(band,.68 * lineAt(r-.897,.025,feather));
    float glow = lineAt(r-.944,.049,.114);
    float alpha = min(1., .28*glow + .54*shadow + ink*(.76+.22*arm));
    vec3 rgb = mix(dark,paint,.84*ink+.15*glow);
    rgb = mix(rgb,light,ink * (.34 + .44*filled + .21*arm));
    result = vec4((rgb + paint*.08*arm) * alpha,alpha);
  }
  return result;
}
void main(void) {
  gl_FragColor = mark.z < 2.5
    ? lane(localPoint, mark.x, mark.y, mark.z)
    : zone(localPoint, mark.x, mark.y, mark.z);
}
`;

export function createTelegraphInk(scene: Scene): BattleInk {
  return new BattleInk(scene, "mat.telegraph", vertex, fragment, ["worldViewProjection"]);
}
