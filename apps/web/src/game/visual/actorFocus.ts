import { Camera, type Vector3 } from "../../render/runtime";
import type { CombatState, EnemyState } from "@spellweft/combat-core";
import { isKeeper } from "../keeper";

/** 实际相机的两档距离都大于 9。为前倾的岩檐预留纵深，不挪动脚底的屏幕位置。 */
export const PLAYER_CLEARANCE = 1.95;
/** 为袍脚留出四分之一格的渐隐过渡，避免低镜头下切到靴子。 */
export const WALL_CLEARANCE = PLAYER_CLEARANCE - 0.25;

/** 只把近处、玩家能直视的精英移到前景岩檐前，保留真正挡在敌我之间的掩体。 */
export function keeperClearance(state: CombatState, enemy: EnemyState): number {
  if (!enemy.alive || !isKeeper(enemy.definitionId)) return 0;
  const origin = state.player.position;
  const x = enemy.position.x - origin.x, z = enemy.position.z - origin.z;
  const distance = Math.hypot(x, z);
  if (!state.terrain || distance >= 9 || distance < .01) return 0;
  if (state.terrain.castRay(origin, { x, z }, distance)) return 0;
  return WALL_CLEARANCE * Math.min(1, (9 - distance) * .5);
}

/**
 * 沿画面上方向对齐脚底，再沿视线向镜头靠近。宽高同乘返回值后，
 * 透视除法抵消这次缩放，静止时的四个角与原位置重合。
 */
export function projectActor(
  point: Vector3, camera: Camera | null, x: number, z: number, lift: number, clearance: number,
): number {
  const up = camera?.getViewMatrix().m;
  point.set(x + (up?.[1] ?? 0) * lift, 0.075 + (up?.[5] ?? 1) * lift, z + (up?.[9] ?? 0) * lift);
  if (!clearance || !camera || camera.mode !== Camera.PERSPECTIVE_CAMERA) return 1;
  const dx = camera.position.x - point.x, dy = camera.position.y - point.y, dz = camera.position.z - point.z;
  const ratio = Math.min(0.25, clearance / Math.hypot(dx, dy, dz));
  point.set(point.x + dx * ratio, point.y + dy * ratio, point.z + dz * ratio);
  return 1 - ratio;
}
