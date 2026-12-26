/**
 * 离线音频分析：给自检页与验收脚本提供可比较的"音色指纹"。
 *
 * 为什么需要：任务书要求"不同元素有明确听觉辨识度"，
 * 仅凭"我听了觉得不一样"无法作为证据。这里对渲染结果做客观测量：
 * - peak / rms：有没有真的发声、响度是否接近；
 * - 频谱质心：火焰应偏低频、雷电/冰偏高频；
 * - 低/中/高频能量占比：用来区分"爆炸的低频冲击"和"碎裂的高频噪声"。
 */

export interface AudioFingerprint {
  duration: number;
  peak: number;
  rms: number;
  peakDb: number;
  rmsDb: number;
  /** 频谱质心（Hz），越高越"亮" */
  centroidHz: number;
  /** 低频（<250Hz）能量占比 */
  lowRatio: number;
  /** 中频（250Hz–2kHz）能量占比 */
  midRatio: number;
  /** 高频（>2kHz）能量占比 */
  highRatio: number;
}

const FFT_SIZE = 4096;

/** 原地基 2 快速傅里叶变换（只算幅度谱，够用了） */
function fftMagnitudes(input: Float32Array): Float32Array {
  const n = input.length;
  const re = new Float32Array(n);
  const im = new Float32Array(n);
  re.set(input);

  // 位反转置换
  for (let i = 1, j = 0; i < n; i += 1) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      const tmp = re[i];
      re[i] = re[j];
      re[j] = tmp;
    }
  }

  for (let len = 2; len <= n; len <<= 1) {
    const angle = (-2 * Math.PI) / len;
    const wRe = Math.cos(angle);
    const wIm = Math.sin(angle);
    for (let i = 0; i < n; i += len) {
      let curRe = 1;
      let curIm = 0;
      for (let k = 0; k < len / 2; k += 1) {
        const aRe = re[i + k];
        const aIm = im[i + k];
        const bRe = re[i + k + len / 2] * curRe - im[i + k + len / 2] * curIm;
        const bIm = re[i + k + len / 2] * curIm + im[i + k + len / 2] * curRe;
        re[i + k] = aRe + bRe;
        im[i + k] = aIm + bIm;
        re[i + k + len / 2] = aRe - bRe;
        im[i + k + len / 2] = aIm - bIm;
        const nextRe = curRe * wRe - curIm * wIm;
        curIm = curRe * wIm + curIm * wRe;
        curRe = nextRe;
      }
    }
  }

  const magnitudes = new Float32Array(n / 2);
  for (let i = 0; i < n / 2; i += 1) {
    magnitudes[i] = Math.hypot(re[i], im[i]);
  }
  return magnitudes;
}

/** 取能量最大的一段做 FFT，避免静音前奏把频谱拉成 0 */
function loudestWindow(data: Float32Array): Float32Array {
  const window = new Float32Array(FFT_SIZE);
  if (data.length <= FFT_SIZE) {
    window.set(data.subarray(0, Math.min(data.length, FFT_SIZE)));
    return window;
  }
  let bestStart = 0;
  let bestEnergy = -1;
  for (let start = 0; start + FFT_SIZE <= data.length; start += FFT_SIZE / 2) {
    let energy = 0;
    for (let i = 0; i < FFT_SIZE; i += 16) energy += data[start + i] * data[start + i];
    if (energy > bestEnergy) {
      bestEnergy = energy;
      bestStart = start;
    }
  }
  window.set(data.subarray(bestStart, bestStart + FFT_SIZE));
  return window;
}

export function analyzeSamples(samples: Float32Array, sampleRate: number): AudioFingerprint {
  let peak = 0;
  let sumSquares = 0;
  for (let i = 0; i < samples.length; i += 1) {
    const value = samples[i];
    const abs = Math.abs(value);
    if (abs > peak) peak = abs;
    sumSquares += value * value;
  }
  const rms = samples.length > 0 ? Math.sqrt(sumSquares / samples.length) : 0;
  const duration = samples.length / sampleRate;

  const raw = loudestWindow(samples);
  // Hann 窗：减少截断泄漏，频谱质心才稳定
  const windowed = new Float32Array(FFT_SIZE);
  for (let i = 0; i < FFT_SIZE; i += 1) {
    windowed[i] = raw[i] * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (FFT_SIZE - 1)));
  }
  const magnitudes = fftMagnitudes(windowed);
  const binHz = sampleRate / FFT_SIZE;

  let weighted = 0;
  let total = 0;
  let low = 0;
  let mid = 0;
  let high = 0;
  for (let bin = 1; bin < magnitudes.length; bin += 1) {
    const freq = bin * binHz;
    const energy = magnitudes[bin] * magnitudes[bin];
    weighted += freq * energy;
    total += energy;
    if (freq < 250) low += energy;
    else if (freq < 2000) mid += energy;
    else high += energy;
  }

  return {
    duration,
    peak,
    rms,
    peakDb: peak > 0 ? 20 * Math.log10(peak) : -120,
    rmsDb: rms > 0 ? 20 * Math.log10(rms) : -120,
    centroidHz: total > 0 ? weighted / total : 0,
    lowRatio: total > 0 ? low / total : 0,
    midRatio: total > 0 ? mid / total : 0,
    highRatio: total > 0 ? high / total : 0,
  };
}

export function analyzeAudioBuffer(buffer: AudioBuffer): AudioFingerprint {
  return analyzeSamples(buffer.getChannelData(0), buffer.sampleRate);
}

/** 两条指纹的"听觉距离"：质心按八度差 + 频段占比差，用于断言元素可区分 */
export function fingerprintDistance(a: AudioFingerprint, b: AudioFingerprint): number {
  const octave = Math.abs(Math.log2(Math.max(20, a.centroidHz) / Math.max(20, b.centroidHz)));
  const bands = Math.abs(a.lowRatio - b.lowRatio) + Math.abs(a.midRatio - b.midRatio) + Math.abs(a.highRatio - b.highRatio);
  return octave + bands;
}
