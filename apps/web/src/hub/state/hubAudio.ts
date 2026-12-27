import { publishMasterVolume, watchAudioPage } from "../../audio/pageAudio";

/**
 * 大厅音效：轻量 WebAudio 合成，不加载音频资源。
 * 只做按钮反馈（hover / click / confirm），音量跟随设置里的主音量。
 */
type SoundKind = "hover" | "click" | "confirm" | "back";

let context: AudioContext | null = null;
let master: GainNode | null = null;
let volume = 0.7;
let visible = true;

function releaseButtons(): void {
  // 不把旧提示声保存在挂起的时钟里。下次有界面操作时再建立声音通路。
  const previous = context;
  context = null;
  if (master && previous) {
    master.gain.cancelScheduledValues(0);
    master.gain.value = 0;
    master.disconnect();
  }
  master = null;
  if (previous && previous.state !== "closed") void previous.close().catch(() => undefined);
}

const unwatch = watchAudioPage(shown => {
  visible = shown;
  if (!shown) releaseButtons();
});
if (import.meta.hot) import.meta.hot.dispose(() => {
  unwatch();
  releaseButtons();
});

function ensure(): AudioContext | null {
  if (typeof window === "undefined" || !visible || (typeof document !== "undefined" && document.hidden)) return null;
  if (context?.state === "closed") releaseButtons();
  // 被动导航、异步回调或恢复可见性都不能代替用户激活设备。
  if ((!context || context.state === "suspended") && window.navigator?.userActivation?.isActive === false) return null;
  const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  if (!context) {
    try {
      context = new Ctor();
      master = context.createGain();
      master.gain.value = volume * 0.5;
      master.connect(context.destination);
    } catch {
      releaseButtons();
      return null;
    }
  }
  if (context.state === "suspended") void context.resume().catch(() => undefined);
  return context;
}

export function setHubVolume(next: number): void {
  if (!Number.isFinite(next)) return;
  volume = Math.min(1, Math.max(0, next));
  publishMasterVolume(volume);
  if (volume === 0) releaseButtons();
  if (master && context) master.gain.setTargetAtTime(volume * 0.5, context.currentTime, 0.02);
}

function tone(freq: number, to: number, duration: number, gainValue: number, type: OscillatorType = "sine"): void {
  const ctx = ensure();
  if (!ctx || !master) return;
  const start = ctx.currentTime;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, start);
  osc.frequency.exponentialRampToValueAtTime(Math.max(40, to), start + duration);
  gain.gain.setValueAtTime(0, start);
  gain.gain.linearRampToValueAtTime(gainValue, start + 0.008);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
  osc.connect(gain);
  gain.connect(master);
  osc.start(start);
  osc.stop(start + duration + 0.02);
}

export function playHubSound(kind: SoundKind): void {
  if (volume <= 0) return;
  // 悬停只使用已有的通路，绝不创建或唤醒 AudioContext，也不积压提示音。
  if (kind === "hover") {
    if (context?.state !== "running") return;
    tone(880, 1040, 0.07, 0.018, "triangle");
  }
  if (kind === "click") tone(520, 300, 0.11, 0.06, "triangle");
  if (kind === "confirm") {
    tone(392, 392, 0.1, 0.05, "sine");
    tone(587, 587, 0.16, 0.04, "sine");
  }
  if (kind === "back") tone(440, 260, 0.14, 0.04, "sine");
}
