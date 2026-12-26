import type { SaveReason, SimulationGate as SimulationGateContract } from "@spellweft/save-core";

/**
 * 冻结原因：存档的三种来源 + 本应用内部的「恢复」。
 *
 * 恢复为什么也要冻结：读库 + 重建世界要几百毫秒，这段时间模拟若继续跑，
 * 玩家点完「继续冒险」看到的就已经不是存档里的那一刻了（对照会永远差几 Tick）。
 */
export type FreezeReason = SaveReason | "restore" | "inspection" | "settlement";

/**
 * 模拟门控：存档期间的唯一「冻结开关」。
 *
 * 为什么需要独立一层而不是直接用 run.phase：
 * - run.phase 是**游戏语义**（暂停菜单/升级选择），玩家随时会切回来；
 * - 存档是**基础设施语义**：采集 + 写盘期间世界绝对不能推进，结束必须自动解冻，
 *   异常路径（provider 抛错、IndexedDB 拒绝）也必须解冻，否则游戏会永久卡死。
 * 所以这里用「可嵌套的暂停深度 + 幂等的恢复函数」，由 SaveManager 的 finally 保证释放。
 */
export class SimulationGate implements SimulationGateContract {
  #depth = 0;
  #reasons: FreezeReason[] = [];
  readonly #tickSource: () => number;

  constructor(tickSource: () => number) {
    this.#tickSource = tickSource;
  }

  /** 当前 Tick：直接读战斗状态的整数 Tick，不从时间或帧数推导 */
  getTick(): number {
    return this.#tickSource();
  }

  get paused(): boolean {
    return this.#depth > 0;
  }

  /** 开发查看器只停渲染推进，不能和落盘期间的写保护等同。 */
  get capturesState(): boolean {
    return this.#reasons.some(reason => reason !== "inspection");
  }

  /** 当前处于哪些原因的暂停里（诊断用：区分「玩家暂停」与「存档冻结」） */
  get reasons(): readonly FreezeReason[] {
    return this.#reasons;
  }

  /**
   * 暂停模拟；返回幂等的恢复函数。
   * 幂等很关键：SaveManager 内部可能在同一调用链上重复 pause（例如保存期间又触发一次保存请求），
   * 恢复函数被重复调用时不能把深度减成负数。
   */
  pause(reason: FreezeReason): () => void {
    this.#depth += 1;
    this.#reasons.push(reason);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.#depth = Math.max(0, this.#depth - 1);
      const index = this.#reasons.lastIndexOf(reason);
      if (index >= 0) this.#reasons.splice(index, 1);
    };
  }
}
