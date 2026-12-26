import type { HudMapPoi, HudTerrainMap } from "../hud";

/** 地形坐标为世界单位。两种人物镜头都把正 X、正 Z 分别投到右侧与上方。 */
export function paperTransform(map: HudTerrainMap, range: number) {
  // 圆形裁剪保留画布直径的 94%。留出罗盘边框后仍按真实 38 / 44 米显示。
  const extent = range / .94;
  const span = map.layer.rows.length;
  const x = (map.layer.left - map.x + extent) / span;
  const y = (map.z + extent - map.layer.top) / span;
  return {
    width: span / (2 * extent) * 100 + "%",
    height: span / (2 * extent) * 100 + "%",
    transform: "translate3d(" + x * 100 + "%," + y * 100 + "%,0)",
  };
}

interface Pin {
  poi: HudMapPoi;
  tracked: boolean;
  anchorX: number;
  anchorY: number;
  x: number;
  y: number;
  angle: number;
  offMap: boolean;
}

type KnownPoint = HudMapPoi & { worldX: number; worldZ: number };
function located(poi: HudMapPoi): poi is KnownPoint {
  return poi.known && Number.isFinite(poi.worldX) && Number.isFinite(poi.worldZ);
}

/**
 * 标记的锚点永远是真实落点。需要避让人物、图框、其他图标时才偏移图标并勾出引线。
 * 追踪目标若在视野外，仅在罗盘边缘标出方位，不绘制穿墙的直线导航。
 */
export function nearbyPins(
  map: HudTerrainMap, pois: readonly HudMapPoi[], trackedId: string | null, range: number, side: number, mini: boolean,
) {
  const half = side / 2;
  const scale = .94 * half / range;
  const diameter = mini ? Math.max(13, Math.min(19, side * .127)) : Math.min(36, Math.max(24, side * .071));
  const gap = diameter + (mini ? 3 : 6);
  const limit = half * .915 - gap / 2;
  const pins: Pin[] = [];
  const isTracked = (point: KnownPoint) => trackedId === "obj." + point.id;
  const known = pois.filter(located).filter(p => isTracked(p) || (Math.abs(p.worldX - map.x) <= range && Math.abs(p.worldZ - map.z) <= range));
  known.sort((a, b) => Number(isTracked(b)) - Number(isTracked(a)) || a.id.localeCompare(b.id));
  for (const poi of known) {
    const dx = (poi.worldX - map.x) * scale;
    const dy = (map.z - poi.worldZ) * scale;
    const distance = Math.hypot(dx, dy);
    const tracked = isTracked(poi);
    const offMap = distance > half * .94;
    if (offMap && !tracked) continue;
    const theta = distance > .001 ? Math.atan2(dy, dx) : -Math.PI * .75;
    const anchorX = half + dx, anchorY = half + dy;
    const baseX = half + Math.cos(theta) * Math.min(limit, distance);
    const baseY = half + Math.sin(theta) * Math.min(limit, distance);
    const free = (x: number, y: number) => {
      const r = Math.hypot(x - half, y - half);
      if (r < gap - .001 || r > limit + .001) return false;
      return pins.every(p => Math.hypot(x - p.x, y - p.y) >= gap - .001);
    };
    let x = baseX, y = baseY;
    if (distance < gap) {
      x = half + Math.cos(theta) * gap;
      y = half + Math.sin(theta) * gap;
    }
    if (!free(x, y)) {
      // 先沿方位推出重叠的脚下地点，再环绕寻找距离锚点最近的空位。
      const angle = Math.round(theta * 8 / Math.PI) * Math.PI / 8;
      let best = Infinity;
      const delta = gap * .52;
      for (let r = delta; r <= side; r += delta) {
        for (let n = 0; n < 16; n++) {
          const a = angle + Math.PI * n / 8;
          const u = baseX + r * Math.cos(a), v = baseY + r * Math.sin(a);
          if (!free(u, v)) continue;
          const score = (u - anchorX) ** 2 + (v - anchorY) ** 2;
          if (score < best) {
            x = u; y = v;
            best = score;
          }
        }
        if (best !== Infinity) break;
      }
      if (best === Infinity) continue;
    }
    pins.push({ poi, tracked, x, y, anchorX, anchorY, offMap, angle: theta + Math.PI / 2 });
  }
  return { diameter, pins };
}
