/**
 * VFX 资源池：贴图 / 材质 / 网格模板 / 粒子系统，全部按 key 复用。
 *
 * 这是「性能」这一节的核心实现。明确约束：
 * 1. **贴图只生成一次**：程序化 RawTexture（不依赖 canvas 2D，浏览器和 Node 都能跑），
 *    四种形状各一份，之后所有特效共享。
 * 2. **材质按 (贴图, 色调) 缓存**：色调种类是有限的几个常量，
 *    所以材质总数有上界，不会随施法次数增长。
 * 3. **网格走模板 clone**（共享几何体）+ free list 复用，避免频繁 new/dispose。
 * 4. **粒子系统按预设池化**：爆炸这种短命系统从池里借还，
 *    避免「每次爆炸新建 ParticleSystem」触发 effect 重新编译。
 * 所有新建/复用次数都记在 stats 里，Playground 与性能面板直接展示，
 * 这样「资源复用」是可验证的事实而不是口头承诺。
 */
import {
  Color3,
  Constants,
  Material,
  Mesh,
  MeshBuilder,
  ParticleSystem,
  RawTexture,
  StandardMaterial,
  Texture,
  Vector3,
  type BaseTexture,
  type Scene,
} from "@babylonjs/core";
import {
  buildParticleSystem,
  PARTICLE_PRESETS,
  PARTICLE_UPDATE_SPEED,
  resetSystemToPreset,
  type BuildSystemOptions,
} from "./ParticlePresets";
import type { VfxPoolStats, VfxTextureKind } from "./types";

/** 网格模板种类 */
export type VfxMeshKind = "glow" | "groundRing" | "ringCard";

/** 程序化贴图的边长 */
const TEXTURE_SIZE: Record<VfxTextureKind, number> = {
  glow: 128,
  spark: 64,
  flame: 128,
  ring: 128,
  droplet: 64,
};

/**
 * 生成径向衰减贴图。
 * 形状写在 **alpha** 通道，RGB 只承载色相：
 * 加法混合的源因子是 SRC_ALPHA，如果 RGB 也乘一遍衰减就会变成 falloff²（更暗更硬）。
 * 材质侧统一「漫反射压黑 + 自发光给色调 + alpha 取贴图」，保证只衰减一次。
 */
function buildRadialTexture(scene: Scene, kind: VfxTextureKind): BaseTexture | null {
  const size = TEXTURE_SIZE[kind];
  const data = new Uint8Array(size * size * 4);
  const center = (size - 1) / 2;
  const maxRadius = center;

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const dx = (x - center) / maxRadius;
      const dy = (y - center) / maxRadius;
      const distance = Math.min(1, Math.sqrt(dx * dx + dy * dy));
      let falloff: number;
      let r = 1;
      let g = 1;
      let b = 1;

      switch (kind) {
        case "glow":
          // 中心白热、边缘柔和：指数 2.6 让光晕收得够快，不会糊成一片
          falloff = Math.pow(1 - distance, 2.6);
          break;
        case "spark":
          // 火星要更「硬」：中心很亮、边缘迅速消失，才能看出速度感
          falloff = Math.pow(1 - distance, 5);
          g = 1 - distance * 0.18;
          b = 1 - distance * 0.55;
          break;
        case "flame": {
          // 火焰做成上宽下窄的水滴：y 越大（屏幕下方）alpha 越实
          const vertical = 0.62 + 0.38 * (1 - (y / (size - 1)));
          falloff = Math.pow(1 - distance, 1.8) * vertical;
          g = 1 - distance * 0.3;
          b = 1 - distance * 0.7;
          break;
        }
        case "ring": {
          // 环形：d≈0.78 处最亮，向内向外都衰减，形成一圈光带
          const band = Math.abs(distance - 0.78) / 0.22;
          falloff = Math.max(0, 1 - band) ** 1.6;
          break;
        }
        case "droplet": {
          // 液滴：下半部圆、上半部收尖（屏幕坐标 y 越大越靠下）
          const t = y / (size - 1);
          const taper = 0.55 + 0.45 * t;
          falloff = Math.pow(Math.max(0, 1 - distance / taper), 2.2);
          g = 1 - distance * 0.25;
          b = 1 - distance * 0.45;
          break;
        }
      }

      const amount = Math.max(0, Math.min(1, falloff));
      const index = (y * size + x) * 4;
      // 形状只写进 alpha：加法混合的源因子是 SRC_ALPHA，
      // 如果 RGB 也乘一遍衰减，亮度就会变成 falloff²，粒子会又暗又「硬」。
      data[index] = Math.round(255 * r);
      data[index + 1] = Math.round(255 * g);
      data[index + 2] = Math.round(255 * b);
      data[index + 3] = Math.round(255 * amount);
    }
  }

  try {
    const texture = RawTexture.CreateRGBATexture(
      data,
      size,
      size,
      scene,
      true,
      false,
      Texture.BILINEAR_SAMPLINGMODE,
    );
    texture.name = "vfx.tex." + kind;
    texture.hasAlpha = true;
    return texture;
  } catch (error) {
    // 无 GPU 上下文（例如纯逻辑单测）时降级成无贴图，特效不崩，只是没有形状
    console.warn("[vfx] 程序化贴图创建失败，降级为无贴图:", error);
    return null;
  }
}

