import { DEFAULT_MIX, followBattleMix, followMasterVolume, watchAudioPage } from "./pageAudio";
import { analyzeSamples, type AudioFingerprint } from "./analysis";
import { MusicDirector } from "./MusicDirector";
import { CLIP_PATHS, PRELOAD_CRITICAL, PRELOAD_REST, SOUNDS } from "./library";
import { distanceGain } from "./spatial";
import { killVoice, releaseVoice, spawnLayers, type SpawnedVoice } from "./synth";
import type {
  AudioBus,
  AudioDebugState,
  ClipId,
  GameAudioPhase,
  MusicScene,
  SoundId,
  SoundSpec,
  VoiceGroup,
} from "./types";

/**
 * 统一音频服务（Game Audio 0.1 的 P0）。
 *
 * 设计要点：
 * 1. **唯一入口**：所有声音都经过 playSfx / playMusic，战斗层不直接碰 WebAudio。
 * 2. **分组总线**：master → limiter → destination，下面挂 sfx/ui/music/ambient 四条总线，
 *    暂停只压 sfx、升级只压战斗音，菜单反馈（ui）永远不受影响。
 * 3. **不堆积**：解锁前、暂停中、或并发已满时，音效是"丢弃"而不是排队——
 *    排队会在解锁/恢复的瞬间一次性炸出来，比没声音更糟。
 * 4. **可降级**：AudioContext 不可用、素材 404/解码失败、音乐渲染失败，全部不抛给游戏。
 */

/** 同组并发上限：高频命中最多 6 个同时响，再多就丢 */
const GROUP_CAPS: Record<VoiceGroup, number> = {
  hit: 6,
  combat: 8,
  cast: 4,
  loot: 5,
  ui: 5,
  voice: 3,
};
const MAX_TOTAL_VOICES = 26;
const STORAGE_KEY = "spellweft.audio.v1";
/** 旧版只有主音量的键；首次启动时迁移过来，避免玩家设置被重置 */
const LEGACY_STORAGE_KEY = "spellweft.volume";
const LAST_PLAYED_LIMIT = 16;

interface Volumes {
  master: number;
  sfx: number;
  music: number;
  muted: boolean;
}

interface ActiveVoice {
  id: SoundId;
  group: VoiceGroup;
  /** 当前正在响的声音的优先级：满了之后用它决定"谁给谁让位" */
  priority: number;
  voice: SpawnedVoice;
  timer: number;
}

type ClipState = "pending" | "ok" | "failed";

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

function readStoredVolumes(): Volumes {
  const fallback: Volumes = { master: 0.45, sfx: DEFAULT_MIX.sfxVolume, music: DEFAULT_MIX.musicVolume, muted: false };
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<Volumes>;
      return {
        master: parsed.master === undefined ? fallback.master : clamp01(parsed.master),
        sfx: parsed.sfx === undefined ? fallback.sfx : clamp01(parsed.sfx),
        music: parsed.music === undefined ? fallback.music : clamp01(parsed.music),
        muted: parsed.muted === true,
      };
    }
    const legacy = window.localStorage.getItem(LEGACY_STORAGE_KEY);
    if (legacy !== null) {
      const parsed = Number.parseFloat(legacy);
      if (Number.isFinite(parsed)) return { ...fallback, master: clamp01(parsed) };
    }
  } catch {
    // 隐私模式/禁 localStorage：用默认值，不影响游戏
  }
  return fallback;
}

export class GameAudioService {
  /**
   * 监听要在构造时就装上：bootstrap 是异步的（要等一次微任务 + 建图），
   * 玩家完全可能在首帧渲染完之前就点一下——那次点击必须能解锁音频。
   */
  constructor() {
    this.installGestureUnlock();
    this.installVisibilityHandler();
  }

  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private limiter: DynamicsCompressorNode | null = null;
  private buses: Record<AudioBus, GainNode> | null = null;
  private musicDirector: MusicDirector | null = null;

  private supported = true;
  private initPromise: Promise<void> | null = null;
  private unlocked = false;
  private disposed = false;

