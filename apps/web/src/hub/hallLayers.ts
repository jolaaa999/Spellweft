/**
 * 大厅美术层开关。
 *
 * Visual Reboot 0.2 之后，大厅背景/装饰/主角由独立 PNG 分层绘制；
 * HubScene 里那套 SVG 舞台（星空拱门 + 前景书桌）属于旧实现，
 * 两者同时渲染会出现"重复背景 + 双主角"，因此用同一个开关互斥：
 * - 默认：PNG 层开、SVG 舞台关；
 * - URL 带 `?nohall`：回退到旧 SVG 舞台，用于同机位前后对照截图。
 */
export function hallArtEnabled(): boolean {
  if (typeof window === "undefined") return true;
  return !/[?&]nohall(=|&|$)/.test(window.location.search);
}
