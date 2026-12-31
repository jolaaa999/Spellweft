import { usePaintedLight } from "./visual/unlit";
import { Color3, Material, Mesh, MeshBuilder, StandardMaterial, VertexData, type Scene } from "../render/runtime";

/** 活动特效上限：超出就丢最旧的，宁可少一个闪光也不要拖垮帧率 */
const MAX_BURSTS = 48;
const MAX_RINGS = 32;
/** 爆炸冲击波单独一档上限：范围伤害可能连发，视觉必须比规则更早封顶 */
const MAX_SHOCKS = 24;

/**
 * 备用闪光直接绘制多圈径向渐隐面。四瓣高光收尖，外缘透明。
 * 受击与角色动作可以共用一份几何，中心不再有遮挡整个人物的球体。
 */
function flashGeometry(scene: Scene): Mesh {
  const mesh = new Mesh("burst.template", scene);
  const data = new VertexData();
  const positions: number[] = [0,0,0], indices: number[] = [], colors: number[] = [1,1,1,1];
  const segments = 48;
  let first = 0;
  for (const [radius, strength, petal] of [
    [.032, .98, .66], [.082, .7, .51], [.18, .31, .4], [.265, .095, .66], [.31, 0, .61],
  ]) {
    const start = positions.length/3;
    for (let i = 0; i < segments; i++) {
      const t = (i/segments)*Math.PI*2;
      const ray = Math.abs(Math.cos(t*2)) ** 10;
      const r = radius * (1 + petal * ray);
      positions.push(Math.cos(t)*r, Math.sin(t)*r, 0);
      colors.push(1, 1, 1, strength);
      const j = (i+1)%segments;
      if (!first) indices.push(0,start+i,start+j);
      else indices.push(first+i,start+i,first+j,first+j,start+i,start+j);
    }
    first = start;
  }
  data.positions = positions;
  data.colors = colors;
  data.indices = indices;
  data.applyToMesh(mesh);
  mesh.hasVertexAlpha = true;
  mesh.billboardMode = Mesh.BILLBOARDMODE_ALL;
  return mesh;
}

interface Burst {
  mesh: Mesh;
  life: number;
  ttl: number;
  targetScale: number;
}

interface Ring {
  mesh: Mesh;
  life: number;
  ttl: number;
  radius: number;
}

/** 爆炸冲击波：与预警圈共用同一个环几何体，但由内向外张开 */
interface Shock {
  mesh: Mesh;
  life: number;
  ttl: number;
  radius: number;
}

/**
 * 临时特效系统：施法闪光、命中爆点、死亡消散、以及敌人出手前的预警圈。
 *
 * 关键实现约束：**不能每次都新建材质**。
 * 每次新建 StandardMaterial 都会触发一次着色器编译，实测会把帧率打到个位数，
 * 所以这里按颜色缓存材质、按对象池复用 mesh（clone 共享几何体），
 * 存活期只用 mesh.visibility 做淡出。
 */
export class EffectSystem {
  private readonly scene: Scene;
  private readonly materials = new Map<string, StandardMaterial>();
  private readonly burstTemplate: Mesh;
  private readonly ringTemplate: Mesh;
  private readonly burstPool: Mesh[] = [];
  private readonly ringPool: Mesh[] = [];
  private readonly shockPool: Mesh[] = [];
  private bursts: Burst[] = [];
  private rings: Ring[] = [];
  private shocks: Shock[] = [];

  constructor(scene: Scene) {
    this.scene = scene;
    this.burstTemplate = flashGeometry(scene);
    this.burstTemplate.isVisible = false;
    this.burstTemplate.isPickable = false;

    this.ringTemplate = MeshBuilder.CreateTorus("ring.template", { diameter: 1, thickness: .022, tessellation: 36 }, scene);
    this.ringTemplate.isVisible = false;
    this.ringTemplate.isPickable = false;
  }

  private getMaterial(colorHex: string): StandardMaterial {
    const cached = this.materials.get(colorHex);
    if (cached) return cached;

    const color = Color3.FromHexString(colorHex);
    const material = new StandardMaterial("mat.fx." + colorHex, this.scene);
    material.emissiveColor = color;
    material.diffuseColor = color;
    usePaintedLight(material);
    material.transparencyMode = Material.MATERIAL_ALPHABLEND;
    material.disableDepthWrite = true;
    material.backFaceCulling = false;
    this.materials.set(colorHex, material);
    return material;
  }

  private take(pool: Mesh[], template: Mesh, name: string): Mesh {
    const mesh = pool.pop() ?? template.clone(name);
    // 克隆继承模板隐藏状态。第一次和重复取用必须都打开绘制。
    mesh.isVisible = true;
    mesh.isPickable = false;
    return mesh;
  }

  private release(mesh: Mesh, pool: Mesh[]): void {
    mesh.isVisible = false;
    pool.push(mesh);
  }

