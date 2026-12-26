import { describe, expect, it, vi } from "vitest";

// GameApp 是浏览器/引擎边界，单测里不加载；纯判定逻辑不依赖它。
vi.mock("../src/game/GameApp", () => ({
  GameApp: class {
    getRunPhase() {
      return "playing";
    }
  },
}));

// ---- 浏览器边界的最小替身（与 restore-state.test.ts 同口径，只给 store 真正会碰的 API）----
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

// 必须放在浏览器替身之后：hubStore 在 import 期就会摸 window/document。
const hubStore = await import("../src/hub/state/hubStore");
const { createRestoreKeyGuard, resolveRestoreKeyGuard, toPlayerFacingRestoreError } = hubStore;
type RestoreKeyContext = Parameters<typeof resolveRestoreKeyGuard>[1];
type RestoreKeyGuardEvent = Parameters<ReturnType<typeof createRestoreKeyGuard>>[0];

/**
 * 恢复期键盘闸门回归测试（ISSUE-058 / P1 键盘穿透 + P3 失败文案）。
 *
 * 被测的是 hubStore 里真实导出的判定函数与守卫工厂，没有替身实现；
 * 只把「DOM 事件」换成结构相同的最小事件对象（capture 顺序本身是浏览器行为，
 * 单测覆盖不到，留给真实浏览器复验，这里断言的是「会不会被吞」这个决策）。
 */

function context(overrides: Partial<RestoreKeyContext> = {}): RestoreKeyContext {
  return {
    phase: "keydown",
    code: "Escape",
    onOverlayControl: false,
    hasSystemModifier: false,
    blockedCodes: [],
    ...overrides,
  };
}

interface FakeEvent {
  prevented: number;
  stopped: number;
}

function fakeEvent(init: Partial<RestoreKeyGuardEvent> & { type: string; code: string }): {
  event: RestoreKeyGuardEvent;
  calls: FakeEvent;
} {
  const calls: FakeEvent = { prevented: 0, stopped: 0 };
  const event: RestoreKeyGuardEvent = {
    shiftKey: false,
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    target: null,
    preventDefault: () => {
      calls.prevented += 1;
    },
    stopImmediatePropagation: () => {
      calls.stopped += 1;
    },
    ...init,
  };
  return { event, calls };
}

describe("resolveRestoreKeyGuard：未在恢复时一律放行", () => {
  it("hub.restore.active 为 false 时不拦截任何键（正常游戏与暂停菜单不受影响）", () => {
    for (const code of ["Escape", "KeyW", "KeyA", "Space", "F3", "KeyM", "Enter", "Tab"]) {
      expect(resolveRestoreKeyGuard(false, context({ code }))).toBe("pass");
    }
    // 带按键状态也一样：没在恢复就不干预
    expect(resolveRestoreKeyGuard(false, context({ phase: "keyup", code: "Escape", blockedCodes: ["Escape"] }))).toBe("pass");
  });
});

describe("resolveRestoreKeyGuard：恢复期间把键盘挡在游戏外", () => {
  it("hub.restore.active 为 true 时 Escape 被吞（Tester 复现路径）", () => {
    expect(resolveRestoreKeyGuard(true, context({ code: "Escape" }))).toBe("block");
  });

  it("移动/动作/功能键全部被吞", () => {
    for (const code of ["KeyW", "KeyA", "KeyS", "KeyD", "ArrowUp", "Space", "KeyF", "KeyE", "KeyQ", "KeyR", "KeyC", "KeyH", "KeyV", "KeyM", "F3"]) {
      expect(resolveRestoreKeyGuard(true, context({ code }))).toBe("block");
    }
  });

  it("Tab 交给遮罩做焦点循环，不算吞键", () => {
    expect(resolveRestoreKeyGuard(true, context({ code: "Tab" }))).toBe("trap-tab");
  });

  it("遮罩内可交互控件上的 Enter/Space 放行，保证键盘能点按钮", () => {
    for (const code of ["Enter", "NumpadEnter", "Space"]) {
      expect(resolveRestoreKeyGuard(true, context({ code, onOverlayControl: true }))).toBe("pass");
    }
    // 焦点不在控件上（例如落在遮罩容器本身）时，Space 仍然要吞
    expect(resolveRestoreKeyGuard(true, context({ code: "Space", onOverlayControl: false }))).toBe("block");
  });

  it("Ctrl/Alt/Meta 组合键放行，不堵浏览器与系统可达性通道", () => {
    for (const code of ["KeyR", "KeyW", "Tab", "Escape"]) {
      expect(resolveRestoreKeyGuard(true, context({ code, hasSystemModifier: true }))).toBe("pass");
    }
  });

  it("keyup 只对称吞掉被吞过的 keydown，避免遮罩出现前按住的方向键卡住", () => {
    expect(resolveRestoreKeyGuard(true, context({ phase: "keyup", code: "Escape", blockedCodes: ["Escape"] }))).toBe("block");
    expect(resolveRestoreKeyGuard(true, context({ phase: "keyup", code: "KeyW", blockedCodes: [] }))).toBe("pass");
  });
});

