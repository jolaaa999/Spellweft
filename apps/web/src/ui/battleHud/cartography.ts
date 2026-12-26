import type { HudMapPoi, HudRegionCell } from "../hud";

/**
 * 两种镜头均在玩家的负 Z 一侧，W 键向正 Z 移动，即屏幕上方。
 * 世界格按图拓扑返回，不按行列排序。大地图和小地图须用同一投影。
 */
export function regionLayout(cell: Pick<HudRegionCell, "gx" | "gz">, size: number) {
  return {
    position: "relative" as const,
    gridColumn: String(cell.gx + 1),
    gridRow: String(size - cell.gz),
  };
}

/** 以本区域为包含块，点的左上角偏移由 CSS 居中补偿。 */
export function pointLayout(poi: Pick<HudMapPoi, "fx" | "fz">) {
  return { left: poi.fx * 100 + "%", top: (1 - poi.fz) * 100 + "%" };
}

const OCTANTS = ["上", "右上", "右", "右下", "下", "左下", "左", "左上"];

/** 世界罗盘按负 Z 为北，显示层换为屏幕上方 0°、顺时针增加。 */
export function screenBearing(degrees: number) {
  const angle = (540 - degrees) % 360;
  const label = OCTANTS[Math.round(angle / 45) % 8];
  return { angle, label };
}

/** 未探明地点只给从区域中心出发的粗方向，不向 DOM 下发名称、类别或落点。 */
export function rumorDirection(point: Pick<HudMapPoi, "fx" | "fz">): string {
  const dx = point.fx - .5, dz = point.fz - .5;
  if (Math.hypot(dx, dz) < .06) return "中央";
  const octant = Math.round(Math.atan2(dx, dz) * 4 / Math.PI);
  return OCTANTS[(octant + 8) % 8];
}
