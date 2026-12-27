/**
 * 音频层共享类型。
 *
 * 设计约束（来自 Game Audio 0.1 任务书）：
 * - 音效必须"可辨识到元素"：火/冰/雷/奥术各有一套配方，不能共用一个爆炸音；
 * - 同一事件只播一次，播放层不反向决定战斗结果；
 * - 所有音量都经过分组总线，暂停/升级/结算能按组衰减，而不是全局静音。
 *
 * 本文件故意不引用任何 DOM/WebAudio 类型，方便在 Node 里对映射逻辑做纯函数测试。
 */

/** 音效总线分组：决定它受哪一路音量控制、暂停时怎么衰减 */
export type AudioBus = "sfx" | "ui" | "music" | "ambient";

/**
 * 并发分组：高频音效按"语义类别"共享发声名额。
 * 例如二十个火球同时命中时，"hit" 组只允许 N 个同时响，
 * 多出来的会被丢弃而不是叠成爆音。
 */
export type VoiceGroup = "hit" | "combat" | "cast" | "loot" | "ui" | "voice";

/** 音频只依赖触地与远征信号的类型，运行时不加载场景。起跳沿用冲刺声。 */
export type TactileSoundId =
  | import("./wardSound").WardSoundId
  | `trail.${import("../game/expedition/feedback").TrailSignal}`
  | `foot.${Exclude<import("../game/expedition/feedback").TrailContact, "launch">}`
  | "critical.strike" | "critical.hurt" | "critical.warning"
  | "combat.near-miss" | "combat.momentum";

/** 声音 id。新增声音必须同时登记到 library.ts，否则类型检查会失败 */
export type SoundId =
  | TactileSoundId
  | `surface.${import("@spellweft/combat-core").SurfaceProduct}`
  // ---- UI（供 Agent 10 的大厅/菜单直接调用）----
  | "ui.hover"
  | "ui.click"
  | "ui.confirm"
  | "ui.cancel"
  | "ui.back"
  | "ui.page-open"
  | "ui.page-close"
  | "ui.unlock"
  | "ui.error"
  | "ui.select"
  | "ui.pickup"
  | "ui.levelup"
  | "ui.upgrade"
  | "ui.victory"
  | "ui.defeat"
  // ---- 法术：施放 ----
  | "spell.fire.cast"
  | "spell.ice.cast"
  | "spell.lightning.cast"
  | "spell.arcane.cast"
  | "spell.poison.cast"
  // ---- 法术：命中 ----
  | "spell.fire.impact"
  | "spell.ice.impact"
  | "spell.lightning.impact"
  | "spell.arcane.impact"
  | "spell.poison.impact"
  // ---- 法术：爆炸（每个元素独立配方）----
  | "spell.fire.explode"
  | "spell.ice.explode"
  | "spell.lightning.explode"
  | "spell.arcane.explode"
  | "spell.poison.explode"
  // ---- 战斗反馈 ----
  | "combat.terrain-hit"
  | "combat.terrain-break"
  | "combat.trigger"
  | "combat.explosion"
  | "enemy.hit"
  | "enemy.death"
  | "enemy.break"
  | "enemy.telegraph"
  | "enemy.shot"
  | "player.hurt"
  | "player.dash"
  | "player.death"
  // ---- Boss（本轮战斗核还没有 Boss，接口先就绪，见 combatAudio.ts）----
  | "boss.telegraph"
  | "boss.skill"
  | "boss.defeat"
  // ---- Roguelite 成长反馈 ----
  | "loot.xp"
  | "loot.spell"
  | "loot.relic"
  | "loot.material"
  | "loot.wand-equip"
  | "loot.slot-change";

/** 背景音乐不走 playSfx：它有自己的循环/淡入淡出/场景切换流程 */
export type MusicTrackId = "music.hall" | "music.battle";

/** 资源文件的逻辑名，对应 public/assets/audio 下的真实文件 */
export type ClipId =
  | "ui.hover"
  | "ui.click"
  | "ui.confirm"
  | "ui.back"
  | "ui.page-open"
  | "ui.page-close"
  | "ui.error"
  | "ui.unlock"
  | "ui.select"
  | "ui.pickup"
  | "impact.hit-soft"
  | "impact.hit-heavy"
  | "impact.hit-metal"
  | "impact.hit-plate"
  | "impact.glass-light"
  | "impact.glass-medium"
  | "impact.punch"
  | "impact.wood"
  | "impact.mining"
  | "folks.metal-click"
  | "folks.coins"
  | "folks.slice"
  | "folks.cloth"
  | "folks.drop-leather"
  | "folks.pot";

/** 滤波器参数（频率可做线性扫频） */
export interface FilterSpec {
  type: BiquadFilterType;
  freq: number;
  /** 扫频终点；省略表示固定频率 */
  to?: number;
  q?: number;
}

