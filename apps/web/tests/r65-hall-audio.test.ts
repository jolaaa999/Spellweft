import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe("大厅手势与音频设备", () => {
  it("首个悬停与被动确认不初始化或排队，激活后的反馈正常，后台和静音不复响", async () => {
    const activation = { isActive: false };
    const played = vi.fn(), resumed = vi.fn(), ended = vi.fn(), stopped = vi.fn();
    const contexts: Context[] = [];
    class Context {
      state = "running";
      currentTime = 0;
      destination = {};
      constructor() { contexts.push(this); }
      createGain() {
        return { connect() {}, disconnect() {}, gain: {
          value: 0, setTargetAtTime() {}, cancelScheduledValues() {}, setValueAtTime() {},
          linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {},
        } };
      }
      createOscillator() {
        return { frequency: { setValueAtTime() {}, exponentialRampToValueAtTime() {} },
          connect() {}, start: played, stop: stopped, type: "" };
      }
      async resume() { resumed(); this.state = "running"; }
      async close() { ended(); this.state = "closed"; }
    }
    const document = Object.assign(new EventTarget(), { hidden: false });
    const browser = Object.assign(new EventTarget(), { document, AudioContext: Context, navigator: { userActivation: activation } });
    vi.stubGlobal("document", document);
    vi.stubGlobal("window", browser);
    const { playHubSound: play, setHubVolume } = await import("../src/hub/state/hubAudio");
    play("hover"); play("click"); play("confirm");
    expect(contexts).toHaveLength(0);
    activation.isActive = true;
    play("hover");
    expect(contexts).toHaveLength(0);
    play("click");
    expect(contexts).toHaveLength(1);
    expect(played).toHaveBeenCalledTimes(1);
    activation.isActive = false;
    play("hover");
    expect(played).toHaveBeenCalledTimes(2);
    contexts[0].state = "suspended";
    play("hover"); play("confirm");
    expect(resumed).not.toHaveBeenCalled();
    expect(played).toHaveBeenCalledTimes(2);
    activation.isActive = true;
    play("hover");
    expect(resumed).not.toHaveBeenCalled();
    play("back");
    expect(resumed).toHaveBeenCalledTimes(1);
    expect(played).toHaveBeenCalledTimes(3);
    document.hidden = true;
    document.dispatchEvent(new Event("visibilitychange"));
    expect(ended).toHaveBeenCalledTimes(1);
    play("click");
    document.hidden = false;
    document.dispatchEvent(new Event("visibilitychange"));
    play("hover");
    expect(contexts).toHaveLength(1);
    play("confirm");
    expect(contexts).toHaveLength(2);
    expect(played).toHaveBeenCalledTimes(5);
    setHubVolume(0);
    play("click");
    expect(contexts).toHaveLength(2);
    expect(ended).toHaveBeenCalledTimes(2);
    expect(stopped).toHaveBeenCalledTimes(5);
  });
});