  private volumes: Volumes = readStoredVolumes();
  private phase: GameAudioPhase = "playing";
  private visibilitySuspended = false;
  private runRequested = false;

  private readonly clipBuffers = new Map<ClipId, AudioBuffer>();
  private readonly clipStates = new Map<ClipId, ClipState>();
  /** 每个 clip 正在进行中的解码任务：preload 必须 await 同一个 Promise，不能拿状态当完成信号 */
  private readonly clipLoads = new Map<ClipId, Promise<void>>();
  private readonly loadErrors: string[] = [];

  private readonly active: ActiveVoice[] = [];
  private readonly activeById = new Map<SoundId, number>();
  private readonly activeByGroup = new Map<VoiceGroup, number>();
  private readonly lastPlayedAt = new Map<SoundId, number>();
  private readonly playCounts = new Map<SoundId, number>();
  private readonly dropReasons = new Map<string, number>();
  private lastPlayed: SoundId[] = [];

  private listener = { x: 0, z: 0 };
  /** 解锁前收到的音乐请求：不丢，等第一次手势后补播（音效则相反，直接丢弃） */
  private pendingMusic: { scene: MusicScene; fadeMs: number } | null = null;
  /** 实时电平表：只在自检页启用，用来证明"真的有声音输出" */
  private analyser: AnalyserNode | null = null;
  private meterBuffer: Float32Array<ArrayBuffer> | null = null;
  private gestureHandler: ((event: Event) => void) | null = null;
  private unwatchPage: (() => void) | null = null;
  private suspending?: Promise<void>;

  // ------------------------------------------------------------------ 生命周期

  /** 建图 + 预加载。可以重复调用；创建失败会把 supported 置 false 而不是抛错 */
  initialize(): Promise<void> {
    if (this.initPromise) return this.initPromise;
    // 必须先"占位"再启动 bootstrap：bootstrap 里会触发 preload，而 preload 又会
    // await initialize()。如果这里同步调用 bootstrap，赋值尚未发生，preload 会看到
    // initPromise === null 从而再进一次 bootstrap —— 无限递归直到爆栈。
    this.initPromise = Promise.resolve().then(() => this.bootstrap());
    return this.initPromise;
  }

  private async bootstrap(): Promise<void> {
    if (this.disposed || typeof window === "undefined") {
      this.supported = false;
      return;
    }
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) {
      this.supported = false;
      return;
    }

    try {
      const ctx = new Ctor({ latencyHint: "interactive" });
      const master = ctx.createGain();
      const buses: Record<AudioBus, GainNode> = {
        sfx: ctx.createGain(),
        ui: ctx.createGain(),
        music: ctx.createGain(),
        ambient: ctx.createGain(),
      };
      // 总线先汇到 master，再进限幅器：限幅器放最后才能挡住"二十个爆炸叠加"的爆音
      for (const bus of Object.values(buses)) bus.connect(master);
      const limiter = ctx.createDynamicsCompressor();
      limiter.threshold.value = -10;
      limiter.knee.value = 8;
      limiter.ratio.value = 6;
      limiter.attack.value = 0.003;
      limiter.release.value = 0.22;
      master.connect(limiter);
      limiter.connect(ctx.destination);

      this.ctx = ctx;
      this.master = master;
      this.buses = buses;
      this.limiter = limiter;
      this.musicDirector = new MusicDirector(ctx, buses.music);
      this.applyVolumes(false);
      if (this.visibilitySuspended) this.suspendOutput();
    } catch (error) {
      this.supported = false;
      this.loadErrors.push("AudioContext: " + (error instanceof Error ? error.message : String(error)));
      return;
    }

    this.installGestureUnlock();
    this.installVisibilityHandler();

