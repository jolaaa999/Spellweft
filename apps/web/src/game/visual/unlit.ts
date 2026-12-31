import { MaterialPluginBase, type StandardMaterial } from "../../render/runtime";

/**
 * 手绘顶点色不走场景灯。无灯光变体的默认片元路径仍生成阴影平均式，
 * 在部分 ANGLE 编译器上会留下 0 / 0。只处理本项目显式无灯的标准材质。
 */
class UnlitAverage extends MaterialPluginBase {
  constructor(material: StandardMaterial) {
    super(material, "WeftUnlitAverage", 482, { SPELLWEFT_UNLIT_AVERAGE: true }, true, true);
  }

  override getCustomCode(stage: string) {
    if (stage !== "fragment") return null;
    return {
      "!aggShadow\\s*=\\s*aggShadow\\s*/\\s*numLights\\s*;": "aggShadow = aggShadow / max(1., numLights);",
    };
  }
}

export function usePaintedLight(material: StandardMaterial) {
  material.disableLighting = true;
  if (typeof window !== "undefined" && !material.getScene().getEngine().isWebGPU) new UnlitAverage(material);
}
