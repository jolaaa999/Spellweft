import { getNoiseBuffer, makeRandom } from "./synth";
import type { MusicScene } from "./types";

/**
 * 场景音乐：程序化生成 + 离线渲染成可循环的 AudioBuffer。
 *
 * 为什么不用现成音乐素材：
 * - 需要「遗迹大厅 / 战斗」两条能无缝循环、且授权干净的曲子；
 * - CC0 库里很难找到风格完全贴合的长循环，而自制采样又要额外授权与体积；
 * - 这里用 WebAudio 离线渲染出两条原创循环（本仓库作者原创，随项目授权），
 *   一次性渲染后缓存成 AudioBuffer 循环播放，CPU 占用与文件播放相同。
 *
 * 两条曲子的定位（对应任务书 §8）：
 * - hall：A 小调，96 BPM，慢速 pad + 音乐盒旋律 + 风声，写"神秘但温暖"；
 * - battle：A 小调，120 BPM，底鼓/军鼓/踩镲 + 固定音型低音 + 紧张 pad，
 *   刻意留出中高频空位，避免盖住火球/雷击等战斗反馈。
 */

const HALL_BARS = 8;
const HALL_BEAT = 0.625; // 96 BPM
const BATTLE_BARS = 8;
const BATTLE_BEAT = 0.5; // 120 BPM

const A_MINOR_PENTATONIC = [440, 523.25, 587.33, 659.25, 783.99];
const BASS_A = 110;

interface ToneOptions {
  wave?: OscillatorType;
  from: number;
  to?: number;
  start: number;
  duration: number;
  gain: number;
  attack?: number;
  detune?: number;
  pan?: number;
  filterHz?: number;
  filterQ?: number;
  /** 混响送出量 0..1 */
  reverb?: number;
}

interface NoiseOptions {
  start: number;
  duration: number;
  gain: number;
  filter: BiquadFilterType;
  freq: number;
  freqTo?: number;
  q?: number;
  attack?: number;
  pan?: number;
  reverb?: number;
}

interface MusicGraph {
  ctx: OfflineAudioContext;
  dry: GainNode;
  reverbSend: GainNode;
  random: () => number;
}

function createImpulse(ctx: BaseAudioContext, seconds: number, decay: number): AudioBuffer {
  const length = Math.max(1, Math.floor(ctx.sampleRate * seconds));
  const impulse = ctx.createBuffer(2, length, ctx.sampleRate);
  const random = makeRandom(0x51f3a7);
  for (let channel = 0; channel < impulse.numberOfChannels; channel += 1) {
    const data = impulse.getChannelData(channel);
    for (let i = 0; i < length; i += 1) {
      const t = i / length;
      // 指数衰减噪声当混响脉冲：便宜、可离线渲染、听感足够"石厅"
      data[i] = (random() * 2 - 1) * Math.pow(1 - t, decay);
    }
  }
  return impulse;
}

function buildGraph(scene: MusicScene, seconds: number, sampleRate: number): MusicGraph {
  const ctx = new OfflineAudioContext(2, Math.ceil(seconds * sampleRate), sampleRate);
  const dry = ctx.createGain();
  dry.gain.value = 0.9;

  const convolver = ctx.createConvolver();
  convolver.buffer = createImpulse(ctx, scene === "hall" ? 2.6 : 1.4, scene === "hall" ? 2.6 : 3.4);
  const reverbSend = ctx.createGain();
  reverbSend.gain.value = 0.9;
  reverbSend.connect(convolver);
  const reverbReturn = ctx.createGain();
  reverbReturn.gain.value = scene === "hall" ? 0.55 : 0.3;
  convolver.connect(reverbReturn);
  reverbReturn.connect(dry);

  const compressor = ctx.createDynamicsCompressor();
  compressor.threshold.value = -18;
  compressor.knee.value = 12;
  compressor.ratio.value = 3;
  compressor.attack.value = 0.005;
  compressor.release.value = 0.25;
  dry.connect(compressor);
  compressor.connect(ctx.destination);

  return { ctx, dry, reverbSend, random: makeRandom(scene === "hall" ? 0x1234567 : 0x89abcdef) };
}

