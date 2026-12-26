import { GameApp as TestEngine } from "../src/game/GameApp";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * 读档恢复遮罩的状态机回归测试（ISSUE-058 / P2-2、P2-1）。
 *
 * 只 mock「浏览器与引擎边界」：GameApp、hud、路由、存档索引、账号服务。
 * 被测的状态迁移、成功裁决、重试与防重入都是 hubStore 里的真实代码，
 * 没有替身实现，也没有对断言目标做替换。
 */

const env = vi.hoisted(() => ({
  navigated: [] as string[],
  saveCalls: [] as string[],
}));

vi.mock("../src/game/GameApp", () => ({
  GameApp: class {
    getRunPhase() {
      return "playing";
    }
    getRegionInfo() {
      return {
        regionLabel: "测试遗迹",
        biomeId: "biome.test",
        locations: [{ kind: "spawn", displayName: "入口", hidden: false }],
      };
    }
    getRunSummary() {
      return {
        harvest: [],
        phase: "playing",
        elapsed: 1,
        kills: 0,
        level: 1,
        survivedSeconds: 1,
        characterId: "character.emberwright",
        wandId: "wand.apprentice",
        potionsLeft: 0,
      };
    }
    getPotions() {
      return 0;
    }
    applyQuality() {}
    suspendRender() {}
    resumeRender() {}
    dispose() {}
  },
}));

vi.mock("../src/game/bridge", () => ({
  bridge: { onResumeFailed: null, actions: null, notify: null },
}));

vi.mock("../src/ui/hud", async () => {
  const { reactive } = await import("vue");
  return {
    hud: reactive({
      menu: "none",
      menuError: "",
      menuBusy: false,
      menuHasSave: true,
      menuSaveInfo: "",
      hp: 100,
      maxHp: 100,
    }),
  };
});

vi.mock("../src/hub/state/hubAudio", () => ({
  playHubSound() {},
  setHubVolume() {},
}));

vi.mock("../src/hub/state/navigation", () => ({
  initNavigation() {},
  navigateTo: (path: string) => {
    env.navigated.push(path);
  },
  confirmAction() {},
  openModal() {},
}));

vi.mock("../src/hub/adapters/adventureProbe", () => ({
  markRunSettled() {},
  probeAdventureSave: async () => ({ available: true, info: "存在一份冒险存档" }),
}));

vi.mock("../src/hub/adapters/accountAdapter", () => ({
  currentAccount: async () => null,
  probeAccountService: async () => null,
  registerAccount: async () => null,
  logoutAccount: async () => null,
}));

vi.mock("../src/hub/adapters/saveAdapter", () => ({
  profileRunIdFor: (accountId: string | null) => "run-" + (accountId ?? "local"),
  createSaveAdapter: async () => ({
    save: async () => {
      env.saveCalls.push("save");
      return { ok: true };
    },
    load: async () => {
      env.saveCalls.push("load");
      return null;
    },
  }),
}));

// ---- 浏览器边界的最小替身：只提供 store 真正会碰的 API ----
const listeners: Record<string, ((event: unknown) => void)[]> = {};
(globalThis as Record<string, unknown>).window = {
  setTimeout: (fn: () => void, ms?: number) => setTimeout(fn, ms),
  clearTimeout: (id: ReturnType<typeof setTimeout>) => clearTimeout(id),
  setInterval: (fn: () => void, ms?: number) => setInterval(fn, ms),
  clearInterval: (id: ReturnType<typeof setInterval>) => clearInterval(id),
  addEventListener: (type: string, handler: (event: unknown) => void) => {
    (listeners[type] ??= []).push(handler);
  },
  removeEventListener: (type: string, handler: (event: unknown) => void) => {
    listeners[type] = (listeners[type] ?? []).filter((item) => item !== handler);
  },
};
/** vue 的 runtime-dom 在 import 期就会摸 document，这里给一个够用的最小替身 */
function fakeElement(): Record<string, unknown> {
  return {
    style: { setProperty() {}, removeProperty() {} },
    dataset: {},
    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    setAttribute() {},
    removeAttribute() {},
    appendChild() {},
    removeChild() {},
    insertBefore() {},
    addEventListener() {},
    removeEventListener() {},
    querySelector: () => null,
    querySelectorAll: () => [],
    getBoundingClientRect: () => ({ width: 0, height: 0, top: 0, left: 0 }),
  };
}

