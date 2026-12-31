import { usePaintedLight } from "./visual/unlit";
import { Color3, Constants, StandardMaterial, TransformNode, type Mesh, type Scene } from "../render/runtime";
import { COATS, pinion, plume, portrait, torso, type FamiliarId } from "./familiarArt/models";
import { Sculpt } from "./familiarArt/sculpt";

type Position = { x: number; y: number; z: number };
const BURST_TIME = 0.54;

function skin(scene: Scene, name: string): StandardMaterial {
  const material = new StandardMaterial("familiar." + name, scene);
  usePaintedLight(material);
  material.emissiveColor = Color3.White();
  material.specularColor = Color3.Black();
  material.backFaceCulling = false;
  return material;
}

/** 星灵仅消费角色位置。恢复与传送都从新锚点重建跟随轨迹，不进入战斗、导航、存档。 */
export class FamiliarView {
  private readonly root: TransformNode;
  private readonly pivot: TransformNode;
  private readonly face: Mesh;
  private readonly eyes: Mesh;
  private readonly tail: Mesh;
  private readonly left: Mesh;
  private readonly right: Mesh;
  private readonly orbit: Mesh;
  private readonly pulseWave: Mesh;
  private readonly shade: Mesh;
  private readonly solid: StandardMaterial;
  private readonly glow: StandardMaterial;
  private readonly shadow: StandardMaterial;
  private readonly winged: boolean;
  private readonly scale: number;
  private t = 0;
  private burst = 0;
  private ready = false;
  private disposed = false;
  private bank = 0;
  private speed = 0;
  private lastX = 0;
  private lastZ = 0;

  constructor(private readonly scene: Scene, private readonly id: FamiliarId, level: number) {
    const rank = Math.max(1, Math.min(3, Math.floor(level) || 1));
    const { glow, light } = COATS[id];
    this.scale = 0.87 + 0.058 * (rank - 1);
    this.winged = id === "gale" || id === "astral";
    this.root = new TransformNode("familiar.root", scene);
    this.root.setEnabled(false);
    this.pivot = new TransformNode("familiar.pivot", scene);
    this.pivot.parent = this.root;
    this.solid = skin(scene, "porcelain");
    this.glow = skin(scene, "halo");
    this.glow.alphaMode = Constants.ALPHA_ADD;
    this.glow.disableDepthWrite = true;
    this.shadow = skin(scene, "shade");
    this.shadow.disableDepthWrite = true;

    torso(id, rank).bake("body", this.pivot, this.solid);
    const { face, eyes } = portrait(id, rank);
    this.face = face.bake("face", this.pivot, this.solid);
    this.face.position.set(0, 0.134, -0.045);
    this.eyes = eyes.bake("eyes", this.face, this.solid);
    this.tail = plume(id).bake("tail", this.pivot, this.solid);
    this.tail.position.set(id === "gale" ? 0 : -0.179, -0.198, 0.13);
    const joint = this.winged ? this.pivot : this.face;
    this.left = pinion(id, rank, -1).bake("left", joint, this.solid);
    this.right = pinion(id, rank, 1).bake("right", joint, this.solid);
    this.left.position.set(-0.25, this.winged ? -0.082 : 0.185, 0.058);
    this.right.position.set(0.25, this.left.position.y, 0.058);

    // 每个关节一批。光晕和施法波共用加色材质，受深度测试遮挡，不盖住五官。
    const halo = new Sculpt();
    halo.ring(0, 0.38, 0.27, 0.95, 1, glow, 0.36, 0);
    if (rank >= 2) {
      halo.ring(0, 0.39, 0.66, 0.687, 1, glow, 0.73, 0.27);
      halo.star(0.67, 0, 0.38, 0.094, light);
      halo.star(-0.67, 0, 0.38, 0.078, light);
    }
    if (rank >= 3) {
      halo.ring(0, 0.38, 0.724, 0.738, 1, 0xffd672, 0.82, 0.36);
      for (let i = 0; i < 6; i++) {
        const a = Math.PI * (i + 0.5) / 3;
        halo.star(0.732 * Math.cos(a), 0.732 * Math.sin(a), 0.36, 0.062, 0xffda72);
      }
    }
    this.orbit = halo.bake("orbit", this.pivot, this.glow, true);
    const wave = new Sculpt();
    wave.ring(0, 0.22, 0.47, 0.69, 1, glow, 0.64, 0);
    wave.ring(0, 0.22, 0.41, 0.47, 1, light, 0, 0.86);
    for (let i = 0; i < 7; i++) {
      const a = i * 2 * Math.PI / 7;
      wave.star(Math.cos(a) * 0.70, Math.sin(a) * 0.70, 0.17, i % 2 ? 0.093 : 0.054, light);
    }
    this.pulseWave = wave.bake("pulse", this.pivot, this.glow, true);
    this.pulseWave.setEnabled(false);
    const shade = new Sculpt();
    shade.ring(0, 0, 0, 0.64, 0.71, 0x041325, 0.56, 0);
    this.shade = shade.bake("shadow", this.root, this.shadow, true);
    this.shade.rotation.x = Math.PI / 2;
    this.shade.position.y = 0.066;
  }

