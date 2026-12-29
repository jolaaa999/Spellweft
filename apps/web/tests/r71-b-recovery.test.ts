import { afterEach, describe, expect, it, vi } from "vitest";
import { nextRestoreAttempt, restoreBlock } from "../src/hub/state/restoreReply";
import { canReturnFromResult } from "../src/ui/resultEscape";
import { makeProbeResult } from "../src/game/save/saveHealth";
import { createInitialProfile } from "../src/hub/data/content";
import { dismissRestore, emptyRestoreState, hub, retryRestore, RESTORE_STALL_MS } from "../src/hub/state/hubStore";

const index = vi.hoisted(() => vi.fn());
vi.mock("../src/hub/adapters/adventureProbe", async importOriginal => ({
  ...await importOriginal<typeof import("../src/hub/adapters/adventureProbe")>(),
  probeAdventureSave: index,
  isRunSettled: () => false,
}));

afterEach(() => {
  hub.restore = emptyRestoreState();
  hub.session.active = false;
  hub.gameVisible = false;
  hub.profile = null;
  index.mockReset();
  vi.useRealTimers();
});

const id = "run.failed";
function failed() {
  hub.profile = createInitialProfile("归途", null, "local");
  hub.restorable = makeProbeResult("corrupt", { runId: id });
  hub.restorableChecked = true;
  hub.restore = {
    ...emptyRestoreState(1), active: true, stage: "failed",
    error: "上次未完成", failure: "上次未完成", targetId: id,
  };
}

describe("同一局的恢复证据", () => {
  it("已结束的一轮不增加下一轮的初始次数", () => {
    expect(nextRestoreAttempt(emptyRestoreState(8))).toBe(1);
    expect(nextRestoreAttempt({ active: true, stage: "failed", attempt: 2 })).toBe(3);
    failed();
    dismissRestore();
    expect(hub.restore.attempt).toBe(0);
  });

  it("分开处理真实缺失、已确认损坏、读取失败、旧版本和结算记录", () => {
    expect(restoreBlock(id, { state: "none", runId: null }, false)?.message).toContain("没有找到");
    expect(restoreBlock(id, { state: "none", runId: null }, true)?.message).toContain("已经结算");
    expect(restoreBlock(id, { state: "none", runId: null, occupiedRunIds: [id] }, false)?.message).toContain("暂时无法继续");
    expect(restoreBlock(id, { state: "read-error", runId: null }, false)?.message).toContain("暂时无法读取");
    expect(restoreBlock(id, { state: "version-incompatible", runId: id }, false)?.message).toContain("不兼容");
    expect(restoreBlock(id, { state: "corrupt", runId: id }, false)?.message).toContain("损坏");
    expect(restoreBlock(id, { state: "corrupt", runId: "other" }, false)?.message).not.toContain("损坏");
    expect(restoreBlock(id, { state: "valid", runId: id }, false)).toBeNull();
  });

  it("无法读取的重试显示新原因，目录转向别的有效槽也不自动改读", async () => {
    failed();
    index.mockRejectedValueOnce(new Error("读取失败"));
    retryRestore();
    retryRestore();
    expect(index).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => expect(hub.restore.rechecking).toBe(false));
    expect(hub.restore.error).toContain("暂时无法读取");
    expect(hub.session.restoreError).toBe(hub.restore.error);
    index.mockResolvedValueOnce(makeProbeResult("valid", { runId: "run.other" }));
    retryRestore();
    await vi.waitFor(() => expect(hub.restore.rechecking).toBe(false));
    expect(hub.restore.error).toContain("重新选择");
    expect(hub.restore.checks).toBe(2);
    expect(hub.session.active).toBe(false);
    expect(hub.restore.attempt).toBe(1);
  });

  it("目录请求超时后释放复查，旧请求迟到不能改写下一次的结果", async () => {
    vi.useFakeTimers();
    failed();
    let finish!: (entry: unknown) => void;
    index.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
    retryRestore();
    await vi.advanceTimersByTimeAsync(RESTORE_STALL_MS - 1);
    expect(hub.restore.rechecking).toBe(true);
    await vi.advanceTimersByTimeAsync(1);
    expect(hub.restore.rechecking).toBe(false);
    expect(hub.restore.error).toContain("超时");
    expect(hub.restore.attempt).toBe(1);
    index.mockResolvedValueOnce(makeProbeResult("corrupt", { runId: id }));
    retryRestore();
    await vi.advanceTimersByTimeAsync(0);
    expect(index).toHaveBeenCalledTimes(2);
    expect(hub.restore.error).toContain("损坏");
    finish(makeProbeResult("valid", { runId: id }));
    await vi.advanceTimersByTimeAsync(0);
    expect(hub.restorable.state).toBe("corrupt");
    expect(hub.restore.error).toContain("损坏");
    expect(hub.session.active).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("关闭面板立即取消剩余的超时任务", async () => {
    vi.useFakeTimers();
    failed();
    index.mockReturnValueOnce(new Promise(() => {}));
    retryRestore();
    dismissRestore();
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(RESTORE_STALL_MS);
    expect(hub.restore.stage).toBe("idle");
  });

  it("检查期间离开，迟到的成功结果不会启动游戏或覆盖下一轮原因", async () => {
    failed();
    let finish!: (record: unknown) => void;
    const deferred = new Promise(resolve => { finish = resolve; });
    index.mockReturnValueOnce(deferred);
    retryRestore();
    dismissRestore();
    hub.session.restoreError = "另一轮";
    finish(makeProbeResult("valid", { runId: id }));
    await deferred;
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(hub.restore.stage).toBe("idle");
    expect(hub.session.active).toBe(false);
    expect(hub.session.restoreError).toBe("另一轮");
  });
});

describe("结算返回", () => {
  const esc = { key: "Escape", repeat: false, isComposing: false, defaultPrevented: false,
    ctrlKey: false, altKey: false, metaKey: false, shiftKey: false };
  it("仅允许可返回时的独立 Esc", () => {
    expect(canReturnFromResult(esc, true)).toBe(true);
    expect(canReturnFromResult(esc, false)).toBe(false);
    for (const key of ["Enter", "Tab", " ", "PageUp"]) {
      expect(canReturnFromResult({ ...esc, key }, true)).toBe(false);
    }
  });
  it.each(["repeat", "isComposing", "defaultPrevented", "ctrlKey", "shiftKey", "metaKey", "altKey"] as const)(
    "拦住 %s，避免长按跳过后离开结算", key => {
      expect(canReturnFromResult({ ...esc, [key]: true }, true)).toBe(false);
    },
  );
});
