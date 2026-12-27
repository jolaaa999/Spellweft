import type { HeaderZone } from "../../game/critical/header";

const groups = [".panel-left", ".upper", ".hud-region-info"];

/** 预警、首领条、双猎与进度条都在头部布局中。窗口和内容改变后才重新取边界。 */
export function watchHeader(root: HTMLElement, publish: (zones: HeaderZone[], width:number, height:number) => void): () => void {
  let done = false;
  const regions = groups.map(selector => root.querySelector<HTMLElement>(selector))
    .filter((node): node is HTMLElement => !!node);
  function measure() {
    if (done) return;
    const viewport = root.getBoundingClientRect();
    const boxes: HeaderZone[] = [];
    for (const region of regions) {
      const rect = region.getBoundingClientRect();
      if (rect.width < 1 || rect.height < 1) continue;
      boxes.push({
        left: rect.left - viewport.left - 6, right: rect.right - viewport.left + 6,
        top: rect.top - viewport.top - 4, bottom: rect.bottom - viewport.top + 6,
      });
    }
    publish(boxes.sort((a,b) => a.top - b.top), viewport.width, viewport.height);
  }
  const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(measure) : null;
  observer?.observe(root);
  for (const node of regions) observer?.observe(node);
  if (!observer) window.addEventListener("resize", measure);
  measure();
  return () => {
    done = true;
    observer?.disconnect();
    if (!observer) window.removeEventListener("resize", measure);
  };
}
