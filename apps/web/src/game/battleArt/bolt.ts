import { type ProjectileState } from "@spellweft/combat-core";
import { type Scene } from "@babylonjs/core";
import { BattleInk } from "./ink";

/** 负值为敌方暴击，0 为普通敌弹。1–6 只在玩家光流未接管这一枚弹时出现。 */
export function boltStyle(p: ProjectileState): number {
  if (p.owner === "enemy") return p.critical === true ? -1 : 0;
  switch (p.element) {
    case "fire": return 1;
    case "ice": return 2;
    case "lightning": return 3;
    case "poison": return 4;
    case "arcane": return 5;
    default: return 6;
  }
}

// mark.xy 为真实水平速度，z 为弹龄，w 为阵营和色组。
// 先投影速度，再建立沿飞行方向的局部坐标，垂直发射与切换镜头时尾迹不会横跳。
const vertex = `
precision highp float;
attribute vec3 position;
uniform mat4 worldView;
uniform mat4 projection;
uniform vec4 mark;
varying vec2 point;
varying float trail;
void main() {
  float radius = .5 * length(worldView[0].xyz);
  vec2 v = (worldView * vec4(mark.x, 0., mark.y, 0.)).xy;
  float speed = length(v);
  vec2 axis = speed > .0001 ? v / speed : vec2(1.,0.);
  float distanceTravelled = min(.105, mark.z) * speed * .5 / (radius * radius);
  trail = min(3.15, distanceTravelled);
  point = vec2(mix(-1.54 - trail, 1.54, position.x + .5), position.y * 3.08);
  vec4 center = worldView[3];
  center.xy += (axis * point.x + vec2(-axis.y,axis.x) * point.y) * radius;
  gl_Position = projection * center;
}
`;

const fragment = `
precision highp float;
varying vec2 point;
varying float trail;
uniform vec4 mark;
vec3 tint(float style) {
  if (style < .5) return vec3(1., .048, .19);
  if (style < 1.5) return vec3(1., .465, .088);
  if (style < 2.5) return vec3(.077, .755, 1.);
  if (style < 3.5) return vec3(1., .84, .17);
  if (style < 4.5) return vec3(.45, .93, .24);
  if (style < 5.5) return vec3(.71, .31, 1.);
  return vec3(.68, .84, 1.);
}

// 沿飞行方向的局部格。分母 17 使相邻格错开，17 列后接回同一排列。
float scatter(vec2 cell) {
  return fract((cell.x * (cell.x + 7. * cell.y + 3.) + 11. * cell.y) / 17.);
}

void main() {
  bool hostile = mark.w < .5;
  float critical = 1. - step(-.5, mark.w);
  vec3 hot = tint(mark.w);
  vec3 light = hostile ? vec3(1.,.962,.718) : mix(hot,vec3(1.),.85);
  vec3 dark = hostile ? vec3(.19,.009,.049) : hot * .24;
  vec3 ember = hostile ? vec3(1.,.34,.053) : mix(hot,light,.39);

  // 碰撞核保持圆形。斑块形成断续的内缘，箭锋和最外沿不受弹龄影响。
  float r = length(point);
  float body = 1. - smoothstep(.92,1.02,r);
  vec2 cell = floor(point * 6. + .5);
  float grain = scatter(cell);
  float boundary = .755 + .109 * grain;
  float fill = 1. - smoothstep(boundary-.05,boundary+.053,r);
  vec3 scarlet = mix(hot,ember,.39 * step(.66,grain)) * (.86+.14*grain);
  vec3 head = mix(dark,scarlet,fill);

  // 单箭与双箭共享轴线。暗槽隔开两道刃，避免暴击弹缩小时合成一片高光。
  float breadth = abs(point.y);
  float axis = point.x + .89 * mix(breadth,abs(cell.y)/6.,.49);
  float cut = min(abs(axis-.446),abs(axis+.038) + (1.-critical));
  float blade = (1.-smoothstep(.079,.15,cut)) * (1.-smoothstep(.51,.664,breadth));
  float notch = (1.-smoothstep(.145,.218,cut)) * (1.-smoothstep(.575,.72,breadth));
  head = mix(mix(head,dark,notch),light,blade);

  // 只在走过的路段上逆向退火。离开弹心后逐列拆成离散颗粒。
  // mark.z 由视图在减少动态时封顶，静止或新生的弹体没有长尾。
  float back = -point.x-.55;
  float u = clamp(back/max(.001,trail),0.,1.);
  vec2 ash = floor(vec2(back*5. - mod(mark.z*15.,17.),point.y*5.+.5));
  float seed = scatter(ash);
  float row = abs(ash.y);
  float reach = 3. + critical - 2.*u;
  float spray = step(row,reach)*step(.16 + .087*row + .27*u,seed);
  float heat = step(.78,seed) * (1.-u);
  vec3 sparks = mix(hot,ember,heat);
  float tail = spray * step(0.,back) * smoothstep(0.,.32,trail)
    * (1.-smoothstep(.08,1.,u)) * (.57+.36*seed);

  // 与 BattleInk 的预乘混色一致，碎屑躲在危险轮廓之后。
  float exposed = tail * (1.-body);
  gl_FragColor = vec4(head*body + sparks*exposed,body+exposed);
}
`;

export function createBoltInk(scene: Scene): BattleInk {
  return new BattleInk(scene, "mat.battle.bolt", vertex, fragment, ["worldView", "projection"]);
}
