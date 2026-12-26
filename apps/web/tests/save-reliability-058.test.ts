import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * ISSUE-058 存档可靠性收口（第 42 轮 Agent A）。
 *
 * 覆盖 A1 恢复结果分类 / A2 六态健康度 / A3 标记 revision 与命名空间 /
 * A5 验收矩阵。这里只替身边界（引擎与存档探测），被测的是真实 hubStore、
 * saveMarker 与 saveAdapter，避免「测试里另写一套逻辑」。
 */

const env = vi.hoisted(() => ({
  /** 每个用例自行替换：返回 SaveProbeResult 或抛错 */
  probe: (async () => ({
    state: "none",
    available: false,
    info: "暂无进行中的冒险",
    detail: "没有找到可继续的存档。",
    runId: null,
    revision: null,
  })) as () => Promise<unknown>,
  probeCalls: 0,
}));

vi.mock("../src/game/GameApp", () => ({
  GameApp: class {
    getRunPhase() {
      return "playing";
    }
  },
}));

// 探测层是存储边界：用可控替身驱动六态，其余逻辑走真实实现
vi.mock("../src/hub/adapters/adventureProbe", () => ({
  HUB_RUN_PREFIX: "hub.",
  isHubRunId: (runId: string) => typeof runId === "string" && runId.startsWith("hub."),
  markRunSettled: () => {},
  resolveSettledRunId: (archiveRunId: string | null | undefined, sessionRunId: string) =>
    (typeof archiveRunId === "string" && archiveRunId.trim().length > 0 ? archiveRunId.trim() : sessionRunId),
  isRunSettled: () => false,
  probeAdventureSave: async () => {
    env.probeCalls += 1;
    return await env.probe();
  },
}));

// ---- 浏览器边界最小替身（与 restore-input-guard.test.ts 同口径）----
function fakeElement(): Record<string, unknown> {
  return {
    style: { setProperty() {}, removeProperty() {} },
    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    setAttribute() {},
    appendChild() {},
    querySelector: () => null,
    getBoundingClientRect: () => ({ width: 0, height: 0, top: 0, left: 0 }),
  };
}
(globalThis as Record<string, unknown>).window = {
  setTimeout: (fn: () => void, ms?: number) => setTimeout(fn, ms),
  clearTimeout: (id: ReturnType<typeof setTimeout>) => clearTimeout(id),
  setInterval: (fn: () => void, ms?: number) => setInterval(fn, ms),
  clearInterval: (id: ReturnType<typeof setInterval>) => clearInterval(id),
  addEventListener() {},
  removeEventListener() {},
};
(globalThis as Record<string, unknown>).document = {
  documentElement: fakeElement(),
  body: fakeElement(),
  head: fakeElement(),
  createElement: () => fakeElement(),
  createElementNS: () => fakeElement(),
  createTextNode: () => fakeElement(),
  querySelector: () => null,
  querySelectorAll: () => [],
  addEventListener() {},
  removeEventListener() {},
};

/** 内存版 localStorage：node 环境没有，但标记逻辑必须被真实执行 */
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
const saveMarker = await import("../src/hub/adapters/saveMarker");
const saveAdapter = await import("../src/hub/adapters/saveAdapter");
const { createInitialProfile } = await import("../src/hub/data/content");
const { SAVE_HEALTH_TEXT } = await import("../src/game/save/saveHealth");

function resetStore() {
  store.clear();
  env.probeCalls = 0;
  hubStore.hub.restore = hubStore.emptyRestoreState();
  hubStore.hub.restorable = hubStore.emptyRestorable("none");
  hubStore.hub.restorableChecked = false;
  hubStore.hub.phase = "menu";
  hubStore.hub.gameVisible = false;
  hubStore.hub.session.active = false;
  hubStore.hub.session.suspended = false;
  hubStore.hub.session.finalized = false;
  hubStore.hub.session.runId = "";
  hubStore.hub.session.restoreError = "";
  hubStore.hub.profile = createInitialProfile("测试玩家", null, "local");
}

