import { MeshBuilder, type Mesh, type Scene } from "../render/runtime";
import type { CombatEvent, EnemyState } from "@spellweft/combat-core";
import { annulus, createTelegraphInk, Mark } from "./battleArt/telegraphInk";
import type { BattleInk } from "./battleArt/ink";

type TelegraphEvent = Extract<CombatEvent, { type: "enemy-telegraph" }>;
type Windup = Readonly<Pick<EnemyState, "id" | "alive" | "windupTimer">>;
type Point = Readonly<{ x: number; z: number }>;

interface Warning {
  enemyId: number;
  critical: boolean;
  meshes: Mesh[];
  life: number;
  ttl: number;
  reach: number;
  mark: Mark;
}

const MAX_WARNINGS = 24;
const SIDES = 80;

/**
 * 只投影战斗层已经发出的方向、落点和范围。外沿从前摇第一帧起固定，
 * 只用填充层和内侧刻度表达出手时间，暂停或冷读时跟随同一份 windupTimer。
 */
export class EnemyTelegraphView {
  private readonly ringTemplate: Mesh;
  private readonly beamTemplate: Mesh;
  private readonly discTemplate: Mesh;
  private readonly ringPool: Mesh[] = [];
  private readonly beamPool: Mesh[] = [];
  private readonly discPool: Mesh[] = [];
  private readonly warnings: Warning[] = [];
  private readonly ink: BattleInk;
  private readonly motion: number;

  constructor(scene: Scene) {
    this.ink = createTelegraphInk(scene);
    this.motion = typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? 0 : 1;
    this.ringTemplate = annulus(scene, SIDES);
    this.beamTemplate = MeshBuilder.CreateGround("telegraph.beam.template", { width: 1, height: 1 }, scene);
    this.discTemplate = MeshBuilder.CreateDisc("telegraph.disc.template", { radius: .5, tessellation: SIDES }, scene);
    for (const mesh of [this.ringTemplate, this.beamTemplate, this.discTemplate]) {
      mesh.isVisible = false;
      mesh.isPickable = false;
    }
  }

  private take(pool: Mesh[], template: Mesh, name: string, order: number): Mesh {
    const mesh = pool.pop() ?? template.clone(name);
    // 模板是隐藏的，首次克隆和再次借用都显式恢复可见性。
    mesh.isVisible = true;
    mesh.isPickable = false;
    mesh.alphaIndex = order;
    mesh.material = this.ink.material;
    return mesh;
  }

  private addSite(position: Point, radius: number, order: number): Mesh[] {
    const disc = this.take(this.discPool, this.discTemplate, "telegraph.disc", 1);
    disc.rotation.set(Math.PI / 2, 0, 0);
    disc.scaling.set(2 * radius, 2 * radius, 1);
    disc.position.set(position.x, .078, position.z);
    const rim = this.take(this.ringPool, this.ringTemplate, "telegraph.ring", order);
    rim.position.set(position.x, .09, position.z);
    rim.scaling.set(2 * radius, 1, 2 * radius);
    return [disc, rim];
  }

  private addBeam(origin: Point, dx: number, dz: number, length: number, width: number, order: number): Mesh {
    const mesh = this.take(this.beamPool, this.beamTemplate, "telegraph.beam", order);
    mesh.scaling.set(width, 1, length);
    mesh.rotation.set(0, Math.atan2(dx, dz), 0);
    mesh.position.set(origin.x + dx * length * .5, .086, origin.z + dz * length * .5);
    return mesh;
  }

  private paint(warning: Warning): void {
    const t = Math.min(1, warning.life / warning.ttl);
    for (let i = 0; i < warning.meshes.length; i++) {
      // 圆形始终按“内盘、外圈”的次序成对加入，两层共享同一个时钟。
      const mode = warning.mark >= Mark.MeleeSite && i === 1 ? warning.mark + 3 : warning.mark;
      this.ink.set(warning.meshes[i], t, warning.reach, mode, this.motion + (warning.critical ? 2 : 0));
    }
  }

