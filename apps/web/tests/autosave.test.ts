import { describe, expect, it, vi } from "vitest";
import { clearAutosaveStatus, createAutosaveController, createSerialSaveChain, shouldAutosave } from "../src/game/save/autosave";

const base = { disposed: false, inFlight: false, menuBusy: false, phase: "playing" };

describe("shouldAutosave", () => {
  it("游玩中与升级弹窗期间都允许落盘", () => {
    expect(shouldAutosave(base)).toBe(true);
    expect(shouldAutosave({ ...base, phase: "levelup" })).toBe(true);
  });

  it("dispose 之后一律不再落盘（残留定时器不得写入已卸载世界）", () => {
    expect(shouldAutosave({ ...base, disposed: true })).toBe(false);
    expect(shouldAutosave({ ...base, disposed: true, phase: "levelup" })).toBe(false);
  });

  it("手动保存占用存档槽时不并发自动存档", () => {
    expect(shouldAutosave({ ...base, menuBusy: true })).toBe(false);
  });

  it("已有一笔在飞时不重复发起", () => {
    expect(shouldAutosave({ ...base, inFlight: true })).toBe(false);
  });

  it("菜单/结算/死亡等相位不落盘", () => {
    for (const phase of ["menu", "gameover", "victory", "paused"]) {
      expect(shouldAutosave({ ...base, phase })).toBe(false);
    }
  });
});

describe("createSerialSaveChain", () => {
  it("两次保存严格前后串行，不重叠", async () => {
    const chain = createSerialSaveChain();
    const events: string[] = [];
    const first = chain.run(async () => {
      events.push("a:start");
      await new Promise((r) => setTimeout(r, 20));
      events.push("a:end");
      return "a";
    });
    const second = chain.run(async () => {
      events.push("b:start");
      events.push("b:end");
      return "b";
    });
    await expect(first).resolves.toBe("a");
    await expect(second).resolves.toBe("b");
    expect(events).toEqual(["a:start", "a:end", "b:start", "b:end"]);
  });

  it("前一笔失败不影响后续保存", async () => {
    const chain = createSerialSaveChain();
    const failed = chain.run(async () => {
      throw new Error("boom");
    });
    const next = chain.run(async () => "ok");
    await expect(failed).rejects.toThrow("boom");
    await expect(next).resolves.toBe("ok");
  });
});

describe("createAutosaveController", () => {
  it("start 之后按间隔触发 flush，stop 之后彻底静默", async () => {
    vi.useFakeTimers();
    let calls = 0;
    const controller = createAutosaveController({ intervalMs: 1000, flush: () => { calls += 1; } });
    controller.start();
    expect(controller.isRunning()).toBe(true);
    await vi.advanceTimersByTimeAsync(3500);
    expect(calls).toBe(3);
    controller.stop();
    expect(controller.isRunning()).toBe(false);
    await vi.advanceTimersByTimeAsync(5000);
    expect(calls).toBe(3);
    vi.useRealTimers();
  });

  it("stop 会撤销页面监听，dispose 之后旧实例不再被唤醒", () => {
    let subscribed = 0;
    let unsubscribed = 0;
    const holder: { fire: (() => void) | null } = { fire: null };
    let calls = 0;
    const controller = createAutosaveController({
      intervalMs: 1000,
      flush: () => { calls += 1; },
      subscribeVisibility: (onHidden) => {
        subscribed += 1;
        holder.fire = onHidden;
        return () => { unsubscribed += 1; };
      },
    });
    controller.start();
    expect(subscribed).toBe(1);
    holder.fire?.();
    expect(calls).toBe(1);
    controller.stop();
    expect(unsubscribed).toBe(1);
    // stop 之后即使页面再隐藏也不允许再落盘（这正是 ISSUE-061 的泄漏路径）
    holder.fire?.();
    expect(calls).toBe(1);
  });

  it("重复 start 不会叠加定时器", async () => {
    vi.useFakeTimers();
    let calls = 0;
    const controller = createAutosaveController({ intervalMs: 1000, flush: () => { calls += 1; } });
    controller.start();
    controller.start();
    await vi.advanceTimersByTimeAsync(1000);
    expect(calls).toBe(1);
    controller.stop();
    vi.useRealTimers();
  });
});

describe("clearAutosaveStatus", () => {
  it("只清自动存档自己的文案，别的手动保存提示必须保留", () => {
    expect(clearAutosaveStatus("已自动保存 · Tick 437")).toBe("");
    expect(clearAutosaveStatus("自动保存失败：TimeoutError")).toBe("");
    expect(clearAutosaveStatus("正在保存…")).toBe("正在保存…");
    expect(clearAutosaveStatus("保存失败：quota（冒险仍在，可重试）")).toBe("保存失败：quota（冒险仍在，可重试）");
    expect(clearAutosaveStatus("")).toBe("");
  });
});