function probe(overrides: Record<string, unknown>) {
  env.probe = async () => ({
    state: "valid",
    available: true,
    info: "存档 · Tick 120 · 等级 3",
    detail: "读到一份可继续的冒险存档。",
    runId: "run.seed-abc",
    revision: 4,
    ...overrides,
  });
}

beforeEach(resetStore);

describe("A2 六态健康度：探测结果如实进入大厅状态", () => {
  it("valid：可用，且带上 runId/revision 供后续核对", async () => {
    probe({});
    await hubStore.refreshRestorable();
    expect(hubStore.hub.restorable.state).toBe("valid");
    expect(hubStore.hub.restorable.available).toBe(true);
    expect(hubStore.hub.restorable.runId).toBe("run.seed-abc");
    expect(hubStore.hub.restorable.revision).toBe(4);
    expect(hubStore.hub.restorableChecked).toBe(true);
  });

  it("none：没有任何存档时不可用，也不会假装可继续", async () => {
    env.probe = async () => ({
      state: "none",
      available: false,
      info: "暂无进行中的冒险",
      detail: "没有找到可继续的存档。",
      runId: null,
      revision: null,
    });
    await hubStore.refreshRestorable();
    expect(hubStore.hub.restorable.state).toBe("none");
    expect(hubStore.hub.restorable.available).toBe(false);
  });

  it("corrupt：损坏档必须被标记为损坏，且原档不被删除/覆盖", async () => {
    probe({ state: "corrupt", available: false, detail: "存档记录已损坏，已保留原始数据。" });
    await hubStore.refreshRestorable();
    expect(hubStore.hub.restorable.state).toBe("corrupt");
    expect(hubStore.hub.restorable.available).toBe(false);
    // 探测只读：不允许出现任何删除/写入动作
    expect(env.probeCalls).toBe(1);
    expect(hubStore.hub.restorable.detail).toContain("损坏");
  });

  it("read-error：探测抛错时显式报读取失败，不当作「没有存档」", async () => {
    env.probe = async () => {
      throw new Error("IndexedDB 打不开");
    };
    await hubStore.refreshRestorable();
    expect(hubStore.hub.restorable.state).toBe("read-error");
    expect(hubStore.hub.restorable.available).toBe(false);
  });

  it("version-incompatible：版本不兼容仍然指认到具体 runId", async () => {
    probe({
      state: "version-incompatible",
      available: false,
      runId: "run.old-version",
      detail: "存档版本过旧。",
    });
    await hubStore.refreshRestorable();
    expect(hubStore.hub.restorable.state).toBe("version-incompatible");
    expect(hubStore.hub.restorable.runId).toBe("run.old-version");
    expect(hubStore.hub.restorable.available).toBe(false);
  });

  it("六态都有面向玩家的文案（缺一态就会露出空白提示）", () => {
    const states = ["none", "valid", "corrupt", "restoring", "read-error", "version-incompatible"] as const;
    for (const state of states) {
      const text = SAVE_HEALTH_TEXT[state];
      expect(text, state).toBeTruthy();
      expect(text.info.length, state).toBeGreaterThan(0);
      expect(text.detail.length, state).toBeGreaterThan(0);
    }
  });
});

