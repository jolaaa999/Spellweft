import { Constants, ShaderMaterial, Vector4, type AbstractMesh, type Mesh, type Scene } from "../../render/runtime";

/**
 * 每种绘制只编译一次。数值属于网格，不能写到共享材质的帧缓存：
 * 连续绘制相同材质时，Babylon 可略过常规的 uniform 刷新。
 */
export class BattleInk {
  private readonly marks = new WeakMap<AbstractMesh, Vector4>();
  readonly material: ShaderMaterial;

  constructor(scene: Scene, name: string, vertexSource: string, fragmentSource: string, matrices: string[], attributes = ["position"]) {
    const material = this.material = new ShaderMaterial(name, scene, { vertexSource, fragmentSource }, {
      attributes,
      uniforms: [...matrices, "mark"],
      needAlphaBlending: true,
    }, false); // 同一材质共用 effect，绑定时从材质直接取得当前程序。
    material.alphaMode = Constants.ALPHA_PREMULTIPLIED_PORTERDUFF;
    material.backFaceCulling = false;
    material.disableDepthWrite = true;
    material.onBindObservable.add(mesh => {
      const m = this.marks.get(mesh);
      if (m) material.getEffect()?.setFloat4("mark", m.x, m.y, m.z, m.w);
    });
  }

  set(mesh: Mesh, a: number, b: number, c: number, d: number): void {
    let mark = this.marks.get(mesh);
    if (!mark) {
      mark = new Vector4();
      this.marks.set(mesh, mark);
    }
    mark.set(a, b, c, d);
  }

  dispose(): void {
    this.material.dispose();
  }
}
