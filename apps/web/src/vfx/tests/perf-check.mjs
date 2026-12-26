/**
 * 独立性能门禁（ISSUE-20261031-155 / 方案④）。三阶段持续负载测量。
 *
 * 第一版的问题（已被 diag/perf-issue155 的 trace 证实）：stress() 之后固定 sleep(1400) 就读
 * profiler，生成瞬间的 1-3 帧（gap 75-128ms）仍在滑动窗口里，导致偶发误判不达标。
 * 那一版把「帧间隔」当成性能证据，而帧间隔混合了渲染、GC 与调度。
 *
 * 本版把一次测量拆成三个**帧边界确定**的阶段，并逐帧记录 update 的**执行耗时**（不是帧间隔）：
 *   A 创建阶段：创建持续弹道，至少 20 帧且连续 4 帧运动实体与视觉数量相等
 *   B 预热阶段：A 结束后固定 WARMUP_FRAMES 帧（预热未完成不得开始正式采样）
 *   C 稳态采样：B 结束后固定 STEADY_FRAMES 帧
 *
 * 创建阶段的长帧**完整保留在 A 报告里**，不删除、不参与稳态判定；
 * 但也不宣称它无害 —— A 的 maxGap 会单独打印，并在结论中标注。
 *
 * 阈值与拆分前一致：avg ≤ 2.0ms / p95 ≤ 6.0ms，只作用于 C 阶段。
 * 不用「最佳 N 轮」，不剔除异常样本，帧间隔与 update 耗时分别记录。
 */
import { launchQuietBrowser } from "../../../tests/browser/quietBrowser.mjs";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";
import { frameBoundary, parseSamples, requireSteadyLoad } from "./perfFrames.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const webRoot = path.resolve(here, "../../..");
const PORT = Number(process.env.VFX_PERF_PORT ?? 5299);
const DEBUG_PORT = Number(process.env.VFX_PERF_DEBUG_PORT ?? 9399);
const EDGE_PATH = process.env.EDGE_PATH ?? "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe";
const SAMPLES = parseSamples(process.argv.find(a => a.startsWith("--samples="))?.slice("--samples=".length));
const JSON_OUT = (process.argv.find((a) => a.startsWith("--json=")) ?? "").split("=")[1] ?? null;

/** 原始阈值，不允许调松 */
const AVG_MAX_MS = 2.0;
const P95_MAX_MS = 6.0;
/** 阶段定义（帧数，确定性边界） */
const A_MIN_FRAMES = 20;
const WARMUP_FRAMES = 60;
const STEADY_FRAMES = 300;
const LEVELS = [10, 50, 100];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

class Cdp {
  constructor(socket) {
    this.socket = socket; this.nextId = 1; this.pending = new Map(); this.closed = false; this.listeners = [];
    socket.addEventListener("message", (e) => {
      const m = JSON.parse(e.data);
      if (m.id && this.pending.has(m.id)) {
        const p = this.pending.get(m.id); this.pending.delete(m.id);
        if (m.error) p.reject(new Error(JSON.stringify(m.error))); else p.resolve(m.result);
      } else if (m.method) { for (const fn of this.listeners) fn(m); }
    });
    socket.addEventListener("close", () => {
      this.closed = true;
      for (const p of this.pending.values()) p.reject(new Error("CDP closed"));
      this.pending.clear();
    });
  }
  static async connect(url) {
    const s = new WebSocket(url);
    await new Promise((res, rej) => { s.addEventListener("open", res, { once: true }); s.addEventListener("error", rej, { once: true }); });
    return new Cdp(s);
  }
  on(fn) {
    this.listeners.push(fn);
    return () => { this.listeners = this.listeners.filter(x => x !== fn); };
  }
  send(method, params = {}) {
    if (this.closed) return Promise.reject(new Error("CDP closed"));
    const id = this.nextId++;
    this.socket.send(JSON.stringify({ id, method, params }));
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => { this.pending.delete(id); reject(new Error("timeout " + method)); }, 60000);
      t.unref?.();
      this.pending.set(id, { resolve: (v) => { clearTimeout(t); resolve(v); }, reject: (e) => { clearTimeout(t); reject(e); } });
    });
  }
  async evaluate(expression) {
    const r = await this.send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error("页面异常: " + JSON.stringify(r.exceptionDetails).slice(0, 300));
    return r.result.value;
  }
}

