/** CSS 像素中的遮挡区。渲染循环只读最近一次布局结果，不逐帧测量 DOM。 */
export interface HeaderZone { left: number; top: number; right: number; bottom: number }

export function belowHeader(zones: readonly HeaderZone[], x: number, y: number, half: number, rise: number): number {
  // 右侧目标与下移的窄屏计时栏可能相交。按上沿有序遍历，移动后不穿过后一层。
  for (const zone of zones) {
    if (x + half <= zone.left || x - half >= zone.right) continue;
    if (y + rise > zone.top && y - rise < zone.bottom) y = zone.bottom + rise;
  }
  return y;
}
