/**
 * HUD 数值换算（无 Vue、无 DOM 依赖，便于单测）。
 *
 * 这些公式是"HUD 有没有说真话"的唯一来源：状态条宽度、冷却扫罩角度都从这里算，
 * 组件只负责把结果写到 style 上。
 */

/** 状态条填充百分比：非有限值/上限<=0 一律 0，超出区间夹到 [0,100]。 */
export function fillPercent(value: number, max: number): number {
  const v = Number.isFinite(value) ? value : 0;
  if (!Number.isFinite(max) || max <= 0) return 0;
  const ratio = (v / max) * 100;
  if (!Number.isFinite(ratio)) return 0;
  return Math.max(0, Math.min(100, ratio));
}

/**
 * 冷却扫罩的 conic-gradient 角度：剩余冷却占总冷却的比例 × 360°。
 * cooldown<=0 视为无冷却（0°），readyIn 超过 cooldown 时夹到 360°，负数归零。
 */
export function cooldownSweepDegree(readyIn: number, cooldown: number): number {
  if (!Number.isFinite(readyIn) || !Number.isFinite(cooldown) || cooldown <= 0) return 0;
  const remain = Math.max(0, Math.min(cooldown, readyIn));
  const deg = (remain / cooldown) * 360;
  return Number.isFinite(deg) ? Math.max(0, Math.min(360, deg)) : 0;
}

/** 冷却扫罩的 CSS 值：遮罩从起点扫过的角度 = 剩余冷却。 */
export function cooldownSweepBackground(readyIn: number, cooldown: number): string {
  const deg = cooldownSweepDegree(readyIn, cooldown);
  return `conic-gradient(rgba(6, 9, 20, 0.72) ${deg}deg, rgba(6, 9, 20, 0) ${deg}deg)`;
}

/** 仍在冷却时向上保留到十分之一秒，最后一个固定步也不会提前显示 0.0s。 */
export function coolingText(readyIn: number): string {
  const tenths = Math.max(1, Math.ceil(readyIn * 10 - 1e-8));
  return (tenths / 10).toFixed(1) + "s";
}
