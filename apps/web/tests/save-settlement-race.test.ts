import { describe, expect, it, vi } from "vitest";

// hubStore 会 import GameApp（重：Babylon 引擎），单测只需要它存在，不需要真引擎。
vi.mock("../src/game/GameApp", () => ({ GameApp: class {} }));

/** 内存版 localStorage：settled 名单与存档标记都靠它 */
const store = new Map<string, string>();
(globalThis as Record<string, unknown>).localStorage = {
  getItem: (key: string) => store.get(key) ?? null,
  setItem: (key: string, value: string) => void store.set(key, value),
  removeItem: (key: string) => void store.delete(key),
  clear: () => store.clear(),
  key: (index: number) => Array.from(store.keys())[index] ?? null,
  get length() {
    return store.size;
  },
};

// 必须在浏览器替身之后：hubStore 在 import 期就会摸 window/document。
const hubStore = await import("../src/hub/state/hubStore");
const marker = await import("../src/hub/adapters/saveMarker");
const probe = await import("../src/hub/adapters/adventureProbe");

/**
 * P1-2（Reviewer F 复审）：finalizeRun 的 await 竞态。
 *
 * 结算面板先亮，玩家可能立刻点「再次踏入遗迹」把模块级 game 换成新局；
 * 取 runId 是 await 的，若在 await 之后才读 game，就会把新局记进 settled 并删掉
 * 新局的「可继续」标记。契约：用发起结算时的实例，且只清属于这一局的标记。
 */
describe("结算 runId 竞态（P1-2）", () => {
  it("await 期间 game 被换成新局：settled 记旧局 runId，新局标记不被删除", async () => {
    store.clear();
    // 新局已经写了标记（run.new），并且它才是模块级 game
    store.set(
      marker.LAST_SAVE_KEY,
      JSON.stringify(marker.buildSaveMarker({ tick: 20, runId: "run.new", revision: 2 })),
    );

    let release: (value: string) => void = () => {};
    const gate = new Promise<string>((resolve) => {
      release = resolve;
    });
    const oldGame = { getSaveRunId: () => gate };
    const newGame = { getSaveRunId: async () => "run.new" };

    // 发起结算（拿的是旧局实例），随后模块级 game 已被替换成 newGame
    const pending = hubStore.settleRunCleanup(oldGame, "session-old");
    release("run.old");
    expect(await newGame.getSaveRunId()).toBe("run.new");
    const settled = await pending;

    expect(settled).toBe("run.old");
    expect(probe.isRunSettled("run.old")).toBe(true);
    expect(probe.isRunSettled("run.new")).toBe(false);

    // 新局的标记必须还在：否则玩家下一局无法「继续冒险」
    const kept = marker.parseSaveMarker(store.get(marker.LAST_SAVE_KEY) ?? null);
    expect(kept?.runId).toBe("run.new");
  });

  it("getSaveRunId 抛错时退回会话 runId，且不误删别人的标记", async () => {
    store.clear();
    store.set(
      marker.LAST_SAVE_KEY,
      JSON.stringify(marker.buildSaveMarker({ tick: 7, runId: "run.new", revision: 1 })),
    );

    const brokenGame = {
      getSaveRunId: async () => {
        throw new Error("read failed");
      },
    };
    const settled = await hubStore.settleRunCleanup(brokenGame, "session-9");

    expect(settled).toBe("session-9");
    expect(probe.isRunSettled("session-9")).toBe(true);
    expect(marker.parseSaveMarker(store.get(marker.LAST_SAVE_KEY) ?? null)?.runId).toBe("run.new");
  });
});

describe("forgetSave 只清属于这一局的标记（P1-2）", () => {
  it("标记属于旧局 → 删除（正常结算路径）", () => {
    store.clear();
    store.set(
      marker.LAST_SAVE_KEY,
      JSON.stringify(marker.buildSaveMarker({ tick: 3, runId: "run.old", revision: 1 })),
    );
    hubStore.forgetSave("run.old");
    expect(store.get(marker.LAST_SAVE_KEY)).toBeUndefined();
  });

  it("标记属于新局 → 保留（旧局结算慢一步也不会抹掉新局入口）", () => {
    store.clear();
    store.set(
      marker.LAST_SAVE_KEY,
      JSON.stringify(marker.buildSaveMarker({ tick: 3, runId: "run.new", revision: 1 })),
    );
    hubStore.forgetSave("run.old");
    expect(marker.parseSaveMarker(store.get(marker.LAST_SAVE_KEY) ?? null)?.runId).toBe("run.new");
    expect(probe.isRunSettled("run.old")).toBe(true);
  });
});
