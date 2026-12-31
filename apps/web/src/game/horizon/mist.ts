import { RawTexture, ShaderMaterial, Texture, type Scene } from "../../render/runtime";
import { hash2 } from "../noise";

/**
 * 可平铺的两层云密度和西北方向的迎光斜率。地平线沿用这一张纹理画岩层与云海，
 * 没有每帧重绘的离屏画布。整数周期保证跨四条边、两个镜头都在同一个世界坐标上。
 */
function makeCloudMap(scene: Scene) {
  const size = 128;
  const data = new Uint8Array(size * size * 4);
  function layer(x: number, y: number, repeat: number, salt: number) {
    const u = x * repeat / size, v = y * repeat / size;
    const a = Math.floor(u), b = Math.floor(v);
    const du = u - a, dv = v - b;
    const s = du * du * (3 - 2 * du), t = dv * dv * (3 - 2 * dv);
    const x0 = a % repeat, x1 = (a + 1) % repeat, y0 = b % repeat, y1 = (b + 1) % repeat;
    const lo = hash2(x0, y0, salt) * (1 - s) + hash2(x1, y0, salt) * s;
    const hi = hash2(x0, y1, salt) * (1 - s) + hash2(x1, y1, salt) * s;
    return lo + (hi - lo) * t;
  }
  for (let z = 0; z < size; z++) for (let x = 0; x < size; x++) {
    const k = 4 * (z * size + x);
    data[k] = 255 * (.58 * layer(x, z, 6, 6101) + .29 * layer(x, z, 13, 6103) + .13 * layer(x, z, 34, 6107));
    data[k + 1] = 255 * (.63 * layer(x, z, 7, 6121) + .37 * layer(x, z, 23, 6127));
    data[k + 3] = 255;
  }
  const height = (x: number, z: number) =>
    data[4 * (((z + size) % size) * size + (x + size) % size)];
  for (let z = 0; z < size; z++) for (let x = 0; x < size; x++) {
    const slope = height(x + 1, z - 1) - height(x - 1, z + 1);
    data[4 * (z * size + x) + 2] = Math.min(255, Math.max(0, 128 + 2.1 * slope));
  }
  const tex = RawTexture.CreateRGBATexture(data, size, size, scene, true, false, Texture.TRILINEAR_SAMPLINGMODE);
  tex.name = "horizon.mist";
  tex.wrapU = tex.wrapV = Texture.WRAP_ADDRESSMODE;
  return tex;
}

const vertexSource = `
precision highp float;
attribute vec3 position;
attribute vec4 color;
attribute vec2 uv;
uniform mat4 worldViewProjection;
varying vec3 p;
varying vec3 ink;
varying vec2 mark;
void main(void) {
  p = position;
  ink = color.rgb;
  mark = uv;
  gl_Position = worldViewProjection * vec4(position, 1.);
}`;

const fragmentSource = `
precision highp float;
uniform vec3 eye;
uniform float seconds;
uniform float halfExtent;
uniform sampler2D plume;
varying vec3 p;
varying vec3 ink;
varying vec2 mark;

vec3 fogBank(vec2 at, float depth, float fringe) {
  // 取样沿两股风向相互卷绕。低频定明暗团块，斜率刻亮边，第三层专画雾丝。
  vec2 v = vec2(dot(at, vec2(.012, .005)), dot(at, vec2(-.006, .019)));
  vec2 breeze = vec2(.0014, .0007) * seconds;
  vec3 broad = texture2D(plume, v - breeze).rgb;
  vec3 curl = texture2D(plume, v * 2.16 + .145 * broad.gr + breeze.yx).rgb;
  vec3 wisp = texture2D(plume, v * vec2(4.8, 7.7) + .19 * curl.rg - breeze * 1.46).rgb;
  float rise = .54 * broad.r + .34 * curl.r + .12 * wisp.g;
  float relief = .48 * broad.b + .31 * curl.b + .21 * wisp.b;
  float light = smoothstep(.32, .82, relief) * smoothstep(.40, .60, rise);
  vec3 dusk = mix(vec3(.064, .105, .205), vec3(.213, .166, .315), broad.g);
  vec3 cloud = mix(dusk, vec3(.134, .337, .415), smoothstep(.29, .65, rise));
  cloud += light * vec3(.15, .19, .165);
  float silver = smoothstep(.52, .76, rise + .042 * wisp.r) * (.46 + .54 * relief);
  cloud += silver * vec3(.145, .126, .167);
  cloud *= .7 + .30 * smoothstep(.7, 5.5, fringe);
  return mix(cloud, vec3(.211, .277, .425), smoothstep(33., 141., depth));
}

void main(void) {
  float depth = distance(eye, p);
  float fringe = max(abs(p.x), abs(p.z)) - halfExtent;
  vec3 pigment;
  if (mark.x < .5) {
    pigment = fogBank(p.xz, depth, fringe);
  } else {
    // 在接近水平与竖直的面上都保留斑驳的矿脉与顺层裂纹。
    vec2 grainUV = p.xz * mat2(.23, -.10, .14, .18) + p.y * vec2(.082, .61);
    vec3 grain = texture2D(plume, grainUV).rgb;
    float fracture = abs(grain.r + .13 * grain.g - .493);
    float seam = 1. - smoothstep(.0, .045, fracture);
    pigment = ink * (.83 + .29 * grain.r + .11 * (grain.b - .42) - .09 * seam);
    if (mark.x > 1.5) {
      // 悬崖刻纹的流光和远方窗火复用顶点的相位。
      pigment = mix(pigment, ink * (1.03 + .14 * sin(seconds * 1.14 + mark.y)), .83);
    }
    float distanceFog = .91 * smoothstep(12., 78., depth);
    pigment = mix(pigment, vec3(.206, .268, .414), distanceFog);
    if (p.y < -3.35) {
      float veil = 1. - smoothstep(-7.12, -3.36, p.y + .54 * (grain.g - .5));
      pigment = mix(pigment, fogBank(p.xz, depth, fringe), veil);
    }
  }
  gl_FragColor = vec4(pigment, 1.);
}`;

/** 全部不透明，深度先后与地面一致，不影响弹道、精灵和预警的透明顺序。 */
export function createMist(scene: Scene, halfSize: number): ShaderMaterial {
  const material = new ShaderMaterial("mat.horizon", scene, { vertexSource, fragmentSource }, {
    attributes: ["position", "uv", "color"],
    uniforms: ["worldViewProjection", "eye", "seconds", "halfExtent"],
    samplers: ["plume"],
  });
  const texture = makeCloudMap(scene);
  material.setTexture("plume", texture);
  material.setFloat("halfExtent", halfSize);
  material.setFloat("seconds", 0);
  material.backFaceCulling = false;
  material.onDisposeObservable.addOnce(() => texture.dispose());
  return material;
}