  add(event: TelegraphEvent, elapsed = 0): boolean {
    const shape = event.shape;
    if (!shape) return false;
    const critical = event.critical === true;
    const previous = this.warnings.findIndex(w => w.enemyId === event.enemyId);
    if (previous >= 0) this.release(this.warnings.splice(previous, 1)[0]);
    if (this.warnings.length >= MAX_WARNINGS) {
      const ordinary = this.warnings.findIndex(w => !w.critical);
      // 满屏暴击时保留所有高危落点。返回 true，避免上层给被省略的射线补画圆圈。
      if (ordinary < 0 && !critical) return true;
      this.release(this.warnings.splice(Math.max(0, ordinary), 1)[0]);
    }

    // 压在法术批次 (3) 上方，仍让位给敌弹 (4)，保持对实体的深度测试。内盘留在地表层。
    const order = critical ? 3.5 : 3.25;
    const reach = Math.max(.01, event.radius);
    let mark: Mark;
    let meshes: Mesh[];
    if (shape === "line" || shape === "fan") {
      const x = event.aimX ?? 0, z = event.aimZ ?? 0;
      const length = Math.hypot(x, z);
      const dx = length > 1e-4 ? x / length : 0;
      const dz = length > 1e-4 ? z / length : 1;
      const origin = { x: event.originX ?? event.position.x, z: event.originZ ?? event.position.z };
      const charge = event.attack === "charge" || event.attack === "rush";
      mark = shape === "fan" ? Mark.Barrage : charge ? Mark.Charge : Mark.Aim;
      const width = shape === "fan" ? .3 : charge ? .95 : .42;
      // 和存档攻击表同一发数上界。保留实际射线数，不给单发和双发补假轨迹。
      const count = shape === "fan" ? Math.min(256, Math.max(1, event.count ?? 7)) : 1;
      const spread = event.spread ?? Math.PI * .4;
      meshes = [];
      for (let index = 0; index < count; index++) {
        const angle = count === 1 ? 0 : (index / (count - 1) - .5) * spread;
        const c = Math.cos(angle), s = Math.sin(angle);
        meshes.push(this.addBeam(origin, dx * c - dz * s, dx * s + dz * c, reach, width, order));
      }
    } else {
      mark = shape === "ring" || event.attack === "aoe" ? Mark.SlamSite :
        event.kind === "ranged" ? Mark.RangedSite : Mark.MeleeSite;
      meshes = this.addSite(event.position, reach, order);
    }
    const warning = {
      enemyId: event.enemyId, critical, meshes, life: Math.max(0, elapsed),
      ttl: Math.max(.01, event.duration), mark, reach,
    };
    this.paint(warning);
    this.warnings.push(warning);
    return true;
  }

  private release(warning: Warning): void {
    for (const mesh of warning.meshes) {
      mesh.isVisible = false;
      if (mesh.name === "telegraph.ring") this.ringPool.push(mesh);
      else if (mesh.name === "telegraph.beam") this.beamPool.push(mesh);
      else this.discPool.push(mesh);
    }
    warning.meshes.length = 0;
  }

  update(dt: number, enemies?: readonly Windup[]): void {
    const step = Math.min(Math.max(0, dt), .1);
    for (let i = this.warnings.length - 1; i >= 0; i--) {
      const warning = this.warnings[i];
      const source = enemies?.find(enemy => enemy.id === warning.enemyId);
      const remaining = source?.alive ? source.windupTimer : 0;
      if (enemies ? !(remaining > 0) : warning.life + step >= warning.ttl) {
        this.release(warning);
        this.warnings.splice(i, 1);
        continue;
      }
      const life = enemies ? Math.max(0, warning.ttl - remaining) : warning.life + step;
      if (warning.life === life) continue;
      warning.life = life;
      this.paint(warning);
    }
  }

  get activeCount(): number {
    return this.warnings.length;
  }

  reset(): void {
    for (const warning of this.warnings) this.release(warning);
    this.warnings.length = 0;
  }

  dispose(): void {
    this.reset();
    for (const pool of [this.ringPool, this.beamPool, this.discPool]) {
      for (const mesh of pool) mesh.dispose();
      pool.length = 0;
    }
    this.ringTemplate.dispose();
    this.beamTemplate.dispose();
    this.discTemplate.dispose();
    this.ink.dispose();
  }
}
