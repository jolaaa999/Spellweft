import { Mesh, VertexData, type Scene } from "../../render/runtime";
import { BattleInk } from "./ink";

type Point = readonly [number, number, number];

/** 六棱尖晶、切面和窄金箍。每道切面使用独立法线，实例仅改变姿势和投影。 */
export function crystalTemplate(scene: Scene): Mesh {
  const data = new VertexData();
  // 第一组面只画晶体背后的薄光与伴星。零法线专用于这一组顶点。
  const pos = [-.64,-.64,0, .64,-.64,0, .64,.64,0, -.64,.64,0];
  const normals = Array<number>(12).fill(0);
  const indices = [0,1,2, 0,2,3];
  function face(a: Point, b: Point, c: Point, d?: Point): void {
    const x = b[0]-a[0], y = b[1]-a[1], z = b[2]-a[2];
    const dx = c[0]-a[0], dy = c[1]-a[1], dz = c[2]-a[2];
    const nx = y*dz-z*dy, ny = z*dx-x*dz, nz = x*dy-y*dx;
    // 所有切面共用晶心，按外侧纠正顶点顺序，尖端和上下斜边取向一致。
    const sign = a[0]*nx + a[1]*ny + a[2]*nz > 0 ? 1 : -1;
    const k = sign / Math.hypot(nx, ny, nz);
    const base = pos.length / 3;
    for (const p of d ? [a,b,c,d] : [a,b,c]) {
      pos.push(...p);
      normals.push(nx*k, ny*k, nz*k);
    }
    indices.push(base, base+1, base+2);
    if (d) indices.push(base, base+2, base+3);
  }
  const tip: Point = [0, .254, 0], bottom: Point = [0, -.328, 0];
  function rim(i: number, y: number, r: number, twist = 0): Point {
    const t = (i % 6) * Math.PI / 3 + twist;
    return [r*Math.cos(t), y, r*Math.sin(t)];
  }
  for (let i = 0; i < 6; i++) {
    const a = rim(i, .004, .228), b = rim(i+1, .004, .228);
    const c = rim(i, .036, .228), d = rim(i+1, .036, .228);
    const e = rim(i, .159, .148, .36), f = rim(i+1, .159, .148, .36);
    face(bottom, b, a);
    face(a, b, d, c);
    face(c, d, e);
    face(d, f, e);
    face(e, f, tip);
  }
  data.positions = pos;
  data.normals = normals;
  data.indices = indices;
  const mesh = new Mesh("orb.template", scene);
  data.applyToMesh(mesh);
  mesh.isVisible = false;
  mesh.isPickable = false;
  return mesh;
}

const vertex = `
precision highp float;
attribute vec3 position;
attribute vec3 normal;
uniform mat4 worldView;
uniform mat4 projection;
varying vec3 local;
varying vec3 facet;
varying vec3 viewPoint;
void main() {
  local = position;
  vec4 p = worldView * vec4(position,1.);
  if (dot(normal,normal) < .1) {
    float size = length(worldView[0].xyz);
    p = worldView[3] + vec4(position.xy * size,0.,0.);
    facet = vec3(0.);
  } else {
    facet = normalize((worldView * vec4(normal,0.)).xyz);
  }
  viewPoint = p.xyz;
  gl_Position = projection * p;
}
`;

const fragment = `
precision highp float;
// 球龄、起始相位、牵引强度、晶体品级。每颗共享几何和材质。
uniform vec4 mark;
varying vec3 local;
varying vec3 facet;
varying vec3 viewPoint;
float shine(vec2 p) {
  vec2 edge = sqrt(abs(p));
  return 1.-smoothstep(.20,1.,dot(edge,vec2(1.)));
}

void main() {
  if (dot(facet,facet) < .1) {
    vec2 uv = local.xy / .64;
    float t = mark.x * 2.1 + mark.y;
    float d = length(uv);
    float glow = 1.-smoothstep(.09,.96,d);
    vec2 q = vec2(uv.x, (uv.y-.24*uv.x)*2.24);
    float ring = (1.-smoothstep(.018,.135,abs(length(q)-.637))) * (.22+.26*mark.w);
    float peak = shine((uv-vec2(.45+.057*cos(t),.235+.13*sin(t)))*3.7);
    float spark = shine((uv-vec2(-.36,-.38+.12*cos(t)))*4.3);
    vec3 rgb = vec3(.03,.71,.49)*glow*glow*(.66+.33*mark.z);
    vec3 rim = mix(vec3(.33,.98,.72),vec3(1.,.76,.29),mark.w);
    rgb += rim*ring + vec3(.9,1.,.66)*(peak + (.31+.53*mark.w)*spark);
    gl_FragColor = vec4(rgb, .28*glow+ring*.5);
    return;
  }

  // 只画朝向镜头的一侧。透明批次不写深度，背面的切片不能盖住前面。
  vec3 eye = normalize(-viewPoint);
  float front = dot(eye,facet);
  if (front <= 0.) discard;
  vec3 light = normalize(vec3(-.59,.75,-.42));
  float day = .5 + .5*dot(light,facet);
  float spec = pow(max(0.,dot(normalize(light+eye),facet)),12.);
  float edge = (1.-front)*(1.-front);
  float depth = smoothstep(-.328,.254,local.y);
  vec3 jade = mix(vec3(.004,.11,.153), vec3(.098,1.,.612),day*(.6+.4*depth));
  jade += vec3(.0,.083,.13)*depth + vec3(.48,1.,.82)*edge*.67;
  jade += vec3(.21,.19,.11)*depth*mark.z;
  jade += vec3(.7,.97,.8)*spec;
  float belt = 1.-smoothstep(.014,.035+.014*mark.w,abs(local.y-.020));
  vec3 gold = mix(vec3(.52,.20,.049),vec3(1.,.898,.465),day);
  jade = mix(jade,gold,belt*(.61+.39*mark.w));
  gl_FragColor = vec4(jade,1.);
}
`;

export function createCrystalInk(scene: Scene): BattleInk {
  return new BattleInk(scene, "mat.battle.experience", vertex, fragment, ["worldView", "projection"], ["position", "normal"]);
}
