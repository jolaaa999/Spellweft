/**
 * render-check 连跑 N 轮（ISSUE-20261029-118：验收口径 = 连跑 ≥12 次全绿）
 *
 * 用法：
 *   node src/vfx/tests/render-check-repeat.mjs           # 默认 12 轮
 *   node src/vfx/tests/render-check-repeat.mjs 15        # 自定义轮数
 *
 * 为什么需要它：
 * 1. 旧口径「连跑 5 次 62/62」在 10% 单轮失败率下**约有 41% 概率被蒙过去**（0.9^5 ≈ 59% 全绿），
 *    手写 PowerShell 循环既容易漏记失败轮，也没人会把失败断言名抄下来；
 * 2. **基线独立性**（ISSUE-20261029-117 → ISSUE-20261030-132 彻底重做）：基线**不在被测分支上**。
 *    本脚本从 refs/heads/gate/vfx-render-baseline 的 gate/vfx-render-baseline.json 读基线，
 *    该分支从 main 分出、不含 apps/web/src/vfx/tests/**，因此被审代码的任何提交都改不动它。
 *    基线记录被批准提交 + 测试文件 blob + 断言名称清单 + 三份指纹 + 审批记录，自带 selfHash。
 *    旧实现把 REVIEWED_BASE_REV 常量写在本文件里，实测「改断言 + 改这一行」2 个提交即自洽，
 *    所以那个常量与 RENDER_CHECK_BASE_REV 覆盖入口**已删除**（传了直接 exit 2）。
 *
 * 本轮的硬性收紧：
 *  A. **基线只能来自 gate 分支**（ISSUE-20261030-132）：本脚本启动时先做一次前置校验，
 *     基线缺失 / selfHash 不符 / 文件 blob 不符 / 断言清单不符 / 覆盖变量被设置 → exit 2，
 *     且**一轮都不跑**（跑出全绿也不能证明什么）。
 *     更新规则（写死流程）：只有总控/集成负责人在该轮独立审核结论为「通过」后，才允许往
 *     gate 分支提交新的基线文件；提交信息必须写「基线更新：<旧 approvedCommit> → <新>，依据 <审核记录>」。
 *     开发方在自己的改动未过审前**不得**更新基线 —— 本地自测请用开发探索模式（不设 VFX_ACCEPTANCE），
 *     那种跑法标 baseline=embedded，本脚本拒绝采信。
 *  B. **stderr 里的崩溃必须判该轮失败**：Node 在 exit 监听器里抛出的异常**不改变退出码**
 *     （ffa0b77 实测：每轮 62/62 + exit 0，stderr 里却有 ReferenceError 堆栈，口径②除
 *     RESULT 行数外全部被跳过）。只数 exit 与失败行是抓不到的，所以这里另外扫 stderr：
 *     出现未捕获异常栈 / auditGate 崩溃标记 → 该轮红。
 *  C. **RESULT 自报的指纹必须等于基线**：不依赖被测脚本自核，避免「脚本内部自洽」就过。
 *
 * D. **日志必须有自己的命名空间**（TMP-tester5-20261030-02）：旧实现把每轮日志写成
 *    `<%TEMP%>/vfx-render-repeat/round-01.log` 这类**固定文件名**——同一台机器第二次调用就覆盖上一次
 *    的证据，而且目录里还留着别的提交写的 round-05.log（62 条断言、旧指纹），很容易被当成"本轮"证据。
 *    现在每次运行写进 `<TEMP>/vfx-render-repeat/round-<基线前8位>-<yyyyMMdd-HHmmss>/` 子目录，
 *    启动时打印该目录**绝对路径**；同名目录已存在（同一秒内重复启动）直接报错退出，绝不覆盖。
 *
 * 判定（每轮）：
 *   · exit 码 === 0；
 *   · 没有失败断言行；
 *   · RESULT 行恰好一条，baseline=env，且 names/body/script 与基线三指纹逐字相等；
 *   · stderr 里没有未捕获异常栈，也没有「门禁自核崩溃」标记。
 *
 * 最后一行是汇总：REPEAT total=N passed=M failed=K（exit 0 当且仅当 M === N）；
 * 任何一轮失败都会打印原因与日志路径 —— 不许用重跑抹掉（脚本本身不改判据、不重试）。
 *
 * 端口：默认 5301/9401 与 5303/9403 两对轮转（VFX_RENDER_PORTS 可覆盖），
 * 保证上一轮的 vite / 浏览器进程完全退出之前不会撞端口。
 */