function tone(graph: MusicGraph, options: ToneOptions): void {
  const { ctx, dry, reverbSend } = graph;
  const osc = ctx.createOscillator();
  osc.type = options.wave ?? "sine";
  osc.frequency.setValueAtTime(Math.max(20, options.from), options.start);
  if (options.to !== undefined) {
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, options.to), options.start + options.duration);
  }
  osc.detune.value = options.detune ?? 0;

  const gain = ctx.createGain();
  const attack = options.attack ?? 0.01;
  gain.gain.setValueAtTime(0.0001, options.start);
  gain.gain.linearRampToValueAtTime(Math.max(0.0001, options.gain), options.start + attack);
  gain.gain.exponentialRampToValueAtTime(0.0001, options.start + options.duration);

  let node: AudioNode = osc;
  if (options.filterHz !== undefined) {
    const filter = ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.value = options.filterHz;
    filter.Q.value = options.filterQ ?? 0.7;
    node.connect(filter);
    node = filter;
  }
  node.connect(gain);
  let tail: AudioNode = gain;
  if (options.pan !== undefined && typeof ctx.createStereoPanner === "function") {
    const panner = ctx.createStereoPanner();
    panner.pan.value = options.pan;
    gain.connect(panner);
    tail = panner;
  }
  tail.connect(dry);
  if (options.reverb && options.reverb > 0) {
    const send = ctx.createGain();
    send.gain.value = options.reverb;
    tail.connect(send);
    send.connect(reverbSend);
  }
  osc.start(options.start);
  osc.stop(options.start + options.duration + 0.02);
}

function noise(graph: MusicGraph, options: NoiseOptions): void {
  const { ctx, dry, reverbSend } = graph;
  const source = ctx.createBufferSource();
  source.buffer = getNoiseBuffer(ctx);
  source.loop = true;

  const filter = ctx.createBiquadFilter();
  filter.type = options.filter;
  filter.frequency.setValueAtTime(options.freq, options.start);
  if (options.freqTo !== undefined) {
    filter.frequency.exponentialRampToValueAtTime(Math.max(20, options.freqTo), options.start + options.duration);
  }
  filter.Q.value = options.q ?? 0.8;

  const gain = ctx.createGain();
  const attack = options.attack ?? 0.005;
  gain.gain.setValueAtTime(0.0001, options.start);
  gain.gain.linearRampToValueAtTime(Math.max(0.0001, options.gain), options.start + attack);
  gain.gain.exponentialRampToValueAtTime(0.0001, options.start + options.duration);

  source.connect(filter);
  filter.connect(gain);
  let tail: AudioNode = gain;
  if (options.pan !== undefined && typeof ctx.createStereoPanner === "function") {
    const panner = ctx.createStereoPanner();
    panner.pan.value = options.pan;
    gain.connect(panner);
    tail = panner;
  }
  tail.connect(dry);
  if (options.reverb && options.reverb > 0) {
    const send = ctx.createGain();
    send.gain.value = options.reverb;
    tail.connect(send);
    send.connect(reverbSend);
  }
  source.start(options.start);
  source.stop(options.start + options.duration + 0.02);
}

