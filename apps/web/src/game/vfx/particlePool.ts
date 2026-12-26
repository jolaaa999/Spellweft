import {
  Constants,
  Effect,
  Matrix,
  Mesh,
  ShaderMaterial,
  VertexBuffer,
  type Camera,
  type Scene,
} from "@babylonjs/core";

/**
 * 程序化粒子池 —— 整个法术视觉的地基。
 *
 * 和旧实现（SpellVfx）的根本区别：
 * 旧实现是"一张火球序列帧 + 一张爆炸序列帧，靠乘法色区分元素"，本质上是同一套贴图；
 * 这里是**CPU 模拟 + 顶点批次渲染 + 片元里程序化画形状**：
 * - 没有任何法术贴图参与，形状（光点/环/火星条/冰晶/烟团/电弧/核心球/符文环）全部由 GLSL 算出来；
 * - 每颗粒子的生命期、速度、阻力、重力、尺寸曲线、透明度曲线、旋转都是独立数据；
 * - 面片朝向在这里算（billboard 或贴地），所以不依赖 SpriteManager 的排序行为。
 *
 * 为什么自己写而不是用 Babylon 的 ParticleSystem：
 * - 需要**硬预算**（超了直接不生成，而不是排队丢帧）和**分层混合**（同一批里有加法和普通 alpha）；
 * - 需要**确定性**：同样的种子 + 同样的事件序列必须生成同样的粒子（回归截图、录像核对都要可重复）；
 * - 需要"贴地粒子"（命中环躺在地面上）与自定义形状，这两点 Babylon 内置系统都做不到。
 *
 * 性能设计：
 * - 一个池 = 两个网格（加法层 / 普通层），每帧只重传"活着的粒子"对应的那一段缓冲；
 * - 数组是预分配的 Float32Array，运行期不 new 对象、不产生 GC 抖动；
 * - 死粒子用"末尾交换"回收，永远紧凑排列，没有空洞扫描。
 */

/** 颜色用最朴素的接口，避免调用方为了发一颗粒子去 new 一个 Color4 */
export interface Rgba {
  r: number;
  g: number;
  b: number;
  a: number;
}

/** 一颗粒子的初始状态；之后的生命过程完全由池子按这些参数推演 */
export interface ParticleSpawn {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  /** 存活时间（秒） */
  life: number;
  size: number;
  /** 死亡时的尺寸倍率：1 = 不变，0.2 = 缩小到 20%，2 = 长大一倍 */
  sizeEnd: number;
  from: Rgba;
  /** 结束颜色（可选）：烟会从亮到暗，火会从黄到红 */
  to?: Rgba;
  /** 形状 id：0 柔光点 / 1 环 / 2 火星条 / 3 冰晶 / 4 烟团 / 5 电弧 / 6 核心球 / 7 符文环 */
  shape: number;
  /** 形状参数：环内径、碎片锐度、电弧相位 */
  param: number;
  /** 自转角速度（弧度/秒） */
  spin: number;
  /** 速度衰减（1/秒，指数)；0 = 不衰减 */
  drag: number;
  /** Y 方向加速度（负值下落） */
  gravity: number;
  /** 0 = 加法混合（发光），1 = 普通 alpha 混合（烟/碎块） */
  layer: number;
  /** 透明度曲线指数：1 = 线性淡出，>1 = 拖到最后才淡 */
  fadePow: number;
  /** true = 躺在 XZ 平面（命中环、地面焦痕），false = 面向相机 */
  flat: boolean;
}

/**
 * 形状枚举用常量而不是 enum：这些数字会写进 uv2.x 传给着色器，
 * 集中在这里是为了让「加一种形状」只需要改两处（这里 + 着色器分支）。
 */
export const PARTICLE_SHAPE = {
  DOT: 0,
  RING: 1,
  SPARK: 2,
  SHARD: 3,
  PUFF: 4,
  ARC: 5,
  CORE: 6,
  RUNE: 7,
} as const;

const SHADER_NAME = "spellweftParticle";

