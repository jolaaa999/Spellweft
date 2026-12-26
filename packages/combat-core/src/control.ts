import { vec3Normalize, vec3Sub, type Vec3 } from "./math";
import { castOriginOf, findAutoTarget } from "./combat";
import { PLAYER_DEFAULTS } from "./factory";
import type { CastIntent, CombatState, ControlMode } from "./types";

/**
 * 控制层：把「玩家怎么操作」翻译成统一的 CastIntent。
 *
 * 三条边界（都是刻意划的）：
 * 1. 这里**不读**鼠标、键盘、摄像机——那些属于应用层，进来只有已经算好的世界坐标与布尔值；
 * 2. 这里**不做**施法判定：冷却、法力、执行预算全部留在 evaluateCast / tryCast；
 * 3. 两种模式产出的是同一种结构，所以规则不可能出现「手动一套、自动一套」。
 */

/** 应用层每帧给出的原始控制输入（已经是世界坐标，不含任何设备细节） */
export interface RawControlInput {
  /** 玩家选定的基础模式（F 键切换） */
  mode: ControlMode;
  /** 左键是否按住（UI 上的点击不会走到这里） */
  fireHeld: boolean;
  /**
   * 鼠标指向的世界点（射线与地面交点）。
   * null 表示指向无效区域（射不到地面 / 光标在窗口外 / 被 UI 遮挡）。
   */
  pointerAim: Vec3 | null;
}

/** 从 PLAYER_DEFAULTS 里取施法起点高度，保证控制层与运行时用的是同一个原点 */
const CAST_ORIGIN_HEIGHT = PLAYER_DEFAULTS.castOriginHeight;
/**
 * 鼠标离角色太近时的最小瞄准距离。
 * 光标压在角色脚下时方向会剧烈抖动，此时按这个半径外推，手感稳定且不会「原地打转」。
 */
const MIN_AIM_DISTANCE = 0.8;

/**
 * 手动瞄准的方向：从施法起点指向鼠标地面落点，**只取水平分量**。
 *
 * 不做俯仰有两个原因：
 * 1. 命中判定用的是水平距离，弹道抬高或压低都不会更容易/更难命中；
 * 2. 保持水平弹道才不会在近距离瞄准时把子弹打进地板。
 */
export function aimDirectionFromPoint(state: CombatState, point: Vec3): Vec3 | null {
  const origin = castOriginOf(state, CAST_ORIGIN_HEIGHT);
  const flat = vec3Sub(point, origin);
  const length = Math.hypot(flat.x, flat.z);
  // 光标压在角色身上：没有可用的朝向，交给上层退回上一帧的有效瞄准
  if (length < 1e-3) return null;
  // 太近就沿同一朝向推到最小距离，避免方向抖动
  const scale = Math.max(length, MIN_AIM_DISTANCE) / length;
  return vec3Normalize({ x: flat.x * scale, y: 0, z: flat.z * scale });
}

/**
 * AimPolicy + FirePolicy 的合并实现：
 * - 手动模式：只有按住左键才开火，方向完全由鼠标决定（可以朝空地打）。
 * - 自动模式：默认识别最近目标并持续开火；**按住左键时临时改用鼠标方向**，
 *   但仍然保持自动的连续节奏（松开立刻回到自动锁敌）。
 * - 自动模式没有可用目标时不开火，也不会凭空造出目标。
 */
export function resolveCastIntent(state: CombatState, input: RawControlInput): CastIntent {
  const aim = input.pointerAim ? aimDirectionFromPoint(state, input.pointerAim) : null;

  if (input.mode === "manual") {
    // 没有有效方向就不开火：绝不拿「角色朝向」或「最后一个目标」凑一个方向出来
    const wantsToFire = input.fireHeld && aim !== null;
    return {
      wantsToFire,
      aimDirection: aim,
      targetId: null,
      aimSource: aim ? "manual" : "none",
      mode: "manual",
    };
  }

  // 自动模式：按住左键 = 临时接管瞄准
  if (input.fireHeld && aim) {
    return { wantsToFire: true, aimDirection: aim, targetId: null, aimSource: "manual", mode: "auto" };
  }

  const target = findAutoTarget(state);
  return {
    wantsToFire: Boolean(target),
    aimDirection: null,
    targetId: target?.id ?? null,
    aimSource: target ? "auto" : "none",
    mode: "auto",
  };
}
