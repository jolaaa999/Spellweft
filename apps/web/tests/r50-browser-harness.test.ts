import { readFileSync } from "node:fs";
import path from "node:path";
import { runInNewContext } from "node:vm";
import { describe, expect, it, vi } from "vitest";

const entry = new URL("./browser/gameHarness.mjs", import.meta.url).href;
const { withGameServer, openAdventure, verifyMenu, verifyLoaded, waitForSavedMenu } = await import(/* @vite-ignore */ entry);
const webRoot = path.resolve("fake-web");
const url = "http://127.0.0.1:5351/";
const saved = { runId: "run.real", tick: 101, revision: 7 };
const current = { ...saved, menu: "none", hasSave: true };

function serverFixture() {
  const events: string[] = [];
  const server = {
    httpServer: { address: vi.fn(() => ({ address: "127.0.0.1", port: 5351 })) },
    listen: vi.fn(async () => { events.push("listen"); }),
    close: vi.fn(async () => { events.push("close"); }),
  };
  const create = vi.fn(async () => server);
  const task = vi.fn(async () => {
    events.push("run");
    await Promise.resolve();
    events.push("end");
    return 12;
  });
  return { events, server, create, task };
}

describe("验收进程拥有自己的 Vite 监听", () => {
  it("等待本次任务结束后才关闭指定地址", async () => {
    const { events, create, server, task } = serverFixture();
    const result = await withGameServer(webRoot, 5351, task, create);
    expect(result).toBe(12);
    expect(create).toHaveBeenCalledWith({
      root: webRoot, configFile: path.join(webRoot, "vite.config.ts"),
      server: { host: "127.0.0.1", port: 5351, strictPort: true }, logLevel: "error",
    });
    expect(task).toHaveBeenCalledWith(url, server);
    expect(events).toEqual(["listen", "run", "end", "close"]);
  });

  it("端口正被占用时拒绝接管或启动浏览器", async () => {
    const { create, task, server } = serverFixture();
    server.listen.mockRejectedValueOnce(new Error("EADDRINUSE"));
    await expect(withGameServer(webRoot, 5351, task, create)).rejects.toThrow("EADDRINUSE");
    expect(task).not.toHaveBeenCalled();
    expect(server.close).toHaveBeenCalledTimes(1);
  });

  it("监听地址和请求不一致时拒绝接管", async () => {
    const { create, task, server } = serverFixture();
    server.httpServer.address.mockReturnValueOnce({ address: "127.0.0.1", port: 5352 });
    await expect(withGameServer(webRoot, 5351, task, create)).rejects.toThrow("监听地址");
    expect(task).not.toHaveBeenCalled();
    expect(server.close).toHaveBeenCalledTimes(1);
  });

  it("浏览器启动失败或测试抛错后仍关闭自己的监听", async () => {
    const { create, task, server } = serverFixture();
    task.mockRejectedValueOnce(new Error("browser failed"));
    await expect(withGameServer(webRoot, 5351, task, create)).rejects.toThrow("browser failed");
    expect(server.close).toHaveBeenCalledTimes(1);
  });

  it.each([0, 8787, Number.NaN, 65536])("拒绝无效或账号服务端口 %s", async (port) => {
    const { create, task } = serverFixture();
    await expect(withGameServer(webRoot, port, task, create)).rejects.toThrow("端口");
    expect(create).not.toHaveBeenCalled();
  });
});

