import { renderMusicLoop } from "./music";
import type { MusicScene } from "./types";

type ActiveScene = Exclude<MusicScene, "none">;

interface PlayingMusic {
  scene: ActiveScene;
  source: AudioBufferSourceNode;
  gain: GainNode;
}

/**
 * 场景音乐调度：只负责"当前该放哪首、怎样淡入淡出"。
 *
 * 约束：
 * - 同一时刻最多一条循环在响；
 * - 切换场景必须交叉淡入淡出，不能硬切（会听见咔哒，且从大厅进战斗很突兀）；
 * - 渲染是异步的，快速来回切场景时用 token 丢弃过期请求，避免"点两下菜单放错曲"。
 */
export class MusicDirector {
  private readonly buffers = new Map<ActiveScene, AudioBuffer>();
  private readonly renders = new Map<ActiveScene, Promise<AudioBuffer>>();
  private current: PlayingMusic | null = null;
  private token = 0;
  private lastError: string | null = null;

  constructor(
    private readonly ctx: BaseAudioContext,
    private readonly target: AudioNode,
  ) {}

  get scene(): MusicScene {
    return this.current?.scene ?? "none";
  }

  get isPlaying(): boolean {
    return this.current !== null;
  }

  get error(): string | null {
    return this.lastError;
  }

  /** 已解码并缓存的循环数量。 */
  get renderedCount(): number {
    return this.buffers.size;
  }

  private async getBuffer(scene: ActiveScene): Promise<AudioBuffer> {
    const cached = this.buffers.get(scene);
    if (cached) return cached;
    const inflight = this.renders.get(scene);
    if (inflight) return inflight;
    const promise = renderMusicLoop(scene, this.ctx.sampleRate, this.ctx)
      .then((buffer) => {
        this.buffers.set(scene, buffer);
        this.renders.delete(scene);
        return buffer;
      })
      .catch((error: unknown) => {
        this.renders.delete(scene);
        this.lastError = error instanceof Error ? error.message : String(error);
        throw error;
      });
    this.renders.set(scene, promise);
    return promise;
  }

  /**
   * 预热一个场景的循环（不发声，只渲染并缓存）。
   * 空闲时预解码，回到大厅时直接交叉淡入。
   */
  prefetch(scene: ActiveScene): void {
    if (this.buffers.has(scene) || this.renders.has(scene)) return;
    void this.getBuffer(scene).catch(() => undefined);
  }

  /**
   * 切到某个场景。同一个场景已经在放就什么都不做；
   * 首次调用异步加载本地音频，期间游戏照常运行。
   */
  async play(scene: ActiveScene, fadeMs = 1200): Promise<void> {
    // token 必须在任何 return 之前推进：即使"当前已经是这个场景"，
    // 也要作废其它场景正在进行的渲染，否则大厅→战斗→立刻回大厅时，
    // 战斗曲渲染完成会拿着未作废的 token 把大厅曲顶掉（M1-RACE）。
    this.token += 1;
    const token = this.token;
    if (this.current?.scene === scene) return;
    let buffer: AudioBuffer;
    try {
      buffer = await this.getBuffer(scene);
    } catch {
      // 音乐渲染失败不能影响游戏：静默降级，只记录错误供自检读取
      return;
    }
    if (token !== this.token) return; // 期间又切了场景，这次结果作废

    this.fadeOutCurrent(fadeMs);

    const source = this.ctx.createBufferSource();
    source.buffer = buffer;
    source.loop = true;
    const gain = this.ctx.createGain();
    const now = this.ctx.currentTime;
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(1, now + Math.max(0.02, fadeMs / 1000));
    source.connect(gain);
    gain.connect(this.target);
    source.start(now);
    this.current = { scene, source, gain };
  }

  /** 把受击的前沿让给防御提示。包络跟随当前曲目，切场时淡出会取消它。 */
  duckForHit(): void {
    const playing = this.current;
    if (playing?.scene !== "battle") return;
    const volume = playing.gain.gain;
    const now = this.ctx.currentTime;
    const floor = Math.min(volume.value, .45);
    if (typeof volume.cancelAndHoldAtTime === "function") volume.cancelAndHoldAtTime(now);
    else {
      const level = volume.value;
      volume.cancelScheduledValues(now);
      volume.setValueAtTime(level, now);
    }
    volume.linearRampToValueAtTime(floor, now + .018);
    volume.linearRampToValueAtTime(1, now + .38);
  }

  private fadeOutCurrent(fadeMs: number): void {
    const current = this.current;
    if (!current) return;
    this.current = null;
    const now = this.ctx.currentTime;
    const seconds = Math.max(0.01, fadeMs / 1000);
    try {
      current.gain.gain.cancelScheduledValues(now);
      current.gain.gain.setValueAtTime(current.gain.gain.value, now);
      current.gain.gain.linearRampToValueAtTime(0.0001, now + seconds);
      current.source.stop(now + seconds + 0.05);
    } catch {
      // 上下文已关闭或声源已停止：忽略
    }
    current.source.onended = () => {
      current.source.disconnect();
      current.gain.disconnect();
    };
  }

  /** 停止音乐（返回菜单/重开一局时用）；停止也走淡出，避免"啪"一声 */
  stop(fadeMs = 800): void {
    this.token += 1;
    this.fadeOutCurrent(fadeMs);
  }

  dispose(): void {
    this.stop(0);
    this.buffers.clear();
    this.renders.clear();
  }
}
