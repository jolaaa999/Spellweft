import {
  Color3,
  Color4,
  DirectionalLight,
  HemisphericLight,
  Mesh,
  MeshBuilder,
  Scene,
  StandardMaterial,
  Vector3,
  type Engine,
} from "../render/runtime";
import { createHorizon } from "./horizon";

export interface ObstacleSpec {
  readonly x: number;
  readonly z: number;
  readonly width: number;
  readonly depth: number;
  readonly height: number;
}

export interface ArenaScene {
  scene: Scene;
  sky: HemisphericLight;
  sun: DirectionalLight;
  ground: Mesh;
  obstacles: Mesh[];
}

/**
 * 搭建场景底板：地面、断崖远景、光照与色彩气氛。
 *
 * Art-0.2 的光照方案（为什么这样配）：
 * - **主光（方向光）**从左上打下来，压出墙体的顶亮/侧暗对比，
 *   没有方向光时所有方块看起来都一样亮，地形就"糊成一片"。
 * - **环境光（半球光）**偏冷（青蓝天光 + 暖土色地面反弹），
 *   冷环境 + 暖主光是"手绘卡通奇幻"最常见的配色关系。
 * - **色彩气氛**用 imageProcessing 做统一的曝光/对比/暗角：
 *   它是一段便宜的屏幕空间常量运算，不引入任何额外 pass，
 *   却能把画面从"平铺的贴图"拉成"有摄影感的场景"。
 * - **雾**只负责远近层次：近处清晰、远处淡入深青，避免一望无际的绿。
 */
export function createArenaScene(engine: Engine, halfSize: number, obstacles: readonly ObstacleSpec[]): ArenaScene {
  const scene = new Scene(engine);
  // 极远处与雾海最深一层的色调相接。
  scene.clearColor = new Color4(.211, .277, .425, 1);

  const hemi = new HemisphericLight("hemi", new Vector3(0.25, 1, 0.15), scene);
  hemi.intensity = 0.62;
  hemi.diffuse = new Color3(0.66, 0.78, 0.98);
  hemi.groundColor = new Color3(0.3, 0.26, 0.2);
  hemi.specular = new Color3(0, 0, 0);

  const sun = new DirectionalLight("sun", new Vector3(0.5, -1, -0.45), scene);
  sun.intensity = 1.02;
  sun.diffuse = new Color3(1, 0.94, 0.8);
  sun.specular = new Color3(0.05, 0.045, 0.04);

  // 远近层次：只有很远的地方才淡入深青，近处保持清晰
  scene.fogMode = Scene.FOGMODE_EXP2;
  scene.fogColor = new Color3(0.05, 0.085, 0.11);
  scene.fogDensity = 0.0125;

  const ip = scene.imageProcessingConfiguration;
  ip.exposure = 1.09;
  ip.contrast = 1.14;
  ip.toneMappingEnabled = false;
  // 暗角：把注意力收到画面中心（战斗发生的地方），也让边缘不平的空地不那么显眼
  ip.vignetteEnabled = true;
  ip.vignetteWeight = 1.7;
  ip.vignetteStretch = 0.35;
  ip.vignetteColor = new Color4(0.015, 0.022, 0.035, 1);

  const groundMaterial = new StandardMaterial("mat.ground", scene);
  groundMaterial.diffuseColor = new Color3(0.1, 0.12, 0.18);
  groundMaterial.specularColor = new Color3(0.04, 0.04, 0.07);

  const ground = MeshBuilder.CreateGround("ground", { width: halfSize * 2, height: halfSize * 2 }, scene);
  ground.material = groundMaterial;
  ground.isPickable = false;
  // 压到地形地面之下：地形层在 y≈0.02 铺了群系地面，两者共面会 z-fighting 闪烁
  ground.position.y = -0.05;

  const borderMeshes = createHorizon(scene, halfSize);

  const obstacleMaterial = new StandardMaterial("mat.obstacle", scene);
  obstacleMaterial.diffuseColor = new Color3(0.17, 0.19, 0.27);
  obstacleMaterial.specularColor = new Color3(0.06, 0.06, 0.1);

  const obstacleMeshes = obstacles.map((spec, index) => {
    const mesh = MeshBuilder.CreateBox(
      "obstacle." + String(index),
      { width: spec.width, height: spec.height, depth: spec.depth },
      scene,
    );
    mesh.position.set(spec.x, spec.height / 2, spec.z);
    mesh.material = obstacleMaterial;
    mesh.isPickable = false;
    return mesh;
  });

  return { scene, sky:hemi, sun, ground, obstacles: [...borderMeshes, ...obstacleMeshes] };
}