  spawnBurst(
    position: { x: number; y: number; z: number },
    colorHex: string,
    targetScale: number,
    ttl: number,
  ): void {
    // 上限兜底：帧时间被拉长时（后台标签页、卡顿）事件会短时间堆积，
    // 无上限会让活动网格数量失控，进而把卡顿放大成雪崩
    if (this.bursts.length >= MAX_BURSTS) {
      const oldest = this.bursts.shift();
      if (oldest) this.release(oldest.mesh, this.burstPool);
    }
    const mesh = this.take(this.burstPool, this.burstTemplate, "burst");
    mesh.material = this.getMaterial(colorHex);
    mesh.position.set(position.x, position.y, position.z);
    mesh.scaling.setAll(0.25);
    mesh.visibility = 0.85;
    this.bursts.push({ mesh, life: 0, ttl, targetScale });
  }

  /** 地面预警圈：敌人出手前铺在地面上，给玩家一个明确的可读信号 */
  spawnRing(
    position: { x: number; y: number; z: number },
    radius: number,
    colorHex: string,
    ttl: number,
  ): void {
    if (this.rings.length >= MAX_RINGS) {
      const oldest = this.rings.shift();
      if (oldest) this.release(oldest.mesh, this.ringPool);
    }
    const mesh = this.take(this.ringPool, this.ringTemplate, "ring");
    mesh.material = this.getMaterial(colorHex);
    mesh.position.set(position.x, 0.06, position.z);
    mesh.scaling.setAll(radius * 2);
    mesh.visibility = 0.9;
    this.rings.push({ mesh, life: 0, ttl, radius });
  }

  /**
   * 爆炸冲击波：从中心向外张开的一个环。
   * 半径直接取自规则层的 ExplosionSpec（不是表现层自己编的数），
   * 这样玩家看到的黄圈就代表实际会被波及的范围。
   */
  spawnShockwave(
    position: { x: number; y: number; z: number },
    radius: number,
    colorHex: string,
    ttl = 0.3,
  ): void {
    if (this.shocks.length >= MAX_SHOCKS) {
      const oldest = this.shocks.shift();
      if (oldest) this.release(oldest.mesh, this.shockPool);
    }
    const mesh = this.take(this.shockPool, this.ringTemplate, "shock");
    mesh.material = this.getMaterial(colorHex);
    // 贴地一点：冲击波是从地面扩散的，抬太高会和投射物糊在一起
    mesh.position.set(position.x, Math.max(0.12, position.y * 0.5), position.z);
    mesh.scaling.setAll(radius * 0.5);
    mesh.visibility = 0.95;
    this.shocks.push({ mesh, life: 0, ttl, radius });
  }

  /** 当前活动特效数量（只读，供性能面板统计） */
  getActiveCount(): number {
    return this.bursts.length + this.rings.length + this.shocks.length;
  }

  update(dt: number): void {
    if (this.bursts.length > 0) {
      const remaining: Burst[] = [];
      for (const burst of this.bursts) {
        burst.life += dt;
        const progress = Math.min(1, burst.life / burst.ttl);
        const scale = 0.25 + (burst.targetScale - 0.25) * progress;
        burst.mesh.scaling.setAll(scale);
        burst.mesh.visibility = 0.85 * (1 - progress);

        if (progress >= 1) {
          this.release(burst.mesh, this.burstPool);
          continue;
        }
        remaining.push(burst);
      }
      this.bursts = remaining;
    }

    if (this.shocks.length > 0) {
      const remaining: Shock[] = [];
      for (const shock of this.shocks) {
        shock.life += dt;
        const progress = Math.min(1, shock.life / shock.ttl);
        // 先快后慢抵达实际半径。不能让前缘越过伤害范围。
        shock.mesh.scaling.setAll(shock.radius * 2 * (1 - .75 * (1 - progress) ** 2));
        shock.mesh.visibility = 0.95 * (1 - progress) ** 1.5;
        if (progress >= 1) {
          this.release(shock.mesh, this.shockPool);
          continue;
        }
        remaining.push(shock);
      }
      this.shocks = remaining;
    }

    if (this.rings.length > 0) {
      const remaining: Ring[] = [];
      for (const ring of this.rings) {
        ring.life += dt;
        const progress = Math.min(1, ring.life / ring.ttl);
        // 由外向内收拢：预警圈收紧到一半时敌人出手，读起来像「瞄准」
        ring.mesh.scaling.setAll(ring.radius * 2 * (1 - 0.45 * progress));
        ring.mesh.visibility = 0.9 * (1 - progress * 0.2);

        if (progress >= 1) {
          this.release(ring.mesh, this.ringPool);
          continue;
        }
        remaining.push(ring);
      }
      this.rings = remaining;
    }
  }

  reset(): void {
    for (const shock of this.shocks) this.release(shock.mesh, this.shockPool);
    this.shocks = [];
    for (const burst of this.bursts) this.release(burst.mesh, this.burstPool);
    this.bursts = [];
    for (const ring of this.rings) this.release(ring.mesh, this.ringPool);
    this.rings = [];
  }

  dispose(): void {
    this.reset();
    for (const mesh of this.burstPool) mesh.dispose();
    this.burstPool.length = 0;
    for (const mesh of this.ringPool) mesh.dispose();
    this.ringPool.length = 0;
    for (const mesh of this.shockPool) mesh.dispose();
    this.shockPool.length = 0;
    this.burstTemplate.dispose();
    this.ringTemplate.dispose();
    for (const material of this.materials.values()) material.dispose();
    this.materials.clear();
  }
}