    // 首屏只等"点得响"的少量素材，其余不阻塞任何流程
    void this.preload(PRELOAD_CRITICAL);
  }

  /**
   * 在用户手势里解锁。浏览器自动播放策略要求 resume() 发生在手势调用栈里，
   * 因此全局监听 pointerdown/keydown/touchend，成功一次后自动摘掉。
   */
  async unlock(): Promise<boolean> {
    await this.initialize();
    const ctx = this.ctx;
    if (!ctx || this.visibilitySuspended || this.disposed) return false;
    try {
      if (ctx.state === "suspended") await ctx.resume();
    } catch {
      // 某些浏览器在非手势栈里会拒绝 resume：保持未解锁，等下一次手势
      return false;
    }
    if (ctx !== this.ctx || this.disposed) return false;
    if (this.visibilitySuspended) {
      this.suspendOutput();
      return false;
    }
    if (ctx.state !== "running") return false;

    if (!this.unlocked) {
      this.unlocked = true;
      this.applyVolumes(false);
      // 解锁后空闲加载剩余素材，避免和首帧渲染抢带宽
      window.setTimeout(() => void this.preload(PRELOAD_REST), 350);
      // 解锁前请求过的音乐在这里补播：进场即战斗曲，而不是等到下一次操作
      const pending = this.pendingMusic;
      this.pendingMusic = null;
      // 没有进局请求时默认进大厅曲：Hub 首屏不需要额外调用就能有环境音乐。
      // 如果进局请求先到，pending 是 battle，这里就不会误播大厅。
      void this.playMusic(pending?.scene ?? "hall", pending?.fadeMs ?? 1500);
      // 顺手把大厅曲渲染好：首帧进的是战斗，但玩家迟早要回菜单，
      // 不预热的话返回那一刻会先安静两秒（离线渲染 20 秒音乐的真实成本）。
      window.setTimeout(() => this.musicDirector?.prefetch("hall"), 900);
    }
    this.removeGestureUnlock();
    return true;
  }

  private installGestureUnlock(): void {
    if (this.gestureHandler) return;
    this.gestureHandler = () => {
      void this.unlock();
    };
    for (const type of ["pointerdown", "keydown", "touchend"] as const) {
      window.addEventListener(type, this.gestureHandler, { capture: true, passive: true });
    }
  }

  private removeGestureUnlock(): void {
    if (!this.gestureHandler) return;
    for (const type of ["pointerdown", "keydown", "touchend"] as const) {
      window.removeEventListener(type, this.gestureHandler, { capture: true });
    }
    this.gestureHandler = null;
  }

  private installVisibilityHandler(): void {
    if (this.unwatchPage) return;
    this.unwatchPage = watchAudioPage(visible => {
      this.visibilitySuspended = !visible;
      if (!visible) {
        this.applyVolumes(false);
        this.suspendOutput();
        this.stopAllTransient();
        return;
      }
      this.applyVolumes();
      if (this.unlocked) void this.resumeOutput();
      else if (this.runRequested) {
        // 加载对局期间切到后台，等音频线程完成挂起后再判定是不是仍在同一前台冒险。
        void Promise.resolve(this.suspending).then(() => this.tryRunUnlock());
      }
    });
  }

  private suspendOutput(): void {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== "running") return;
    // 浏览器可能立即冻结后台计时器。先在当前任务中断开音量，再挂起时钟。
    this.suspending = ctx.suspend().catch(() => undefined);
  }

  private async resumeOutput(): Promise<void> {
    const ctx = this.ctx;
    if (!ctx || !this.unlocked) return;
    // 快速切回时，之前的挂起有可能还在音频线程排队。
    await this.suspending;
    if (this.disposed || ctx !== this.ctx || this.visibilitySuspended || ctx.state !== "suspended") return;
    try {
      await ctx.resume();
      if (this.visibilitySuspended) this.suspendOutput();
    } catch {
      // 浏览器要求用户手势才能恢复时，保留下一次键鼠解锁。
      if (!this.disposed) this.installGestureUnlock();
    }
  }

  // ------------------------------------------------------------------ 音量/总线

  getVolumes(): Volumes {
    return { ...this.volumes };
  }

  getMasterVolume(): number {
    return this.volumes.master;
  }

  setMasterVolume(value: number): void {
    this.volumes.master = clamp01(value);
    this.persistVolumes();
    this.applyVolumes();
  }

  setSfxVolume(value: number): void {
    this.volumes.sfx = clamp01(value);
    this.persistVolumes();
    this.applyVolumes();
  }

  setMusicVolume(value: number): void {
    this.volumes.music = clamp01(value);
    this.persistVolumes();
    this.applyVolumes();
  }

  setMuted(muted: boolean): void {
    this.volumes.muted = muted;
    this.persistVolumes();
    this.applyVolumes();
  }

  toggleMuted(): boolean {
    this.setMuted(!this.volumes.muted);
    return this.volumes.muted;
  }

  private persistVolumes(): void {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(this.volumes));
    } catch {
      // 忽略持久化失败
    }
  }

  /** 当前阶段对两条总线的压制系数 */
  private phaseDuck(): { sfx: number; music: number } {
    switch (this.phase) {
      case "paused":
        return { sfx: 0, music: 0.3 };
      case "levelup":
        // 升级三选一时战斗还在后台跑：压低战斗音，把注意力留给奖励反馈
        return { sfx: 0.28, music: 0.55 };
      case "victory":
        return { sfx: 1, music: 0.45 };
      case "gameover":
        return { sfx: 1, music: 0.35 };
      case "menu":
        return { sfx: 0, music: 1 };
      default:
        return { sfx: 1, music: 1 };
    }
  }

  private applyVolumes(smooth = true): void {
    const ctx = this.ctx;
    if (!ctx || !this.buses || !this.master) return;
    const now = ctx.currentTime;
    const duck = this.phaseDuck();
    const hidden = this.visibilitySuspended ? 0 : 1;
    const mute = this.volumes.muted ? 0 : 1;
    const targets: { node: GainNode; value: number }[] = [
      { node: this.master, value: this.volumes.master * mute * hidden },
      { node: this.buses.sfx, value: this.volumes.sfx * duck.sfx },
      { node: this.buses.ui, value: 1 },
      { node: this.buses.music, value: this.volumes.music * duck.music },
      { node: this.buses.ambient, value: 0.8 },
    ];
    for (const target of targets) {
      if (target.node === this.master && target.value === 0) {
        target.node.gain.cancelScheduledValues(0);
        target.node.gain.value = 0;
      } else if (smooth) target.node.gain.setTargetAtTime(target.value, now, 0.06);
      else target.node.gain.value = target.value;
    }
  }

  /** 供暂停/升级/结算统一驱动衰减；音乐场景由调用方另外决定 */
  setPhase(phase: GameAudioPhase): void {
    if (this.phase === phase) return;
    this.phase = phase;
    if (phase === "menu" || phase === "gameover" || phase === "victory") this.runRequested = false;
    this.applyVolumes();
  }

  getPhase(): GameAudioPhase {
    return this.phase;
  }

  pause(): void {
    this.setPhase("paused");
  }

  resume(): void {
    this.setPhase("playing");
  }

  // ------------------------------------------------------------------ 素材加载

  private clipUrl(clip: ClipId): string {
    const base = typeof import.meta !== "undefined" ? import.meta.env.BASE_URL : "/";
    return base + CLIP_PATHS[clip];
  }

  private loadClip(clip: ClipId): Promise<void> {
    const running = this.clipLoads.get(clip);
    if (running) return running;
    const state = this.clipStates.get(clip);
    if (state === "ok" || state === "failed") return Promise.resolve();
    const ctx = this.ctx;
    if (!ctx) return Promise.resolve();
    this.clipStates.set(clip, "pending");
    const task = (async () => {
      try {
        const response = await fetch(this.clipUrl(clip));
        if (!response.ok) throw new Error("HTTP " + response.status);
        const data = await response.arrayBuffer();
        const buffer = await ctx.decodeAudioData(data);
        // 解码期间服务可能已被 dispose：不要再把 buffer/状态回填进已销毁的实例
        if (this.disposed) return;
        this.clipBuffers.set(clip, buffer);
        this.clipStates.set(clip, "ok");
      } catch (error) {
        if (this.disposed) return;
        this.clipStates.set(clip, "failed");
        const message = clip + ": " + (error instanceof Error ? error.message : String(error));
        this.loadErrors.push(message);
        // 素材失败只影响"质感层"，合成层照常发声；不打日志刷屏，自检页能读到 loadErrors
      } finally {
        this.clipLoads.delete(clip);
      }
    })();
    this.clipLoads.set(clip, task);
    return task;
  }

  /** 限制并发地预加载：4 路并行，避免首屏一次抢满连接 */
  async preload(clips: readonly ClipId[]): Promise<void> {
    await this.initialize();
    if (!this.ctx) return;
    const queue = [...new Set(clips)];
    const workers = Array.from({ length: Math.min(4, queue.length) }, async () => {
      while (queue.length > 0) {
        const clip = queue.shift();
        if (clip) await this.loadClip(clip);
      }
    });
    await Promise.all(workers);
  }

  private resolveClip = (clip: ClipId): AudioBuffer | null => this.clipBuffers.get(clip) ?? null;

  // ------------------------------------------------------------------ 播放

  /** 世界监听者位置（玩家）；只有标记了 distance 的音效才用它做衰减 */
  setListener(x: number, z: number): void {
    this.listener.x = x;
    this.listener.z = z;
  }

  private distanceFor(spec: SoundSpec, position: { x: number; z: number } | undefined): number {
    if (!spec.distance || !position) return 1;
    const dx = position.x - this.listener.x;
    const dz = position.z - this.listener.z;
    // 纯函数放在 spatial.ts 里，便于单测覆盖"远距离截断到 floor"这类边界
    return distanceGain(Math.sqrt(dx * dx + dz * dz), spec.distance);
  }

  private recordDrop(reason: string): void {
    this.dropReasons.set(reason, (this.dropReasons.get(reason) ?? 0) + 1);
  }

  /**
   * 播放一个音效。
   * @param position 世界坐标（可选）；只有 spec 声明了 distance 才生效
   * @returns 是否真的发声（自检与"一次事件只响一次"验证都读这个返回值）
   */
  playSfx(id: SoundId, options: { position?: { x: number; z: number }; gainScale?: number; rateScale?: number } = {}): boolean {
    const spec = SOUNDS[id];
    if (!spec) return false;
    const ctx = this.ctx;
    if (!this.supported || !ctx || !this.buses || this.disposed) {
      this.recordDrop("unsupported");
      return false;
    }
    if (!this.unlocked || ctx.state !== "running") {
      // 解锁前不排队：排队的音效会在解锁瞬间一起炸出来
      this.recordDrop("locked");
      return false;
    }
    if (this.volumes.muted || this.visibilitySuspended || !this.volumes.master ||
        (spec.bus === "sfx" && !this.volumes.sfx)) {
      this.recordDrop("muted");
      return false;
    }
    const priority = spec.priority ?? 0;
    // 只有"sfx 被压到 0"的阶段才丢：暂停/菜单阶段听不见任何 sfx，
    // 丢弃并返回 false，避免"返回 true 却静音"并占用并发位（ISSUE-20261101-025）。
    // 升级(0.28)/胜利(1)/失败(1) 仍允许结算音播放——否则玩家死亡音会被吞掉。
    // UI 声音走 ui 总线，任何阶段都不受影响。
    if (spec.bus === "sfx" && (this.phase === "paused" || this.phase === "menu")) {
      this.recordDrop("phase");
      return false;
    }

    const now = ctx.currentTime;
    const last = this.lastPlayedAt.get(id);
    const minInterval = (spec.minIntervalMs ?? 0) / 1000;
    // 高优先级只允许"满时抢位"，不允许绕过自身的最小间隔与单 id 上限，
    // 否则连续触发的 ui.victory / boss.defeat 会叠成一串（见 ISSUE-20261101-023）
    if (last !== undefined && now - last < minInterval) {
      this.recordDrop("interval");
      return false;
    }

    if ((this.activeById.get(id) ?? 0) >= (spec.maxVoices ?? 4)) {
      this.recordDrop("id-limit");
      return false;
    }
    // 并发满时不粗暴丢弃：让低优先级的旧声音给高优先级的新声音让位。
    // 这样 Boss 预警/升级提示一定能出声，而十几只小怪的命中音会互相削峰。
    if ((this.activeByGroup.get(spec.group) ?? 0) >= GROUP_CAPS[spec.group]) {
      if (!this.evictLowest(priority, spec.group)) {
        this.recordDrop("group-limit");
        return false;
      }
    }
    if (this.active.length >= MAX_TOTAL_VOICES) {
      if (!this.evictLowest(priority)) {
        this.recordDrop("total-limit");
        return false;
      }
    }

    const distance = this.distanceFor(spec, options.position);
    const jitter = spec.pitchJitter
      ? spec.pitchJitter[0] + Math.random() * (spec.pitchJitter[1] - spec.pitchJitter[0])
      : 1;
    const rate = options.rateScale ?? 1;
    const target = this.buses[spec.bus];
    let voice: SpawnedVoice;
    try {
      voice = spawnLayers(ctx, target, spec.layers, {
        resolveClip: this.resolveClip,
        gainScale: spec.gain * distance * (options.gainScale ?? 1),
        rateScale: jitter * (Number.isFinite(rate) ? Math.max(.8, Math.min(1.3, rate)) : 1),
      });
    } catch (error) {
      this.recordDrop("spawn-error");
      this.loadErrors.push(id + ": " + (error instanceof Error ? error.message : String(error)));
      return false;
    }
    if (voice.duration <= 0 && voice.sources.length === 0) {
      this.recordDrop("empty");
      return false;
    }

    const entry: ActiveVoice = { id, group: spec.group, priority, voice, timer: 0 };
    // 声音结束（或超时）后释放图，避免长局里节点越积越多
    entry.timer = window.setTimeout(() => {
      releaseVoice(voice);
      this.removeActive(entry);
    }, Math.max(60, Math.ceil(voice.duration * 1000) + 80));
    this.active.push(entry);
    this.activeById.set(id, (this.activeById.get(id) ?? 0) + 1);
    this.activeByGroup.set(spec.group, (this.activeByGroup.get(spec.group) ?? 0) + 1);
    this.lastPlayedAt.set(id, now);
    this.playCounts.set(id, (this.playCounts.get(id) ?? 0) + 1);
    if (id === "player.hurt" || id === "critical.hurt") this.musicDirector?.duckForHit();
    this.lastPlayed = [...this.lastPlayed.filter((entryId) => entryId !== id), id].slice(-LAST_PLAYED_LIMIT);
    return true;
  }

  /**
   * 找一条优先级严格更低的正在播放的声音并掐掉。
   * @param group 限定只在该组内让位（组上限用），省略则在全部声音里找
   */
  private evictLowest(priority: number, group?: VoiceGroup): boolean {
    const ctx = this.ctx;
    if (!ctx) return false;
    let victim: ActiveVoice | null = null;
    for (const entry of this.active) {
      if (group !== undefined && entry.group !== group) continue;
      if (entry.priority >= priority) continue;
      if (!victim || entry.priority < victim.priority) victim = entry;
    }
    if (!victim) return false;
    killVoice(victim.voice, ctx);
    this.removeActive(victim);
    return true;
  }

  private removeActive(entry: ActiveVoice): void {
    const index = this.active.indexOf(entry);
    if (index < 0) return;
    this.active.splice(index, 1);
    window.clearTimeout(entry.timer);
    this.activeById.set(entry.id, Math.max(0, (this.activeById.get(entry.id) ?? 1) - 1));
    this.activeByGroup.set(entry.group, Math.max(0, (this.activeByGroup.get(entry.group) ?? 1) - 1));
  }

  /** 清掉所有正在响的一次性音效（重开一局/返回菜单），30ms 淡出防爆音 */
  stopAllTransient(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    for (const entry of [...this.active]) {
      killVoice(entry.voice, ctx);
      this.removeActive(entry);
    }
    this.lastPlayedAt.clear();
    this.lastPlayed = [];
  }

  /** 重开一局：停掉上一局的余音与节流记录，音乐继续沿用战斗场景 */
  restartRun(): void {
    this.stopAllTransient();
    this.phase = "playing";
    this.applyVolumes();
    void this.playMusic("battle", 600);
  }

  /** 进局：战斗阶段 + 战斗音乐 */
  enterRun(): void {
    this.stopAllTransient();
    this.runRequested = true;
    this.setPhase("playing");
    void this.playMusic("battle", 900);
    this.tryRunUnlock();
  }

  private tryRunUnlock(): void {
    // 「继续冒险」会先加载战斗模块。这里只接续玩家在当前页面的真实操作。
    if (this.runRequested && this.phase === "playing" && !this.unlocked && !this.disposed &&
        !this.visibilitySuspended && typeof navigator !== "undefined" && navigator.userActivation?.hasBeenActive &&
        typeof document !== "undefined" && !document.hidden) void this.unlock();
  }

  /** 返回大厅：停战斗音、切大厅音乐（任务书 §9 的"不能留着上一局爆炸"） */
  returnToMenu(): void {
    this.stopAllTransient();
    this.setPhase("menu");
    void this.playMusic("hall", 900);
  }

  // ------------------------------------------------------------------ 音乐

  async playMusic(scene: MusicScene, fadeMs = 1200): Promise<void> {
    await this.initialize();
    if (!this.musicDirector) return;
    // 还没解锁时只记下"该放哪首"，避免在 suspended 上下文里提前渲染/排期
    if (!this.unlocked) {
      this.pendingMusic = { scene, fadeMs };
      return;
    }
    if (scene === "none") {
      this.musicDirector.stop(fadeMs);
      return;
    }
    await this.musicDirector.play(scene, fadeMs);
  }

  stopMusic(fadeMs = 800): void {
    this.musicDirector?.stop(fadeMs);
  }

  getMusicScene(): MusicScene {
    return this.musicDirector?.scene ?? "none";
  }

  // ------------------------------------------------------------------ 自检/调试

  /** 用与线上完全相同的合成/采样路径，离线渲染出一条音效（不经过扬声器） */
  async renderSoundBuffer(id: SoundId, sampleRate = 44100): Promise<AudioBuffer | null> {
    const spec = SOUNDS[id];
    if (!spec || typeof OfflineAudioContext === "undefined") return null;
    let duration = 0.2;
    for (const layer of spec.layers) {
      const tail =
        (layer.delay ?? 0) +
        (layer.kind === "sample" ? (this.clipBuffers.get(layer.clip)?.duration ?? 0) : layer.duration);
      duration = Math.max(duration, tail);
    }
    const ctx = new OfflineAudioContext(1, Math.ceil((duration + 0.15) * sampleRate), sampleRate);
    try {
      spawnLayers(ctx, ctx.destination, spec.layers, {
        resolveClip: this.resolveClip,
        gainScale: spec.gain,
      });
      return await ctx.startRendering();
    } catch (error) {
      this.loadErrors.push("offline " + id + ": " + (error instanceof Error ? error.message : String(error)));
      return null;
    }
  }

  /** 离线渲染单个音效并测量指纹：用于验收"元素可辨识度" */
  async renderSoundOffline(id: SoundId): Promise<AudioFingerprint | null> {
    const buffer = await this.renderSoundBuffer(id);
    return buffer ? analyzeSamples(buffer.getChannelData(0), buffer.sampleRate) : null;
  }

  /**
   * 启用实时电平表（自检页专用）。
   * 分析节点从 master 分出一路，不影响 destination，
   * 用来证明"播放调用真的产生了波形"，而不是只有计数器在动。
   */
  enableMeter(): boolean {
    const ctx = this.ctx;
    if (!ctx || !this.master || this.analyser) return this.analyser !== null;
    try {
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 2048;
      this.master.connect(analyser);
      this.analyser = analyser;
      this.meterBuffer = new Float32Array(analyser.fftSize);
      return true;
    } catch {
      return false;
    }
  }

  readMeter(): { peak: number; rms: number } {
    const analyser = this.analyser;
    const buffer = this.meterBuffer;
    if (!analyser || !buffer) return { peak: 0, rms: 0 };
    analyser.getFloatTimeDomainData(buffer);
    let peak = 0;
    let sum = 0;
    for (let i = 0; i < buffer.length; i += 1) {
      const value = Math.abs(buffer[i]);
      if (value > peak) peak = value;
      sum += buffer[i] * buffer[i];
    }
    return { peak, rms: Math.sqrt(sum / buffer.length) };
  }

  getDebugState(): AudioDebugState {
    return {
      supported: this.supported,
      contextState: this.ctx?.state ?? "none",
      unlocked: this.unlocked,
      masterVolume: this.volumes.master,
      sfxVolume: this.volumes.sfx,
      musicVolume: this.volumes.music,
      muted: this.volumes.muted,
      phase: this.phase,
      musicScene: this.getMusicScene(),
      musicPlaying: this.musicDirector?.isPlaying ?? false,
      activeVoices: this.active.length,
      playedCount: [...this.playCounts.values()].reduce((sum, value) => sum + value, 0),
      droppedCount: [...this.dropReasons.values()].reduce((sum, value) => sum + value, 0),
      clipsLoaded: this.clipStates.size - [...this.clipStates.values()].filter((state) => state !== "ok").length,
      clipsFailed: [...this.clipStates.values()].filter((state) => state === "failed").length,
      loadErrors: [...this.loadErrors],
      playCounts: Object.fromEntries(this.playCounts),
      lastPlayed: [...this.lastPlayed],
      suspendedForVisibility: this.visibilitySuspended,
      busGains: {
        sfx: this.buses?.sfx.gain.value ?? 0,
        ui: this.buses?.ui.gain.value ?? 0,
        music: this.buses?.music.gain.value ?? 0,
        ambient: this.buses?.ambient.gain.value ?? 0,
      },
      musicError: this.musicDirector?.error ?? null,
      musicRendered: this.musicDirector?.renderedCount ?? 0,
    };
  }

  /** 供自检页展示：每个音效实际触发了多少次、被哪条规则拦掉多少次 */
  getDropReasons(): Record<string, number> {
    return Object.fromEntries(this.dropReasons);
  }

  getClipDiagnostics(): { clip: ClipId; state: ClipState; duration: number }[] {
    return (Object.keys(CLIP_PATHS) as ClipId[]).map((clip) => ({
      clip,
      state: this.clipStates.get(clip) ?? "pending",
      duration: this.clipBuffers.get(clip)?.duration ?? 0,
    }));
  }

  getUnlocked(): boolean {
    return this.unlocked;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.removeGestureUnlock();
    this.unwatchPage?.();
    this.unwatchPage = null;
    this.suspending = undefined;
    this.stopAllTransient();
    this.musicDirector?.dispose();
    this.musicDirector = null;
    for (const bus of this.buses ? Object.values(this.buses) : []) bus.disconnect();
    this.buses = null;
    this.master?.disconnect();
    this.master = null;
    this.limiter?.disconnect();
    this.limiter = null;
    this.clipBuffers.clear();
    this.clipStates.clear();
    this.clipLoads.clear();
    this.analyser?.disconnect();
    this.analyser = null;
    const ctx = this.ctx;
    this.ctx = null;
    if (ctx && ctx.state !== "closed") void ctx.close().catch(() => undefined);
  }
}

/** 全应用唯一的音频服务实例 */
export const gameAudio = new GameAudioService();
const unfollow = followMasterVolume(value => {
  if (gameAudio.getMasterVolume() !== value) gameAudio.setMasterVolume(value);
});

const unfollowMix = followBattleMix(({sfxVolume, musicVolume}) => {
  const current = gameAudio.getVolumes();
  if (current.sfx !== sfxVolume) gameAudio.setSfxVolume(sfxVolume);
  if (current.music !== musicVolume) gameAudio.setMusicVolume(musicVolume);
});

// 开发期热更新：模块被替换前先关掉旧上下文。
// 否则每改一次音频代码就多一个活着的 AudioContext，几分钟后浏览器会直接把页面搞崩。
if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    unfollow();
    unfollowMix();
    gameAudio.dispose();
  });
}
