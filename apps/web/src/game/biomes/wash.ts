import {
  MaterialPluginBase,
  type AbstractEngine, type AbstractMesh, type BaseTexture, type MaterialDefines, type Mesh,
  type Scene, type StandardMaterial, type SubMesh, type UniformBuffer,
} from "../../render/runtime";
import type { Layer } from "./paint";

/** 每个相邻群系一组原始 UV、权重和笔触相位。典型的两域接壤只需一组。 */
export interface Wash {
  maps: BaseTexture[];
  lanes: Float32Array[];
  info: Float32Array;
}

const MAX_NEIGHBORS = 6;
const maps = new WeakMap<AbstractMesh, readonly BaseTexture[]>();

export function bindWash(mesh: Mesh, wash: Wash): void {
  mesh.setVerticesData("bankInfo", wash.info, false, 4);
  for (let i = 0; i < wash.maps.length; i++) mesh.setVerticesData("bankLayer" + i, wash.lanes[i], false, 4);
  maps.set(mesh, wash.maps);
}

// 由网格决定着色器变体，纯区块的着色器不包含邻区采样，也不用分配额外顶点缓冲。
function lanes(source: (i: number) => string): string {
  let code = "";
  for (let i = 0; i < MAX_NEIGHBORS; i++) {
    code += "\n#if SW_BANK_COUNT > " + i + "\n" + source(i) + "\n#endif\n";
  }
  return code;
}
const vertex = {
  CUSTOM_VERTEX_DEFINITIONS: `
#if SW_BANK_COUNT > 0
attribute vec4 bankInfo;
varying vec4 vBank;
${lanes(i => "attribute vec4 bankLayer" + i + ";\nvarying vec4 vBankLayer" + i + ";")}
#endif`,
  CUSTOM_VERTEX_MAIN_END: `
#if SW_BANK_COUNT > 0
vBank = bankInfo;
${lanes(i => "vBankLayer" + i + " = bankLayer" + i + ";")}
#ifdef VERTEXCOLOR
// 近分界处由两侧共享的林荫取代仅在草地一侧变化的顶点日照。
vColor.rgb = mix(vColor.rgb, color.rgb, max(0., vBank.x));
#endif
#endif`,
};

