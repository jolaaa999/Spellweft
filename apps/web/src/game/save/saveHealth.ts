/**
 * 存档健康度 / 恢复失败的结构化分类（ISSUE-058 / 第 42 轮 A1、A2）。
 *
 * 背景：旧实现里「继续冒险」只有 { available: boolean, info: string }，
 * 读档链路里所有异常都被 catch 成 available=false，于是
 *   无存档 / 存档损坏 / 正在恢复 / 读取失败(IDB 打不开) / 版本不兼容
 * 五种真实情况在大厅与恢复结果里长得一模一样，玩家点了没反应也无从得知原因
 * （第 41 轮实证：continueFromSave 被 startAdventure 守卫静默 no-op）。
 *
 * 本模块只定义「可被 UI 感知」的 union type 与纯映射函数，不碰存储、不改结算规则，
 * 便于 hubStore / adventureProbe / RestoreOverlay 共用同一套语义，避免各处字符串漂移。
 */

/** 大厅探测 / 刷新后状态的健康度分类。available 仅由 state==="valid" 派生。 */
export type SaveHealth =
  | "none"                    // 确实没有存档
  | "valid"                   // 有一份可继续的有效存档
  | "corrupt"                 // 存档存在但当前记录损坏（decode 失败 / 组件缺失）
  | "restoring"               // 正在恢复，暂不重复探测、不允许再次进入
  | "read-error"              // 存储介质读不出来（IndexedDB 被禁用 / listSaves 抛错）
  | "version-incompatible";   // 存档存在但 schema / 内容版本不兼容

/** 六类之外的补充：恢复动作本身被前置条件挡下时的分类（A1）。 */
export type RestoreFailureKind =
  | Exclude<SaveHealth, "valid">
  | "session-active"   // 本标签页仍有一局活着，旧实现在这里静默 no-op
  | "no-profile"       // 尚未登录 / 没有档案
  | "already-restoring" // 恢复状态机进行中，防重入
  | "restore-failed"; // 恢复过程本身抛错/卡死（存档未必坏，允许重试）

/** 探测结果：结构化状态 + 面向玩家的中文文案，UI 可直接消费。 */
export interface SaveProbeResult {
  tick?: number;
  state: SaveHealth;
  /** 只有 valid 才能点「继续冒险」；其余一律 false，绝不把坏档显示成正常可继续。 */
  available: boolean;
  /** 大厅卡片副标题（简短） */
  info: string;
  /** 明确告知用的完整原因（坏档 toast / 恢复失败遮罩） */
  detail: string;
  /** 命中的存档槽 runId（分类到具体档案，便于 A4 隔离核对） */
  runId: string | null;
  /** 命中的存档 revision（用于刷新后一致性核对） */
  revision: number | null;
}

/** continueFromSave 的返回：调用方（含 UI）可感知成功/失败及失败分类。 */
export type RestoreStartResult =
  | { ok: true; attempt: number; state: "valid" }
  | { ok: false; kind: RestoreFailureKind; message: string; attempt: number };

/** 六类健康度对应的中文短标签与完整告知文案。集中维护，避免各处硬编码。 */
export const SAVE_HEALTH_TEXT: Record<SaveHealth, { label: string; detail: string; info: string }> = {
  none: {
    label: "无存档",
    info: "暂无进行中的冒险",
    detail: "没有找到可继续的冒险存档。",
  },
  valid: {
    label: "有效存档",
    info: "存档 · 可继续",
    detail: "已找到一份可继续的冒险存档。",
  },
  corrupt: {
    label: "存档损坏",
    info: "存档损坏，无法继续",
    detail: "检测到一份冒险存档，但当前记录已损坏，无法读取。原始数据已保留，未自动删除，也不会新建存档覆盖它。请通过游戏内导入或备份恢复。",
  },
  restoring: {
    label: "正在恢复",
    info: "正在恢复冒险…",
    detail: "上一次恢复仍在进行中，请等待本次恢复结束。",
  },
  "read-error": {
    label: "读取失败",
    info: "存档读取失败",
    detail: "无法读取存档目录（浏览器存储可能不可用或被禁用）。原始数据未被改动，请检查浏览器存储权限后重试。",
  },
  "version-incompatible": {
    label: "版本不兼容",
    info: "存档版本不兼容",
    detail: "检测到一份冒险存档，但其存档版本与当前游戏不兼容，无法继续。原始数据已保留，未自动删除，也不会新建存档覆盖它。",
  },
};

/** 构造探测结果：把「可继续」权限锁死在 valid 上，杜绝坏档被当成正常存档。 */
export function makeProbeResult(
  state: SaveHealth,
  extra: Partial<Pick<SaveProbeResult, "info" | "detail" | "runId" | "revision" | "tick">> = {},
): SaveProbeResult {
  const text = SAVE_HEALTH_TEXT[state];
  return {
    state,
    available: state === "valid",
    ...(state==="valid" && extra.tick!==undefined && Number.isSafeInteger(extra.tick) && extra.tick>=0 && {tick:extra.tick}),
    info: extra.info ?? text.info,
    detail: extra.detail ?? text.detail,
    runId: extra.runId ?? null,
    revision: extra.revision ?? null,
  };
}

/** 恢复前置条件失败的中文文案（A1：异常不得吞掉，必须带分类返回给 UI）。 */
export const RESTORE_FAILURE_TEXT: Record<Exclude<RestoreFailureKind, SaveHealth>, string> = {
  "session-active": "当前标签页已有一局冒险在进行中，无法同时恢复存档。请先结束或放弃当前对局。",
  "no-profile": "尚未载入大厅档案，无法恢复存档。",
  "already-restoring": "恢复正在进行中，请等待本次恢复结束或失败后再试。",
  "restore-failed": "恢复过程中出现异常，本次恢复已停止。原始存档没有被改动，可以重试。",
};

export function restoreFailureMessage(kind: RestoreFailureKind): string {
  if (
    kind === "session-active" ||
    kind === "no-profile" ||
    kind === "already-restoring" ||
    kind === "restore-failed"
  ) {
    return RESTORE_FAILURE_TEXT[kind];
  }
  return SAVE_HEALTH_TEXT[kind].detail;
}