const fakeDocumentElement = {
  style: { setProperty() {}, removeProperty() {} },
  classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
  setAttribute() {},
  appendChild() {},
  querySelector: () => null,
};

(globalThis as Record<string, unknown>).document = {
  documentElement: fakeDocumentElement,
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

function dispatchWindow(type: string, event: unknown): void {
  for (const handler of listeners[type] ?? []) handler(event);
}

const store = await import("../src/hub/state/hubStore");
const { hud } = await import("../src/ui/hud");
const { bridge } = await import("../src/game/bridge");
const { createInitialProfile } = await import("../src/hub/data/content");

const canvas = {} as HTMLCanvasElement;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

beforeEach(() => {
  vi.useRealTimers();
  // R2-3：上一轮用例可能停在恢复中途（用例本身没走完收口）。先按失败收口，
  // 让守护（异常监听 + 25s 定时器）在用例之间是干净的，否则监听计数类断言会互相污染。
  if (store.hub.restore.active) store.abortRestore("用例收尾");
  store.detachGame();
  hub_session_reset();
  hud.menuBusy = false;
  hud.menuError = "";
  hud.hp = 100;
  hub_reset();
  env.navigated.length = 0;
  env.saveCalls.length = 0;
});

afterEach(() => {
  store.detachGame();
  vi.useRealTimers();
});

function hub_reset() {
  store.hub.restore = store.emptyRestoreState();
  store.hub.phase = "menu";
  store.hub.gameVisible = false;
}

function hub_session_reset() {
  store.hub.session.active = false;
  store.hub.session.suspended = false;
  store.hub.session.finalized = false;
  store.hub.session.runId = "";
  store.hub.session.restoreError = "";
  store.hub.profile = createInitialProfile("测试玩家", null, "local");
}

/** 走到「GameApp 真的在跑 continueRun」这一步，返回时的 stage 应为 restoring */
function startRestoring(): void {
  store.continueFromSave();
  store.attachGame(canvas, TestEngine);
  hud.menuBusy = true;
}

describe("读档恢复状态机", () => {
  it("① onResumeFailed 把恢复打成失败态，并保留真实原因", () => {
    startRestoring();
    expect(store.hub.restore.stage).toBe("restoring");

    bridge.onResumeFailed?.("存档损坏：世界组件缺失");

    expect(store.hub.restore.stage).toBe("failed");
    expect(store.hub.restore.error).toBe("存档损坏：世界组件缺失");
    expect(store.hub.restore.failure).toBe("存档损坏：世界组件缺失");
    expect(store.hub.phase).toBe("menu");
    expect(env.navigated).not.toContain("/game");
  });

  it("② 重试重新读取同一份存档，且不会调用任何删档接口", () => {
    startRestoring();
    bridge.onResumeFailed?.("存档损坏");
    const failedAttempt = store.hub.restore.attempt;
    store.detachGame();
    env.saveCalls.length = 0;

    store.retryRestore();

    expect(store.hub.restore.active).toBe(true);
    expect(store.hub.restore.stage).toBe("preparing");
    expect(store.hub.restore.attempt).toBe(failedAttempt + 1);
    // 重试必须清掉上一轮的失败标志，否则新的一轮永远判不成功
    expect(store.hub.restore.failure).toBeNull();
    expect(env.saveCalls.filter((name) => /delete|remove|clear|wipe/i.test(name))).toEqual([]);
  });

  it("③ 恢复进行中重复点击只进一次", () => {
    store.continueFromSave();
    store.continueFromSave();
    store.continueFromSave();

    expect(store.hub.restore.active).toBe(true);
    expect(store.hub.restore.attempt).toBe(1);
    expect(store.hub.restore.stage).toBe("preparing");
  });

  it("④ menuBusy 翻回 false 但期间有未捕获异常时，不得进入成功态", async () => {
    startRestoring();

    // GameApp 的 async IIFE 没有 catch：抛异常时 finally 会把 menuBusy 清回 false，
    // 只在时间线上看和「恢复成功」完全一样。
    dispatchWindow("unhandledrejection", { reason: new Error("continueRun 内部异常") });
    hud.menuBusy = false;
    await sleep(10);

    expect(store.hub.restore.stage).toBe("failed");
    expect(store.hub.restore.error).toContain("continueRun 内部异常");
    expect(store.hub.phase).toBe("menu");
    expect(env.navigated).not.toContain("/game");
  });

  it("证据齐全时真的进 /game（证明上面的失败不是测试环境造出来的）", async () => {
    startRestoring();

    hud.menuBusy = false;
    await sleep(10);

    expect(store.hub.restore.stage).toBe("idle");
    expect(store.hub.phase).toBe("game");
    expect(env.navigated).toContain("/game");
  });

  it("读不到引擎里的真实局状态时按失败收口，不静默进 /game", async () => {
    startRestoring();
    store.detachGame(); // 引擎没了 → 没有真实的 adopt 证据

    hud.menuBusy = false;
    await sleep(10);

    expect(store.hub.restore.stage).toBe("failed");
    expect(store.hub.restore.error).toContain("读不到引擎里的真实局状态");
    expect(env.navigated).not.toContain("/game");
  });

  it("同一阶段停留超过 25 秒会自动收口为失败（P2-1 的真实计时器）", () => {
    vi.useFakeTimers();
    store.continueFromSave();
    store.attachGame(canvas, TestEngine);
    expect(store.hub.restore.stage).toBe("reading");

    vi.advanceTimersByTime(store.RESTORE_STALL_MS + 20);

    expect(store.hub.restore.stage).toBe("failed");
    expect(store.hub.restore.error).toContain("自动停止等待");
    vi.useRealTimers();
  });
});

describe("judgeRestoreCompletion 的判定口径", () => {
  // 就绪判据不再看玩家血量（R2-2）：hp ≤ 0 的合法存档同样应当判成功
  const healthy = { sessionActive: true, menuError: "", runPhase: "playing", worldReady: true };
  const restoring = store.enterRestoreStage(store.beginRestoreAttempt(store.emptyRestoreState()), "restoring");

  it("证据齐全才判成功", () => {
    expect(store.judgeRestoreCompletion(restoring, healthy)).toEqual({ ok: true });
  });

  it("有失败标志时即使 menuBusy 已翻回 false 也判失败", () => {
    const state = { ...restoring, failure: "恢复过程中出现未捕获异常：boom" };
    const verdict = store.judgeRestoreCompletion(state, healthy);
    expect(verdict.ok).toBe(false);
    expect(verdict.ok === false && verdict.reason).toBe("恢复过程中出现未捕获异常：boom");
  });

  it("hp = 0 的合法存档不被判失败（R2-2：不再用血量当世界就绪判据）", () => {
    // gameover 存档读档后血量为 0，是合法状态，必须判成功
    expect(store.judgeRestoreCompletion(restoring, { ...healthy, runPhase: "gameover" })).toEqual({ ok: true });
    expect(store.judgeRestoreCompletion(restoring, { ...healthy, runPhase: "paused" })).toEqual({ ok: true });
  });

  it("从未观察到忙碌段、没有引擎局状态、世界没就绪、局状态非合法枚举时都判失败", () => {
    const notBusy = { ...store.beginRestoreAttempt(store.emptyRestoreState()) };
    expect(store.judgeRestoreCompletion(notBusy, healthy).ok).toBe(false);
    expect(store.judgeRestoreCompletion(restoring, { ...healthy, runPhase: null }).ok).toBe(false);
    expect(store.judgeRestoreCompletion(restoring, { ...healthy, runPhase: "loading" }).ok).toBe(false);
    expect(store.judgeRestoreCompletion(restoring, { ...healthy, worldReady: false }).ok).toBe(false);
    expect(store.judgeRestoreCompletion(restoring, { ...healthy, sessionActive: false }).ok).toBe(false);
    expect(store.judgeRestoreCompletion(restoring, { ...healthy, menuError: "继续冒险失败：x" }).ok).toBe(false);
  });

  it("防重入与重试的准入条件只认失败态", () => {
    expect(store.canStartRestore(restoring)).toBe(false);
    expect(store.canRetryRestore(restoring)).toBe(false);
    const failed = store.enterRestoreStage(restoring, "failed");
    expect(store.canStartRestore(failed)).toBe(true);
    expect(store.canRetryRestore(failed)).toBe(true);
  });
});


/**
 * R2-3：复审变异 M7「去掉恢复结束时的摘除监听」当时存活（测试仍全绿）。
 * 这些用例把「守护的挂载与摘除」变成可断言的硬事实：
 * 监听计数（listeners 注册表）+ fake timers 的待执行回调数（vi.getTimerCount）。
 */
describe("恢复守护的挂载与摘除（R2-3）", () => {
  const hookCount = () => (listeners.unhandledrejection?.length ?? 0) + (listeners.error?.length ?? 0);

  it("① 恢复成功后监听已摘除，再触发无关 rejection 不改变状态", async () => {
    startRestoring();
    hud.menuBusy = false;
    await sleep(10);
    // 前置：这一轮真的恢复成功了，否则后面的「状态不变」没有意义
    expect(store.hub.restore.stage).toBe("idle");
    expect(env.navigated).toContain("/game");
    // 结束态必须把两个窗口监听都拆掉（去掉 unhook 调用时这里立刻变红）
    expect(hookCount()).toBe(0);

    const snapshot = () =>
      JSON.stringify({
        stage: store.hub.restore.stage,
        failure: store.hub.restore.failure,
        phase: store.hub.phase,
        active: store.hub.session.active,
        runId: store.hub.session.runId,
      });
    const before = snapshot();
    dispatchWindow("unhandledrejection", { reason: new Error("continueRun 之后又炸了一次") });
    dispatchWindow("error", { message: "continueRun 之后又炸了一次" });
    expect(snapshot()).toBe(before);
    expect(env.navigated.filter((path) => path === "/game")).toHaveLength(1);
  });

  /**
   * 记录 25s 卡死定时器的挂载与摘除。
   * window 替身在调用时才会被查找，所以可以在这里临时包一层：
   * 只统计 delay === RESTORE_STALL_MS 的 setTimeout，以及所有 clearTimeout。
   */
  function trackStallTimer() {
    // 卡死定时器用的是全局 setTimeout（不是 window 上的那只），这里包全局的
    const g = globalThis as unknown as {
      setTimeout: (fn: () => void, ms?: number) => unknown;
      clearTimeout: (id: unknown) => void;
    };
    const scheduled: { ms: number; id: unknown }[] = [];
    const cleared: unknown[] = [];
    const realSet = g.setTimeout;
    const realClear = g.clearTimeout;
    g.setTimeout = (fn: () => void, ms?: number) => {
      const id = realSet(fn, ms);
      if (ms === store.RESTORE_STALL_MS) scheduled.push({ ms, id });
      return id;
    };
    g.clearTimeout = (id: unknown) => {
      cleared.push(id);
      return realClear(id);
    };
    return {
      scheduled,
      cleared,
      restore() {
        g.setTimeout = realSet;
        g.clearTimeout = realClear;
      },
    };
  }

  /** 还活着的 25s 卡死定时器数量：每次重新 arm 都会先 clear 掉旧的，正常只应有 1 个 */
  const liveStall = (track: ReturnType<typeof trackStallTimer>) =>
    track.scheduled.filter((item) => !track.cleared.includes(item.id)).length;

  it("② 恢复失败后监听与 25s 定时器都已清除（无残留回调）", () => {
    vi.useFakeTimers();
    const track = trackStallTimer();
    store.continueFromSave();
    store.attachGame(canvas, TestEngine);
    // 前置：恢复中确实挂上了两个窗口监听，且只有一个 25s 定时器在跑
    expect(hookCount()).toBe(2);
    expect(track.scheduled.length).toBeGreaterThan(0);
    expect(liveStall(track)).toBe(1);
    const pendingBefore = vi.getTimerCount();

    bridge.onResumeFailed?.("存档损坏：世界组件缺失");

    expect(store.hub.restore.stage).toBe("failed");
    expect(hookCount()).toBe(0);
    // 25s 卡死定时器被显式 clearTimeout 掉，待执行回调数正好少一个
    expect(liveStall(track)).toBe(0);
    expect(vi.getTimerCount()).toBe(pendingBefore - 1);
    // 之后即使把时间推过 25s，也不会有任何残留回调改变状态
    vi.advanceTimersByTime(store.RESTORE_STALL_MS + 1000);
    expect(store.hub.restore.stage).toBe("failed");
    expect(store.hub.restore.error).toBe("存档损坏：世界组件缺失");
    track.restore();
    vi.useRealTimers();
  });

  it("②b 收起遮罩（abort / dismiss）后监听与定时器都没有残留", () => {
    vi.useFakeTimers();
    const track = trackStallTimer();
    store.continueFromSave();
    store.attachGame(canvas, TestEngine);
    bridge.onResumeFailed?.("存档损坏");
    store.retryRestore(); // 重新开始一轮，守护必须重新挂上
    expect(store.hub.restore.active).toBe(true);
    expect(hookCount()).toBe(2);
    expect(liveStall(track)).toBe(1);
    const pendingBefore = vi.getTimerCount();

    store.abortRestore("手动停止等待");
    expect(store.hub.restore.stage).toBe("failed");
    expect(hookCount()).toBe(0);
    expect(liveStall(track)).toBe(0);
    expect(vi.getTimerCount()).toBe(pendingBefore - 1);

    // 收起遮罩（返回大厅）：同样不能留下任何守护
    store.dismissRestore();
    expect(store.hub.restore.stage).toBe("idle");
    expect(hookCount()).toBe(0);
    expect(liveStall(track)).toBe(0);
    track.restore();
    vi.useRealTimers();
  });

  it("③ 重复 begin / 多次阶段推进不会重复挂载监听或定时器", async () => {
    store.continueFromSave();
    store.continueFromSave(); // 第二次被 canStartRestore 挡住
    store.retryRestore(); // 非失败态，同样不生效
    store.attachGame(canvas, TestEngine);
    hud.menuBusy = true;
    await sleep(10);
    expect(store.hub.restore.stage).toBe("restoring");
    expect(store.hub.restore.attempt).toBe(1);
    // 每次阶段推进都会 syncRestoreGuards：必须幂等，不能叠成 2 份
    expect(hookCount()).toBe(2);
    expect(listeners.unhandledrejection).toHaveLength(1);
    expect(listeners.error).toHaveLength(1);

    // 收尾：走完成功收口，别把守护留给下一个用例
    hud.menuBusy = false;
    await sleep(10);
    expect(store.hub.restore.stage).toBe("idle");
    expect(hookCount()).toBe(0);
  });
});

/** R2-1 收窄作用域 / R2-2 换就绪判据 —— 每条都对应一个可被人为改坏的点 */
describe("恢复失败的相关性判定（R2-1）与就绪判据（R2-2）", () => {
  it("恢复窗口内的无关 rejection / 全局错误不会把成功的恢复判失败", async () => {
    startRestoring();
    // 模拟「恢复窗口内别处的异步」：来源是音频解码模块，与这次读档无关
    const unrelated = new Error("Failed to fetch https://cdn.example.com/beacon");
    unrelated.stack = "Error: beacon\\n    at decode (src/audio/decoder.ts:12:3)";
    dispatchWindow("unhandledrejection", { reason: unrelated });
    dispatchWindow("error", {
      message: "ResizeObserver loop completed with undelivered notifications",
      filename: "https://cdn.example.com/vendor.js",
    });
    expect(store.hub.restore.failure).toBeNull();

    hud.menuBusy = false;
    await sleep(10);
    expect(store.hub.restore.stage).toBe("idle");
    expect(store.hub.phase).toBe("game");
    expect(store.hub.session.active).toBe(true);
    expect(env.navigated).toContain("/game");
  });

  it("与恢复相关的未捕获异常仍然判失败（收窄后没有漏掉真实失败）", async () => {
    startRestoring();
    const reason = new Error("boom");
    reason.stack = "Error: boom\n    at loadLatest (src/game/save/service.ts:1:1)";
    dispatchWindow("unhandledrejection", { reason });
    hud.menuBusy = false;
    await sleep(10);
    expect(store.hub.restore.stage).toBe("failed");
    expect(store.hub.restore.error).toContain("boom");
    expect(env.navigated).not.toContain("/game");
  });

  it("hp = 0 的合法存档也能恢复成功（R2-2 的端到端证据）", async () => {
    startRestoring();
    hud.hp = 0;
    hud.menuBusy = false;
    await sleep(10);
    expect(store.hub.restore.stage).toBe("idle");
    expect(store.hub.phase).toBe("game");
    expect(store.hub.session.active).toBe(true);
    expect(env.navigated).toContain("/game");
  });
});
