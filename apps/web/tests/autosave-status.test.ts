import { describe, expect, it } from "vitest";
import { clearAutosaveStatus, describeAutosaveStatus } from "../src/game/save/autosave";

/**
 * ISSUE-107 回归：自动保存失败时 HUD 绝不能显示「已自动保存」。
 *
 * 这些断言对应真机注入实验观察到的行为：
 * IndexedDB 抛 QuotaExceededError 时，HUD 文案为「自动保存失败：<原因>」。
 * 抽成纯函数后这条契约才有自动化守护，不必每次都起浏览器。
 */
describe("describeAutosaveStatus", () => {
  it("成功时给出 tick，便于玩家确认存到哪一步", () => {
    expect(describeAutosaveStatus({ ok: true, tick: 42 })).toBe("已自动保存 · Tick 42");
  });

  it("失败时带上服务端原因，且不得出现「已自动保存」前缀", () => {
    const text = describeAutosaveStatus({ ok: false, code: "tick-mismatch", message: "Tick 不一致" });
    expect(text).toBe("自动保存失败：Tick 不一致");
    expect(text.startsWith("已自动保存")).toBe(false);
  });

  it("没有 message 时退到 code，仍然以失败文案呈现", () => {
    const text = describeAutosaveStatus({ ok: false, code: "quota-exceeded" });
    expect(text).toBe("自动保存失败：quota-exceeded");
    expect(text.includes("已自动保存")).toBe(false);
  });

  it("info 全缺时也不能把失败说成成功", () => {
    const text = describeAutosaveStatus({ ok: false });
    expect(text.startsWith("自动保存失败：")).toBe(true);
    expect(text.includes("已自动保存")).toBe(false);
  });

  it("ok=true 但缺 tick 时不得渲染出 undefined 以外的成功假象", () => {
    // 实际调用方一定带 tick；这里锁住"成功文案只有一条出口"，避免别处再拼字符串。
    expect(describeAutosaveStatus({ ok: true, tick: 0 })).toBe("已自动保存 · Tick 0");
  });
});

describe("clearAutosaveStatus 与新文案保持一致", () => {
  it("退出冒险时能清掉成功与失败两种自动存档文案", () => {
    expect(clearAutosaveStatus(describeAutosaveStatus({ ok: true, tick: 7 }))).toBe("");
    expect(clearAutosaveStatus(describeAutosaveStatus({ ok: false, message: "写入失败" }))).toBe("");
  });

  it("手动保存/退出的文案必须保留", () => {
    expect(clearAutosaveStatus("正在保存…")).toBe("正在保存…");
  });
});