// 顶点着色器只做一件事：把 CPU 算好的世界坐标乘上 viewProjection。
// 朝向已经在 CPU 端算完（这样贴地/面向相机可以逐粒子切换）。
Effect.ShadersStore[SHADER_NAME + "VertexShader"] = `
precision highp float;
attribute vec3 position;
attribute vec2 uv;
attribute vec2 uv2;
attribute vec4 color;

uniform mat4 worldViewProjection;

varying vec2 vUv;
varying vec4 vColor;
varying vec2 vShape;

void main(void) {
  vUv = uv;
  vColor = color;
  vShape = uv2;
  gl_Position = worldViewProjection * vec4(position, 1.0);
}
`;

// 片元着色器：八种形状全部用数学式子画出来，没有一张贴图。
Effect.ShadersStore[SHADER_NAME + "FragmentShader"] = `
precision highp float;

varying vec2 vUv;
varying vec4 vColor;
varying vec2 vShape;

float hash21(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
}

void main(void) {
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  int shape = int(vShape.x + 0.5);
  float param = vShape.y;
  float mask = 0.0;

  if (shape == 0) {
    // 柔光点：放射衰减。火星、孢子、萤光都用它
    mask = pow(clamp(1.0 - r, 0.0, 1.0), 1.5);
  } else if (shape == 1) {
    // 冲击环：内径由 param 给，环带越往外越淡
    float inner = clamp(param, 0.05, 0.95);
    float d = abs(r - inner);
    mask = 1.0 - smoothstep(0.0, 0.16 * (1.2 - inner), d);
  } else if (shape == 2) {
    // 火星条：竖向拉长的柔和余烬。
    // 早期版本用"细长硬边条"做拖影，实际看起来像火柴棍——所以改成两端都柔化的短条：
    // 远小于格子尺寸时靠"数量 + 速度"读运动，而不是靠一根硬线。
    float w = 0.16 + 0.14 * param;
    float body = 1.0 - smoothstep(w * 0.25, w, abs(p.x));
    float tail = 1.0 - smoothstep(0.25, 1.0, abs(p.y));
    mask = body * tail * 1.25;
  } else if (shape == 3) {
    // 冰晶：菱形轮廓 + 中心高光，param 控制锐度
    float d = abs(p.x) * 1.35 + abs(p.y) * (0.75 + 0.35 * param);
    mask = 1.0 - smoothstep(0.42, 0.60, d);
    mask += step(d, 0.22) * 0.45;
  } else if (shape == 4) {
    // 烟团：柔边 + 一点噪声瓣，读起来是"一团"而不是"一个圆"
    float n = hash21(floor(vUv * 7.0)) * 0.18;
    mask = pow(clamp(1.0 - r, 0.0, 1.0), 2.1) * (0.72 + n);
  } else if (shape == 5) {
    // 电弧：沿中轴来回折的细线，param 是相位
    float wobble = sin(p.y * 9.0 + param * 6.2831) * 0.16;
    float d = abs(p.x - wobble);
    float body = 1.0 - smoothstep(0.04, 0.10, d);
    mask = body * clamp(1.0 - abs(p.y) * 0.9, 0.0, 1.0);
  } else if (shape == 6) {
    // 核心球：高亮中心 + 外层光晕
    mask = pow(clamp(1.0 - r, 0.0, 1.0), 2.6) * 1.4 + pow(clamp(1.0 - r * 1.9, 0.0, 1.0), 1.2) * 0.45;
  } else {
    // 符文环：断续的环带（用格子哈希挖缺口），奥术专用
    float inner = clamp(0.55 + param * 0.25, 0.1, 0.92);
    float d = abs(r - inner);
    float band = 1.0 - smoothstep(0.0, 0.08, d);
    float gap = step(0.34, hash21(floor(vUv * 20.0)));
    mask = band * gap;
  }

  float alpha = vColor.a * clamp(mask, 0.0, 1.0);
  if (alpha <= 0.004) {
    discard;
  }
  gl_FragColor = vec4(vColor.rgb, alpha);
}
`;

/** 一层粒子网格：同一混合模式下的一次 draw call */
class ParticleBatch {
  readonly mesh: Mesh;
  readonly capacity: number;
  count = 0;
  private readonly positions: Float32Array;
  private readonly uv2: Float32Array;
  private readonly colors: Float32Array;

