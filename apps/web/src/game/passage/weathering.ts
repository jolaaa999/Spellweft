import { MaterialPluginBase, type StandardMaterial } from "../../render/runtime";

/** 仅处理旧地点地印的彩绘边缘；中心的指北符和同批接触阴影始终清晰。 */
class SealBorder extends MaterialPluginBase {
  constructor(material: StandardMaterial) {
    super(material,"WeftSealBorder",464,{ SPELLWEFT_SEAL_BORDER: true },true,true);
  }

  override getCustomCode(stage: string): Record<string, string> {
    if (stage === "vertex") {
      return {
        CUSTOM_VERTEX_DEFINITIONS: "varying vec2 swPlaque;",
        CUSTOM_VERTEX_MAIN_END: `
          #ifdef UV1
          swPlaque = (fract(uv * 2.) - vec2(.5)) * 2.;
          #else
          swPlaque = vec2(0.);
          #endif
        `,
      };
    }
    return {
      CUSTOM_FRAGMENT_DEFINITIONS: "varying vec2 swPlaque;",
      CUSTOM_FRAGMENT_BEFORE_FOG: `
        vec2 slab = vPositionW.xz;
        float grit = sin(slab.x*8.17 - slab.y*3.85)*.014+sin(slab.x*2.34+slab.y*6.84)*.022;
        float weather = smoothstep(.66,1.055,length(swPlaque)+grit);
        float hue = .48 + .24*sin(1.41*slab.x+.56*slab.y) + .21*cos(1.72*slab.y-.33*slab.x);
        color.rgb *= mix(vec3(1.),vec3(.84,.91,.92)+.12*hue,weather);
        color.a *= 1. - weather * (.33 + hue*.38);
      `,
    };
  }
}

export function softenSeal(material: StandardMaterial) {
  if (typeof window === "undefined" || material.getScene().getEngine().isWebGPU ||
      material.pluginManager?.getPlugin("WeftSealBorder")) return;
  new SealBorder(material);
}
