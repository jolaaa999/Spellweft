import { describe, expect, it } from "vitest";
import { analyzeSamples, fingerprintDistance } from "../src/audio/analysis";

/**
 * 指纹算法自证：如果连 1kHz 正弦都测不准，那"元素可辨识度"的结论就不可信。
 */

const SAMPLE_RATE = 44100;

function sine(frequency: number, seconds = 0.5, amplitude = 0.5): Float32Array {
  const samples = new Float32Array(Math.floor(SAMPLE_RATE * seconds));
  for (let i = 0; i < samples.length; i += 1) {
    const fade = Math.min(1, i / 512, (samples.length - i) / 512);
    samples[i] = Math.sin((2 * Math.PI * frequency * i) / SAMPLE_RATE) * amplitude * fade;
  }
  return samples;
}

function noise(seconds = 0.5, amplitude = 0.4): Float32Array {
  const samples = new Float32Array(Math.floor(SAMPLE_RATE * seconds));
  let seed = 123456789;
  for (let i = 0; i < samples.length; i += 1) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    samples[i] = (seed / 0xffffffff) * 2 * amplitude - amplitude;
  }
  return samples;
}

describe("离线音频指纹", () => {
  it("1kHz 正弦的频谱质心接近 1kHz", () => {
    const fingerprint = analyzeSamples(sine(1000), SAMPLE_RATE);
    expect(fingerprint.centroidHz).toBeGreaterThan(900);
    expect(fingerprint.centroidHz).toBeLessThan(1100);
    expect(fingerprint.lowRatio).toBeLessThan(0.1);
    expect(fingerprint.highRatio).toBeLessThan(0.1);
  });

  it("低频正弦的质心低于高频正弦，且低频占比更高", () => {
    const low = analyzeSamples(sine(120), SAMPLE_RATE);
    const high = analyzeSamples(sine(4200), SAMPLE_RATE);
    expect(low.centroidHz).toBeLessThan(high.centroidHz);
    expect(low.lowRatio).toBeGreaterThan(0.5);
    expect(high.highRatio).toBeGreaterThan(0.5);
  });

  it("静音不会被误判为有声音", () => {
    const silent = analyzeSamples(new Float32Array(SAMPLE_RATE / 2), SAMPLE_RATE);
    expect(silent.peak).toBe(0);
    expect(silent.rms).toBe(0);
    expect(silent.peakDb).toBeLessThan(-100);
  });

  it("白噪的频段分布明显比 1kHz 正弦更宽（指纹距离可用于元素区分）", () => {
    const tone = analyzeSamples(sine(1000), SAMPLE_RATE);
    const white = analyzeSamples(noise(), SAMPLE_RATE);
    expect(fingerprintDistance(tone, white)).toBeGreaterThan(0.3);
  });
});
