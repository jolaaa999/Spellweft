import type { ClipId, FilterSpec, NoiseLayer, SampleLayer, SoundLayer, ToneLayer } from "./types";

/**
 * 程序化音源。
 *
 * 为什么不直接堆采样文件：
 * - 素材包里的"爆炸"只有一种，二十个火球全用它就没有元素辨识度；
 * - 采样体积/解码成本随音效数量线性增长，而振荡器+噪声几乎零成本；
 * - 因此策略是「合成定音色，采样加质感」：元素特征全部由这里的配方负责，
 *   CC0 采样只作为 UI/打击的质地补充。采样加载失败时降级路径天然存在。
 */

/** 白噪声缓冲按 context 缓存：每次播放都新建一个 2 秒噪声缓冲会明显卡顿 */
const noiseCache = new WeakMap<BaseAudioContext, AudioBuffer>();

export function getNoiseBuffer(ctx: BaseAudioContext): AudioBuffer {
  const cached = noiseCache.get(ctx);
  if (cached) return cached;
  const seconds = 2;
  const buffer = ctx.createBuffer(1, Math.floor(ctx.sampleRate * seconds), ctx.sampleRate);
  const data = buffer.getChannelData(0);
  // 固定种子的线性同余，保证离线渲染可复现（自检对比音色指纹时不能每次都不一样）
  let seed = 0x2f6e2b1;
  for (let i = 0; i < data.length; i += 1) {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    data[i] = (seed / 0x3fffffff) - 1;
  }
  noiseCache.set(ctx, buffer);
  return buffer;
}

/** 供离线渲染复用一个"每次都不一样"的随机源 */
export function makeRandom(seed = 0x9e3779b9): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

function connectFilter(ctx: BaseAudioContext, spec: FilterSpec, duration: number, start: number): BiquadFilterNode {
  const filter = ctx.createBiquadFilter();
  filter.type = spec.type;
  filter.frequency.setValueAtTime(Math.max(20, spec.freq), start);
  if (spec.to !== undefined && spec.to !== spec.freq) {
    // 扫频用指数曲线：听感上比线性更接近"气流/破裂"的自然衰减
    filter.frequency.exponentialRampToValueAtTime(Math.max(20, spec.to), start + duration);
  }
  if (spec.q !== undefined) filter.Q.value = spec.q;
  return filter;
}

function connectPan(ctx: BaseAudioContext, pan: number | undefined): StereoPannerNode | null {
  if (pan === undefined || pan === 0 || typeof ctx.createStereoPanner !== "function") return null;
  const panner = ctx.createStereoPanner();
  panner.pan.value = Math.max(-1, Math.min(1, pan));
  return panner;
}

/**
 * 包络：先用线性起音（避免咔哒声），再指数衰减到 -80dB。
 * WebAudio 的 exponentialRamp 不能到 0，所以终点固定 0.0001。
 */
function applyEnvelope(gain: AudioParam, start: number, attack: number, duration: number, peak: number): void {
  const attackEnd = start + Math.min(Math.max(0.001, attack), Math.max(0.002, duration * 0.5));
  gain.setValueAtTime(0.0001, start);
  gain.linearRampToValueAtTime(Math.max(0.0001, peak), attackEnd);
  gain.exponentialRampToValueAtTime(0.0001, start + duration);
}

export interface SpawnOptions {
  /** 采样解析器：返回已解码的 AudioBuffer，null 表示素材没加载成功 */
  resolveClip: (clip: ClipId) => AudioBuffer | null;
  /** 整体增益（bus 之外的音效 trim / 距离衰减） */
  gainScale?: number;
  /** 音高倍率（pitchJitter 用） */
  rateScale?: number;
  /** 时间原点（默认 ctx.currentTime） */
  when?: number;
}

export interface SpawnedVoice {
  /** 这条声音实际持续时长（秒），用于估算并发名额释放时间 */
  duration: number;
  /** 声源节点，dispose 时可以强制停掉 */
  sources: AudioScheduledSourceNode[];
  nodes: AudioNode[];
}

