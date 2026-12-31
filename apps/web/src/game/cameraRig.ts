import { FreeCamera, Vector3, type Camera, type Scene } from "../render/runtime";
import { DuelFrame } from "./duelFrame";

// 树与岩壁仍围绕人物让位。镜头构图的偏心量绝不能移动遮挡判定的锚点。
const subject=new WeakMap<Camera,Vector3>();
export function playerAnchor(camera:Camera) { return subject.get(camera); }

export type CameraMode = "third-person" | "tilted";

/**
 * 两种视角：方向固定（不做鼠标转视角），只在高度/距离/俯角上不同。
 *
 * 默认用**倾斜俯视**：视野覆盖范围大，手动瞄准时敌人才不会动不动跑到画面外；
 * 第三人称保留下来做对照（按 C 切换），近距离观察弹幕更清楚。
 */
/**
 * Art-0.2：把相机压低、拉近了一点点。
 * 原来 (0,15,-11) 俯角太大，画面像"看平面图"，角色只有屏高的 9%；
 * 压到 (0,13.2,-10.2) 之后角色约占 12%，同时还能看住 26×16 个世界单位的战场
 * （敌人刷新用 26 世界单位的环形半径，视野必须容得下近处那一圈）。
 */
const CAMERA_OFFSETS: Record<CameraMode, Vector3> = {
  "third-person": new Vector3(0, 5.2, -7.6),
  tilted: new Vector3(0, 13.2, -10.2),
};

const TARGET_HEIGHT = 1.05;

export class CameraRig {
  private readonly cameras: Record<CameraMode, FreeCamera>;
  private mode: CameraMode = "tilted";

  constructor(scene: Scene) {
    this.cameras = {
      "third-person": CameraRig.createCamera(scene, "camera.third-person", CAMERA_OFFSETS["third-person"]),
      tilted: CameraRig.createCamera(scene, "camera.tilted", CAMERA_OFFSETS.tilted),
    };
    scene.activeCamera = this.cameras[this.mode];
  }

  private static createCamera(scene: Scene, name: string, offset: Vector3): FreeCamera {
    const camera = new FreeCamera(name, offset.clone(), scene);
    camera.minZ = 0.1;
    camera.fov = 0.9;
    camera.setTarget(new Vector3(0, TARGET_HEIGHT, 0));
    return camera;
  }

  getMode(): CameraMode {
    return this.mode;
  }

  toggle(): CameraMode {
    this.mode = this.mode === "third-person" ? "tilted" : "third-person";
    return this.mode;
  }

  /** 上一帧取景余量。只在近镜且首领进入近战范围时拉远，固定方位与瞄准轴。 */
  private zoom = 1;
  private readonly duel = new DuelFrame();
  private first = true;

  resetFraming(): void {
    this.first = true;
    this.duel.set(0,0,1,0,true);
    this.zoom = 1;
  }

  private frameBoss(camera: FreeCamera, offset: Vector3, focus: Vector3, boss: {x:number;z:number}): number {
    const dx = Math.abs(boss.x - focus.x), dz = boss.z - focus.z;
    const range = Math.hypot(dx, dz);
    if (range >= 12) return 1;
    // 固定俯角在竖直平面的投影。计入从脚底到星冠的高度，给底部施法栏预留空间。
    const d = offset.length(), c = -offset.z / d, s = offset.y / d;
    const half = Math.tan(camera.fov * .5);
    const wide = half * Math.max(.62, camera.getEngine().getAspectRatio(camera));
    const depthFor = (y: number) => {
      const h = y - focus.y;
      const yView = h*c + dz*s;
      const zView = dz*c - h*s;
      return Math.max(Math.abs(yView) / (half * .715), (dx + 1.55) / (wide * .81)) - zView;
    };
    const required = Math.max(depthFor(.04), depthFor(3.25)) / d;
    const transition = Math.min(1, (12-range)/4.2);
    return 1 + Math.max(0, Math.min(.83, required - 1)) * transition * transition * (3-2*transition);
  }

  /** 用当帧镜头和首领胸核作裁剪，越过相机后方时也能正确显示来向。 */
  isBossInFrame(point: {x: number; z: number}): boolean {
    const camera = this.cameras[this.mode], offset = CAMERA_OFFSETS[this.mode];
    const depth = offset.length(), c = -offset.z / depth, s = offset.y / depth;
    const dx = point.x - camera.position.x, dy = 1.42 - camera.position.y, dz = point.z - camera.position.z;
    const zView = dz*c - dy*s;
    if (zView <= camera.minZ) return false;
    const half = zView * Math.tan(camera.fov*.5);
    return Math.abs(dx) <= half*camera.getEngine().getAspectRatio(camera)*.94 && Math.abs(dy*c+dz*s) <= half*.9;
  }

  update(target: { x: number; y: number; z: number }, boss?: {x: number; z: number}, dt = 0,
    response?: { x:number; z:number; scale:number }): void {
    const camera = this.cameras[this.mode];
    const scene = camera.getScene();
    const focus = new Vector3(target.x, target.y + TARGET_HEIGHT, target.z);
    const offset = CAMERA_OFFSETS[this.mode];
    const snap=this.first || scene.activeCamera!==camera;
    const anchor=subject.get(camera);
    if (anchor) anchor.copyFrom(focus);
    else subject.set(camera,focus.clone());
    if (this.mode==="tilted") {
      if (boss) this.duel.update(boss.x-focus.x,boss.z-focus.z,focus.y,offset,
        camera.fov,camera.getEngine().getAspectRatio(camera),dt,snap);
      else this.duel.set(0,0,1,dt,snap);
      focus.x+=this.duel.x.value;
      focus.z+=this.duel.z.value;
      this.zoom=this.duel.scale.value;
    }
    const desired = this.mode === "third-person" ? (boss ? this.frameBoss(camera, offset, focus, boss) : 1) : this.zoom;
    if (snap) {
      // 新镜头和冷读从真实构图开始，避免首帧先跳回默认距离。
      this.zoom = desired;
      this.first = false;
    } else if (this.mode==="third-person" && dt > 0) {
      const rate = desired > this.zoom ? 9.5 : 3.8;
      this.zoom += (desired-this.zoom) * (1 - Math.exp(-rate * Math.min(dt, .1)));
    }
    // 先完成首领构图与真实玩家锚点，再应用有界镜头余势。
    const lead=response?(boss ? .28:1):0;
    if(response){focus.x+=response.x*lead;focus.z+=response.z*lead;}
    camera.position.copyFrom(offset).scaleInPlace(this.zoom*(response?.scale??1)).addInPlace(focus);
    camera.setTarget(focus);
    if (scene.activeCamera !== camera) scene.activeCamera = camera;
  }
}