// Execute the exact page expression against a minimal DOM. No real servers,
// launchers, credentials, WebGL, or filesystem-backed game state in unit tests.
function portal(initial: "login" | "resume" | "cloud" | "suspended", firstTick = saved.tick,
                canFreeze = true, driftAfterFreeze = 0, rewardScreen = false) {
  let stage: string = initial;
  let typed = "";
  const actions: string[] = [];
  const button = (label: string, next: string, disabled = false, summary = "") => ({
    textContent: label, disabled,
    getAttribute: (key: string) => key === "aria-disabled" && disabled ? "true" : null,
    classList: { contains: (key: string) => key === "is-locked" && disabled },
    click: () => { actions.push(label); stage = next; },
    querySelector: (name: string) => name === ".entry-sub" ? { textContent: summary } : null,
  });
  const input = { disabled: false, focus: () => { dom.activeElement = input; } };
  const dom = {
    activeElement: null as unknown,
    querySelector(selector: string) {
      if (selector === "#nickname" && ["login", "cloud"].includes(stage)) return input;
      if (selector === ".menu-nav" && ["empty", "resume", "suspended"].includes(stage)) return {};
      if (selector === ".profile-name") return { textContent: "遗迹验收" };
      if (selector === ".profile-sub") return { textContent: "本地档案 · Lv.1" };
      if (selector === ".game-frame.is-hidden" && stage === "suspended") return {};
      if (selector === ".resume-card .resume-stats" && stage === "suspended") return { textContent: "击杀 5 停留 30s" };
      if (stage === "game" && [".game-frame", ".game-canvas"].includes(selector)) return {};
      if (stage === "game" && (rewardScreen
        ? ["#reward-title", ".cards button.card"].includes(selector) : selector === ".game-hint")) return {};
      return null;
    },
    querySelectorAll(selector: string) {
      if (selector === ".login-card button") {
        return [button(stage === "cloud" ? "注册并进入" : "以本地档案进入", "empty", typed.length < 2)];
      }
      if (selector === ".menu-nav .menu-entry") {
        return [
          button("开始冒险", "prepare"),
          button("继续冒险", "game", stage === "empty", stage === "suspended" ? "挂起的冒险" : "存档 · Tick 101 · 可继续"),
        ];
      }
      if (selector === ".gbtn" && stage === "prepare") return [button("进入遗迹", "game")];
      return [];
    },
  };
  const info = initial === "login"
    ? { menu: "none", hasSave: false, runId: null, revision: null }
    : current;
  // 回放监听先于真实继续按钮注册，只有游戏挂载后才能捕获第一帧。
  const pending: Array<() => void> = [];
  const frame = { stops: 0, freezes: 0, frozen: false };
  const game = {
    app: { autosave: { stop: () => { frame.stops++; } } },
    state: () => ({ run: { tick: firstTick + (frame.frozen ? driftAfterFreeze : 0), phase: rewardScreen ? "levelup" : "playing" } }),
    saves: {
      info: () => info,
      freeze: () => { frame.freezes++; frame.frozen = canFreeze; },
      frozen: () => frame.frozen,
    },
  };
  const window = { get __spellweft() { return ["game", "suspended"].includes(stage) ? game : undefined; } };
  const cdp = {
    send: async (method: string, params: { text?: string; expression?: string; urls?: string[]; url?: string }) => {
      if (method === "Target.createTarget") return { targetId: "target" };
      if (method === "Target.attachToTarget") return { sessionId: "session" };
      if (method === "Network.setBlockedURLs") actions.push("isolate " + params.urls?.join(","));
      if (method === "Page.navigate") actions.push("navigate " + params.url);
      if (method === "Input.insertText") typed = params.text ?? "";
      if (method === "Runtime.evaluate") {
        if (stage === "game") for (const draw of pending.splice(0)) draw();
        const value = await runInNewContext(params.expression!, {
          document: dom, window, location: { hash: "#/game" }, performance: { now: () => 0 },
          requestAnimationFrame: (f: () => void) => pending.push(f),
        });
        return { result: { value } };
      }
      return {};
    },
  };
  return { cdp, actions, frame };
}

