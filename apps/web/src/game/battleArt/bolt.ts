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

void main() {
  float r = length(point);
  float age = mark.z;
  bool hostile = mark.w < .5;
  vec3 hot = tint(mark.w);
  vec3 white = hostile ? vec3(1.,.951,.702) : vec3(1.);
  vec3 dark = hostile ? vec3(.255,.014,.075) : hot * .25;
  // 轴向余光只往飞行位置后方延长。新弹和静止弹没有预生成的长尾。
  float u = clamp((-point.x-.55)/max(.001,trail),0.,1.);
  float along = (1. - smoothstep(.08,1.,u)) * smoothstep(0.,.36,trail);
  float wing = .48 * (1. - u) + .048*sin(11.*u - age*20.);
  float breadth = abs(point.y);
  float flare = along * (1. - smoothstep(.09,.54,abs(breadth - wing)));
  float filament = along * (1. - smoothstep(.018,.155,abs(breadth - wing)));
  float jet = along * (1. - smoothstep(.01,.37,abs(point.y + .078*sin(13.*u-age*18.))));
  float tail = step(point.x,0.) * min(1.,.22*flare+.51*filament+.68*jet);

  // 暗边包裹明亮内核，伤害实体的半径对应 r=1，外部只留低亮度雾光。
  float orb = 1. - smoothstep(.92,1.02,r);
  float edge = 1. - smoothstep(.725,.82,r);
  float rim = 1. - smoothstep(.029,.114,abs(r-.663));
  float spec = 1. - smoothstep(.04,.36,length(point-vec2(.2,.18)));
  float core = 1. - smoothstep(.175,.575,r);
  float glow = 1. - smoothstep(.24,1.52,r);
  if (mark.w < -.5) {
    // 双箭在真实弹径内，负形分隔前后两刃。两股红绶从后缘分出，长度仍由弹龄和速度限制。
    float cut = point.x + .88*breadth;
    float chevrons = min(abs(cut-.45),abs(cut-.028));
    float pair = (1.-smoothstep(.069,.158,chevrons))*(1.-smoothstep(.49,.675,breadth));
    float groove = (1.-smoothstep(.169,.224,chevrons))*(1.-smoothstep(.54,.723,breadth));
    float wake = abs(breadth - (.79-.49*u+.068*sin(7.*u-age*14.)));
    float flutter = along*step(point.x,-.25);
    float silk = flutter*(1.-smoothstep(.06,.224,wake));
    float seam = flutter*(1.-smoothstep(.023,.105,wake));
    vec3 scarlet = vec3(1.,.028,.106);
    vec3 wine = vec3(.158,.004,.054);
    vec3 shell = mix(wine,scarlet,1.-smoothstep(.79,.905,r));
    shell = mix(shell,wine,groove);
    shell = mix(shell,white,max(pair,.46*rim*(1.-groove)));
    vec3 ribbons = mix(scarlet,vec3(1.,.472,.132),seam);
    float opacity = max(orb,max(.49*tail,.83*silk));
    gl_FragColor = vec4(mix(ribbons,shell,orb)*opacity,opacity);
    return;
  }
  float dart = abs(point.x + .97*breadth - .394);
  float crest = (1. - smoothstep(.055,.18,dart)) * (1. - smoothstep(.41,.62,breadth));
  vec3 head = mix(dark, hot, edge);
  head = mix(head,white,clamp(rim*.52 + .67*core + .81*crest + .55*spec,0.,1.));
  float alpha = orb + (1.-orb)*tail*.74;
  vec3 color = mix(hot*tail*.95, head, orb);
  color += hot * (glow * .28 + flare * step(point.x,0.) * .12);
  gl_FragColor = vec4(color, alpha);
}
`;

export function createBoltInk(scene: Scene): BattleInk {
  return new BattleInk(scene, "mat.battle.bolt", vertex, fragment, ["worldView", "projection"]);
}
