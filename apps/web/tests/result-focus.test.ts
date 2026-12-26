import { describe, expect, it } from "vitest";

// 纯函数测试：结算面板的焦点陷阱只做下标运算与「要不要接管」的判定，
// 不需要 DOM / Babylon。第 42 轮复审要求「正向 / 反向 / 边界各自独立成例」，
// 因此全部走表驱动且每行一个 it，删掉任意一行都不会连带削弱其它分支的回归网。
import { nextResultFocusIndex, resolveResultTab } from "../src/ui/resultFocus.ts";

describe("nextResultFocusIndex：Tab 之后的下标", () => {
  const cases: Array<[string, number, number, boolean, number]> = [
    ["正向 0/2 → 1", 0, 2, false, 1],
    ["正向 1/2 末尾回绕 → 0", 1, 2, false, 0],
    ["反向 0/2 开头回绕 → 1", 0, 2, true, 1],
    ["反向 1/2 → 0", 1, 2, true, 0],
    ["正向 0/3 → 1", 0, 3, false, 1],
    ["正向 1/3 → 2", 1, 3, false, 2],
    ["正向 2/3 末尾回绕 → 0", 2, 3, false, 0],
    ["反向 0/3 开头回绕 → 2", 0, 3, true, 2],
    ["反向 1/3 → 0", 1, 3, true, 0],
    ["反向 2/3 → 1", 2, 3, true, 1],
    ["焦点在面板外 -1，正向 → 第一个", -1, 3, false, 0],
    ["焦点在面板外 -1，反向 → 最后一个", -1, 3, true, 2],
    ["下标越界 5，正向 → 第一个", 5, 3, false, 0],
    ["下标越界 5，反向 → 最后一个", 5, 3, true, 2],
    ["只有一个按钮，正向 → 停在 0", 0, 1, false, 0],
    ["只有一个按钮，反向 → 停在 0", 0, 1, true, 0],
    ["没有按钮，正向 → -1", 0, 0, false, -1],
    ["没有按钮，反向 → -1", -1, 0, true, -1],
  ];

  it.each(cases)("%s", (_name, current, count, backwards, expected) => {
    expect(nextResultFocusIndex(current, count, backwards)).toBe(expected);
  });
});

describe("resolveResultTab：要不要接管 + 接管后聚焦谁", () => {
  const cases: Array<
    [string, number, number, boolean, boolean, { kind: string; index?: number }]
  > = [
    // 面板内中间位置：必须放行，交给浏览器默认顺序
    ["中间正向不接管", 0, 3, false, false, { kind: "button", index: 1 }],
    ["中间反向不接管", 2, 3, true, false, { kind: "button", index: 1 }],
    // 边界：正向最后一个 / 反向第一个，要回绕
    ["最末正向接管并回绕到第一个", 2, 3, false, true, { kind: "button", index: 0 }],
    ["最前反向接管并回绕到最后一个", 0, 3, true, true, { kind: "button", index: 2 }],
    // 焦点被背景元素抢走
    ["焦点在面板外 -1，正向接管到第一个", -1, 3, false, true, { kind: "button", index: 0 }],
    ["焦点在面板外 -1，反向接管到最后一个", -1, 3, true, true, { kind: "button", index: 2 }],
    ["焦点下标越界 9，正向接管", 9, 3, false, true, { kind: "button", index: 0 }],
    ["焦点下标越界 9，反向接管", 9, 3, true, true, { kind: "button", index: 2 }],
    // 只有一个按钮：两个方向都必须接管，否则会跑到背景
    ["只有一个按钮，正向也接管", 0, 1, false, true, { kind: "button", index: 0 }],
    ["只有一个按钮，反向也接管", 0, 1, true, true, { kind: "button", index: 0 }],
    // busy（提交中双按钮 disabled）：没有任何按钮可聚焦，落到容器而不是放行
    ["没有按钮（busy 双禁用），正向落到容器", 0, 0, false, true, { kind: "container" }],
    ["没有按钮（busy 双禁用），反向落到容器", -1, 0, true, true, { kind: "container" }],
  ];

  it.each(cases)("%s", (_name, current, count, backwards, trap, target) => {
    expect(resolveResultTab(current, count, backwards)).toEqual({ trap, target });
  });
});