/**
 * 资源池主体。
 * 注意：这里的方法都假定「同一时刻一个借出对象只被一个使用者持有」，
 * 所以不要把 acquire 到的系统跨 bundle 共享。
 */
export class VfxPool {
  private readonly scene: Scene;
  private readonly textures = new Map<VfxTextureKind, BaseTexture | null>();
  private readonly materials = new Map<string, StandardMaterial>();
  private readonly meshTemplates = new Map<VfxMeshKind, Mesh>();
  private readonly meshFree = new Map<VfxMeshKind, Mesh[]>();
  private readonly systemFree = new Map<string, ParticleSystem[]>();
  private readonly counter: VfxPoolStats = {
    createdMeshes: 0,
    createdSystems: 0,
    createdMaterials: 0,
    createdTextures: 0,
    reusedMeshes: 0,
    reusedSystems: 0,
    liveMeshes: 0,
    liveSystems: 0,
  };

  /** 暂停门控状态：冻结中为 true */
  private frozen = false;
  /** 冻结前各系统的 updateSpeed（解冻时原值恢复，不硬写 1/60） */
  private readonly frozenSpeeds = new Map<ParticleSystem, number>();

  constructor(scene: Scene) {
    this.scene = scene;
  }

  /** 取共享贴图（首次调用时程序化生成） */
  getTexture(kind: VfxTextureKind): BaseTexture | null {
    if (this.textures.has(kind)) return this.textures.get(kind) ?? null;
    const texture = buildRadialTexture(this.scene, kind);
    this.textures.set(kind, texture);
    if (texture) this.counter.createdTextures += 1;
    return texture;
  }

  /**
   * 取加法混合材质。key = 贴图种类 + 色调，色调是有限几个常量，
   * 因此材质数量有上界（实测每个场景 < 8 个）。
   */
  getAdditiveMaterial(kind: VfxTextureKind, tintHex: string, vertexAlpha = false): StandardMaterial {
    const key = kind + "|" + tintHex + (vertexAlpha ? "|v" : "");
    const cached = this.materials.get(key);
    if (cached) return cached;

    const texture = this.getTexture(kind);
    const tint = Color3.FromHexString(tintHex);
    const material = new StandardMaterial("vfx.mat." + key, this.scene);
    material.diffuseTexture = texture;
    material.useAlphaFromDiffuseTexture = true;
    // 漫反射压黑、自发光给色调：光照不参与，颜色完全由 tint 决定
    material.diffuseColor = vertexAlpha ? tint : Color3.Black();
    material.emissiveColor = vertexAlpha ? Color3.Black() : tint;
    material.specularColor = Color3.Black();
    material.disableLighting = true;
    material.alphaMode = Constants.ALPHA_ADD;
    // 显式声明走 alpha blend 通道：否则 alpha=1 的网格会被丢进不透明批次，加法混合失效
    material.transparencyMode = Material.MATERIAL_ALPHABLEND;
    material.disableDepthWrite = true;
    material.backFaceCulling = false;
    this.materials.set(key, material);
    this.counter.createdMaterials += 1;
    return material;
  }

  private getMeshTemplate(kind: VfxMeshKind): Mesh {
    const cached = this.meshTemplates.get(kind);
    if (cached) return cached;

    let template: Mesh;
    switch (kind) {
      case "groundRing": {
        // 地面冲击波：平躺的方片 + 环形贴图。
        // 旋转必须烘进顶点（bakeCurrentTransformIntoVertices），
        // 否则归还池时 rotation 被清零，这枚环会立起来。
        const plane = MeshBuilder.CreatePlane("vfx.tpl.groundRing", { size: 1 }, this.scene);
        plane.rotation.x = Math.PI / 2;
        plane.bakeCurrentTransformIntoVertices();
        template = plane;
        break;
      }
      case "ringCard":
        // 竖直方向的冲击壳：面向摄像机的环形卡片，让爆炸在 3D 里读得出体积
        template = MeshBuilder.CreatePlane("vfx.tpl.ringCard", { size: 1 }, this.scene);
        template.billboardMode = Mesh.BILLBOARDMODE_ALL;
        break;
      case "glow":
      default:
        // 发光核心：面向摄像机的方片
        template = MeshBuilder.CreatePlane("vfx.tpl.glow", { size: 1 }, this.scene);
        template.billboardMode = Mesh.BILLBOARDMODE_ALL;
        break;
    }

    template.isVisible = false;
    template.isPickable = false;
    template.alwaysSelectAsActiveMesh = true;
    this.meshTemplates.set(kind, template);
    return template;
  }

