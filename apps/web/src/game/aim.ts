import { usePaintedLight } from "./visual/unlit";
import {
  Color3,
  Matrix,
  Mesh,
  MeshBuilder,
  Plane,
  StandardMaterial,
  Vector3,
  type Scene,
} from "../render/runtime";

/**
 * 鼠标瞄准的世界坐标换算。
 *
 * 只取**地面交点**，理由：
 * - 准星环画在地面上，玩家看到环在哪就希望子弹从哪穿过，两者必须是同一个点；
 * - 命中判定用的是水平距离（见 combat-core 的 horizontalDistance），所以弹道不需要俯仰，
 *   方向取「施法起点 → 地面交点」的水平分量即可，鼠标指近指远都不会把弹道往地里掰。
 *
 * 只用射线与地面求交，不依赖具体相机类型，所以第三人称 / 倾斜俯视切换后换算依然正确。
 */

/** 地面环稍微离地，避免与地面 z-fighting */
const GROUND_RING_Y = 0.06;

export interface AimSolution {
  /** 瞄准地面交点（准星环位置，也是施法方向的来源） */
  groundPoint: Vector3;
}

export class AimRig {
  private readonly scene: Scene;
  private readonly ring: Mesh;
  private readonly dot: Mesh;
  private readonly material: StandardMaterial;
  private active = false;

  constructor(scene: Scene) {
    this.scene = scene;

    // 材质只建一次并复用：每次重建材质都会触发着色器编译，是明确的性能地雷
    this.material = new StandardMaterial("mat.aim", scene);
    const color = Color3.FromHexString("#38bdf8");
    this.material.emissiveColor = color;
    this.material.diffuseColor = color;
    usePaintedLight(this.material);

    this.ring = MeshBuilder.CreateTorus("aim.ring", { diameter: 1, thickness: 0.06, tessellation: 24 }, scene);
    this.ring.rotation.x = Math.PI / 2;
    this.ring.material = this.material;
    this.ring.isPickable = false;
    this.ring.isVisible = false;

    this.dot = MeshBuilder.CreateDisc("aim.dot", { radius: 0.09, tessellation: 12 }, scene);
    this.dot.rotation.x = Math.PI / 2;
    this.dot.material = this.material;
    this.dot.isPickable = false;
    this.dot.isVisible = false;
  }

  /**
   * 光标像素坐标 → 世界瞄准点。
   * 返回 null 表示这一帧没有有效瞄准（射线与平面平行、交点跑到相机背后、坐标非法）。
   */
  resolve(canvas: HTMLCanvasElement, clientX: number, clientY: number): AimSolution | null {
    const rect = canvas.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    if (x < 0 || y < 0 || x > rect.width || y > rect.height) return null;

    const camera = this.scene.activeCamera;
    if (!camera) return null;

    // createPickingRay 用的是画布像素坐标，和 scene.pointerX/pointerY 同一套
    const ray = this.scene.createPickingRay(x, y, Matrix.Identity(), camera);
    const groundPoint = this.intersectPlane(ray.origin, ray.direction, GROUND_RING_Y);
    if (!groundPoint) return null;
    return { groundPoint };
  }

  private intersectPlane(origin: Vector3, direction: Vector3, height: number): Vector3 | null {
    // Plane(a, b, c, d)：法线 (0,1,0)、d = -height 表示平面 y = height
    const plane = new Plane(0, 1, 0, -height);
    const distance = rayIntersectsPlane(origin, direction, plane);
    if (distance === null) return null;
    return origin.add(direction.scale(distance));
  }

  /** 把准星环放到地面落点上；active 决定用不用「开火中」的高亮色 */
  show(point: Vector3, radius = 0.5, active = false): void {
    const color = active ? Color3.FromHexString("#fbbf24") : Color3.FromHexString("#38bdf8");
    this.material.emissiveColor = color;
    this.material.diffuseColor = color;
    this.ring.position.set(point.x, GROUND_RING_Y, point.z);
    this.ring.scaling.setAll(Math.max(0.2, radius * 2));
    this.dot.position.set(point.x, GROUND_RING_Y + 0.01, point.z);
    this.ring.isVisible = true;
    this.dot.isVisible = true;
    this.active = true;
  }

  hide(): void {
    if (!this.active && !this.ring.isVisible) return;
    this.ring.isVisible = false;
    this.dot.isVisible = false;
    this.active = false;
  }

  dispose(): void {
    this.ring.dispose();
    this.dot.dispose();
    this.material.dispose();
  }
}

/**
 * 射线与平面求交的距离。
 * Babylon 的 `ray.intersectsPlane` 没有现成封装在 Scene 上，这里手算一次，
 * 同时挡掉「平行」与「交点在射线背后」两种无效情况。
 */
function rayIntersectsPlane(origin: Vector3, direction: Vector3, plane: Plane): number | null {
  const denominator = Vector3.Dot(plane.normal, direction);
  if (Math.abs(denominator) < 1e-6) return null;
  const distance = -(Vector3.Dot(plane.normal, origin) + plane.d) / denominator;
  if (!Number.isFinite(distance) || distance <= 0) return null;
  return distance;
}
