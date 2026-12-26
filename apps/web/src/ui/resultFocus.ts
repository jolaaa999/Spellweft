/**
 * 结算面板（胜利 / 阵亡）的键盘焦点规则。
 *
 * 为什么抽成纯函数：面板声明了 `aria-modal="true"`，但背景里的游戏 canvas 与隐藏
 * input 依旧在 Tab 序列里。实测在面板里按 Tab 会从「返回遗迹大厅」跑到 body/canvas，
 * 键盘用户直接掉出模态。把「这一下 Tab 要不要接管、接管后聚焦谁」的判定抽出来，
 * 才能在不拉起 Babylon 的前提下把每条分支都用单测钉死
 * （与 resolveResultRestartSlots / createRestoreKeyGuard 同思路）。
 */

/** 一次 Tab 之后焦点该落到哪里。 */
export type ResultFocusTarget =
  /** 面板内的第 index 个可聚焦按钮 */
  | { kind: "button"; index: number }
  /** 面板容器本身（没有可用按钮时的兜底，容器带 tabindex=-1） */
  | { kind: "container" }
  /** 不接管也不移动 */
  | { kind: "none" };

export interface ResultTabDecision {
  /** 是否要 preventDefault 接管这次 Tab */
  trap: boolean;
  /** 接管后应聚焦的目标 */
  target: ResultFocusTarget;
}

/**
 * 计算 Tab / Shift+Tab 之后应获得焦点的按钮下标（纯下标运算）。
 *
 * @param current 当前焦点按钮下标；-1 或越界表示焦点已不在面板内（被背景元素抢走）
 * @param count   面板内可聚焦控件数量
 * @param backwards 是否 Shift+Tab
 * @returns 目标下标；`count <= 0` 时返回 -1
 */
export function nextResultFocusIndex(
  current: number,
  count: number,
  backwards: boolean,
): number {
  if (count <= 0) return -1;
  // 焦点在面板外：无论正向还是反向，都先收回到面板的边界按钮上
  if (current < 0 || current >= count) return backwards ? count - 1 : 0;
  return backwards ? (current - 1 + count) % count : (current + 1) % count;
}

/**
 * 一次 Tab 的完整判定：要不要接管、接管后去哪儿。
 *
 * 与 `nextResultFocusIndex` 分开的理由：下标算对不等于行为对。只有边界（第一个
 * 反向 / 最后一个正向）和面板外才需要 preventDefault，中间位置必须让浏览器自己
 * 走默认顺序，否则会把「按钮多于两个」的将来场景写死。另外 `count === 0`
 * （提交中双按钮 disabled）时不能把 Tab 放出去，目标是容器本身。
 */
export function resolveResultTab(
  current: number,
  count: number,
  backwards: boolean,
): ResultTabDecision {
  // 面板内一个可聚焦按钮都没有（提交中）：Tab 仍然不能放出去，落到容器上
  if (count <= 0) return { trap: true, target: { kind: "container" } };
  const outside = current < 0 || current >= count;
  const atEdge = !outside && (backwards ? current === 0 : current === count - 1);
  return {
    trap: outside || atEdge,
    target: { kind: "button", index: nextResultFocusIndex(current, count, backwards) },
  };
}