/** 大厅：4 个和弦各 2 小节，pad 交叠淡入淡出，旋律稀疏 */
function composeHall(graph: MusicGraph): number {
  const bar = HALL_BEAT * 4;
  const chords: { root: number; notes: number[]; name: string }[] = [
    { root: 110, notes: [220, 261.63, 329.63, 392], name: "Am7" },
    { root: 87.31, notes: [174.61, 220, 261.63, 329.63], name: "Fmaj7" },
    { root: 65.41, notes: [130.81, 164.81, 196, 246.94], name: "Cmaj7" },
    { root: 98, notes: [196, 246.94, 293.66, 329.63], name: "G6" },
  ];

  // pad + 低音：每个和弦 2 小节，前后各留 1.2 秒交叠，避免断句感
  chords.forEach((chord, index) => {
    const start = index * bar * 2;
    const duration = bar * 2 + 1.2;
    chord.notes.forEach((freq, noteIndex) => {
      // 每层两个微失谐的振荡器：单振荡器太"电子"，失谐才有弦乐/合唱的厚度
      for (const detune of [-6, 6]) {
        tone(graph, {
          wave: "triangle",
          from: freq,
          start,
          duration,
          gain: 0.022 / (1 + noteIndex * 0.25),
          attack: 1.6,
          detune,
          filterHz: 900 + noteIndex * 120,
          reverb: 0.5,
          pan: noteIndex % 2 === 0 ? -0.25 : 0.25,
        });
      }
    });
    tone(graph, {
      wave: "sine",
      from: chord.root,
      start,
      duration,
      gain: 0.055,
      attack: 1.2,
      reverb: 0.15,
    });
  });

  // 音乐盒旋律：A 小调五声音阶，节奏刻意不规整
  const melody: { at: number; freq: number; gain: number }[] = [
    { at: 1.25, freq: A_MINOR_PENTATONIC[0], gain: 0.05 },
    { at: 3.125, freq: A_MINOR_PENTATONIC[2], gain: 0.04 },
    { at: 5.0, freq: A_MINOR_PENTATONIC[4], gain: 0.045 },
    { at: 8.75, freq: A_MINOR_PENTATONIC[3], gain: 0.042 },
    { at: 11.25, freq: A_MINOR_PENTATONIC[1], gain: 0.05 },
    { at: 13.125, freq: A_MINOR_PENTATONIC[0], gain: 0.038 },
    { at: 16.25, freq: A_MINOR_PENTATONIC[2], gain: 0.044 },
    { at: 18.75, freq: A_MINOR_PENTATONIC[1], gain: 0.036 },
  ];
  for (const note of melody) {
    tone(graph, {
      wave: "sine",
      from: note.freq,
      start: note.at,
      duration: 1.8,
      gain: note.gain,
      attack: 0.008,
      reverb: 0.7,
      pan: (graph.random() - 0.5) * 0.5,
    });
    // 二次谐波让"音乐盒"有金属齿音，纯正弦会像手机铃声
    tone(graph, {
      wave: "sine",
      from: note.freq * 2.01,
      start: note.at,
      duration: 0.9,
      gain: note.gain * 0.35,
      attack: 0.004,
      reverb: 0.5,
    });
  }

  // 风声底噪：极低音量，只负责填满静默，不抢旋律
  const total = bar * HALL_BARS;
  for (let i = 0; i < 4; i += 1) {
    noise(graph, {
      start: i * (total / 4),
      duration: total / 4 + 0.5,
      gain: 0.012,
      filter: "lowpass",
      freq: 320,
      freqTo: 520,
      q: 0.4,
      attack: 2,
      pan: i % 2 === 0 ? -0.4 : 0.4,
    });
  }
  return total;
}

