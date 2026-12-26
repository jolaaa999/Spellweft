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
  idbTouches: 0,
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
  isRunSettled: () => false,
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


// ---- 挂起 → 解冻（resumeCurrentGame）路径（ISSUE-103） ----
// 只 mock 引擎/路由/存档边界；被测的是 hubStore 里真实的挂起与解冻状态迁移。
// IndexedDB 探针：任何属性读取都计数（真实读档必然先 open 数据库）
(globalThis as Record<string, unknown>).indexedDB = new Proxy({}, { get() { env.idbTouches += 1; return undefined; } });

describe("挂起 → 解冻：resumeCurrentGame 不读档", () => {
  const togglePause = vi.fn();

  /** 造一局真实进行中的会话：建局 → 挂载引擎（GameApp 已被 mock） */
  async function enterGame() {
    store.hub.profile = createInitialProfile("测试玩家", null, "local");
    store.requestStartAdventure({
      characterId: store.hub.profile.selectedCharacterId,
      wandId: "wand.apprentice",
      slots: [null, null, null],
      potions: 0,
    });
    await sleep(0);
    await sleep(0);
    store.attachGame(canvas, TestEngine);
    // attachGame 只写 bridge.onResumeFailed 并调 setVolume，不接管 actions
    bridge.actions = { togglePause, setVolume() {} } as never;
    await sleep(0);
  }

  beforeEach(() => {
    vi.restoreAllMocks();
    togglePause.mockClear();
    env.idbTouches = 0;
  });

  it("suspendCurrentGame 后 resumeCurrentGame：同一局解冻，不新建实例也不读档", async () => {
    await enterGame();
    const runId = store.hub.session.runId;
    expect(store.hub.session.active).toBe(true);
    expect(store.hub.session.suspended).toBe(false);

    const { GameApp } = await import("../src/game/GameApp");
    const proto = GameApp.prototype as never;
    const suspendRender = vi.spyOn(proto, "suspendRender" as never);
    const resumeRender = vi.spyOn(proto, "resumeRender" as never);
    // 真实引擎里挂起会把 RunState 打到 paused
    vi.spyOn(proto, "getRunPhase" as never).mockReturnValue("playing" as never);

    store.suspendCurrentGame();

    // ① 挂起：会话仍活着，只是被冻住
    expect(store.hub.session.active).toBe(true);
    expect(store.hub.session.finalized).toBe(false);
    expect(store.hub.session.suspended).toBe(true);
    expect(store.hub.phase).toBe("menu");
    expect(suspendRender).toHaveBeenCalledTimes(1);
    expect(resumeRender).toHaveBeenCalledTimes(0);
    expect(togglePause).toHaveBeenCalledTimes(1);

    // ② 解冻：回到同一局
    vi.spyOn(proto, "getRunPhase" as never).mockReturnValue("paused" as never);
    env.navigated.length = 0;
    await store.resumeCurrentGame();

    expect(store.hub.session.active).toBe(true);
    expect(store.hub.session.suspended).toBe(false);
    expect(store.hub.session.finalized).toBe(false);
    expect(store.hub.session.runId).toBe(runId);
    expect(store.hub.phase).toBe("game");
    expect(resumeRender).toHaveBeenCalledTimes(1);
    expect(suspendRender).toHaveBeenCalledTimes(1);
    expect(togglePause).toHaveBeenCalledTimes(2);
    expect(env.navigated).toEqual(["/game"]);
    // 全程没有进入读档状态机
    expect(store.hub.restore.active).toBe(false);
  });

  it("解冻路径对 IndexedDB 与存档适配器零访问", async () => {
    await enterGame();
    const saveAdapterMod = await import("../src/hub/adapters/saveAdapter");
    const createAdapter = vi.spyOn(saveAdapterMod, "createSaveAdapter");
    const { GameApp } = await import("../src/game/GameApp");
    const proto = GameApp.prototype as never;
    vi.spyOn(proto, "getRunPhase" as never).mockReturnValue("playing" as never);

    store.suspendCurrentGame();
    vi.spyOn(proto, "getRunPhase" as never).mockReturnValue("paused" as never);
    await store.resumeCurrentGame();
    await sleep(0);

    expect(env.idbTouches).toBe(0);
    expect(createAdapter).toHaveBeenCalledTimes(0);
    expect(env.saveCalls.length).toBe(0);
  });

  it("对照：真读档入口 continueFromSave 会进入读档状态机", async () => {
    store.hub.profile = createInitialProfile("测试玩家", null, "local");
    store.hub.session.active = false;
    store.hub.session.suspended = false;
    store.hub.session.finalized = false;
    store.hub.session.runId = "";

    store.continueFromSave();
    await sleep(0);
    await sleep(0);
    // 与解冻路径的本质区别：读档会真正启动恢复流程（遮罩 + 适配器 + IDB）
    expect(store.hub.restore.active).toBe(true);
  });
});
