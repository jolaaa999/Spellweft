import type { HudMapPoi } from "../hud";

type Spot = Pick<HudMapPoi, "id" | "fx" | "fz">;

export interface MarkPosition {
  x: number;
  y: number;
  anchorX: number;
  anchorY: number;
  diameter: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

/**
 * 放置同格地点。小地图不论缩放都以真实格宽计算，普通地图尽可能保留 24px 以上命中区。
 * 先按世界坐标排序，保持图标不随玩家距离变化而换位。稀疏点直接放在锚上。
 * 近点在中心两侧展开，用引线指回真实位置。空间不足时回退到等分小格。
 */
export function placeMarkers(points: readonly Spot[], cellWidth: number, mini: boolean, hasRumors = false): Map<string, MarkPosition> {
  const result = new Map<string, MarkPosition>();
  if (!points.length || !(cellWidth > 0)) return result;

  const height = !mini && cellWidth > 76 ? cellWidth - (hasRumors ? 37 : 22) : cellWidth;
  const cols = Math.ceil(Math.sqrt(points.length));
  const rows = Math.ceil(points.length / cols);
  const pitch = Math.min(cellWidth / cols, height / rows);
  const gap = Math.min(mini ? 2 : 5, pitch * 0.16);
  const diameter = Math.min(mini ? (cellWidth >= 40 ? 13 : 10) : clamp(cellWidth * .16, 24, 32), pitch - gap);
  const stride = diameter + gap;
  const inset = stride / 2;
  const sorted = [...points].sort((a, b) => a.fx - b.fx || b.fz - a.fz || a.id.localeCompare(b.id));
  const anchors = sorted.map(p => ({ anchorX: p.fx * cellWidth, anchorY: (1 - p.fz) * cellWidth }));
  const placed: MarkPosition[] = [];
  for (const a of anchors) {
    const nearby = anchors.filter(b =>
      Math.abs(b.anchorX - a.anchorX) < stride && Math.abs(b.anchorY - a.anchorY) < stride,
    );
    const pair = nearby.length === 2;
    const neighbor = pair ? nearby.find(b => b !== a) : undefined;
    let x = a.anchorX;
    let y = a.anchorY;
    if (neighbor) {
      const first = nearby[0] === a;
      const spread = Math.min(pitch / 2, diameter);
      if (Math.abs(x - neighbor.anchorX) >= Math.abs(y - neighbor.anchorY)) {
        x = (x + neighbor.anchorX) / 2 + (first ? -spread : spread);
      } else {
        y = (y + neighbor.anchorY) / 2 + (y < neighbor.anchorY ? -spread : spread);
      }
    }
    x = clamp(x, inset, cellWidth - inset);
    y = clamp(y, inset, height - inset);

    // 逐个检查候选边界，避免贴边或三点以上拥挤时发生二次覆盖。
    const free = (cx: number, cy: number) => placed.every(other =>
      Math.abs(other.x - cx) + 1e-5 >= stride || Math.abs(other.y - cy) + 1e-5 >= stride,
    );
    if (!free(x, y)) {
      const xs = [x, inset, cellWidth - inset, ...placed.flatMap(p => [p.x - stride, p.x + stride])];
      const ys = [y, inset, height - inset, ...placed.flatMap(p => [p.y - stride, p.y + stride])];
      let best = Infinity;
      for (const cx of xs) for (const cy of ys) {
        if (cx < inset || cx > cellWidth - inset || cy < inset || cy > height - inset) continue;
        const d = (cx - a.anchorX) ** 2 + (cy - a.anchorY) ** 2;
        if (d >= best || !free(cx, cy)) continue;
        x = cx;
        y = cy;
        best = d;
      }
      if (!Number.isFinite(best)) break;
    }
    placed.push({ ...a, x, y, diameter });
  }

  const fallback = placed.length !== sorted.length;
  sorted.forEach((p, i) => {
    result.set(p.id, fallback ? {
      ...anchors[i], diameter,
      x: ((i % cols) + .5) * cellWidth / cols,
      y: (Math.floor(i / cols) + .5) * height / rows,
    } : placed[i]);
  });
  return result;
}
