import type { RestoreFailureKind, SaveHealth } from "../../game/save/saveHealth";

interface Probe {
  state: SaveHealth;
  runId: string | null;
  occupiedRunIds?: string[];
}

export interface RestoreBlock {
  kind: RestoreFailureKind;
  message: string;
}

/** 目录可能指向另一局。它的健康状态不能用来断言原先选择的冒险损坏。 */
export function restoreBlock(target: string | undefined, current: Probe, settled: boolean): RestoreBlock | null {
  if (settled) return { kind: "none", message: "这次冒险已经结算，请返回大厅查看战绩。" };
  if (current.state === "read-error") {
    return { kind: "read-error", message: "暂时无法读取冒险记录，请检查浏览器存储权限后重试。" };
  }
  if (target && target !== current.runId) {
    if (current.occupiedRunIds?.includes(target)) {
      return { kind: "restore-failed", message: "原冒险暂时无法继续，请返回大厅查看可用的冒险。" };
    }
    if (current.state === "none" || current.occupiedRunIds) {
      return { kind: "none", message: "没有找到这次冒险的存档，请返回大厅查看当前记录。" };
    }
    return { kind: "restore-failed", message: "当前无法确认原冒险，已停止恢复。请返回大厅重新选择。" };
  }
  switch (current.state) {
    case "none": return { kind: "none", message: "没有找到这次冒险的存档，请返回大厅查看当前记录。" };
    case "corrupt": return { kind: "corrupt", message: "这次冒险的存档已损坏，暂时无法恢复。" };
    case "version-incompatible": return { kind: "version-incompatible", message: "这次冒险与当前游戏版本不兼容，请使用匹配的版本。" };
    case "restoring": return { kind: "restoring", message: "仍在读取冒险记录，请稍后重试。" };
    case "valid": return null;
  }
}

/** 只在同一失败面板中重试时延续次数。收起面板或成功后另开一轮。 */
export function nextRestoreAttempt(previous: { active: boolean; stage: string; attempt: number }): number {
  return previous.active && previous.stage === "failed" ? previous.attempt + 1 : 1;
}