/** 振荡器层：负责"音高/谐波"，是元素辨识度的主要来源 */
export interface ToneLayer {
  kind: "tone";
  wave: OscillatorType;
  /** 起始频率（Hz） */
  from: number;
  /** 结束频率（Hz），指数滑音 */
  to: number;
  /** 时长（秒） */
  duration: number;
  /** 峰值增益（0..1，最终还要乘音效自身 trim） */
  gain: number;
  /** 相对触发时刻的延迟（秒） */
  delay?: number;
  /** 起音时间（秒），默认 0.006 */
  attack?: number;
  /** 指数扫频时可以指定中点，做出"两段式"滑音（例如雷击的啪+嗡） */
  mid?: { at: number; freq: number };
  /** 频率抖动深度（Hz），用来做"闪电噼啪"之类的不稳定音 */
  warble?: { rate: number; depth: number };
  filter?: FilterSpec;
  pan?: number;
}

/** 噪声层：负责"冲击/气流/碎裂"，是音效质感的主要来源 */
export interface NoiseLayer {
  kind: "noise";
  duration: number;
  gain: number;
  delay?: number;
  attack?: number;
  /** 噪声必须过滤，否则就是白噪爆音 */
  filter: FilterSpec;
  pan?: number;
  /** 播放速率（>1 更亮更短） */
  rate?: number;
  /** 起音是否从噪声缓冲的随机位置开始（默认 true，避免每次听感一样） */
  randomOffset?: boolean;
}

/** 采样层：CC0 素材（Kenney），负责 UI/打击的真实质感 */
export interface SampleLayer {
  kind: "sample";
  clip: ClipId;
  gain?: number;
  /** 播放速率，可做音高变化 */
  rate?: number;
  delay?: number;
  /** 只播前 N 秒（素材尾部常有静音，截掉可省 voices 时长） */
  maxDuration?: number;
  pan?: number;
}

export type SoundLayer = ToneLayer | NoiseLayer | SampleLayer;

/** 距离衰减：ref 以内不衰减，之后按 1/(1+k·(d-ref)/ref) 衰减 */
export interface DistanceSpec {
  ref: number;
  rolloff: number;
  /** 最小增益，避免远处声音完全消失导致"看不见的敌人没有存在感" */
  floor: number;
}

/** 一条声音的完整定义 */
export interface SoundSpec {
  id: SoundId;
  bus: AudioBus;
  group: VoiceGroup;
  layers: SoundLayer[];
  /** 该声音的整体音量（与 bus 音量相乘） */
  gain: number;
  /** 同 id 两次触发的最小间隔（毫秒）；低于它的触发直接丢弃 */
  minIntervalMs?: number;
  /** 同 id 同时发声上限 */
  maxVoices?: number;
  /** 优先级 0..10：>=9 的声音可以突破分组并发上限（升级/胜利不能被杂音吃掉） */
  priority?: number;
  /** 距离衰减；省略表示不随距离变化 */
  distance?: DistanceSpec;
  /** 播放速率随机范围（例如经验球每次音高微变） */
  pitchJitter?: [number, number];
  /**
   * 采样缺失时的降级音量：素材加载失败时仍然有合成层可听。
   * 纯合成声音不需要设置。
   */
  fallbackGain?: number;
}

/** 角色当前所处的声音场景 */
export type MusicScene = "hall" | "battle" | "none";

/** 游戏阶段：决定总线衰减策略（见 GameAudioService.setPhase） */
export type GameAudioPhase = "playing" | "paused" | "levelup" | "victory" | "gameover" | "menu";

/** 总线状态快照（调试/自检用，不参与游戏逻辑） */
export interface AudioDebugState {
  supported: boolean;
  contextState: AudioContextState | "none";
  unlocked: boolean;
  masterVolume: number;
  sfxVolume: number;
  musicVolume: number;
  muted: boolean;
  phase: GameAudioPhase;
  musicScene: MusicScene;
  musicPlaying: boolean;
  activeVoices: number;
  playedCount: number;
  droppedCount: number;
  clipsLoaded: number;
  clipsFailed: number;
  loadErrors: string[];
  /** id → 触发次数，验收时用来确认"一次事件只响一次" */
  playCounts: Record<string, number>;
  lastPlayed: string[];
  suspendedForVisibility: boolean;
  /** 各总线当前增益：验收"暂停/升级/菜单"是否真的只压对应总线，而不是整体静音 */
  busGains: Record<AudioBus, number>;
  /** 音乐离线渲染失败原因（失败时静默降级，但验收要能看到原因） */
  musicError: string | null;
  /** 已渲染并缓存的音乐循环数（0..2） */
  musicRendered: number;
}
