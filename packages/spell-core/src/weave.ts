import type { CastFormation, PlannedProjectile, ProjectileWeave } from "./types";

const counts = { bounces: 6, pierce: 9, chain: 5, split: 8, dig: 4 } as const;
const countKeys = Object.keys(counts) as (keyof typeof counts)[];
const amounts = { leech: 0.3, push: 4, angleOffset: Math.PI, lateralOffset: 4 } as const;
const amountKeys = Object.keys(amounts) as (keyof typeof amounts)[];

function finite(value?: number): number {
  return value !== undefined && Number.isFinite(value) ? value : 0;
}

/**
 * 返回独立的运行时参数。计数与力度相加，运动模型、场与介质各只能有一个，
 * 排在后面的修正器优先于前面的修正器，修正器优先于弹体默认值。
 */
export function mergeWeave(base?: ProjectileWeave, change?: ProjectileWeave): ProjectileWeave | undefined {
  if (!base && !change) return undefined;
  const result: ProjectileWeave = {};
  const motion = change?.motion ?? base?.motion;
  const field = change?.field ?? base?.field;
  if (motion) result.motion = motion;
  if (field) result.field = field;
  const medium = change?.medium ?? base?.medium;
  if (medium) result.medium = medium;
  for (const key of countKeys) {
    const min = key === "split" ? 2 : 1;
    const a = Math.floor(finite(base?.[key]));
    const b = Math.floor(finite(change?.[key]));
    const sum = (a >= min ? a : 0) + (b >= min ? b : 0);
    if (sum > 0) result[key] = Math.min(counts[key], sum);
  }
  for (const key of amountKeys) {
    if (base?.[key] === undefined && change?.[key] === undefined) continue;
    const cap = amounts[key];
    const signed = key === "angleOffset" || key === "lateralOffset";
    const a = finite(base?.[key]);
    const b = finite(change?.[key]);
    if (signed) result[key] = Math.min(cap, Math.max(-cap, a + b));
    else if (a > 0 || b > 0) result[key] = Math.min(cap, Math.max(0, a) + Math.max(0, b));
  }
  return result;
}

/**
 * 编队只改变已付费、已通过预算的实体，不复制投射物。
 * 用实际射出的数量居中，避免牌尾只有一发时仍偏到扇形最左端。
 */
export function arrangeFormation(
  shots: PlannedProjectile[], start: number, formation: CastFormation,
): void {
  const count = shots.length - start;
  if (!count) return;
  // 多张抽取卡可能让编队越界，均匀压缩间距，避免将多根射线夹到同一个边缘。
  const turn = 2 * Math.PI;
  const spacing = formation.kind === "ring" ? turn / count
    : Math.min(finite(formation.spacing), formation.kind === "fan"
      ? turn / count : 2 * amounts.lateralOffset / Math.max(1, count - 1));
  for (let i = 0; i < count; i += 1) {
    const shot = shots[start + i];
    const centered = i - (count - 1) / 2;
    if (formation.kind === "parallel") {
      shot.weave = mergeWeave(shot.weave, { lateralOffset: centered * spacing });
    } else {
      // 编队旋转与修正器叠加不同，越过背面须绕回另一侧。
      const rotation = formation.kind === "fan" ? centered * spacing : i * spacing;
      const angle = ((shot.weave?.angleOffset ?? 0) + rotation) % turn;
      const angleOffset = angle > Math.PI ? angle - turn : angle < -Math.PI ? angle + turn : angle;
      shot.weave = { ...shot.weave, angleOffset };
    }
  }
}