  constructor(name: string, scene: Scene, capacity: number, additive: boolean) {
    this.capacity = capacity;
    this.positions = new Float32Array(capacity * 4 * 3);
    this.uv2 = new Float32Array(capacity * 4 * 2);
    this.colors = new Float32Array(capacity * 4 * 4);

    const mesh = new Mesh(name, scene);
    const uvs = new Float32Array(capacity * 4 * 2);
    const indices: number[] = [];
    for (let index = 0; index < capacity; index += 1) {
      const v = index * 4;
      // 每个四边形固定 0..1 的 UV，形状在片元里按 uv 算，所以不需要图集
      uvs.set([0, 0, 1, 0, 1, 1, 0, 1], index * 8);
      indices.push(v, v + 1, v + 2, v, v + 2, v + 3);
    }
    mesh.setVerticesData(VertexBuffer.PositionKind, this.positions, true);
    mesh.setVerticesData(VertexBuffer.UVKind, uvs, false);
    mesh.setVerticesData(VertexBuffer.UV2Kind, this.uv2, true);
    mesh.setVerticesData(VertexBuffer.ColorKind, this.colors, true);
    mesh.setIndices(indices);
    mesh.hasVertexAlpha = true;
    mesh.isPickable = false;
    // 位置每帧都在变：跳过包围盒计算，也避免被视锥剔除误杀
    mesh.alwaysSelectAsActiveMesh = true;
    mesh.doNotSyncBoundingInfo = true;

    const material = new ShaderMaterial(
      "mat." + name,
      scene,
      { vertex: SHADER_NAME, fragment: SHADER_NAME },
      {
        attributes: ["position", "uv", "uv2", "color"],
        uniforms: ["worldViewProjection"],
        needAlphaBlending: true,
      },
    );
    material.backFaceCulling = false;
    // 透明粒子之间不写深度，但保留深度测试：粒子会被墙挡住，不会穿过地形显示
    material.disableDepthWrite = true;
    material.alphaMode = additive ? Constants.ALPHA_ADD : Constants.ALPHA_COMBINE;
    mesh.material = material;
    mesh.setEnabled(false);
    this.mesh = mesh;
  }

  /** 写入一个四边形；offset 是"局部坐标到世界"的基向量 */
  push(
    x0: number, y0: number, z0: number,
    ax: number, ay: number, az: number,
    bx: number, by: number, bz: number,
    half: number,
    r: number, g: number, b: number, a: number,
    shape: number, param: number,
  ): void {
    if (this.count >= this.capacity) return;
    const index = this.count;
    this.count += 1;
    const vp = index * 12;
    const p = this.positions;
    // 四角：(-1,-1) (1,-1) (1,1) (-1,1)，用两条世界基向量展开
    const corners = [-1, -1, 1, -1, 1, 1, -1, 1];
    for (let corner = 0; corner < 4; corner += 1) {
      const cx = corners[corner * 2] * half;
      const cy = corners[corner * 2 + 1] * half;
      const o = vp + corner * 3;
      p[o] = x0 + ax * cx + bx * cy;
      p[o + 1] = y0 + ay * cx + by * cy;
      p[o + 2] = z0 + az * cx + bz * cy;
    }
    const vShape = index * 8;
    for (let corner = 0; corner < 4; corner += 1) {
      this.uv2[vShape + corner * 2] = shape;
      this.uv2[vShape + corner * 2 + 1] = param;
    }
    const vColor = index * 16;
    for (let corner = 0; corner < 4; corner += 1) {
      const o = vColor + corner * 4;
      this.colors[o] = r;
      this.colors[o + 1] = g;
      this.colors[o + 2] = b;
      this.colors[o + 3] = a;
    }
  }

  /** 只上传真正用到的那一段缓冲，粒子少的时候带宽几乎为零 */
  flush(): void {
    const mesh = this.mesh;
    if (this.count === 0) {
      if (mesh.isEnabled()) mesh.setEnabled(false);
      return;
    }
    if (!mesh.isEnabled()) mesh.setEnabled(true);
    const vp = this.positionBuffer();
    vp.update(this.positions.subarray(0, this.count * 12));
    const uv2 = this.uv2Buffer();
    uv2.update(this.uv2.subarray(0, this.count * 8));
    const colors = this.colorBuffer();
    colors.update(this.colors.subarray(0, this.count * 16));
  }