function spawnTone(
  ctx: BaseAudioContext,
  target: AudioNode,
  layer: ToneLayer,
  start: number,
  rate: number,
  gainScale: number,
  out: SpawnedVoice,
): void {
  const osc = ctx.createOscillator();
  osc.type = layer.wave;
  const from = Math.max(20, layer.from * rate);
  const to = Math.max(20, layer.to * rate);
  const duration = Math.max(0.02, layer.duration);
  osc.frequency.setValueAtTime(from, start);
  if (layer.mid) {
    osc.frequency.exponentialRampToValueAtTime(
      Math.max(20, layer.mid.freq * rate),
      start + Math.min(duration, layer.mid.at),
    );
  }
  osc.frequency.exponentialRampToValueAtTime(to, start + duration);

  // 闪电之类需要"不稳定"的音高，用 LFO 轻微抖动；抖动幅度按频率比例，避免低音变成怪声
  if (layer.warble) {
    const lfo = ctx.createOscillator();
    const depth = ctx.createGain();
    lfo.frequency.value = layer.warble.rate;
    depth.gain.value = layer.warble.depth * rate;
    lfo.connect(depth);
    depth.connect(osc.frequency);
    lfo.start(start);
    lfo.stop(start + duration + 0.05);
    out.sources.push(lfo);
    out.nodes.push(depth);
  }

  const gain = ctx.createGain();
  applyEnvelope(gain.gain, start, layer.attack ?? 0.006, duration, layer.gain * gainScale);

  let tail: AudioNode = osc;
  if (layer.filter) {
    const filter = connectFilter(ctx, layer.filter, duration, start);
    tail.connect(filter);
    tail = filter;
    out.nodes.push(filter);
  }
  tail.connect(gain);
  let outNode: AudioNode = gain;
  const panner = connectPan(ctx, layer.pan);
  if (panner) {
    gain.connect(panner);
    outNode = panner;
    out.nodes.push(panner);
  }
  outNode.connect(target);

  osc.start(start);
  osc.stop(start + duration + 0.03);
  out.sources.push(osc);
  out.nodes.push(osc, gain);
}

function spawnNoise(
  ctx: BaseAudioContext,
  target: AudioNode,
  layer: NoiseLayer,
  start: number,
  rate: number,
  gainScale: number,
  out: SpawnedVoice,
): void {
  const buffer = getNoiseBuffer(ctx);
  const source = ctx.createBufferSource();
  source.buffer = buffer;
  source.playbackRate.value = Math.max(0.25, (layer.rate ?? 1) * rate);
  const duration = Math.max(0.02, layer.duration);
  // 从缓冲随机位置起播：同一个噪声层重复触发时不会听起来像复读机
  const offset = layer.randomOffset === false ? 0 : (out.sources.length * 0.37) % Math.max(0.1, buffer.duration - duration);

  const filter = connectFilter(ctx, layer.filter, duration, start);
  const gain = ctx.createGain();
  applyEnvelope(gain.gain, start, layer.attack ?? 0.004, duration, layer.gain * gainScale);

  source.connect(filter);
  filter.connect(gain);
  let outNode: AudioNode = gain;
  const panner = connectPan(ctx, layer.pan);
  if (panner) {
    gain.connect(panner);
    outNode = panner;
    out.nodes.push(panner);
  }
  outNode.connect(target);

  source.start(start, offset, duration + 0.02);
  source.stop(start + duration + 0.02);
  out.sources.push(source);
  out.nodes.push(source, filter, gain);
}

