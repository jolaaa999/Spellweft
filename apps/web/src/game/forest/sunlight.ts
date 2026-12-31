import {
  DynamicTexture, MaterialPluginBase, Texture,
  type Scene, type StandardMaterial, type UniformBuffer,
} from "../../render/runtime";
import { hash2 } from "../noise";

const SIZE = 1024;
const TAU = 2 * Math.PI;

/** 共享的树叶透光图。簇、枝和小叶一共只烘一次，投影固定在世界上，不跟随镜头漂移。 */
export function makeBoughMask(scene: Scene): DynamicTexture | undefined {
  if (typeof document === "undefined") return;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = SIZE;
  const g = canvas.getContext("2d");
  if (!g) return;
  g.fillStyle = "#ffffff";
  g.fillRect(0, 0, SIZE, SIZE);
  const h = (i: number, k: number) => hash2(i, k, 21157);
  // 用九宫格的相邻副本包住四边。每一枝外接半径不超过 180 纹素。
  const stamp = (x: number, z: number, fn: () => void) => {
    for (const ox of [0, x < 180 ? SIZE : x > SIZE - 180 ? -SIZE : NaN]) {
      for (const oz of [0, z < 180 ? SIZE : z > SIZE - 180 ? -SIZE : NaN]) {
        if (!Number.isFinite(ox + oz)) continue;
        g.save();
        g.translate(x + ox, z + oz);
        fn();
        g.restore();
      }
    }
  };
  g.fillStyle = "#000";
  for (let i = 0; i < 39; i++) {
    stamp(h(i, 0) * SIZE, h(i, 1) * SIZE, () => {
      g.rotate(h(i, 2) * TAU);
      const rad = 57 + 61 * h(i, 3);
      const shade = g.createRadialGradient(0, 0, 0, 0, 0, rad);
      shade.addColorStop(0, "rgba(0,0,0,.64)");
      shade.addColorStop(.65, "rgba(0,0,0,.31)");
      shade.addColorStop(1, "rgba(0,0,0,0)");
      g.fillStyle = shade;
      g.fillRect(-rad, -rad, 2 * rad, 2 * rad);
      g.fillStyle = "#000";
      for (let j = 0; j < 11; j++) {
        const phi = j * 2.4;
        const reach = (h(i, 14 + j) * .67 + .32) * rad;
        const cx = Math.cos(phi) * reach, cy = Math.sin(phi) * reach * .82;
        for (let k = 0; k < 13; k++) {
          const p = 100 + j * 43 + k;
          const yaw = phi + (h(i, p) - .5) * 3.3;
          const length = 9 + h(i, p + 13) * 15;
          const tx = cx + Math.cos(yaw) * (k + 2) * 2.4;
          const tz = cy + Math.sin(yaw) * (k + 2) * 2;
          g.globalAlpha = .21 + h(i, p + 26) * .48;
          g.beginPath();
          g.ellipse(tx, tz, length, length * .44, yaw, 0, TAU);
          g.fill();
        }
      }
    });
  }
  const texture = new DynamicTexture("woodland.sunlight", canvas, scene, true, Texture.TRILINEAR_SAMPLINGMODE);
  texture.wrapU = texture.wrapV = Texture.WRAP_ADDRESSMODE;
  texture.update(false);
  return texture;
}

/** 草地、落叶和泥路共采样一张阴影图。每个片元两次采样，角色、魔法预警和 HUD 不经此着色。 */
export class LeafLight extends MaterialPluginBase {
  constructor(material: StandardMaterial, private readonly mask: Texture) {
    super(material, "WoodlandLeafLight", 218, { SPELLWEFT_LEAF_LIGHT: true }, true, true);
  }
  override getSamplers(names: string[]): void {
    names.push("groveMask");
  }
  override getUniforms() {
    return {
      ubo: [{ name: "groveBreeze", size: 2, type: "vec2" }],
      fragment: "uniform vec2 groveBreeze;",
    };
  }
  override bindForSubMesh(ubo: UniformBuffer): void {
    const time = performance.now() * .001;
    ubo.updateFloat2("groveBreeze", Math.sin(time * .72) * .0019, Math.sin(time * .39) * .0011);
    ubo.setTexture("groveMask", this.mask);
  }
  override getCustomCode(stage: string) {
    if (stage !== "fragment") return null;
    return {
      CUSTOM_FRAGMENT_DEFINITIONS: "uniform sampler2D groveMask;",
      CUSTOM_FRAGMENT_BEFORE_FOG: `
        vec2 grovePoint = vPositionW.xz;
        vec2 groveUV = vec2(.89 * grovePoint.x + .45 * grovePoint.y, .89 * grovePoint.y - .45 * grovePoint.x);
        float veil = texture2D(groveMask, groveUV * vec2(.031, .043) + groveBreeze, .8).r;
        float glint = texture2D(groveMask, groveUV.yx * vec2(.054, .077) - groveBreeze * 1.35, 1.1).r;
        float patches = smoothstep(.51, .95, veil) * (1.0 - smoothstep(.19, .66, glint));
        color.rgb *= mix(vec3(.72, .81, .95), vec3(1.075, 1.038, .983), veil);
        color.rgb += patches * vec3(.07, .059, .018);
      `,
    };
  }
}