const fragment = {
  CUSTOM_FRAGMENT_DEFINITIONS: `
#if SW_BANK_COUNT > 0
varying vec4 vBank;
${lanes(i => "uniform sampler2D bankMap" + i + ";\nvarying vec4 vBankLayer" + i + ";")}
// 混色对称且与网格归属无关。保留原画高处的笔触轮廓，低处则露出下层土壤。
vec4 bankDab(vec3 pigment, float weight, float phase, float broken) {
  float relief = dot(pigment, vec3(.30, .54, .16)) - .38;
  float lip = smoothstep(.27, .74, weight + relief * .63 + phase * broken);
  float paint = weight * (.54 + 1.08 * lip);
  return vec4(pigment, 1.) * paint;
}
#endif`,
  CUSTOM_FRAGMENT_UPDATE_ALPHA: `
#if SW_BANK_COUNT > 0
#if SW_BANK_FACE == 2
// 合并地层之间的窄石肩会分成多个小三角，给顶面一层连续的天光法线。
normalW = normalize(mix(normalW, vec3(0., 1., 0.), .32 * vBank.x));
#endif
float bankOwn = 1.;
${lanes(i => "bankOwn -= vBankLayer" + i + ".z;")}
if (bankOwn < .99999) {
  vec2 bankP = vPositionW.xz;
  float bankStrand = sin(dot(bankP, vec2(3.7, 5.9)) + 1.72 * sin(dot(bankP, vec2(.93, -2.1))));
  float bankGrain = sin(dot(bankP, vec2(-7.8, 8.2)) + 2.1 * bankStrand);
  float bankRake = .145 * bankStrand + .075 * bankGrain;
  vec4 bankInk = bankDab(baseColor.rgb, max(0., bankOwn), vBank.w, bankRake);
  ${lanes(i => "bankInk += bankDab(texture2D(bankMap" + i + ", vBankLayer" + i + ".xy).rgb, vBankLayer" + i + ".z, vBankLayer" + i + ".w, bankRake);")}
  baseColor.rgb = bankInk.rgb / max(bankInk.a, .001);
} else if (vBank.x < -.5) baseColor.rgb = mix(baseColor.rgb, vec3(.65), .88);
#endif`,
  CUSTOM_FRAGMENT_BEFORE_FOG: `
#if SW_BANK_COUNT > 0
// 林地和六域的漫反射倍率、冰层高光及林梢透光不同。沿岸收拢到同一个受光表面，
// 保留场景真实的日光、夜色、法术灯、雾和后处理。林地内部仍沿用原来的叶影。
if (vBank.x > .00001) {
  float bankWood = vBank.y;
  float bankIce = vBank.z;
  #if SW_BANK_FACE == 1
    vec3 bankGain = mix(vec3(.92), vec3(1.05,.86,1.08), bankWood);
    vec3 bankLift = vec3(.016,.018,.017) * bankWood;
  #elif SW_BANK_FACE == 2
    vec3 bankGain = mix(vec3(.92), vec3(2.81,2.65,2.84), bankWood);
    vec3 bankLift = vec3(.013,.014,.013) * bankWood;
  #else
    vec3 bankGain = mix(vec3(1.52), vec3(4.14,4.06,4.02), bankWood);
    vec3 bankLift = mix(vec3(.095,.094,.13), vec3(.016,.017,.016), bankWood);
  #endif
  vec3 bankDay = clamp(diffuseBase * bankGain + bankLift, 0., 1.) * baseColor.rgb;
  #ifdef SPECULARTERM
    bankDay += specularBase * mix(vec3(.035,.037,.04), vec3(.14,.18,.22), bankIce);
  #endif
  color.rgb = mix(color.rgb, clamp(bankDay, 0., 1.), vBank.x);
}
#endif`,
};

/** 仍由 StandardMaterial 处理法线、光线、雾与视线裁剪，不产生新材质或透明平面。 */
class BankWash extends MaterialPluginBase {
  constructor(material: StandardMaterial, layer: Layer) {
    super(material, "BorderWash", 231,
      { SW_BANK_COUNT: 0, SW_BANK_FACE: layer === "ground" ? 1 : layer === "crest" ? 2 : 3 }, true, false);
    // 相邻的两个区块可以共用主材质而有不同邻区，不能依赖主材质切换时才绑定。
    this.registerForExtraEvents = true;
    this._enable(true);
  }
  override prepareDefines(defines: MaterialDefines, _scene: Scene, mesh: AbstractMesh): void {
    defines.SW_BANK_COUNT = maps.get(mesh)?.length ?? 0;
  }
  override getSamplers(names: string[]): void {
    for (let i = 0; i < MAX_NEIGHBORS; i++) names.push("bankMap" + i);
  }
  override getAttributes(names: string[], _scene: Scene, mesh: AbstractMesh): void {
    const list = maps.get(mesh);
    if (!list) return;
    names.push("bankInfo");
    for (let i = 0; i < list.length; i++) names.push("bankLayer" + i);
  }
  override hardBindForSubMesh(ubo: UniformBuffer, _scene: Scene, _engine: AbstractEngine, subMesh: SubMesh): void {
    const list = maps.get(subMesh.getMesh());
    if (list) for (let i = 0; i < list.length; i++) ubo.setTexture("bankMap" + i, list[i]);
  }
  override getCustomCode(stage: string): Record<string, string> {
    return stage === "vertex" ? vertex : fragment;
  }
}

export function attachWash(material: StandardMaterial, layer: Layer): void {
  if (typeof window === "undefined" || material.getScene().getEngine().isWebGPU || !material.diffuseTexture) return;
  if (!material.pluginManager?.getPlugin("BorderWash")) new BankWash(material, layer);
}