  private positionBuffer() {
    const buffer = this.mesh.getVertexBuffer(VertexBuffer.PositionKind);
    if (!buffer) throw new Error("vfx 粒子网格缺少位置缓冲");
    return buffer;
  }

  private uv2Buffer() {
    const buffer = this.mesh.getVertexBuffer(VertexBuffer.UV2Kind);
    if (!buffer) throw new Error("vfx 粒子网格缺少 uv2 缓冲");
    return buffer;
  }

  private colorBuffer() {
    const buffer = this.mesh.getVertexBuffer(VertexBuffer.ColorKind);
    if (!buffer) throw new Error("vfx 粒子网格缺少颜色缓冲");
    return buffer;
  }

  dispose(): void {
    this.mesh.material?.dispose();
    this.mesh.dispose();
  }
}

/** 池子的运行指标，给性能面板和浏览器验证用 */
export interface ParticleStats {
  alive: number;
  budget: number;
  capacity: number;
  emitted: number;
  dropped: number;
  /** 本帧推演 + 上传耗时（毫秒） */
  cpuMs: number;
}

export class ParticlePool {
  readonly capacity: number;
  /** 软预算：默认等于容量，降级时调小，超出的生成请求直接丢弃 */
  private budgetLimit: number;
  private readonly addBatch: ParticleBatch;
  private readonly alphaBatch: ParticleBatch;
  private count = 0;
  private emitted = 0;
  private dropped = 0;
  private paused = false;
  private cpuMs = 0;

  // ==== 粒子状态（SoA：结构体数组会让 GC 在爆炸瞬间疯狂抖动） ====
  private readonly px: Float32Array;
  private readonly py: Float32Array;
  private readonly pz: Float32Array;
  private readonly vx: Float32Array;
  private readonly vy: Float32Array;
  private readonly vz: Float32Array;
  private readonly age: Float32Array;
  private readonly life: Float32Array;
  private readonly size0: Float32Array;
  private readonly size1: Float32Array;
  private readonly r0: Float32Array;
  private readonly g0: Float32Array;
  private readonly b0: Float32Array;
  private readonly a0: Float32Array;
  private readonly r1: Float32Array;
  private readonly g1: Float32Array;
  private readonly b1: Float32Array;
  private readonly shape: Float32Array;
  private readonly param: Float32Array;
  private readonly angle: Float32Array;
  private readonly spin: Float32Array;
  private readonly drag: Float32Array;
  private readonly gravity: Float32Array;
  private readonly fadePow: Float32Array;
  /** 位标记：1 = 普通混合层，2 = 贴地 */
  private readonly flags: Uint8Array;

  private readonly camInv = new Matrix();

  constructor(scene: Scene, name: string, capacity: number) {
    this.capacity = capacity;
    this.budgetLimit = capacity;
    this.addBatch = new ParticleBatch(name + ".additive", scene, capacity, true);
    this.alphaBatch = new ParticleBatch(name + ".alpha", scene, capacity, false);

    this.px = new Float32Array(capacity);
    this.py = new Float32Array(capacity);
    this.pz = new Float32Array(capacity);
    this.vx = new Float32Array(capacity);
    this.vy = new Float32Array(capacity);
    this.vz = new Float32Array(capacity);
    this.age = new Float32Array(capacity);
    this.life = new Float32Array(capacity);
    this.size0 = new Float32Array(capacity);
    this.size1 = new Float32Array(capacity);
    this.r0 = new Float32Array(capacity);
    this.g0 = new Float32Array(capacity);
    this.b0 = new Float32Array(capacity);
    this.a0 = new Float32Array(capacity);
    this.r1 = new Float32Array(capacity);
    this.g1 = new Float32Array(capacity);
    this.b1 = new Float32Array(capacity);
    this.shape = new Float32Array(capacity);
    this.param = new Float32Array(capacity);
    this.angle = new Float32Array(capacity);
    this.spin = new Float32Array(capacity);
    this.drag = new Float32Array(capacity);
    this.gravity = new Float32Array(capacity);
    this.fadePow = new Float32Array(capacity);
    this.flags = new Uint8Array(capacity);
  }