import { spawn, execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { analyze } from "./acceptance-digest.mjs";
import { DEFAULT_BASELINE_REF, readBaseline, repoRootOf, validateBaseline } from "./acceptance-baseline.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const rounds = Number(process.argv[2] ?? 12);
if (!Number.isFinite(rounds) || rounds < 1) {
  console.error("用法：node render-check-repeat.mjs <轮数>（默认 12）");
  process.exit(2);
}

const SCRIPT = path.join(here, "render-check.mjs");
const GIT_PATH = process.env.GIT_EXE ?? "git";

/**
 * 外部基线（ISSUE-20261030-132）：**必须来自被测分支之外**。
 *
 * 旧实现把 REVIEWED_BASE_REV 常量写在本文件里 —— 而本文件就在被审分支上。
 * 独立 Reviewer 实测两条绕过：削弱断言 + 改这一行 = 2 个提交即自洽；
 * RENDER_CHECK_BASE_REV=<削弱版 SHA> = 0 个提交，只多打一行 ⚠ 照旧 exit 0。
 * 把常量搬到同分支另一个文件**不算修复**（那仍是自证），所以常量整个删除。
 *
 * 现在基线只从 refs/heads/gate/vfx-render-baseline 的 gate/vfx-render-baseline.json 读：
 * 被测分支不包含该文件，被审代码的任何提交都改不动它；基线自带 selfHash + 审批记录 +
 * 被批准提交 + 文件 blob + 断言清单；改基线必须往 gate 分支提交，diff 会被独立审核看到。
 */
const BASELINE_REF = process.env.RENDER_CHECK_BASELINE_REF ?? DEFAULT_BASELINE_REF;
if (process.env.RENDER_CHECK_BASE_REV !== undefined) {
  console.error("✘ 拒绝运行：RENDER_CHECK_BASE_REV 已删除（ISSUE-20261030-132）。");
  console.error("  基线只能由 gate 分支的基线文件决定，不支持用环境变量指向别的提交。");
  process.exit(2);
}

let BASELINE;
let baselineAnalysis;
{
  let repoRoot;
  try {
    repoRoot = repoRootOf(GIT_PATH, here);
    BASELINE = readBaseline(GIT_PATH, repoRoot, BASELINE_REF);
    const scriptRel = path.relative(repoRoot, SCRIPT).split(path.sep).join("/");
    const digestRel = path.relative(repoRoot, path.join(here, "acceptance-digest.mjs")).split(path.sep).join("/");
    const verdict = validateBaseline({
      baseline: BASELINE.baseline,
      repoRoot,
      gitExe: GIT_PATH,
      scriptRelPath: scriptRel,
      digestRelPath: digestRel,
      scriptSource: fs.readFileSync(SCRIPT, "utf8"),
      // 本脚本自己也在门禁链上：放松连跑判定不需要碰被测脚本，所以 repeat 的 blob 也必须被钉住
      extraFilePaths: [path.relative(repoRoot, fileURLToPath(import.meta.url)).split(path.sep).join("/")],
    });
    if (verdict.problems.length > 0) {
      console.error("✘ 外部基线不可信，拒绝开跑（exit 2，测试未执行）：");
      for (const problem of verdict.problems) console.error("  · " + problem);
      console.error("  基线 ref：" + BASELINE_REF);
      process.exit(2);
    }
    baselineAnalysis = verdict.facts.live;
  } catch (error) {
    console.error("✘ 取不到外部基线（" + BASELINE_REF + "）：" + (error instanceof Error ? error.message : String(error)));
    console.error("  验收口径要求 gate 分支里存在经批准的基线文件；拒绝退回「脚本内常量」自证。");
    process.exit(2);
  }
}
const BASE_REV = BASELINE.rev;
console.log("▶ 外部基线 ref=" + BASELINE.ref);
console.log("  基线提交 " + BASE_REV);
console.log("  approvedCommit=" + BASELINE.baseline.approvedCommit + " approvedBy=" + BASELINE.baseline.approvedBy + " approvedAt=" + BASELINE.baseline.approvedAt);
console.log("  批准记录 " + BASELINE.baseline.approvalRecord);
console.log("  基线指纹 names=" + baselineAnalysis.namesDigest + " body=" + baselineAnalysis.bodyDigest + " script=" + baselineAnalysis.sourceDigest + "（" + baselineAnalysis.count + " 条断言）");

/**
 * 本轮的日志目录（TMP-tester5-20261030-02）：
 *   <TEMP>/vfx-render-repeat/round-<基线前8位>-<yyyyMMdd-HHmmss>/
 * 为什么带基线 SHA 前缀：不同提交、不同基线的日志一眼可分，不会被误当成本轮证据。
 * 为什么带时间戳：同名目录不存在才继续，重复调用不会覆盖上一轮的证据链。
 * 目录已存在（同一秒内第二次启动）一律报错退出，不做任何覆盖或续写。
 */
function localStamp(date) {
  const pad = (value) => String(value).padStart(2, "0");
  return (
    date.getFullYear() + pad(date.getMonth() + 1) + pad(date.getDate()) +
    "-" + pad(date.getHours()) + pad(date.getMinutes()) + pad(date.getSeconds())
  );
}
const LOG_ROOT = path.resolve(process.env.TEMP ?? process.env.TMP ?? ".", "vfx-render-repeat");
fs.mkdirSync(LOG_ROOT, { recursive: true });
const RUN_DIR = path.join(LOG_ROOT, "round-" + BASE_REV.slice(0, 8) + "-" + localStamp(new Date()));
try {
  // recursive: false ⇒ 目录已存在时抛 EEXIST，而不是静默复用
  fs.mkdirSync(RUN_DIR);
} catch (error) {
  console.error("✘ 日志目录已存在，拒绝覆盖：" + RUN_DIR);
  console.error("  （同一秒内重复启动？等一秒再跑；旧的 round-*.log 一律当历史证据，不当本轮证据。）");
  process.exit(2);
}
console.log("▶ 本轮日志目录（绝对路径）：" + RUN_DIR);

/**
 * 端口：逐轮在给定端口对之间轮转（默认 5301/9401 与 5303/9403）。
 * 为什么不是每轮 +2：占用端口需要事先授权，轮转已经能给上一轮留出一整轮的时间退出。
 */
const PORT_PAIRS = (process.env.VFX_RENDER_PORTS ?? "5301:9401,5303:9403")
  .split(",")
  .map((pair) => pair.split(":").map((value) => Number(value.trim())))
  .filter((pair) => pair.length === 2 && pair.every((value) => Number.isFinite(value)));
if (PORT_PAIRS.length === 0) {
  console.error("VFX_RENDER_PORTS 必须形如 5301:9401,5303:9403");
  process.exit(2);
}


/**
 * 未捕获异常栈的特征行：`    at foo (file:line:col)`。
 * 只用来抓「脚本在 exit 阶段崩了但退出码没变」这类假绿（见文件头 B 段）。
 * stdout 与正常 stderr 都不会出现这种形状的行 —— 命中即判该轮失败。
 */
const STACK_FRAME = /^\s+at\s+(?:async\s+)?[^\s(]*\s*\(?[^\s()]*:\d+:\d+\)?\s*$/;
/** 门禁自核崩溃标记（render-check.mjs 在 exit 监听器里捕获到异常时写入 stderr） */
const AUDIT_CRASH_MARK = "✘ 门禁自核崩溃";

/** RESULT 行 → { 键: 值 } */
function parseResultFields(line) {
  const fields = {};
  if (!line || !line.startsWith("RESULT ")) return fields;
  for (const token of line.slice("RESULT ".length).trim().split(/\s+/)) {
    const eq = token.indexOf("=");
    if (eq > 0) fields[token.slice(0, eq)] = token.slice(eq + 1);
  }
  return fields;
}

/** 逐轮跑一次：返回该轮的全部判据原料 */
function runOnce(round) {
  const [port, debugPort] = PORT_PAIRS[(round - 1) % PORT_PAIRS.length];
  const env = {
    ...process.env,
    VFX_RENDER_PORT: String(port),
    VFX_DEBUG_PORT: String(debugPort),
    // 验收模式：由 render-check.mjs 自己去 gate 分支读基线并校验；**不再注入指纹**
    // （注入指纹等于让被测脚本信任调用方给的期望值，正是 ISSUE-20261030-132 要断开的自证链）
    VFX_ACCEPTANCE: "1",
  };
  // 日志落在本轮专属目录里（见文件头 D 段）：不同运行之间不会互相覆盖
  const stem = "round-" + String(round).padStart(2, "0");
  const logPath = path.join(RUN_DIR, stem + ".log");
  const errPath = path.join(RUN_DIR, stem + ".err.log");
  process.stdout.write("[" + port + "/" + debugPort + "] ");
  const out = fs.createWriteStream(logPath);
  const errStream = fs.createWriteStream(errPath);
  const startedAt = Date.now();
  const child = spawn(process.execPath, [SCRIPT], { cwd: path.resolve(here, "../../.."), env, stdio: ["ignore", "pipe", "pipe"] });
  child.stdout.pipe(out);
  // stderr **单独**落盘：崩溃检测只看它，避免把 stdout 里的普通输出误判成异常栈
  child.stderr.pipe(errStream);
  return new Promise((resolve) => {
    child.on("exit", (code) => {
      out.end();
      errStream.end();
      // 等两个文件流 flush 完再读（否则可能读到半截日志）
      setTimeout(() => {
        const log = fs.readFileSync(logPath, "utf8");
        const stderr = fs.readFileSync(errPath, "utf8");
        const lines = log.split(/\r?\n/);
        const failedNames = lines
          .filter((line) => line.trim().startsWith("✘ ") && !line.includes("门禁判定失败") && !line.includes("脚本中断"))
          .map((line) => line.trim().replace(/^✘ /, "").split(" — ")[0]);
        const problems = lines.filter((line) => line.trim().startsWith("- ")).map((line) => line.trim());
        const resultLines = lines.filter((line) => line.startsWith("RESULT "));
        const resultLine = resultLines.length === 1 ? resultLines[0] : (resultLines[0] ?? "(没有 RESULT 行)");
        // 崩溃检测：未捕获异常栈 / 门禁自核崩溃标记（两者都不改变退出码，必须单独抓）
        const crashLines = stderr
          .split(/\r?\n/)
          .filter((line) => STACK_FRAME.test(line) || line.includes(AUDIT_CRASH_MARK));
        resolve({
          exit: code,
          ms: Date.now() - startedAt,
          failedNames,
          problems,
          resultLine,
          resultCount: resultLines.length,
          resultFields: parseResultFields(resultLine),
          crash: crashLines.length > 0 ? crashLines.slice(0, 3).join(" ｜ ") : null,
          logPath,
          errPath,
        });
      }, 150);
    });
  });
}

/** 判定单轮：返回失败原因数组（空数组 = 该轮绿） */
function judgeRound(result) {
  const reasons = [];
  if (result.exit !== 0) reasons.push("exit=" + result.exit);
  if (result.failedNames.length > 0) reasons.push("失败断言 " + result.failedNames.join("；"));
  if (result.resultCount !== 1) reasons.push("RESULT 行数 " + result.resultCount + "（必须恰好 1 条）");
  if (result.crash) reasons.push("stderr 有未捕获异常/自核崩溃：" + result.crash);
  const fields = result.resultFields;
  if (result.resultCount === 1) {
    // 验收口径：基线必须来自 gate 分支（baseline=gate），且 RESULT 自报的 base 必须等于本轮实际用的基线提交
    if (fields.baseline !== "gate") reasons.push("baseline=" + fields.baseline + "（验收必须是 gate）");
    const expectedBase = BASE_REV.slice(0, 8);
    if (fields.base !== expectedBase) reasons.push("RESULT base=" + (fields.base ?? "缺失") + " ≠ 本轮基线 " + expectedBase);
    if (fields.names !== baselineAnalysis.namesDigest) reasons.push("names " + fields.names + " ≠ 基线 " + baselineAnalysis.namesDigest);
    if (fields.body !== baselineAnalysis.bodyDigest) reasons.push("body " + fields.body + " ≠ 基线 " + baselineAnalysis.bodyDigest);
    if (fields.script !== baselineAnalysis.sourceDigest) reasons.push("script " + fields.script + " ≠ 基线 " + baselineAnalysis.sourceDigest);
    if (fields.failed !== "0") reasons.push("RESULT 里 failed=" + fields.failed);
  }
  return reasons;
}

const history = [];
for (let round = 1; round <= rounds; round += 1) {
  process.stdout.write("▶ 第 " + round + "/" + rounds + " 轮 … ");
  const result = await runOnce(round);
  const reasons = judgeRound(result);
  history.push({ ...result, reasons });
  // 轮间留一点时间让 vite / 浏览器进程彻底退出（端口轮转只是兜底，不是替代）
  await new Promise((resolve) => setTimeout(resolve, 2000));
  const ok = reasons.length === 0;
  console.log((ok ? "✔ 绿" : "✘ 红") + "（" + Math.round(result.ms / 1000) + "s，exit=" + result.exit +
    "，baseline=" + (result.resultFields.baseline ?? "?") + "，stderr=" + (result.crash ? "有异常栈" : "干净") + "）");
  if (!ok) {
    console.log("    " + result.resultLine);
    for (const line of result.problems.slice(0, 8)) console.log("    " + line);
    for (const reason of reasons) console.log("    判红原因：" + reason);
    console.log("    日志：" + result.logPath + " / " + result.errPath);
  }
}

const green = history.filter((entry) => entry.reasons.length === 0).length;
const reds = history.filter((entry) => entry.reasons.length > 0);
console.log("");
console.log("逐轮记录（exit / 耗时 / baseline / stderr / 失败断言）：");
for (let index = 0; index < history.length; index += 1) {
  const entry = history[index];
  console.log(
    "  R" + (index + 1) + " exit=" + entry.exit + " " + Math.round(entry.ms / 1000) + "s" +
      " baseline=" + (entry.resultFields.baseline ?? "?") +
      " stderr=" + (entry.crash ? "异常栈" : "干净") +
      (entry.failedNames.length > 0 ? " 失败：" + entry.failedNames.join("；") : " 失败：无"),
  );
}
if (reds.length > 0) {
  console.log("");
  console.log("✘ 失败轮的关键门禁问题（原样保留，不许重跑抹掉）：");
  for (const entry of reds) {
    console.log("  · " + entry.resultLine);
    for (const reason of entry.reasons.slice(0, 6)) console.log("    判红原因：" + reason);
    for (const line of entry.problems.slice(0, 6)) console.log("    " + line);
  }
}
console.log("");
console.log("日志目录（绝对路径）：" + RUN_DIR);
console.log("REPEAT total=" + history.length + " passed=" + green + " failed=" + (history.length - green));
process.exitCode = green === history.length ? 0 : 1;