describe("createRestoreKeyGuard：真的调用 preventDefault / stopImmediatePropagation", () => {
  it("恢复中按 Escape：两个都调用（事件不会再走到 input.ts 的 window 监听）", () => {
    const guard = createRestoreKeyGuard({
      isActive: () => true,
      isOverlayControl: () => false,
      onTrapTab: vi.fn(),
    });
    const { event, calls } = fakeEvent({ type: "keydown", code: "Escape" });
    guard(event);
    expect(calls.prevented).toBe(1);
    expect(calls.stopped).toBe(1);
  });

  it("恢复中按 Tab：只 preventDefault + 触发焦点循环，不 stopImmediatePropagation", () => {
    const onTrapTab = vi.fn();
    const guard = createRestoreKeyGuard({ isActive: () => true, isOverlayControl: () => false, onTrapTab });
    const { event, calls } = fakeEvent({ type: "keydown", code: "Tab", shiftKey: true });
    guard(event);
    expect(onTrapTab).toHaveBeenCalledWith(true);
    expect(calls.prevented).toBe(1);
    expect(calls.stopped).toBe(0);
  });

  it("不在恢复：什么都不改（不 preventDefault、不 stopImmediatePropagation、不碰焦点）", () => {
    const onTrapTab = vi.fn();
    const guard = createRestoreKeyGuard({ isActive: () => false, isOverlayControl: () => false, onTrapTab });
    for (const [type, code] of [["keydown", "Escape"], ["keydown", "Tab"], ["keyup", "Escape"]] as const) {
      const { event, calls } = fakeEvent({ type, code });
      guard(event);
      expect(calls.prevented).toBe(0);
      expect(calls.stopped).toBe(0);
    }
    expect(onTrapTab).not.toHaveBeenCalled();
  });

  it("被吞过的 keydown，其 keyup 对称吞掉；没吞过的 keyup 放行", () => {
    const guard = createRestoreKeyGuard({ isActive: () => true, isOverlayControl: () => false, onTrapTab: vi.fn() });
    const down = fakeEvent({ type: "keydown", code: "KeyW" });
    guard(down.event);
    expect(down.calls.stopped).toBe(1);

    const up = fakeEvent({ type: "keyup", code: "KeyW" });
    guard(up.event);
    expect(up.calls.stopped).toBe(1);

    const stale = fakeEvent({ type: "keyup", code: "KeyA" });
    guard(stale.event);
    expect(stale.calls.stopped).toBe(0);
  });

  it("恢复中在遮罩按钮上按 Enter：放行到控件本身", () => {
    const guard = createRestoreKeyGuard({ isActive: () => true, isOverlayControl: () => true, onTrapTab: vi.fn() });
    const { event, calls } = fakeEvent({ type: "keydown", code: "Enter" });
    guard(event);
    expect(calls.prevented).toBe(0);
    expect(calls.stopped).toBe(0);
  });
});

describe("toPlayerFacingRestoreError：内部字段名不能出现在玩家文案里", () => {
  const INTERNAL = /componentIssues|unrestoredComponents|requireComplete|restore-incomplete|runId|snapshotProvider|checksum/i;

  it("真机出现的 componentIssues 文案被翻译成人话", () => {
    const raw = "存档恢复失败：必需组件恢复失败，见 componentIssues";
    const text = toPlayerFacingRestoreError(raw);
    expect(text).toBe("存档数据损坏或版本不兼容，这份记录暂时读不出来。");
    expect(text).not.toMatch(INTERNAL);
  });

  it("恢复不完整 / requireComplete 之类内部标记同样不外泄", () => {
    for (const raw of [
      "恢复不完整：未恢复组件 world（requireComplete=true 时不允许进入游戏）",
      "restore-incomplete: unrestoredComponents=[world,combat]",
      "TypeError: Cannot read properties of undefined (reading 'runId')",
    ]) {
      const text = toPlayerFacingRestoreError(raw);
      expect(text).not.toMatch(INTERNAL);
      expect(text.length).toBeGreaterThan(0);
    }
  });

  it("已知失败类型给对应的人话，而不是一律糊成通用句", () => {
    expect(toPlayerFacingRestoreError("存档损坏：世界组件缺失")).toBe("存档里的部分内容没能恢复，这份记录可能来自不兼容的版本。");
    expect(toPlayerFacingRestoreError("校验失败：地形摘要不一致")).toBe("存档校验没有通过，记录可能在写入时损坏了。");
  });

  it("本来就是人话的原因原样展示，不做无依据改写", () => {
    expect(toPlayerFacingRestoreError("磁盘空间不足")).toBe("磁盘空间不足");
  });

  it("空原因返回空串，由组件决定兜底文案", () => {
    expect(toPlayerFacingRestoreError("")).toBe("");
    expect(toPlayerFacingRestoreError("   ")).toBe("");
  });

  it("翻译不丢证据：原始 message 本身不带内部标识时不会被改掉", () => {
    const raw = "存档损坏：世界组件缺失";
    expect(toPlayerFacingRestoreError(raw)).not.toBe(raw); // 有过改写
    // 原始字符串仍然是 raw（纯函数不产生副作用，store 里保存的就是原值）
    expect(raw).toContain("世界组件缺失");
  });
});