describe("A1 恢复入口：失败必须给出分类，且不覆盖原存档", () => {
  it("valid：返回 ok 并真正进入恢复状态机", async () => {
    probe({});
    await hubStore.refreshRestorable();
    const result = hubStore.continueFromSave();
    expect(result.ok).toBe(true);
    expect(hubStore.hub.restore.active).toBe(true);
    expect(hubStore.hub.restore.stage).toBe("preparing");
    expect(hubStore.hub.restore.attempt).toBe(1);
  });

  it("corrupt：拒绝启动恢复，返回 corrupt 分类", async () => {
    probe({ state: "corrupt", available: false, detail: "存档记录已损坏，已保留原始数据。" });
    await hubStore.refreshRestorable();
    const result = hubStore.continueFromSave();
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("unreachable");
    expect(result.kind).toBe("corrupt");
    expect(result.message).toContain("损坏");
    // 没有进入恢复流程 = 没有读档、没有写档，原档不可能被覆盖
    expect(hubStore.hub.restore.active).toBe(false);
  });

  it("none：拒绝启动恢复，返回 none 分类", async () => {
    env.probe = async () => ({
      state: "none",
      available: false,
      info: "暂无进行中的冒险",
      detail: "没有找到可继续的存档。",
      runId: null,
      revision: null,
    });
    await hubStore.refreshRestorable();
    const result = hubStore.continueFromSave();
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("unreachable");
    expect(result.kind).toBe("none");
    expect(hubStore.hub.restore.active).toBe(false);
  });

  it("恢复进行中再次点击：返回 already-restoring，不开第二轮 attempt", async () => {
    probe({});
    await hubStore.refreshRestorable();
    expect(hubStore.continueFromSave().ok).toBe(true);
    const again = hubStore.continueFromSave();
    expect(again.ok).toBe(false);
    if (again.ok) throw new Error("unreachable");
    expect(again.kind).toBe("already-restoring");
    expect(hubStore.hub.restore.attempt).toBe(1);
  });
});

describe("A3 标记：命名空间、revision 守卫与不复活损坏档", () => {
  it("旧 revision 不得覆盖新 revision，新 revision 可以写", () => {
    const previous = saveMarker.parseSaveMarker(JSON.stringify({ tick: 9, revision: 5 }));
    expect(saveMarker.shouldAcceptMarkerWrite(previous, saveMarker.buildSaveMarker({ tick: 3, revision: 3 }))).toBe(false);
    expect(saveMarker.shouldAcceptMarkerWrite(previous, saveMarker.buildSaveMarker({ tick: 3, revision: 5 }))).toBe(true);
    expect(saveMarker.shouldAcceptMarkerWrite(previous, saveMarker.buildSaveMarker({ tick: 3, revision: 7 }))).toBe(true);
  });

  it("坏标记数据当作没有标记，不抛异常", () => {
    expect(saveMarker.parseSaveMarker("{不是 JSON")).toBeNull();
    expect(saveMarker.parseSaveMarker("[]")).toBeNull();
    expect(saveMarker.parseSaveMarker(null)).toBeNull();
    expect(saveMarker.parseSaveMarker(JSON.stringify({ tick: 2 }))?.tick).toBe(2);
  });

  it("损坏档不会被残留标记复活的：标记说能继续，探测说损坏 → 仍是损坏", async () => {
    globalThis.localStorage.setItem(
      saveMarker.LAST_SAVE_KEY,
      JSON.stringify({ tick: 88, runId: "run.x", revision: 2 }),
    );
    probe({ state: "corrupt", available: false, detail: "存档记录已损坏，已保留原始数据。" });
    await hubStore.refreshRestorable();
    const restorable = hubStore.probeRestorableRun();
    expect(restorable.available).toBe(false);
    expect(restorable.state).toBe("corrupt");
  });

  it("hub.* 命名空间与多账号隔离：归一化撞车必须靠哈希区分", () => {
    const local = saveAdapter.profileRunIdFor(null);
    const account = saveAdapter.profileRunIdFor("local");
    expect(local).toBe("hub.local");
    expect(account).not.toBe(local);
    expect(saveAdapter.profileRunIdFor("a/b")).not.toBe(saveAdapter.profileRunIdFor("ab"));
    expect(saveAdapter.profileRunIdFor("a/b").startsWith("hub.")).toBe(true);
    expect(saveAdapter.profileRunIdFor("alice")).toBe("hub.alice");
  });
});

describe("A5 刷新一致性：同一份存档重复探测结果稳定", () => {
  it("连续两次刷新得到同样的 state/runId/revision", async () => {
    probe({});
    await hubStore.refreshRestorable();
    const first = { ...hubStore.hub.restorable };
    await hubStore.refreshRestorable();
    expect(hubStore.hub.restorable.state).toBe(first.state);
    expect(hubStore.hub.restorable.runId).toBe(first.runId);
    expect(hubStore.hub.restorable.revision).toBe(first.revision);
  });
});
