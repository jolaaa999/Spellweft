/**
 * 仅在玩家已经选择准备出发时让浏览器解析渲染器。
 * 不触碰游戏入口，不创建画布、WebGL 上下文、声源、世界或存档。
 */
export function prepareRenderer(load: () => Promise<unknown> = () => import("./runtime")): () => void {
  if (typeof window === "undefined" || document.visibilityState === "hidden" ||
      (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData) return () => {};
  let cancelled = false;
  const begin = () => {
    if (cancelled || document.visibilityState === "hidden") return;
    // 后续真正进场时由 GameViewport 的错误页处理网络失败。
    void load().catch(() => undefined);
  };
  if (typeof window.requestIdleCallback === "function") {
    const id = window.requestIdleCallback(begin, { timeout: 850 });
    return () => { cancelled = true; window.cancelIdleCallback(id); };
  }
  const id = window.setTimeout(begin, 200);
  return () => { cancelled = true; window.clearTimeout(id); };
}
