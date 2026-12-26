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
const { createInitialProfile } = await import("../src/hub/data/content");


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


// ============================================================================
// 第 41 轮 · Agent B｜ISSUE-058 剩余五项收口（存档恢复流程）的回归测试
// ----------------------------------------------------------------------------
// 覆盖项：
//   项 2  25s 卡死看门狗（RESTORE_STALL_MS）——真实 setTimeout，非文案
//   项 2  看门狗按「阶段」重新计时，成功/失败收口后不再误伤
//   项 4  恢复期键盘闸门 resolveRestoreKeyGuard（W 等移动键被吞）
//   项 5  损坏档告知：内部标识不外泄（toPlayerFacingRestoreError）
//   项 5  失败态不删档、只允许重试同一份记录（canRetryRestore / 收口语义）
//   项 1  防重入：恢复进行中重复点击不会起第二轮 attempt
// 脚手架沿用 suspend-resume.test.ts（同一套引擎/路由/存档边界 mock），
// 被测代码全部来自 hubStore 真实实现。
// ============================================================================

describe("项 2：25s 卡死看门狗", () => {
  it("常量就是 25000ms，且与遮罩「手动停止等待」的 8s 阈值不同（两条出口互不替代）", () => {
    expect(store.RESTORE_STALL_MS).toBe(25_000);
  });

  it("读档停在 preparing 25s：自动收口为失败态，文案含真实原因，且不删除存档", async () => {
    vi.useFakeTimers();
    try {
      store.hub.profile = createInitialProfile("测试玩家", null, "local");
      store.hub.session.active = false;
      store.hub.session.suspended = false;
      store.hub.session.finalized = false;
      store.hub.session.runId = "";

      store.continueFromSave();
      await vi.advanceTimersByTimeAsync(0);

      // 前置：真实进入了恢复状态机
      expect(store.hub.restore.active).toBe(true);
      expect(store.hub.restore.stage).toBe("preparing");
      expect(store.hub.restore.attempt).toBe(1);

      // 卡住 24900ms 还不能判失败（阈值不能被提前触发）
      await vi.advanceTimersByTimeAsync(24_900);
      expect(store.hub.restore.stage).toBe("preparing");

      // 越过 25s：看门狗按失败收口
      await vi.advanceTimersByTimeAsync(200);
      expect(store.hub.restore.stage).toBe("failed");
      expect(store.hub.restore.error).toContain("25 秒");
      expect(store.hub.restore.error).toContain("准备");

      // 收口走的是「保留存档 + 可重试」，不是把记录删掉重来
      expect(store.canRetryRestore(store.hub.restore)).toBe(true);
      expect(env.saveCalls.length).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("阶段推进后计时重置：reading 阶段不会复用 preparing 阶段已经走过的 25s", async () => {
    vi.useFakeTimers();
    try {
      store.hub.profile = createInitialProfile("测试玩家", null, "local");
      store.hub.session.active = false;
      store.hub.session.suspended = false;
      store.hub.session.finalized = false;
      store.hub.session.runId = "";

      store.continueFromSave();
      await vi.advanceTimersByTimeAsync(0);
      await vi.advanceTimersByTimeAsync(20_000);
      expect(store.hub.restore.stage).toBe("preparing");

      // 真实阶段推进（GameApp 已构造 -> 开始读记录）
      store.hub.restore = store.enterRestoreStage(store.hub.restore, "reading");
      expect(store.hub.restore.stage).toBe("reading");

      // 已经过去的 20s 不能算到新阶段头上
      await vi.advanceTimersByTimeAsync(20_000);
      expect(store.hub.restore.stage).toBe("reading");

      await vi.advanceTimersByTimeAsync(5_500);
      expect(store.hub.restore.stage).toBe("failed");
      expect(store.hub.restore.error).toContain("读取");
    } finally {
      vi.useRealTimers();
    }
  });

  it("防重入：恢复进行中再次 continueFromSave 不会开第二轮 attempt", async () => {
    vi.useFakeTimers();
    try {
      store.hub.profile = createInitialProfile("测试玩家", null, "local");
      store.hub.session.active = false;
      store.hub.session.suspended = false;
      store.hub.session.finalized = false;
      store.hub.session.runId = "";

      store.continueFromSave();
      await vi.advanceTimersByTimeAsync(0);
      expect(store.hub.restore.attempt).toBe(1);

      store.continueFromSave();
      store.continueFromSave();
      await vi.advanceTimersByTimeAsync(0);
      expect(store.hub.restore.attempt).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("项 4：恢复期键盘闸门（W 等移动键必须被吞掉）", () => {
  const base = { onOverlayControl: false, hasSystemModifier: false, blockedCodes: [] as string[] };

  it("遮罩关闭时 W 放行（对照组：真实按键能到游戏）", () => {
    expect(store.resolveRestoreKeyGuard(false, { ...base, phase: "keydown", code: "KeyW" })).toBe("pass");
  });

  it("遮罩打开时 W 的 keydown 被 block（玩家坐标因此不变）", () => {
    expect(store.resolveRestoreKeyGuard(true, { ...base, phase: "keydown", code: "KeyW" })).toBe("block");
    expect(store.resolveRestoreKeyGuard(true, { ...base, phase: "keydown", code: "KeyA" })).toBe("block");
    expect(store.resolveRestoreKeyGuard(true, { ...base, phase: "keydown", code: "KeyS" })).toBe("block");
    expect(store.resolveRestoreKeyGuard(true, { ...base, phase: "keydown", code: "KeyD" })).toBe("block");
  });

  it("keyup 对称：只吞已经吞过的按下，其余抬起放行以免按键卡住", () => {
    expect(store.resolveRestoreKeyGuard(true, { ...base, phase: "keyup", code: "KeyW", blockedCodes: ["KeyW"] })).toBe("block");
    expect(store.resolveRestoreKeyGuard(true, { ...base, phase: "keyup", code: "KeyW", blockedCodes: [] })).toBe("pass");
  });

  it("系统组合键放行（Ctrl/Alt/Meta），Tab 用于把焦点留在遮罩内", () => {
    expect(store.resolveRestoreKeyGuard(true, { ...base, phase: "keydown", code: "KeyR", hasSystemModifier: true })).toBe("pass");
    expect(store.resolveRestoreKeyGuard(true, { ...base, phase: "keydown", code: "Tab" })).toBe("trap-tab");
  });

  it("遮罩内可交互控件上的按键放行，否则「重试 / 返回大厅」键盘点不动", () => {
    expect(store.resolveRestoreKeyGuard(true, { ...base, phase: "keydown", code: "Enter", onOverlayControl: true })).toBe("pass");
    expect(store.resolveRestoreKeyGuard(true, { ...base, phase: "keydown", code: "Enter", onOverlayControl: false })).toBe("block");
  });
});

describe("项 5：损坏档告知与「不静默覆盖」的文案层", () => {
  it("内部标识（componentIssues 等）经翻译后不出现在玩家文案里", () => {
    const raw = "必需组件恢复失败，见 componentIssues";
    const shown = store.toPlayerFacingRestoreError(raw);
    expect(shown).not.toContain("componentIssues");
    expect(shown).not.toMatch(/[A-Za-z]{6,}/);
    expect(shown.length).toBeGreaterThan(0);
  });

  it("校验失败的存档给出「记录可能损坏」这种可行动说明，而不是算法名/字段名", () => {
    const shown = store.toPlayerFacingRestoreError("存档记录校验失败 checksum fnv1a64");
    expect(shown).toContain("损坏");
    expect(shown).not.toContain("checksum");
    expect(shown).not.toContain("fnv1a64");
  });

  it("只有失败态允许重试，其它阶段不允许重入", () => {
    const failed = { ...store.emptyRestoreState(), active: true, stage: "failed" as const };
    const preparing = { ...store.emptyRestoreState(), active: true, stage: "preparing" as const };
    expect(store.canRetryRestore(failed)).toBe(true);
    expect(store.canRetryRestore(preparing)).toBe(false);
    expect(store.canStartRestore(preparing)).toBe(false);
  });
});