  /** 降级用：把软预算压到 capacity 的一个比例 */
  setBudget(ratio: number): void {
    this.budgetLimit = Math.max(0, Math.min(this.capacity, Math.floor(this.capacity * ratio)));
  }

  get budget(): number {
    return this.budgetLimit;
  }

  get alive(): number {
    return this.count;
  }

  get stats(): ParticleStats {
    return {
      alive: this.count,
      budget: this.budgetLimit,
      capacity: this.capacity,
      emitted: this.emitted,
      dropped: this.dropped,
      cpuMs: this.cpuMs,
    };
  }

  /** 生成一颗粒子；预算用尽时返回 false（调用方据此统计丢弃量，而不是偷偷降质量） */
  spawn(spec: ParticleSpawn): boolean {
    if (this.count >= this.budgetLimit) {
      this.dropped += 1;
      return false;
    }
    const i = this.count;
    this.count += 1;
    this.emitted += 1;
    this.px[i] = spec.x;
    this.py[i] = spec.y;
    this.pz[i] = spec.z;
    this.vx[i] = spec.vx;
    this.vy[i] = spec.vy;
    this.vz[i] = spec.vz;
    this.age[i] = 0;
    this.life[i] = Math.max(0.01, spec.life);
    this.size0[i] = spec.size;
    this.size1[i] = spec.size * spec.sizeEnd;
    this.r0[i] = spec.from.r;
    this.g0[i] = spec.from.g;
    this.b0[i] = spec.from.b;
    this.a0[i] = spec.from.a;
    const to = spec.to ?? spec.from;
    this.r1[i] = to.r;
    this.g1[i] = to.g;
    this.b1[i] = to.b;
    this.shape[i] = spec.shape;
    this.param[i] = spec.param;
    // 初始角度用黄金比例序列而不是 Math.random：同样的生成顺序必然得到同样的角度，
    // 特效因此可复现（回归截图对比要靠它），也避免和战斗随机流互相干扰
    this.angle[i] = ((i * 0.6180339887) % 1) * Math.PI * 2;
    this.spin[i] = spec.spin;
    this.drag[i] = spec.drag;
    this.gravity[i] = spec.gravity;
    this.fadePow[i] = spec.fadePow;
    this.flags[i] = (spec.layer === 1 ? 1 : 0) | (spec.flat ? 2 : 0);
    return true;
  }

  pause(): void {
    this.paused = true;
  }

  resume(): void {
    this.paused = false;
  }

