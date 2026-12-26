/**
 * 尾迹渲染层：把 TrailSampler 算出来的顶点写进一个固定的 ribbon 网格。
 *
 * 关键实现点：
 * 1. **顶点缓冲只分配一次**（按最大点数 26 预分配），每帧只 update 数据，
 *    绝不重建 VertexData / 网格，也不会在战斗里创建新材质（材质走 VfxPool 缓存）。
 * 2. 顶点数固定，未使用的点塌到头部且 alpha=0，退化三角形自然不渲染，
 *    这样就不需要按点数动态改 index buffer。
 * 3. 投射物消失后不立刻销毁：detach() 之后采样器继续按时间淘汰点，
 *    尾迹会「缩回」并淡出，这就是命中后的余韵。
 * 4. 元素切换（同一个尾迹被另一种元素复用）只调 setStyle()：
 *    换材质（贴图种类 + 色调，仍然走池缓存）与采样参数，不动任何缓冲。
 */
import { Mesh, VertexBuffer, VertexData, type Scene } from "@babylonjs/core";
import type { ElementTrailStyle } from "./ElementPresets";
import { TrailSampler, type TrailSamplerOptions } from "./TrailSampler";
import type { VfxPool } from "./VfxPool";
import type { VfxVec3 } from "./types";

/** ribbon 的顶点容量：取所有档位里最大的采样点数，档位切换时不重分配 */
export const MAX_TRAIL_POINTS = 26;

/** 把元素档案里的尾迹风格翻译成采样器参数 */
function styleToOptions(style: ElementTrailStyle): Partial<TrailSamplerOptions> {
  return {
    colors: style.colors,
    width: style.width,
    widthFalloff: style.widthFalloff,
    wobble: style.wobble,
    jagged: style.jagged,
    jaggedRate: style.jaggedRate,
    maxAge: style.maxAge,
  };
}

export class TrailVfx {
  readonly mesh: Mesh;
  readonly sampler: TrailSampler;
  private readonly pool: VfxPool;
  private readonly positions: Float32Array;
  private readonly colors: Float32Array;
  private liveCount = 0;
  private attached = false;
  private disposed = false;

  constructor(name: string, scene: Scene, pool: VfxPool, style: ElementTrailStyle) {
    this.pool = pool;
    this.sampler = new TrailSampler({ ...styleToOptions(style), maxPoints: MAX_TRAIL_POINTS });
    this.positions = new Float32Array(MAX_TRAIL_POINTS * 2 * 3);
    this.colors = new Float32Array(MAX_TRAIL_POINTS * 2 * 4);

    this.mesh = new Mesh("vfx.trail." + name, scene);
    this.mesh.isPickable = false;
    this.mesh.alwaysSelectAsActiveMesh = true;
    this.mesh.hasVertexAlpha = true;
    this.mesh.material = pool.getAdditiveMaterial(style.texture, style.tint, true);

    const indices: number[] = [];
    const uvs: number[] = [];
    for (let i = 0; i < MAX_TRAIL_POINTS - 1; i += 1) {
      const base = i * 2;
      // 两个三角形拼成一段 ribbon（双面渲染由材质 backFaceCulling=false 保证）
      indices.push(base, base + 1, base + 2);
      indices.push(base + 1, base + 3, base + 2);
    }
    for (let i = 0; i < MAX_TRAIL_POINTS; i += 1) {
      const v = i / (MAX_TRAIL_POINTS - 1);
      uvs.push(0, v, 1, v);
    }

    const vertexData = new VertexData();
    vertexData.positions = this.positions;
    vertexData.colors = this.colors;
    vertexData.indices = indices;
    vertexData.uvs = uvs;
    vertexData.applyToMesh(this.mesh, true);
    this.mesh.isVisible = false;
  }

  /** 换元素复用同一条尾迹：只改材质与采样参数（材质是池缓存的，不新增） */
  setStyle(style: ElementTrailStyle): void {
    Object.assign(this.sampler.options, styleToOptions(style));
    const material = this.pool.getAdditiveMaterial(style.texture, style.tint, true);
    if (this.mesh.material !== material) this.mesh.material = material;
  }

  /** 档位变化时只改采样参数，不动缓冲 */
  configure(options: Partial<TrailSamplerOptions>): void {
    Object.assign(this.sampler.options, options);
  }

  /** 绑定到新的投射物位置：清空历史，避免从上一次的位置拉一条长线 */
  attach(position: VfxVec3, time: number): void {
    this.sampler.reset(position, time);
    this.attached = true;
    this.mesh.isVisible = false;
  }

  /**
   * 清空尾迹（重开局 / 彻底复位）：采样点清空 + 网格隐藏。
   * detach() 只是「停止跟随、让它自己缩没」，会留下若干秒的渐隐几何体；
   * 清场时必须用这个，否则 reset 之后画面里还挂着一条正在缩回的尾迹。
   */
  clear(): void {
    this.sampler.clear();
    this.attached = false;
    this.liveCount = 0;
    this.mesh.isVisible = false;
  }

  /** 停止推进（投射物消失），之后只做渐隐 */
  detach(): void {
    this.attached = false;
  }

  get isAttached(): boolean {
    return this.attached;
  }

  /** 当前是否还有可绘制的尾迹（用于判断能否回收） */
  get hasGeometry(): boolean {
    return this.liveCount >= 2;
  }

  /**
   * 每帧更新。
   * @param position 投射物当前位置；已 detach 时传 null 只做淘汰
   * @param eye 摄像机位置（算面向摄像机的侧向量）
   * @param speed 弹体速度（单位/秒）：传给采样器推导「本帧允许位移」，避免快弹体被当成瞬移
   *              （ISSUE-20261029-080：只按绝对 maxStep 判会把 46 单位/秒的弹整条尾迹判没）
   */
  update(position: VfxVec3 | null, time: number, eye: VfxVec3, speed = 0): void {
    if (this.disposed) return;
    if (position && this.attached) {
      this.sampler.push(position, time, false, speed);
    } else {
      // 弹体没了：松开尖端，只让历史点按寿命自然淘汰（尾迹「缩回」）
      this.sampler.release();
      this.sampler.prune(time);
    }

    const count = this.sampler.build(eye, time, this.positions, this.colors);
    this.liveCount = count;
    if (count < 2) {
      this.mesh.isVisible = false;
      return;
    }

    this.mesh.updateVerticesData(VertexBuffer.PositionKind, this.positions);
    this.mesh.updateVerticesData(VertexBuffer.ColorKind, this.colors);
    this.mesh.isVisible = true;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.mesh.dispose();
  }
}
