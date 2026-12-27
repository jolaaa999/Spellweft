import { vigilTracery } from "./tracery";

/** 局部坐标始终用米。uv 的实际取值是每块预警的半长和半宽。 */
export const vertexSource = `
precision highp float;
attribute vec3 position;
attribute vec2 uv;
attribute vec4 dimensions;
uniform mat4 worldViewProjection;
varying vec2 at;
varying vec4 span;
void main(void) {
  at = uv;
  span = dimensions;
  gl_Position = worldViewProjection * vec4(position, 1.);
}
`;

/** mark 分别为三拍累计进度、当前危机进度、落地反馈、带符号的阵圈可见度。 */
export const fragmentSource = `
precision highp float;
varying vec2 at;
varying vec4 span;
uniform vec4 mark;
const float TAU = 6.28318530718;
const vec3 paper = vec3(1., .973, .755);

float stroke(float d, float w) {
  return 1. - smoothstep(w, w + .027, abs(d));
}
float tooth(float x) {
  return abs(fract(x + .5) - .5);
}

// 从正北顺时针点亮三道弧。暗底压在青金边下，圆心保留原狩猎台与角色。
vec4 altar(float r) {
  float d = span.x - r;
  if (d < 0.) discard;
  float turn = fract(atan(at.x, at.y + .00001) / TAU + 1.);
  float section = tooth(turn * 3.);
  float arc = smoothstep(.024, .036, section);
  float charge = (1. - smoothstep(mark.x - .004, mark.x + .001, turn)) * arc;
  float rays = stroke(tooth(36. * turn), .055);
  float spoke = rays * (1. - smoothstep(.055, .092, section));
  float teeth = rays * stroke(d - .34, .035 + .092 * spoke);
  float track = stroke(d - .197, .034) * arc;
  float rim = stroke(d - .05, .022);
  float wire = stroke(d - .395 - .087 * cos(18. * TAU * turn), .011) * arc;
  float foot = 1. - smoothstep(.222, .46, d);
  float held = step(0., mark.w);
  float bright = .64 + .36 * held;
  float pulse = mark.z * (1. - smoothstep(.06, .49, d));
  vec3 ink = mix(vec3(.015, .09, .165), vec3(.02, .23, .235), mark.x);
  ink = mix(ink, vec3(.19, .89, .92), bright * max(rim, max(.78 * teeth, .73 * wire)));
  ink = mix(ink, vec3(.18, .55, .64), track * .71);
  ink = mix(ink, vec3(1., .714, .22), track * charge);
  ink = mix(ink, paper, .48 * pulse + .48 * charge * stroke(d - .188, .009));
  float wash = .043 + .067 * held + .21 * pulse;
  float alpha = max(.51 * foot, max(.93 * rim, max(track * .96, max(teeth * .93, wire * .56))));
  alpha = max(wash, alpha) * abs(mark.w);
  return vec4(ink * alpha, alpha);
}

${vigilTracery}

// 内纹不越出攻击面，预告开始到落地的外沿与内孔不动。
vec4 hazard(float r) {
  float distanceIn = span.x - r;
  float travel = atan(at.x, at.y + .00001) / TAU + 1.;
  if (span.w > 2.5) {
    vec2 margin = span.xy - abs(at);
    distanceIn = min(margin.x, margin.y);
    travel = (at.x / span.x + 1.) * .5;
  } else if (span.w > 1.5) {
    distanceIn = min(distanceIn, r - span.z);
  }
  if (distanceIn < 0.) discard;
  float t = mark.y;
  float fill = 1. - smoothstep(t, t + .012, span.w > 2.5 ? travel : fract(travel));
  float line = stroke(distanceIn - .078, .021);
  float bevel = 1. - smoothstep(.065, .175, distanceIn);
  float enamel = stroke(distanceIn - .184, .008);
  float heat = smoothstep(.59, .98, t);
  float imprint;
  if (span.w > 2.5) imprint = alongBar();
  else if (span.w > 1.5) imprint = insideRing(travel,r,t);
  else imprint = inPetal(travel,r);
  float crest = imprint * smoothstep(.063,.14,distanceIn);
  float hatching = tooth(1.49 * at.x + .93 * at.y);
  float hatch = (1. - smoothstep(.055,.14,hatching)) * (1.-.8*crest);
  vec3 ruby = vec3(.98,.047,.166);
  vec3 scarlet = mix(ruby,vec3(1.,.139,.21),heat);
  vec3 copper = mix(vec3(1.,.445,.185),paper,.54*heat);
  vec3 color = mix(scarlet,vec3(.245,.019,.069),bevel);
  color = mix(color, mix(scarlet, copper, fill), line);
  color = mix(color, vec3(1.,.538,.35), .69*enamel);
  color = mix(color,copper,.92*crest);
  float alpha = max(.218+.123*t+.087*hatch, max(.78*bevel,max(.98*line,.56*enamel)));
  alpha = max(alpha,.88*crest);
  return vec4(color*alpha,alpha);
}

void main(void) {
  float r = length(at);
  if (span.w < .5) gl_FragColor = altar(r);
  else gl_FragColor = hazard(r);
}
`;
