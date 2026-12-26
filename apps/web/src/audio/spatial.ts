import type { DistanceSpec } from "./types";

/**
 * 2.5D 距离衰减。
 *
 * 只对声明了 distance 的音效生效（敌人/地形/爆炸），玩家自己的施法音不衰减，
 * 否则"自己打出去的爆炸"会随镜头移动变小声，非常反直觉。
 *
 * 采用反比例曲线而不是线性：近处变化细腻，远处衰减放缓；
 * 并且在 max(floor) 处截断，保证屏幕外的战斗仍然"听得见有仗在打"，
 * 不会因为距离远就完全静音（很多玩家会把"没声音"误读成"没敌人"）。
 */
export function distanceGain(distance: number, spec: DistanceSpec): number {
  // NaN 只可能来自"位置还没算出来"，按听者位置处理最安全；
  // 正无穷表示确实离得极远，应当只留下 floor 底噪。
  if (Number.isNaN(distance)) return 1;
  if (distance === Number.POSITIVE_INFINITY) return spec.floor;
  if (distance <= spec.ref) return 1;
  const raw = 1 / (1 + ((distance - spec.ref) / spec.ref) * spec.rolloff);
  return Math.max(spec.floor, raw);
}