/** 战斗：底鼓/军鼓/踩镲 + 固定音型，中高频留空给战斗反馈 */
function composeBattle(graph: MusicGraph): number {
  const bar = BATTLE_BEAT * 4;
  const total = bar * BATTLE_BARS;
  const roots = [BASS_A, 87.31, 65.41, 98]; // Am - F - C - G

  for (let barIndex = 0; barIndex < BATTLE_BARS; barIndex += 1) {
    const barStart = barIndex * bar;
    const root = roots[Math.floor(barIndex / 2) % roots.length];

    // 底鼓：1、3 拍 + 第 3 拍后半的推进
    for (const beat of [0, 2]) {
      const at = barStart + beat * BATTLE_BEAT;
      tone(graph, { wave: "sine", from: 118, to: 42, start: at, duration: 0.22, gain: 0.5, attack: 0.003 });
      noise(graph, { start: at, duration: 0.05, gain: 0.06, filter: "lowpass", freq: 180 });
    }
    // 军鼓：2、4 拍，噪声 + 一点 180Hz 音头
    for (const beat of [1, 3]) {
      const at = barStart + beat * BATTLE_BEAT;
      noise(graph, {
        start: at,
        duration: 0.16,
        gain: 0.16,
        filter: "bandpass",
        freq: 1900,
        q: 0.9,
        reverb: 0.18,
      });
      tone(graph, { wave: "triangle", from: 190, to: 120, start: at, duration: 0.09, gain: 0.12 });
    }
    // 踩镲：八分音符，重音在正拍
    for (let eighth = 0; eighth < 8; eighth += 1) {
      const at = barStart + eighth * (BATTLE_BEAT / 2);
      noise(graph, {
        start: at,
        duration: eighth % 2 === 0 ? 0.045 : 0.03,
        gain: eighth % 2 === 0 ? 0.055 : 0.032,
        filter: "highpass",
        freq: 7200,
        pan: 0.35,
      });
    }
    // 低音固定音型：八分音符，根音与高八度交替 → 有推进感但不抢旋律
    for (let eighth = 0; eighth < 8; eighth += 1) {
      const at = barStart + eighth * (BATTLE_BEAT / 2);
      const freq = eighth % 4 === 3 ? root * 2 : root;
      tone(graph, {
        wave: "sawtooth",
        from: freq,
        start: at,
        duration: 0.18,
        gain: 0.1,
        attack: 0.006,
        filterHz: 520,
        reverb: 0.06,
      });
    }
    // 紧张 pad：每 2 小节换一次和声，用失谐三角波铺底
    if (barIndex % 2 === 0) {
      const chordRoot = roots[Math.floor(barIndex / 2) % roots.length];
      for (const ratio of [1, 1.1892, 1.4983]) {
        // 小三度 + 纯五度：A 小调色彩，比大三度更"戒备"
        tone(graph, {
          wave: "triangle",
          from: chordRoot * 2 * ratio,
          start: barStart,
          duration: bar * 2,
          gain: 0.028,
          attack: 1.2,
          filterHz: 780,
          reverb: 0.25,
          detune: ratio === 1 ? -8 : 8,
        });
      }
    }
    // 稀疏的铜管式重音：每 4 小节在反拍来一下，提醒"危险还在"
    if (barIndex % 4 === 2) {
      tone(graph, {
        wave: "sawtooth",
        from: 440,
        to: 392,
        start: barStart + BATTLE_BEAT * 3.5,
        duration: 0.35,
        gain: 0.06,
        filterHz: 1600,
        reverb: 0.4,
      });
    }
  }
  return total;
}

/** 归一化到目标峰值：两条曲子的主观响度要接近，切换场景才不突兀 */
function normalize(buffer: AudioBuffer, peakTarget = 0.9): void {
  let peak = 0;
  for (let channel = 0; channel < buffer.numberOfChannels; channel += 1) {
    const data = buffer.getChannelData(channel);
    for (let i = 0; i < data.length; i += 1) {
      const value = Math.abs(data[i]);
      if (value > peak) peak = value;
    }
  }
  if (peak <= 0.0001) return;
  const scale = peakTarget / peak;
  for (let channel = 0; channel < buffer.numberOfChannels; channel += 1) {
    const data = buffer.getChannelData(channel);
    for (let i = 0; i < data.length; i += 1) data[i] *= scale;
  }
}

/** 渲染一条场景循环。结果按 scene 缓存在 MusicDirector 里 */
export async function renderMusicLoop(scene: Exclude<MusicScene, "none">, sampleRate = 44100): Promise<AudioBuffer> {
  const seconds = scene === "hall" ? HALL_BARS * HALL_BEAT * 4 : BATTLE_BARS * BATTLE_BEAT * 4;
  const graph = buildGraph(scene, seconds, sampleRate);
  if (scene === "hall") composeHall(graph);
  else composeBattle(graph);
  const buffer = await graph.ctx.startRendering();
  normalize(buffer);
  return buffer;
}
