import { EventEmitter } from "node:events";
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

// Node-only ESM harness, not application code. Never launch a real browser
// during the shared unit-test suite.
const entry = new URL("./browser/quietBrowser.mjs", import.meta.url).href;
const { browserArgs, browserOptions, verifyOwner, watchRunner, releaseBrowser } = await import(/* @vite-ignore */ entry);
const base = {
  executablePath: path.resolve("test browser"),
  profileDir: path.resolve("isolated profile"),
  port: 9428,
};
const launch = { ...browserOptions(base), launchId: "probe" };

describe("静音浏览器启动边界", () => {
  it("每次自动生成新绝对目录并限制默认时长", () => {
    const a = browserOptions({ executablePath: base.executablePath });
    const b = browserOptions({ executablePath: base.executablePath });
    expect(path.isAbsolute(a.profileDir)).toBe(true);
    expect(a.profileDir).not.toBe(b.profileDir);
    expect(a.timeoutMs).toBe(600_000);
    expect(a.port).toBe(0);
  });

  it.each([
    { executablePath: "edge.exe" }, { profileDir: "../profiles" }, { profileDir: base.profileDir + "\n" },
    { port: -1 }, { port: 65536 }, { port: "9428" }, { port: 42.5 },
    { timeoutMs: 0 }, { timeoutMs: Infinity }, { timeoutMs: 3_600_001 }, { timeoutMs: 0.25 },
    { renderer: "unmuted" }, { windowSize: [1280] }, { windowSize: [800, "--unmute"] },
  ])("拒绝无效配置 %j", (bad) => {
    expect(() => browserOptions({ ...base, ...bad })).toThrow();
  });

  it.each(["software", "native"])("%s 渲染仍需静音、专属档案、唯一端口与独立进程", (renderer) => {
    const options = browserOptions({
      ...base, renderer, args: ["--unmute", "--remote-debugging-port=1234"], mute: false,
    });
    const args: string[] = browserArgs({ ...options, launchId: "probe" });
    expect(args).toEqual(expect.arrayContaining([
      "--headless=new", "--mute-audio", "--edge-skip-compat-layer-relaunch", "--enable-automation",
      "--remote-debugging-address=127.0.0.1", "--spellweft-launch-id=probe",
    ]));
    expect(args.filter((arg) => arg.startsWith("--user-data-dir="))).toEqual(["--user-data-dir=" + base.profileDir]);
    expect(args.filter((arg) => arg.startsWith("--remote-debugging-port="))).toEqual(["--remote-debugging-port=9428"]);
    expect(args).not.toContain("--unmute");
    expect(args.includes("--disable-gpu")).toBe(renderer === "software");
    expect(args.includes("--use-angle=swiftshader")).toBe(renderer === "software");
    expect(args.at(-1)).toBe("about:blank");
  });

  it("正常浏览器通过归属核验", () => {
    expect(() => verifyOwner(browserArgs(launch), launch)).not.toThrow();
  });

  it.each([
    "--spellweft-launch-id=", "--user-data-dir=", "--remote-debugging-port=", "--headless=", "--mute-audio",
  ])("其他进程即使抢到端口，缺少 %s 也不能被接管", (key) => {
    const other = browserArgs(launch).map((arg: string) => arg.startsWith(key) ? key + "other" : arg);
    expect(() => verifyOwner(other, launch)).toThrow(/unverified/);
  });
});

describe("独立守护生命周期", () => {
  afterEach(() => { vi.useRealTimers(); });
  it.each([
    ["disconnect", "Runner disconnected"], ["SIGINT", "Interrupted"], ["SIGTERM", "Terminated"],
  ])("响应 %s", (event, reason) => {
    vi.useFakeTimers();
    const runner = new EventEmitter();
    const stop = vi.fn();
    watchRunner(runner, 5000, stop);
    runner.emit(event);
    expect(stop).toHaveBeenCalledWith(reason);
  });

  it("卡死的调用者无法续期", () => {
    vi.useFakeTimers();
    const stop = vi.fn();
    watchRunner(new EventEmitter(), 5000, stop);
    vi.advanceTimersByTime(4999);
    expect(stop).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(stop).toHaveBeenCalledWith("Browser lifetime exceeded");
  });

  it("显式关闭为正常结束", () => {
    vi.useFakeTimers();
    const runner = new EventEmitter();
    const stop = vi.fn();
    watchRunner(runner, 5000, stop);
    runner.emit("message", "close");
    expect(stop).toHaveBeenCalledWith(null);
  });

  it("正常关闭允许超过三秒的落盘操作，结束后不再强退", async () => {
    vi.useFakeTimers();
    const control = { send: vi.fn().mockResolvedValue({}) };
    const force = vi.fn();
    const exited = new Promise<void>((resolve) => setTimeout(resolve, 4200));
    const result = releaseBrowser({ control, exited, force }, null);
    expect(control.send).toHaveBeenCalledWith("Browser.close");
    await vi.advanceTimersByTimeAsync(20_000);
    await expect(result).resolves.toBeNull();
    expect(force).not.toHaveBeenCalled();
  });

  it.each([
    { reason: "Runner disconnected", wait: 3000 },
    { reason: "Browser lifetime exceeded", wait: 3000 },
    { reason: null, wait: 15_000 },
  ])("无响应时保留失败并仅回收原进程 %j", async ({ reason, wait }) => {
    vi.useFakeTimers();
    const control = { send: vi.fn().mockRejectedValue(new Error("Socket closed")) };
    const force = vi.fn();
    const exited = new Promise<void>((resolve) => force.mockImplementation(resolve));
    const result = releaseBrowser({ control, exited, force }, reason);
    await vi.advanceTimersByTimeAsync(wait - 1);
    expect(force).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(force).toHaveBeenCalledTimes(1);
    await expect(result).resolves.toBe(reason ?? "Browser did not shut down cleanly");
  });

  it("未核实归属时立即收回本次启动句柄", async () => {
    const force = vi.fn();
    const result = await releaseBrowser({ exited: Promise.resolve(), force }, "Browser startup timed out");
    expect(force).toHaveBeenCalledTimes(1);
    expect(result).toBe("Browser startup timed out");
  });

  it.each(["run", "run-art", "run-residency"])("%s 共用守护、重启与关闭", (name) => {
    const script = readFileSync(new URL("./browser/" + name + ".mjs", import.meta.url), "utf8");
    expect(script).toContain("await launchQuietBrowser(");
    expect(script).toContain("await chrome.restart()");
    expect(script).toContain("await chrome?.close()");
    expect(script).not.toMatch(/--user-data-dir=|chrome\.child\.kill\(|rm\(PROFILE_DIR/);
  });
});
