/**
 * 角色动画状态机（纯逻辑，无 Babylon 依赖）。
 *
 * 为什么要单独一层：
 * - 表现层最怕"状态判断散落在渲染代码里"。这里把"现在该播什么"收敛成一个
 *   可单测的纯逻辑：基础态（idle/move）由调用方每帧给，打断态（施法/受击/
 *   冲刺/死亡/胜利）由游戏事件触发，优先级和持续时间都在这里定义。
 * - 敌人动画必须由**真实战斗事件**驱动（受击、蓄力、死亡），不能靠定时循环
 *   假打，所以这个类只接受事件式 trigger，不做"隔几秒自己播一次攻击"。
 *
 * 与渲染的边界：本模块只输出「状态 + 帧号」，不碰贴图、精灵和坐标。
 */

/** 角色可表现的动作状态 */
export type CharacterAnimState =
  | "idle"
  | "move"
  | "cast"
  | "castQ"
  | "attack"
  | "hurt"
  | "dash"
  | "death"
  | "victory";

/**
 * 状态优先级：数字大的打断数字小的。
 * - death 最高且终结：播完就停在最后一帧，直到实体被移除；
 * - victory 只比 death 低：结算时玩家应该停在庆祝动作上；
 * - hurt 高于 dash/cast：受击反馈必须可读，不能被施法动作盖掉；
 * - attack/cast 高于 move：出招时不应该继续播走路。
 */
export const ANIM_PRIORITY: Record<CharacterAnimState, number> = {
  idle: 0,
  move: 10,
  attack: 40,
  cast: 45,
  // Q 大招比普通施法高一点点：同一帧里两者都被触发时，让 Q 的动作赢
  castQ: 46,
  dash: 60,
  hurt: 70,
  victory: 80,
  death: 100,
};

/** 死亡/胜利是终结态：不自动回到 idle/move，只能靠 reset 或显式清除 */
const TERMINAL: ReadonlySet<CharacterAnimState> = new Set<CharacterAnimState>(["death", "victory"]);

/** 图集里一个动作的播放参数（来自 manifest，不含像素坐标） */
export interface AnimClip {
  /** 每帧持续时间（毫秒） */
  frameMs: number;
  /** 是否循环播放 */
  loop: boolean;
  /** 这个动作一共有几帧 */
  frames: number;
}

interface Override {
  state: CharacterAnimState;
  /** 剩余保持时间（毫秒）；Infinity 表示一直保持（终结态） */
  remaining: number;
}

export class CharacterAnimator {
  private readonly clips: Partial<Record<CharacterAnimState, AnimClip>>;
  private state: CharacterAnimState = "idle";
  private elapsed = 0;
  private override: Override | null = null;
  /** 死亡/胜利锁定：锁定期间任何 trigger 都被忽略 */
  private locked = false;

  constructor(clips: Partial<Record<CharacterAnimState, AnimClip>>) {
    this.clips = clips;
  }

  /** 当前正在播放的状态 */
  get current(): CharacterAnimState {
    return this.state;
  }

  /** 当前帧号（已经按循环/夹取处理） */
  get frame(): number {
    const clip = this.clips[this.state];
    if (!clip || clip.frames <= 0) return 0;
    const raw = Math.floor(this.elapsed / Math.max(1, clip.frameMs));
    return clip.loop ? raw % clip.frames : Math.min(raw, clip.frames - 1);
  }

  /** 当前动作是否播完（只有非循环动作有意义） */
  get finished(): boolean {
    const clip = this.clips[this.state];
    if (!clip || clip.loop) return false;
    return this.elapsed >= clip.frames * clip.frameMs;
  }

  /**
   * 请求播放一个打断态。
   * @param state 目标状态
   * @param holdMs 保持时长；省略时按动作总时长（帧数 × 每帧毫秒）
   * @returns 是否真的切换了（被高优先级挡住时返回 false）
   */
  trigger(state: CharacterAnimState, holdMs?: number): boolean {
    // 终局由状态和事件两条路径同步，重复通知不能重启同一段动画。
    if (this.locked) return false;
    const currentPriority = this.override
      ? ANIM_PRIORITY[this.override.state]
      : ANIM_PRIORITY[this.state];
    const incoming = ANIM_PRIORITY[state];
    // 同优先级允许重触发（例如连续两次施法要重新起手），低优先级直接拒绝
    if (incoming < currentPriority && !(this.override === null && incoming >= ANIM_PRIORITY[this.state])) {
      return false;
    }
    const clip = this.clips[state];
    const fallback = clip ? clip.frames * clip.frameMs : 300;
    this.state = state;
    this.elapsed = 0;
    this.override = {
      state,
      remaining: TERMINAL.has(state) ? Number.POSITIVE_INFINITY : (holdMs ?? fallback),
    };
    if (TERMINAL.has(state)) this.locked = true;
    return true;
  }

  /**
   * 每帧推进。
   * @param dtMs 帧间隔（毫秒）
   * @param base 没有打断态时的基础循环：站着 idle、移动 move
   */
  update(dtMs: number, base: "idle" | "move"): void {
    this.elapsed += dtMs;
    if (this.override) {
      if (this.override.remaining !== Number.POSITIVE_INFINITY) {
        this.override.remaining -= dtMs;
        if (this.override.remaining <= 0) this.override = null;
      }
    }
    // 没有打断态（或打断态到期）时才回落到基础循环
    if (!this.override && !this.locked) {
      if (this.state !== base) {
        this.state = base;
        this.elapsed = 0;
      }
    }
  }

  /** 清掉终结态锁定（重开一局、或尸体被回收） */
  unlock(): void {
    this.locked = false;
    this.override = null;
    this.state = "idle";
    this.elapsed = 0;
  }

  /** 走到新的一局 / 新实体：回到干净状态 */
  reset(): void {
    this.unlock();
  }
}
