import { describe, expect, it, vi } from "vitest";
import { followMasterVolume, publishMasterVolume, watchAudioPage } from "../src/audio/pageAudio";

describe("音频跟随当前页面与档案", () => {
  it("初始化时位于后台，经历冻结、后退缓存恢复和快速切页，清退后不再处理事件", () => {
    const page = Object.assign(new EventTarget(), { hidden: true });
    const win = new EventTarget();
    const visible: boolean[] = [];
    vi.stubGlobal("document", page);
    vi.stubGlobal("window", win);
    try {
      const stop = watchAudioPage(value => visible.push(value));
      expect(visible).toEqual([false]);
      page.dispatchEvent(new Event("freeze"));
      page.hidden = false;
      page.dispatchEvent(new Event("visibilitychange"));
      win.dispatchEvent(new Event("pagehide"));
      page.dispatchEvent(new Event("resume"));
      expect(visible).toEqual([false]);
      win.dispatchEvent(new Event("pageshow"));
      for (const hidden of [true, true, false, true, false]) {
        page.hidden = hidden;
        page.dispatchEvent(new Event("visibilitychange"));
      }
      expect(visible).toEqual([false, true, false, true, false, true]);
      stop();
      win.dispatchEvent(new Event("pagehide"));
      page.dispatchEvent(new Event("freeze"));
      expect(visible).toHaveLength(6);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("先在大厅静音再按需载入试法庭，音量变更和解绑完整生效", () => {
    const values: number[] = [];
    publishMasterVolume(0);
    const stop = followMasterVolume(value => values.push(value));
    publishMasterVolume(.37);
    publishMasterVolume(.37);
    publishMasterVolume(NaN);
    publishMasterVolume(2);
    publishMasterVolume(-1);
    stop();
    publishMasterVolume(.7);
    expect(values).toEqual([0, .37, 1, 0]);
  });
});