  /** 借一个网格（模板 clone，几何体共享） */
  acquireMesh(kind: VfxMeshKind): Mesh {
    const free = this.meshFree.get(kind);
    const pooled = free?.pop();
    this.counter.liveMeshes += 1;
    if (pooled) {
      this.counter.reusedMeshes += 1;
      pooled.isVisible = true;
      pooled.visibility = 1;
      return pooled;
    }
    this.counter.createdMeshes += 1;
    const mesh = this.getMeshTemplate(kind).clone("vfx." + kind);
    mesh.isPickable = false;
    mesh.isVisible = true;
    mesh.visibility = 1;
    mesh.alwaysSelectAsActiveMesh = true;
    return mesh;
  }

  /** 归还网格：只是隐藏并入池，不 dispose（dispose 会在战斗里造成 GC 抖动） */
  releaseMesh(kind: VfxMeshKind, mesh: Mesh): void {
    mesh.isVisible = false;
    mesh.visibility = 0;
    mesh.scaling.setAll(1);
    mesh.rotation.set(0, 0, 0);
    this.counter.liveMeshes = Math.max(0, this.counter.liveMeshes - 1);
    const free = this.meshFree.get(kind) ?? [];
    free.push(mesh);
    this.meshFree.set(kind, free);
  }

  /**
   * 新建一个独占的粒子系统（不走池）。
   * 只给 ProjectileVfx 用：bundle 自己会长期持有系统，bundle 本身在 ProjectileVfx 里池化，
   * 所以不需要系统级别的池。
   */
  createOwnedSystem(presetId: string, options: BuildSystemOptions): ParticleSystem {
    const preset = PARTICLE_PRESETS[presetId];
    const texture = this.getTexture(preset ? preset.texture : "glow");
    const system = buildParticleSystem(this.scene, presetId, texture, options);
    this.counter.createdSystems += 1;
    this.counter.liveSystems += 1;
    this.trackFrozenState(system);
    return system;
  }

  /** 借一个池化粒子系统（爆炸爆发用；burst 模式：只在 manualEmitCount 时发射） */
  acquireBurstSystem(presetId: string): ParticleSystem {
    const free = this.systemFree.get(presetId);
    const pooled = free?.pop();
    if (pooled) {
      this.counter.reusedSystems += 1;
      this.counter.liveSystems += 1;
      pooled.manualEmitCount = 0;
      // 归还在暂停期间发生时，系统会被冻结成 updateSpeed=0；借出时按当前门控状态重新定速，
      // 否则「暂停中产出、恢复后借出」的系统会永远不动（实测过，肉眼是爆炸只剩静态贴片）。
      pooled.updateSpeed = this.frozen ? 0 : PARTICLE_UPDATE_SPEED;
      this.trackFrozenState(pooled);
      pooled.start();
      return pooled;
    }
    // 新建路径：createOwnedSystem 内部已经把 createdSystems / liveSystems 各记一次，
    // 这里再加就是重复计数（会导致「借出数 > 场景里真实系统数」的假统计）
    return this.createOwnedSystem(presetId, { burst: true });
  }

  /**
   * 归还池化系统：停止发射 + 清空残留粒子 + **复位预设基准**。
   *
   * 只做 stop()+reset() 是不够的：Babylon 的 reset() 只清 `_particles`/`_stockParticles`，
   * 不会清 `startDirectionFunction` / `minSize`/`maxSize` / 颜色阶梯，
   * 于是复用时会串味（锥形喷溅传给下一次爆炸、尺寸在复用中逐次累乘）。
   * 复位逻辑集中在 ParticlePresets.resetSystemToPreset()，这里只负责调用。
   */
  releaseBurstSystem(presetId: string, system: ParticleSystem): void {
    system.stop();
    system.reset();
    resetSystemToPreset(system, presetId);
    this.counter.liveSystems = Math.max(0, this.counter.liveSystems - 1);
    const free = this.systemFree.get(presetId) ?? [];
    free.push(system);
    this.systemFree.set(presetId, free);
  }

  /**
   * 释放一个「bundle 独占」的粒子系统并**回写统计**。
   *
   * 为什么要单独一个方法：createOwnedSystem() 会把 liveSystems +1，
   * 但 bundle 销毁时如果直接调 system.dispose(false)，那个计数永远不会减回来——
   * 于是 100 发齐射 + reset 之后 stats.pool.liveSystems 仍然报 8，
   * 与场景里真实的系统数对不上（ISSUE-20261029-063 的「统计不回写」一项）。
   * 注意仍然是 dispose(false)：贴图归池所有。
   */
  disposeOwnedSystem(system: ParticleSystem): void {
    system.dispose(false);
    this.counter.liveSystems = Math.max(0, this.counter.liveSystems - 1);
    // 已经销毁的系统不能留在冻结记录里，否则解冻时会对已 dispose 的对象写 updateSpeed
    this.frozenSpeeds.delete(system);
  }