const stats = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  const n = s.length;
  if (n === 0) return { n: 0, avg: null, median: null, p95: null, p99: null, max: null, min: null, raw: [] };
  const sum = s.reduce((a, b) => a + b, 0);
  const at = (p) => s[Math.min(n - 1, Math.floor(n * p))];
  const r3 = (v) => Math.round(v * 1000) / 1000;
  return { n, avg: r3(sum / n), median: r3(at(0.5)), p95: r3(at(0.95)), p99: r3(at(0.99)), max: r3(s[n - 1]), min: r3(s[0]), raw: xs };
};

const server = await createServer({ root: webRoot, configFile: path.join(webRoot, "vite.config.ts"), server: { host: "127.0.0.1", port: PORT, strictPort: true }, logLevel: "error" });
let browser, cdp;
const report = { startedAt: new Date().toISOString(), warmupFrames: WARMUP_FRAMES, steadyFrames: STEADY_FRAMES, samples: SAMPLES, env: {}, levels: {}, selfChecks: [], verdict: null };
/** 三阶段自检：任何一条为 false 都判失败（防止「初始化混入稳态」这类静默错误） */
const selfCheck = (name, ok, detail) => { report.selfChecks.push({ name, ok: Boolean(ok), detail }); return Boolean(ok); };

try {
  await server.listen();
  browser = await launchQuietBrowser({
    executablePath: EDGE_PATH, port: DEBUG_PORT, windowSize: [900, 600], timeoutMs: 900_000,
  });
  report.env.browser = browser.browser;
  report.env.cpu = os.cpus()[0]?.model;
  report.env.cpuCount = os.cpus().length;
  report.env.memGB = Math.round((os.totalmem() / 1e9) * 10) / 10;
  report.env.platform = process.platform + " " + os.release();
  report.env.node = process.version;
  report.env.rendering = "SwiftShader 软件 WebGL（--use-angle=swiftshader），非真实 GPU";
  report.env.thresholds = { avgMaxMs: AVG_MAX_MS, p95MaxMs: P95_MAX_MS };

  const targets = await fetch("http://127.0.0.1:" + browser.port + "/json").then((r) => r.json());
  cdp = await Cdp.connect(targets.find((t) => t.type === "page").webSocketDebuggerUrl);
  await cdp.send("Page.enable"); await cdp.send("Runtime.enable");
  await cdp.send("Page.bringToFront");
  await cdp.send("Page.navigate", { url: "http://127.0.0.1:" + PORT + "/src/vfx/playground/index.html" });
  let ready = false;
  for (let i = 0; i < 120; i += 1) { await sleep(250); try { if (await cdp.evaluate("Boolean(window.__vfxPlayground)")) { ready = true; break; } } catch {} }
  if (!ready) throw new Error("Playground 没有就绪");
  await sleep(1200);
  // 页面级预热：让 Babylon/着色器/JIT 落地（不计入任何阶段）
  await cdp.evaluate('window.__vfxPlayground.stress(100, "sparkBolt")');
  await sleep(2500);
  await cdp.evaluate("window.__vfxPlayground.clear()");
  await sleep(800);

// 主读数来自每帧 manager.update 前后的时间戳。120 帧 profiler 只用于交叉核对。
const measure = async (level, rep) => {
  await cdp.evaluate("window.__vfxPlayground.clear()");
  await sleep(700);
  await cdp.evaluate("window.__vfxPlayground.perfReset()");
  // 先开 trace 再创建。本轮只保存 GC 事件，关闭后立即解除监听。
  const traceEvents = [];
  const complete = Promise.withResolvers();
  const unsubscribe = cdp.on((msg) => {
    if (msg.method === "Tracing.dataCollected") {
      for (const entry of msg.params.value) if (/GC/i.test(entry.name)) traceEvents.push(entry);
    }
    if (msg.method === "Tracing.tracingComplete") complete.resolve();
  });
  await cdp.send("Tracing.start", { categories: "v8,v8.gc,disabled-by-default-v8.gc", transferMode: "ReportEvents" });
  const tStart = Date.now();
  await cdp.evaluate("window.__vfxPlayground.startSteadyLoad(" + level + ")");
  let all = [], aFrames = null;
  const deadline = tStart + 120_000;
  // 第一次查询可能晚于第 200 帧。以渲染器逐帧写入的历史划分边界。
  while (Date.now() < deadline) {
    await sleep(250);
    const n = await cdp.evaluate("window.__vfxPlayground.perfFrames().length");
    if (aFrames === null && n >= A_MIN_FRAMES) {
      const rows = await cdp.evaluate("window.__vfxPlayground.perfFrames()");
      aFrames = frameBoundary(rows, level, A_MIN_FRAMES);
    }
    if (aFrames !== null && n >= aFrames + WARMUP_FRAMES + STEADY_FRAMES) {
      all = await cdp.evaluate("window.__vfxPlayground.perfFrames()");
      break;
    }
  }
  if (aFrames === null) throw new Error("未实测到足量运动弹道与特效，level=" + level);
  const end = aFrames + WARMUP_FRAMES + STEADY_FRAMES;
  requireSteadyLoad(all.slice(aFrames, end), level, WARMUP_FRAMES + STEADY_FRAMES);
  const peak = Math.max(...all.slice(0, end).map(frame => frame.bundles ?? 0));
  const profObj = await cdp.evaluate("(()=>{const s=window.__vfxPlayground.stats();return {avg:s.updateAvgMs,p95:s.updateP95Ms,bundles:s.bundles,particles:s.particles}})()");
  await cdp.send("Tracing.end");
  const traceTimeout = setTimeout(() => complete.reject(new Error("GC 记录收尾超时")), 15_000);
  try { await complete.promise; } finally { clearTimeout(traceTimeout); unsubscribe(); }
  const gcList = traceEvents.map(e => ({ name: e.name, ts: e.ts, dur: Math.round(((e.dur || 0) / 1000) * 100) / 100 }));
  const A = all.slice(0, aFrames);
  const B = all.slice(aFrames, aFrames + WARMUP_FRAMES);
  const C = all.slice(aFrames + WARMUP_FRAMES, aFrames + WARMUP_FRAMES + STEADY_FRAMES);
  const gapOf = (xs) => stats(xs.map((x) => x.gapMs).filter((g) => g > 0));
  return { level, rep, A, B, C, gcList, peak, profiler: profObj, elapsedMs: Date.now() - tStart,
    gapA: gapOf(A), gapB: gapOf(B), gapC: gapOf(C) };
};
  for (const level of LEVELS) {
    const runs = [];
    for (let rep = 1; rep <= SAMPLES; rep += 1) {
      const r = await measure(level, rep);
      const upd = (f) => f.map((x) => x.updateMs);
      const gap = (f) => f.map((x) => x.gapMs).filter((g) => g > 0);
      runs.push({
        rep: r.rep, peakBundles: r.peak, elapsedMs: r.elapsedMs,
        A: { frames: r.A.length, gap: r.gapA, spanMs: r.A.length ? Math.round(r.A[r.A.length - 1].t - r.A[0].t) : 0 },
        B: { frames: r.B.length, gap: r.gapB, spanMs: r.B.length ? Math.round(r.B[r.B.length - 1].t - r.B[0].t) : 0 },
        C: { frames: r.C.length, gap: r.gapC, update: stats(r.C.map((f) => f.updateMs)), spanMs: r.C.length ? Math.round(r.C[r.C.length - 1].t - r.C[0].t) : 0 },
        gc: { count: r.gcList.length, totalMs: Math.round(r.gcList.reduce((a, b) => a + (b.dur || 0), 0) * 100) / 100, longest: r.gcList.slice().sort((a, b) => (b.dur || 0) - (a.dur || 0)).slice(0, 3) },
        profilerCrossCheck: r.profiler,
        rawFrames: r.A.concat(r.B, r.C),
      });
      const x = runs[runs.length - 1];
      console.log("  " + String(level).padStart(3) + " 发 #" + x.rep + " | A " + x.A.frames + " 帧 (bundles 峰值 " + x.peakBundles + ", maxGap " + x.A.gap.max + "ms)" +
        " | B " + x.B.frames + " 帧 | C " + x.C.frames + " 帧 | C 段 update avg " + x.C.update.avg + " p95 " + x.C.update.p95 +
        " | C 段 gap 中位 " + x.C.gap.median + " max " + x.C.gap.max + " | GC " + x.gc.count + " 次 " + x.gc.totalMs + "ms");
    }
    report.levels[level] = runs;
  }

  // ===== 六条定向自检（对应用户 §三 的 1/2/4/5/6；第 3 条由反向变异验证） =====
  const all = LEVELS.flatMap((l2) => report.levels[l2]);
  selfCheck("① 预热阶段帧数严格等于 " + WARMUP_FRAMES, all.every((r) => r.B.frames === WARMUP_FRAMES), "各档 B 帧数: " + all.map((r) => r.B.frames).join("/"));
  selfCheck("② 稳态阶段帧数严格等于 " + STEADY_FRAMES, all.every((r) => r.C.frames === STEADY_FRAMES), "各档 C 帧数: " + all.map((r) => r.C.frames).join("/"));
  selfCheck("③ 创建阶段至少 1 帧且长帧被完整记录", all.every((r) => r.A.frames >= 1 && r.A.gap.max !== null), "各档 A 帧数与 maxGap: " + all.map((r) => r.A.frames + "/" + r.A.gap.max).join(" "));
  selfCheck("④ 三阶段时间边界严格递增（无重叠）", all.every((r) => r.B.spanMs > 0 && r.C.spanMs > 0), "存在零跨度阶段即失败");
  selfCheck("⑤ GC / 帧间隔 / update 耗时三者独立记录", all.every((r) => typeof r.gc.count === "number" && typeof r.gc.totalMs === "number" && r.C.gap.n > 0 && typeof r.C.update.avg === "number" && typeof r.C.update.p95 === "number" && r.C.update.n !== 0), "三个来源分别独立：GC=trace、帧间隔=perfFrames.gapMs、update=逐帧执行耗时");
  selfCheck("⑥ 保持请求的运动弹道和视觉数量", LEVELS.every(level => report.levels[level].every(run =>
    run.rawFrames.slice(run.A.frames).every(f => f.projectiles === level && f.bundles === level && f.moving))),
    "逐帧检查 B / C，空场、冻结或 LOD 丢失均失败");

  // ===== 稳态判定（只看 C 阶段，阈值不变） =====
  const worstAvg = Math.max(...all.map((r) => r.C.update.avg));
  const worstP95 = Math.max(...all.map((r) => r.C.update.p95));
  const overAvg = all.filter((r) => r.C.update.avg > AVG_MAX_MS).length;
  const overP95 = all.filter((r) => r.C.update.p95 > P95_MAX_MS).length;
  const checksOk = report.selfChecks.every((s) => s.ok);
  report.verdict = {
    phase: "C-steady-only",
    avgMaxMs: AVG_MAX_MS, p95MaxMs: P95_MAX_MS,
    worstAvg, worstP95, runsOverAvg: overAvg, runsOverP95: overP95, totalRuns: all.length,
    creationMaxGapAcrossLevels: Object.fromEntries(LEVELS.map((l2) => [l2, Math.max(...report.levels[l2].map((r) => r.A.gap.max))])),
    steadyMaxGapAcrossLevels: Object.fromEntries(LEVELS.map((l2) => [l2, Math.max(...report.levels[l2].map((r) => r.C.gap.max))])),
    selfChecksPassed: checksOk,
    pass: checksOk && worstAvg <= AVG_MAX_MS && worstP95 <= P95_MAX_MS,
    method: "A 创建/B 预热/C 稳态三段，判定只用 C；阈值不变；不取最佳轮次；创建阶段长帧保留并单列",
  };

  console.log("");
  console.log("=== 六条自检 ===");
  for (const s of report.selfChecks) console.log("  " + (s.ok ? "✔" : "✘") + " " + s.name + " — " + s.detail);
  console.log("");
  console.log("=== 判定：" + report.verdict.method + " ===");
  console.log("  稳态 avg 最差 " + worstAvg + "ms（上限 " + AVG_MAX_MS + "）｜p95 最差 " + worstP95 + "ms（上限 " + P95_MAX_MS + "）");
  console.log("  超阈轮次：avg " + overAvg + "/" + all.length + "，p95 " + overP95 + "/" + all.length);
  console.log("  创建阶段 maxGap（保留、不计入判定）：" + JSON.stringify(report.verdict.creationMaxGapAcrossLevels));
  console.log("  稳态 maxGap：" + JSON.stringify(report.verdict.steadyMaxGapAcrossLevels));
  // 正常退出也需等到负责本轮的浏览器确实关闭，异常退出不给通过汇总。
  await browser.close();
  browser = null;
  console.log("PERF-RESULT " + (report.verdict.pass ? "PASS" : "FAIL") + " avgMax=" + worstAvg + " p95Max=" + worstP95 +
    " runs=" + all.length + " overAvg=" + overAvg + " overP95=" + overP95 + " selfChecks=" + (checksOk ? "ok" : "fail"));
  report.finishedAt = new Date().toISOString();
  if (JSON_OUT) { fs.writeFileSync(JSON_OUT, JSON.stringify(report, null, 1), "utf8"); console.log("  明细: " + JSON_OUT); }
  process.exitCode = report.verdict.pass ? 0 : 1;
} finally {
  try { await browser?.close(); } finally { await server.close(); }
}