  /**
   * 推演 + 上传。
   * 死粒子用「末尾交换」回收：数组永远紧凑，没有空洞，也不需要每帧扫描整个容量。
   */
  update(dt: number, camera: Camera | null): void {
    // dt = 0 是合法输入（"只重烘焙 + 重上传，不推进"），美术验收冻结帧要用它；
    // 只有显式 pause() 才真正停掉推演。
    if (this.paused) return;
    const started = performance.now();
    this.addBatch.count = 0;
    this.alphaBatch.count = 0;

    // 相机基向量：billboard 朝向在 CPU 端算，才能和"贴地粒子"共存于同一批
    let rx = 1, ry = 0, rz = 0, ux = 0, uy = 1, uz = 0;
    if (camera) {
      this.camInv.copyFrom(Matrix.Invert(camera.getViewMatrix()));
      const m = this.camInv.m;
      rx = m[0]; ry = m[1]; rz = m[2];
      ux = m[4]; uy = m[5]; uz = m[6];
    }

    let index = 0;
    while (index < this.count) {
      const age = (this.age[index] += dt);
      const life = this.life[index];
      if (age >= life) {
        // 与末尾交换，count 减一，下一步继续处理换过来的那颗
        const last = this.count - 1;
        if (index !== last) this.copy(last, index);
        this.count = last;
        continue;
      }

      let vx = this.vx[index];
      let vy = this.vy[index];
      let vz = this.vz[index];
      const gravity = this.gravity[index];
      if (gravity !== 0) vy += gravity * dt;
      const drag = this.drag[index];
      if (drag > 0) {
        const damp = Math.exp(-drag * dt);
        vx *= damp;
        vy *= damp;
        vz *= damp;
      }
      const px = (this.px[index] += vx * dt);
      const py = (this.py[index] += vy * dt);
      const pz = (this.pz[index] += vz * dt);
      this.vx[index] = vx;
      this.vy[index] = vy;
      this.vz[index] = vz;

      const t = age / life;
      const sizeStart = this.size0[index];
      const sizeEnd = this.size1[index];
      const size = sizeStart + (sizeEnd - sizeStart) * t;
      const fade = Math.pow(1 - t, this.fadePow[index]);
      const alpha = this.a0[index] * fade;
      if (alpha <= 0.004 || size <= 0) {
        index += 1;
        continue;
      }
      const r = this.r0[index] + (this.r1[index] - this.r0[index]) * t;
      const g = this.g0[index] + (this.g1[index] - this.g0[index]) * t;
      const b = this.b0[index] + (this.b1[index] - this.b0[index]) * t;

      const flags = this.flags[index];
      const angle = (this.angle[index] += this.spin[index] * dt);
      const half = size * 0.5;
      const batch = (flags & 1) === 0 ? this.addBatch : this.alphaBatch;
      const shape = this.shape[index];
      const param = this.param[index];

      if ((flags & 2) !== 0) {
        // 贴地：局部 X/Z 绕 Y 轴旋转，法线朝上。命中环与焦痕用它
        const cos = Math.cos(angle);
        const sin = Math.sin(angle);
        batch.push(
          px, py, pz,
          cos * half, 0, -sin * half,
          sin * half, 0, cos * half,
          1,
          r, g, b, alpha, shape, param,
        );
      } else {
        const cos = Math.cos(angle);
        const sin = Math.sin(angle);
        // 局部 x/y 方向 = 相机 right/up 绕视线旋转 angle
        const ax = (rx * cos + ux * sin) * half;
        const ay = (ry * cos + uy * sin) * half;
        const az = (rz * cos + uz * sin) * half;
        const bx = (ux * cos - rx * sin) * half;
        const by = (uy * cos - ry * sin) * half;
        const bz = (uz * cos - rz * sin) * half;
        batch.push(px, py, pz, ax, ay, az, bx, by, bz, 1, r, g, b, alpha, shape, param);
      }
      index += 1;
    }

    this.addBatch.flush();
    this.alphaBatch.flush();
    this.cpuMs = performance.now() - started;
  }

  /** 把末尾粒子搬到 index，保持紧凑 */
  private copy(from: number, to: number): void {
    this.px[to] = this.px[from];
    this.py[to] = this.py[from];
    this.pz[to] = this.pz[from];
    this.vx[to] = this.vx[from];
    this.vy[to] = this.vy[from];
    this.vz[to] = this.vz[from];
    this.age[to] = this.age[from];
    this.life[to] = this.life[from];
    this.size0[to] = this.size0[from];
    this.size1[to] = this.size1[from];
    this.r0[to] = this.r0[from];
    this.g0[to] = this.g0[from];
    this.b0[to] = this.b0[from];
    this.a0[to] = this.a0[from];
    this.r1[to] = this.r1[from];
    this.g1[to] = this.g1[from];
    this.b1[to] = this.b1[from];
    this.shape[to] = this.shape[from];
    this.param[to] = this.param[from];
    this.angle[to] = this.angle[from];
    this.spin[to] = this.spin[from];
    this.drag[to] = this.drag[from];
    this.gravity[to] = this.gravity[from];
    this.fadePow[to] = this.fadePow[from];
    this.flags[to] = this.flags[from];
  }

  clear(): void {
    this.count = 0;
    this.addBatch.count = 0;
    this.alphaBatch.count = 0;
    this.addBatch.mesh.setEnabled(false);
    this.alphaBatch.mesh.setEnabled(false);
  }

  resetCounters(): void {
    this.emitted = 0;
    this.dropped = 0;
  }

  dispose(): void {
    this.addBatch.dispose();
    this.alphaBatch.dispose();
  }
}