  /**
   * 清掉池里的**空闲**对象（重开局 / 切场景时调用）。
   *
   * 为什么需要它：`reset()` 只把 mesh / system 归还到 free list，它们仍挂在 `scene.meshes` /
   * `scene.particleSystems` 上。100 发齐射后 reset，场景里仍然常驻 222 个 mesh、
   * 17 个系统（实测，ISSUE-20261029-063），而玩家眼前一个特效都没有——
   * 这种「不可见的常驻」既吃内存也让「画面/对象数回基线」无法断言。
   *
   * 保留的是**真正昂贵**的东西：程序化贴图、材质缓存、网格模板（它们的创建成本远高于 clone），
   * 所以下次施法仍然不会重新编译 shader、不会重新生成贴图。
   */
  trimFree(): void {
    for (const free of this.meshFree.values()) {
      for (const mesh of free) mesh.dispose();
    }
    this.meshFree.clear();
    for (const systemList of this.systemFree.values()) {
      for (const system of systemList) system.dispose(false);
    }
    this.systemFree.clear();
    // 注意：不清 frozenSpeeds —— 那里的键是**仍然存活**的 bundle 系统，
    // 暂停中 reset 再解冻时必须还能恢复它们的原速度（live 计数在归还时已经减过，这里不重复扣减）
  }

  /**
   * 暂停门控：把本池负责的所有 `vfx.*` 粒子系统冻结 / 解冻。
   *
   * 为什么放在池里：暂停期间**仍然可能新建系统**（事件驱动的一次性爆发、暂停后恢复前的
   * 首次 syncProjectiles 等）。若只在 setPaused 那一刻扫一遍场景，
   * 之后新建的系统会带着基准 updateSpeed=1/60 继续走——这正是
   * ISSUE-20261029-062 里「暂停中新建系统 updateSpeed 仍 1/60」的成因。
   * 因此：① 新建/借出的系统一律过 trackFrozenState()；② 解冻时恢复**冻结前记录的原值**，
   * 不再硬写 1/60（系统可能被外部调成别的速度）。
   */
  setFrozen(frozen: boolean): void {
    if (this.frozen === frozen) return;
    this.frozen = frozen;
    if (frozen) {
      for (const system of this.scene.particleSystems) {
        if (!system.name.startsWith("vfx.")) continue;
        // scene.particleSystems 的元素类型是 IParticleSystem，本池只管理 ParticleSystem
        const particleSystem = system as ParticleSystem;
        if (!this.frozenSpeeds.has(particleSystem)) this.frozenSpeeds.set(particleSystem, particleSystem.updateSpeed);
        particleSystem.updateSpeed = 0;
      }
      return;
    }
    for (const [system, speed] of this.frozenSpeeds) system.updateSpeed = speed;
    this.frozenSpeeds.clear();
  }

  /** 新建/借出的系统必须过这里：冻结期间立刻停机并记录基准速度 */
  private trackFrozenState(system: ParticleSystem): void {
    if (!this.frozen) return;
    if (!this.frozenSpeeds.has(system)) this.frozenSpeeds.set(system, system.updateSpeed);
    system.updateSpeed = 0;
  }

  /** 池化统计快照（拷贝，避免外部改到内部计数） */
  getStats(): VfxPoolStats {
    return { ...this.counter };
  }

  dispose(): void {
    for (const free of this.meshFree.values()) {
      for (const mesh of free) mesh.dispose();
    }
    this.meshFree.clear();
    // dispose(false)：贴图由本池统一在下面销毁，系统不要抢着销毁共享贴图
    for (const systemList of this.systemFree.values()) {
      for (const system of systemList) system.dispose(false);
    }
    this.systemFree.clear();
    for (const template of this.meshTemplates.values()) template.dispose();
    this.meshTemplates.clear();
    for (const material of this.materials.values()) material.dispose();
    this.materials.clear();
    for (const texture of this.textures.values()) texture?.dispose();
    this.textures.clear();
  }
}

/** 便捷：把位置写进 Vector3 类型的发射器（避免每帧分配） */
export function setEmitterPosition(system: ParticleSystem, position: { x: number; y: number; z: number }): void {
  if (system.emitter instanceof Vector3) {
    system.emitter.set(position.x, position.y, position.z);
  } else {
    system.emitter = new Vector3(position.x, position.y, position.z);
  }
}