  /** 同帧多次反馈只重启一个波前，不分配额外粒子。 */
  pulse(): void {
    if (this.disposed) return;
    this.burst = BURST_TIME;
    this.pulseWave.setEnabled(true);
  }

  update(player: Position, dt: number): void {
    if (this.disposed || !Number.isFinite(player.x) || !Number.isFinite(player.y) || !Number.isFinite(player.z)) return;
    const step = Number.isFinite(dt) ? Math.min(Math.max(dt, 0), 0.12) : 0;
    this.t += step;
    this.burst = Math.max(0, this.burst - step);
    const t = this.t, energy = this.burst / BURST_TIME;
    const lift = Math.sin(energy * Math.PI);
    const dx = player.x - this.lastX, dz = player.z - this.lastZ;
    const targetX = player.x - 1.67 + Math.sin(1.27 * t) * 0.114;
    const targetZ = player.z + 0.61 + Math.cos(1.02 * t) * 0.161;
    const anchor = this.root.position;
    if (!this.ready || dx * dx + dz * dz > 36) {
      anchor.set(targetX, player.y, targetZ);
      this.speed = 0;
      this.bank = 0;
      this.ready = true;
      this.root.setEnabled(true);
    } else if (step > 0) {
      // 恒定响应时间，急转弯时给玩家留出中心射线，避免从身前穿过。
      const k = 1 - Math.exp(-9 * step);
      anchor.x = Math.min(player.x - 1.33, anchor.x + (targetX - anchor.x) * k);
      anchor.y = player.y;
      anchor.z += (targetZ - anchor.z) * k;
      this.speed += (Math.min(1, Math.hypot(dx, dz) / (step * 4)) - this.speed) * k;
      this.bank += (Math.max(-1, Math.min(1, dx / (step * 4))) - this.bank) * k;
    }
    this.lastX = player.x;
    this.lastZ = player.z;
    const bob = Math.sin(t * 3.72);
    const pivot = this.pivot;
    pivot.position.y = 1.29 + 0.095 * bob + 0.20 * lift + this.speed * 0.061;
    pivot.scaling.setAll(this.scale * (1 + 0.067 * lift));
    const nearCamera = this.scene.activeCamera?.name === "camera.third-person";
    pivot.rotation.set((nearCamera ? 0.35 : 0.744) - 0.16 * this.speed,
      -0.18 - 0.31 * this.bank + 0.087 * Math.cos(t * 1.42), -0.13 * this.bank + 0.048 * bob);
    this.shade.scaling.setAll(this.scale * (1 - 0.092 * bob - 0.15 * lift));
    this.face.rotation.set(0.056 * Math.sin(t * 2.6) + lift * 0.132,
      0.126 * Math.sin(t * 1.74), 0.085 * Math.cos(t * 2.15));
    const blink = (t + 0.43) % 3.46;
    this.eyes.scaling.y = 1 - 0.946 * Math.max(0, 1 - Math.abs(blink - 1.31) / 0.092);
    this.tail.rotation.z = Math.sin(t * (this.id === "ember" ? 3.92 : 3.1)) * 0.25 - lift * 0.33;
    this.tail.rotation.y = 0.213 * Math.cos(t * 2.74);
    if (this.winged) {
      const flap = Math.sin(t * (this.id === "gale" ? 13.6 : 7.94));
      const amplitude = 0.34 + this.speed * 0.17;
      const spread = 0.04 + 0.46 * lift + amplitude * flap;
      this.left.rotation.set(0, -flap * 0.34, -spread);
      this.right.rotation.set(0, flap * 0.34, spread);
    } else {
      const twitch = Math.pow(Math.max(0, Math.sin(t * 2.47)), 14) * 0.20;
      this.left.rotation.z = 0.085 * bob + twitch + lift * 0.14;
      this.right.rotation.z = -0.085 * bob - 0.57 * twitch - lift * 0.14;
    }
    this.orbit.rotation.z = t * 0.62;
    this.orbit.scaling.setAll(1 + 0.034 * bob + 0.13 * lift);
    if (energy > 0) {
      this.pulseWave.scaling.setAll(0.78 + 1.06 * (1 - energy));
      this.pulseWave.rotation.z = 0.9 * (1 - energy);
      this.pulseWave.visibility = energy;
    } else if (this.pulseWave.isEnabled()) this.pulseWave.setEnabled(false);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.root.dispose();
    this.solid.dispose();
    this.glow.dispose();
    this.shadow.dispose();
  }
}
