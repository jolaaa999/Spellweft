/** 大厅只需要极短的点击声。让它和按需加载的战斗音频共享页面状态与档案音量，
 * 不因首次打开大厅就初始化战斗合成器。 */
let current: number | undefined;
const volumeListeners = new Set<(value: number) => void>();

export function publishMasterVolume(volume: number): void {
  if (!Number.isFinite(volume)) return;
  const value = Math.min(1, Math.max(0, volume));
  if (value === current) return;
  current = value;
  for (const receive of volumeListeners) receive(value);
}

export function followMasterVolume(receive: (value: number) => void): () => void {
  volumeListeners.add(receive);
  if (current !== undefined) receive(current);
  return () => { volumeListeners.delete(receive); };
}

/** 覆盖后台标签、页面冻结、离开和后退缓存恢复。切换焦点但页面仍然可见时保留声音。 */
export function watchAudioPage(receive: (visible: boolean) => void): () => void {
  if (typeof document === "undefined" || typeof window === "undefined") return () => {};
  const doc = document, host = window;
  let leaving = false, frozen = false;
  let active: boolean | undefined;
  function sync() {
    const visible = !leaving && !frozen && !doc.hidden;
    if (visible !== active) {
      active = visible;
      receive(visible);
    }
  }
  function hide() { leaving = true; sync(); }
  function show() { leaving = false; sync(); }
  function freeze() { frozen = true; sync(); }
  function resume() { frozen = false; sync(); }
  doc.addEventListener("visibilitychange", sync);
  doc.addEventListener("freeze", freeze);
  doc.addEventListener("resume", resume);
  host.addEventListener("pagehide", hide);
  host.addEventListener("pageshow", show);
  sync();
  return () => {
    doc.removeEventListener("visibilitychange", sync);
    doc.removeEventListener("freeze", freeze);
    doc.removeEventListener("resume", resume);
    host.removeEventListener("pagehide", hide);
    host.removeEventListener("pageshow", show);
  };
}