function spawnSample(
  ctx: BaseAudioContext,
  target: AudioNode,
  layer: SampleLayer,
  start: number,
  rate: number,
  gainScale: number,
  options: SpawnOptions,
  out: SpawnedVoice,
): boolean {
  const buffer = options.resolveClip(layer.clip);
  // 素材没就绪/加载失败：静默跳过，合成层继续发声（降级路径）
  if (!buffer) return false;

  const source = ctx.createBufferSource();
  source.buffer = buffer;
  source.playbackRate.value = Math.max(0.25, (layer.rate ?? 1) * rate);
  const playable = layer.maxDuration !== undefined
    ? Math.max(0.02, Math.min(layer.maxDuration, buffer.duration / source.playbackRate.value))
    : buffer.duration / source.playbackRate.value;

  const gain = ctx.createGain();
  // 采样自身已经带包络，这里只做线性淡入淡出，避免截断处的爆音
  const fade = Math.min(0.008, playable * 0.2);
  gain.gain.setValueAtTime(0, start);
  gain.gain.linearRampToValueAtTime(Math.max(0.0001, (layer.gain ?? 1) * gainScale), start + fade);
  gain.gain.setValueAtTime(Math.max(0.0001, (layer.gain ?? 1) * gainScale), start + Math.max(fade, playable - fade));
  gain.gain.linearRampToValueAtTime(0, start + playable);

  source.connect(gain);
  let outNode: AudioNode = gain;
  const panner = connectPan(ctx, layer.pan);
  if (panner) {
    gain.connect(panner);
    outNode = panner;
    out.nodes.push(panner);
  }
  outNode.connect(target);

  source.start(start);
  source.stop(start + playable + 0.01);
  out.sources.push(source);
  out.nodes.push(source, gain);
  return true;
}

/**
 * 把一组层实例化成一个"声音"。
 * 返回所有声源与节点，调用方负责在结束时断开连接，避免长局里节点泄漏。
 */
export function spawnLayers(
  ctx: BaseAudioContext,
  target: AudioNode,
  layers: readonly SoundLayer[],
  options: SpawnOptions,
): SpawnedVoice {
  const base = options.when ?? ctx.currentTime;
  const rate = Math.max(0.25, options.rateScale ?? 1);
  const gainScale = options.gainScale ?? 1;
  const out: SpawnedVoice = { duration: 0, sources: [], nodes: [] };
  let sampleDuration = 0;

  for (const layer of layers) {
    const delay = layer.delay ?? 0;
    const start = base + delay;
    if (layer.kind === "tone") {
      spawnTone(ctx, target, layer, start, rate, gainScale, out);
      out.duration = Math.max(out.duration, delay + layer.duration);
    } else if (layer.kind === "noise") {
      spawnNoise(ctx, target, layer, start, rate, gainScale, out);
      out.duration = Math.max(out.duration, delay + layer.duration);
    } else {
      let playable = 0;
      const probe = options.resolveClip(layer.clip);
      if (probe) {
        playable = Math.min(
          layer.maxDuration ?? Number.POSITIVE_INFINITY,
          probe.duration / Math.max(0.25, (layer.rate ?? 1) * rate),
        );
      }
      if (spawnSample(ctx, target, layer, start, rate, gainScale, options, out)) {
        sampleDuration = Math.max(sampleDuration, delay + playable);
      }
    }
  }
  out.duration = Math.max(out.duration, sampleDuration);
  return out;
}

/** 断开一条声音用完的节点（声源自带 onended，这里只负责图） */
export function releaseVoice(voice: SpawnedVoice): void {
  for (const node of voice.nodes) {
    try {
      node.disconnect();
    } catch {
      // 已经断开/上下文已关闭：忽略即可，不影响游戏
    }
  }
  voice.nodes.length = 0;
  voice.sources.length = 0;
}

/** 立刻停掉（restart / pause / dispose 时清场用），30ms 淡出避免爆音 */
export function killVoice(voice: SpawnedVoice, ctx: BaseAudioContext, fade = 0.03): void {
  const now = ctx.currentTime;
  for (const source of voice.sources) {
    try {
      // 只有正在播放的源才需要 stop；stop 一个已结束的源会抛 InvalidStateError
      source.stop(now + fade);
    } catch {
      // 忽略
    }
  }
  window.setTimeout(() => releaseVoice(voice), Math.ceil(fade * 1000) + 40);
}
