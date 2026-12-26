/**
 * 自动存档的门禁、串行链与生命周期控制器。
 *
 * 为什么单独成文件：这三件事（"什么状态下允许落盘"、"多次保存必须排队"、
 * "定时器/监听谁来释放"）是 ISSUE-061/062 的根因，而 GameApp 依赖 Babylon 引擎，
 * 很难在单测里实例化。抽成纯逻辑后可以用普通 vitest 覆盖，而不是只靠真机点页面。
 *
 * 命名注意：本文件与同目录既有的 `gate.ts`（存档内容校验门禁）无关，勿混用。
 */

/** 判断当前是否允许自动存档，入参由 GameApp 每帧从真实状态填。 */
export interface AutosaveGateState {
  /** 实例已 dispose：残留定时器不允许再写盘 */
  disposed: boolean;
  /** 已有一笔自动存档在飞 */
  inFlight: boolean;
  /** 手动保存/退出/菜单正在占用存档槽 */
  menuBusy: boolean;
  /** 战斗相位（combat-core 的 RunPhase） */
  phase: string;
}

export function shouldAutosave(state: AutosaveGateState): boolean {
  if (state.disposed) return false;
  if (state.inFlight) return false;
  if (state.menuBusy) return false;
  // 升级弹窗期间也要落盘：玩家可能在选卡界面停留很久，或者直接关页面
  return state.phase === "playing" || state.phase === "levelup";
}

/** 串行链：自动存档与「保存并退出」共用同一个存档槽，必须排队而不是并发。 */
export interface SerialSaveChain {
  run<T>(task: () => Promise<T>): Promise<T>;
}

export function createSerialSaveChain(): SerialSaveChain {
  let tail: Promise<unknown> = Promise.resolve();
  return {
    run<T>(task: () => Promise<T>): Promise<T> {
      const next = tail.then(task);
      // 前一笔失败不能把后续保存一起拖死，所以链尾永远吞掉异常
      tail = next.then(
        () => undefined,
        () => undefined,
      );
      return next;
    },
  };
}

/** 注册页面隐藏监听，返回撤销函数。抽成参数是为了单测能注入假目标。 */
export type VisibilitySubscription = (onHidden: () => void) => () => void;

export interface AutosaveControllerOptions {
  intervalMs: number;
  /** 到点或被切到后台时要执行的落盘动作（内部还会再走门禁） */
  flush: () => void;
  /** 省略表示不监听页面可见性（Node/SSR 环境） */
  subscribeVisibility?: VisibilitySubscription;
}

export interface AutosaveController {
  start(): void;
  /** 幂等：重复调用安全，dispose 里必须调用 */
  stop(): void;
  isRunning(): boolean;
}

/**
 * 定时器 + 可见性监听的所有者。
 * 创建者只需 start/stop，不需要自己记住句柄——这正是上一版泄漏的原因。
 */
export function createAutosaveController(options: AutosaveControllerOptions): AutosaveController {
  let timer: ReturnType<typeof setInterval> | null = null;
  let unsubscribe: (() => void) | null = null;
  let active = false;
  // 包一层 active 判定：即使某个外部引用还攥着回调（例如浏览器已排队的任务），
  // stop() 之后也不能再落盘——这正是 ISSUE-061 的泄漏形态。
  const guarded = () => {
    if (!active) return;
    options.flush();
  };
  return {
    start(): void {
      if (timer !== null || typeof setInterval === "undefined") return;
      active = true;
      timer = setInterval(guarded, options.intervalMs);
      if (options.subscribeVisibility) unsubscribe = options.subscribeVisibility(guarded);
    },
    stop(): void {
      active = false;
      if (timer !== null) {
        clearInterval(timer);
        timer = null;
      }
      if (unsubscribe) {
        unsubscribe();
        unsubscribe = null;
      }
    },
    isRunning(): boolean {
      return timer !== null;
    },
  };
}

/**
 * dispose 时把上一局残留的自动存档提示清掉（大厅读的是同一个 hud 单例）。
 * 只清"自动存档"自己的文案：手动保存/退出时的"正在保存…"必须保留。
 */
export function clearAutosaveStatus(status: string): string {
  if (status.indexOf("已自动保存") === 0) return "";
  if (status.indexOf("自动保存失败") === 0) return "";
  return status;
}

/** saveNow 报告的结构子集：只关心"是否成功 + 失败原因"，不耦合整个 SaveReport。 */
export interface AutosaveReportLike {
  ok: boolean;
  tick?: number;
  message?: string;
  code?: string;
}

/**
 * 自动存档结果 → HUD 文案。
 *
 * 为什么单独抽成纯函数：ISSUE-107 的核心风险是"写盘失败却显示已自动保存"。
 * 这段三元判断原本内联在 GameApp（依赖 Babylon，单测起不来），于是契约只能靠
 * 真机点页面验证。真机已证明当前行为正确（失败即红字），但没有回归测试守住它。
 * 抽出来后可以在 Node 里直接断言：ok=false 时任何情况下都不得出现「已自动保存」。
 */
export function describeAutosaveStatus(report: AutosaveReportLike): string {
  if (report.ok) return "已自动保存 · Tick " + String(report.tick);
  // message 优先（人话），缺失时退到 code（机器码）；两者都缺也不能显示成功。
  const detail = report.message ?? report.code ?? "未知原因";
  return "自动保存失败：" + detail;
}

