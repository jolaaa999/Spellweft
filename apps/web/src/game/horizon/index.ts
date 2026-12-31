import { Camera, TargetCamera, type Mesh, type Scene } from "../../render/runtime";
import { Bank, coast, DIRECTIONS } from "./coast";
import { islands } from "./islands";
import { createMist } from "./mist";

/**
 * 两个游戏镜头都朝 +Z 俯视。视锥上沿与地面相交的宽度决定是否能看见场外。
 * 只在触边后再用雾海高度算一次范围，拐角处才能同时保留前后两段远景。
 * 其它临时镜头使用引擎默认的子网格视锥裁剪。
 */
function visibleSides(camera: Camera, half: number): number {
  if (!(camera instanceof TargetCamera) || camera.parent || camera.mode !== Camera.PERSPECTIVE_CAMERA ||
      camera.fovMode !== Camera.FOVMODE_VERTICAL_FIXED) return 15;
  const at = camera.position, focus = camera.getTarget();
  const dy = at.y - focus.y, dz = focus.z - at.z;
  const tan = Math.tan(camera.fov / 2);
  const fall = dy - dz * tan;
  if (!(fall > .0001 && dz > 0 && at.y > .2) || Math.abs(focus.x - at.x) > .001) return 15;
  const span = Math.hypot(dy, dz) * tan * camera.getEngine().getAspectRatio(camera) / fall;
  const forward = (dz + dy * tan) / fall;
  const near = (dz - dy * tan) / (dy + dz * tan);
  const maskAt = (down: number) => {
    const across = down * span;
    const back = at.z + near * (near >= 0 ? at.y - .2 : down);
    return (at.z + forward * down >= half ? 1 : 0) | (at.x + across >= half ? 2 : 0) |
      (back <= -half ? 4 : 0) | (at.x - across <= -half ? 8 : 0);
  };
  if (!maskAt(at.y + .18)) return 0;
  return maskAt(at.y + 8);
}

export function createHorizon(scene: Scene, half: number): Mesh[] {
  const material = createMist(scene, half);
  const segments = Math.max(1, Math.ceil(half * 2 / 56));
  const perSegment = Math.max(2, Math.ceil(half * 2 / segments / .81));
  const steps = segments * perSegment;
  const banks = DIRECTIONS.map((_normal, side) => {
    const bank = new Bank(side, half);
    for (let j = 0; j < segments; j++) {
      coast(bank, j * perSegment, (j + 1) * perSegment, steps);
      islands(bank, j / segments, (j + 1) / segments);
      bank.endPatch();
    }
    return bank.mesh(material);
  });

  const moving = typeof window !== "undefined" && !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  let seconds = 0;
  let lastMask = -1;
  const listener = scene.onBeforeActiveMeshesEvaluationObservable.add(() => {
    const camera = scene.activeCamera;
    if (!camera) return;
    const mask = visibleSides(camera, half);
    if (mask !== lastMask) {
      banks.forEach((mesh, side) => {
        if (!mesh.isDisposed()) mesh.setEnabled(!!(mask & (1 << side)));
      });
      lastMask = mask;
    }
    if (mask === 0) return;
    if (moving) seconds += Math.min(66, scene.getEngine().getDeltaTime()) * .001;
    material.setVector3("eye", camera.globalPosition);
    material.setFloat("seconds", seconds);
  });
  // 整体销毁时 Scene 先释放材质，单独移除四个边界网格时则由最后一个归还材质。
  let remaining = banks.length;
  material.onDisposeObservable.addOnce(() => {
    scene.onBeforeActiveMeshesEvaluationObservable.remove(listener);
    remaining = 0;
  });
  for (const mesh of banks) {
    mesh.onDisposeObservable.addOnce(() => {
      if (remaining && --remaining === 0) material.dispose();
    });
  }
  // 保持原有 north、south、east、west 次序，外部拿到的仍然只有四个边界网格。
  return [banks[0], banks[2], banks[1], banks[3]];
}