describe("大厅建档、暂停与继续", () => {
  it("空档先输入昵称，使用真实本地入口和装配确认", async () => {
    const { cdp, actions } = portal("login");
    const page = await openAdventure(cdp, url);
    expect(actions).toEqual([
      "isolate http://127.0.0.1:8787/*", "navigate " + url, "以本地档案进入", "开始冒险", "进入遗迹",
    ]);
    expect(page.menu.disabled).toBe(true);
    expect(page.info.hasSave).toBe(false);
  });

  it("重启后只选继续，不另开冒险", async () => {
    const { cdp, actions } = portal("resume");
    const page = await openAdventure(cdp, url, saved);
    expect(actions).toEqual(["isolate http://127.0.0.1:8787/*", "navigate " + url, "继续冒险"]);
    expect(page.info).toEqual(current);
  });

  it("恢复三选一时不等待战斗中的暂停按钮，不重开、不代选", async () => {
    const { cdp, actions, frame } = portal("resume", saved.tick, true, 0, true);
    const page = await openAdventure(cdp, url, saved, { replay: true });
    expect(page.info).toEqual(current);
    expect(frame.freezes).toBe(1);
    expect(frame.frozen).toBe(true);
    expect(actions).toEqual(["isolate http://127.0.0.1:8787/*", "navigate " + url, "继续冒险"]);
  });

  it("回放在继续的首帧冻结当前存档，无需另一次读档", async () => {
    const { cdp, actions, frame } = portal("resume");
    const page = await openAdventure(cdp, url, saved, { replay: true });
    expect(page.info).toEqual(current);
    expect(actions).toEqual(["isolate http://127.0.0.1:8787/*", "navigate " + url, "继续冒险"]);
    expect(frame.freezes).toBe(1);
    expect(frame.frozen).toBe(true);
    expect(frame.stops).toBeGreaterThan(0);
  });

  it.each([
    { tick: saved.tick + 1, canFreeze: true, drift: 0 },
    { tick: saved.tick, canFreeze: false, drift: 0 },
    { tick: saved.tick, canFreeze: true, drift: 1 },
  ])("即使磁盘元数据正确，回放也拒绝错帧或未真正停住的状态 %j", async ({ tick, canFreeze, drift }) => {
    const { cdp, actions, frame } = portal("resume", tick, canFreeze, drift);
    await expect(openAdventure(cdp, url, saved, { replay: true })).rejects.toThrow("未捕获真实恢复帧");
    if (drift) expect(frame.frozen).toBe(true);
    expect(actions.filter(action => action === "继续冒险")).toHaveLength(1);
    expect(actions).not.toContain("开始冒险");
  });

  it("重新建档不能掩盖重启丢档", async () => {
    const { cdp, actions } = portal("login");
    await expect(openAdventure(cdp, url, saved)).rejects.toThrow("丢失本地档案");
    expect(actions).not.toContain("以本地档案进入");
  });

  it("即使登录页意外显示在线也不提交账号", async () => {
    const { cdp, actions } = portal("cloud");
    await expect(openAdventure(cdp, url)).rejects.toThrow("拒绝注册远程账号");
    expect(actions).not.toContain("注册并进入");
  });

  it("保存后同时检查真实记录和挂起态，不要求游戏内部菜单为 main", async () => {
    const { cdp } = portal("suspended");
    const result = await waitForSavedMenu(cdp, "session");
    expect(result.menu.suspended).toBe(true);
    expect(result.info.tick).toBe(saved.tick);
  });

  const menu = {
    hasStart: true, canStart: true, hasResume: true, disabled: false, canResume: true,
    suspended: false, summary: "存档 · Tick 101 · 可继续",
  };
  it("没有 aria-disabled 的空档不可判为合格", () => {
    expect(() => verifyMenu({ ...menu, canResume: false }, null)).toThrow("空档");
  });
  it("大厅提示与实际存档必须对应", () => {
    expect(() => verifyMenu({ ...menu, summary: "存档 · Tick 1010 · 可继续" }, saved)).toThrow("Tick");
    expect(() => verifyMenu({ ...menu, suspended: true }, saved)).toThrow("不可继续");
  });
  it.each([{ runId: "run.other" }, { revision: 6 }, { tick: 102 }, { hasSave: false }])("拒绝错误的恢复 %j", (bad) => {
    expect(() => verifyLoaded({ ...current, ...bad }, saved)).toThrow("不符");
  });
  it.each([
    { name: "run", saves: ["savedInfo", "finalSave"] },
    { name: "run-residency", saves: ["saveReport", "secondSave"] },
    { name: "run-art", saves: ["saved.report"] },
  ])("$name 走共用网页入口，保留同档重启与冻结对照", ({ name, saves }) => {
    const source = readFileSync(new URL("./browser/" + name + ".mjs", import.meta.url), "utf8");
    expect(source).toContain("await withGameServer(");
    const sessions = source.split("chrome = await chrome.restart();");
    expect(sessions).toHaveLength(saves.length + 1);
    for (const [index, report] of ["null", ...saves].entries()) {
      const visit = sessions[index];
      expect(visit).toContain("await openAdventure(chrome.cdp, url, " + report + ", { replay: true });");
      expect(visit.match(/await openAdventure\(/g)).toHaveLength(1);
      if (index && name !== "run") {
        expect(visit).toContain("window.__spellweft.saves.digest()");
        expect(visit).not.toContain("continueRunFrozen()");
      }
    }
    if (name === "run") expect(source).toContain("continueRunFrozen()");
    expect(source).not.toMatch(/node:child_process|shell:\s*true|taskkill|\.kill\(|saves\.startNewRun\(\)|\.deleteDatabase\(/);
  });
});
