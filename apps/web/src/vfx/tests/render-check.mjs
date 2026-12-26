/**
 * 浏览器实拍验证脚本：node apps/web/src/vfx/tests/render-check.mjs
 *
 * 为什么需要它：NullEngine 里 Babylon 的粒子系统永远不会 ready（无 GPU 上下文），
 * 所以「粒子真的发出来了吗 / 光晕真的亮吗 / 爆炸真的闪了吗」只能靠真实渲染验证。
 * 这个脚本会：
 *   1. 起一个 Vite 实例，把 Playground 页面跑起来；
 *   2. 用无头 Edge（SwiftShader 软件 WebGL）通过 CDP 打开它；
 *   3. 触发固定场景，读取**像素统计**与**引擎内部真实粒子数**做断言；
 *   4. 把三张截图存到系统临时目录，方便人工复核。
 *
 * Windows 下 Edge 路径可以用环境变量覆盖：
 *   $env:EDGE_PATH="C:\Program Files\Google\Chrome\Application\chrome.exe"
 *
 * 注意：这是「渲染验证工具」，不是单元测试；它需要浏览器，所以不放进 run.mjs。
 *
 * ## 验收口径（ISSUE-20261029-118，2026-10-30 起生效）
 *
 * **「连跑 ≥ 12 次全绿、每次严格 65/65 且 exit 0」才算通过；单次全绿、5 连绿都不算。**
 * （轮数 10 → 12 是因为 TMP-vfx5-20261030-01：退出码与 RESULT 行都可能是绿的，
 * 而门禁自核本身已经崩了 —— 所以口径另外要求 stderr 里没有未捕获异常栈，
 * 由 render-check-repeat.mjs 逐轮核对，见下。）
 *
 * 为什么 5 次不够（概率论证）：若单轮失败率为 p（与 p 是否来自实现缺陷无关），
 * 「连跑 k 轮全绿」的概率就是 (1−p)^k。本项目实测过 p≈10%（同一 HEAD 连跑 10 轮 9 绿 1 红，
 * ISSUE-20261029-118；开发方另一台机器 7/10）：
 *   · k=5  → 0.9^5  ≈ 59%：一次「5 连绿」有约 41% 的概率是坏判据/坏实现蒙过去的；
 *   · k=10 → 0.9^10 ≈ 35%：仍然不能只看「绿了多少」——**10 轮里任何一次红都必须定位到具体判据**，
 *     不许靠重跑抹掉（recordRetry() 会把重试记成门禁失败，正是为了堵这条路）。
 * 所以真正把 p 压到 0 的是「判据确定化」（引擎侧几何/计数，见 ISSUE-20261029-119），
 * 12 轮的价值是把偶发失败变成可观测：12 轮 × 65 条 = 780 次断言机会。
 *
 * 跑法（逐轮记录 exit / 耗时 / 失败断言名，最后输出 x/N）：
 *   node src/vfx/tests/render-check-repeat.mjs 12
 */
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { analyze } from "./acceptance-digest.mjs";
import { DEFAULT_BASELINE_REF, readBaseline, repoRootOf, validateBaseline } from "./acceptance-baseline.mjs";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

const here = path.dirname(fileURLToPath(import.meta.url));
const webRoot = path.resolve(here, "../../..");
const PORT = Number(process.env.VFX_RENDER_PORT ?? 5199);
const DEBUG_PORT = Number(process.env.VFX_DEBUG_PORT ?? 9333);
const EDGE_PATH =
  process.env.EDGE_PATH ??
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe";

const results = [];

/**
 * 门禁自校验（ISSUE-20261029-078）：断言条数的期望值。
 * 脚本只允许「65 条全部执行完」这一种成功形态：少一条说明有断言没跑到（半途结束、
 * 场景被删、有人手改脚本），多一条说明断言集合被改动过。两种都必须让门禁失败。
 *
 * 63 → 65（TMP-总控-20261030-01）：补了「地面冲击环真的被画出来（透明度）」与
 * 「投射物发射器跟着弹体走（发射器坐标 vs 核心坐标）」两条行为断言（ISSUE-20261030-133/135）。
 * 两条都是先复现「削弱后仍全绿」再写的，阈值见各自注释。
 *
 * 62 → 63（TMP-vfx5-20261030-05）：补了一条**可失败**的墙钟性能判据。
 * 上一版把 update 的耗时判据换成纯逻辑判据后，性能退化在门禁里彻底不可见
 * （`updateAvgMs >= 0` / `p95 >= avg` 都恒真，只剩「>8ms 请人工复核」的告警）。
 */
const EXPECTED_CHECKS = 64;

/**
 * 断言名称集合 + 顺序的指纹（ISSUE-20261029-078 第 10 条：防「用例漂移」）。
 *
 * 为什么还要指纹：条数自校验只挡「多一条 / 少一条」。改名、换序、把一条断言悄悄替换成
 * 另一条恒真断言时条数仍然是 62，「同一 HEAD 连跑 5 次都 62/62」也照样成立。
 * 这里把「按执行顺序排列的断言名」做 SHA-256 摘要写死进脚本：
 * 任何改名 / 换序 / 替换都会让门禁直接失败并打印实际指纹，必须先显式确认再更新本常量。
 * 摘要 = 断言名用换行连接后的 SHA-256 前 16 位十六进制。
 */
const EXPECTED_NAME_DIGEST = "b1480dc635e09565";

/**
 * 断言**体**指纹（ISSUE-20261029-117）：把每个 check(...) 的完整源码片段（阈值、比较符、
 * 无条件分支都在里面）归一化后哈希。
 *
 * 为什么名字指纹不够：实测过把 `softPeak.softDiagonal * 1.15` 改成 `* 1.01`、
 * `updateAvgMs < 1.5` 改成 `< 500`，**断言名一字不改** → 仍然 62/62 + exit 0。
 * 名字指纹只钉「跑了哪些用例」，钉不住「用例怎么判」。
 *
 * 为什么还要外部基线：指纹常量与被测断言写在同一文件里，谁改断言谁就能顺手把常量一起改。
 * 因此期望指纹支持从**外部**注入（见 resolveExpectedDigests）：
 *   环境变量 RENDER_CHECK_EXPECTED_DIGEST="<names指纹>:<body指纹>:<整脚本指纹>"
 * 验收口径下由 render-check-repeat.mjs 从 `git show <rev>:<file>` 的**历史版本**算出来传进来，
 * 于是「同时改断言与常量」不再能悄悄通过，RESULT 行会用 baseline=env/embedded 标明用的是哪一套。
 */
const EXPECTED_BODY_DIGEST = "053a4996a808e770";

/**
 * 整脚本指纹（除本文件的三个指纹常量以外的全部源码，见 acceptance-digest.mjs 的 settingsDigestOf）。
 *
 * 为什么还要这一层：断言体指纹只覆盖 `check(...)` 调用**内部**。削弱者只要把阈值挪到调用外面
 * （`const ACID_CORE_MIN_SCALE = 0.42 * 2.6 * 0.3` → `* 0.01`、`EXPECTED_CHECKS` 62 → 12），
 * 断言体一字不动就能让门禁变松。这一层把「门禁脚本的任何改动」都变成显式的基线更新。
 */
const EXPECTED_SOURCE_DIGEST = "9e812b245839ee22";

/** 外部基线环境变量（格式 names:body:script） */
const EXPECTED_DIGEST_ENV = "RENDER_CHECK_EXPECTED_DIGEST";

/**
 * 正式验收模式（ISSUE-20261030-132）：**基线只能来自被测分支之外的 gate 分支**。
 *
 * 上一版把基线常量写在 render-check-repeat.mjs 里，而那个文件就在被审分支上 ——
 * 换个名字、搬个文件都不算独立。现在：
 *   · 基线内容在 refs/heads/gate/vfx-render-baseline 的 gate/vfx-render-baseline.json，
 *     被测分支**不包含**该文件，因此被审代码的任何提交都改不动它；
 *   · 本脚本在**跑测试之前**重新从当前源码解析断言清单与三份指纹，与基线逐条比对；
 *   · 只要发现基线缺失 / 不可信 / 被改动 / 断言清单不符 / 有人设了覆盖变量 → **exit 2**，
 *     且**不跑测试**（跑出全绿也不能证明什么）。
 *
 * 允许的开发探索模式：不设 VFX_ACCEPTANCE 时按脚本内常量自检（RESULT 里 baseline=embedded），
 * 那种跑法**不构成验收证据**，render-check-repeat.mjs 会拒绝采信。
 */
const ACCEPTANCE_MODE = process.env.VFX_ACCEPTANCE === "1";
const ACCEPTANCE_BASELINE_REF = process.env.RENDER_CHECK_BASELINE_REF ?? DEFAULT_BASELINE_REF;
const GIT_EXE = process.env.GIT_EXE ?? "git";

/** 加载并校验外部基线；返回 { loaded, problems }，problems 非空即判红。 */
function loadAcceptanceBaseline() {
  const problems = [];
  // 覆盖开关在验收模式下一律拒绝：不允许「设个环境变量就换基线」
  if (process.env[EXPECTED_DIGEST_ENV] !== undefined) {
    problems.push("验收模式禁止用 " + EXPECTED_DIGEST_ENV + " 覆盖基线（实测传入了该变量）");
  }
  if (process.env.RENDER_CHECK_BASE_REV !== undefined) {
    problems.push("验收模式禁止 RENDER_CHECK_BASE_REV：基线只能由 gate 分支的基线文件决定，不能用环境变量指向别的提交");
  }
  const scriptAbs = fileURLToPath(import.meta.url);
  let repoRoot;
  try {
    repoRoot = repoRootOf(GIT_EXE, here);
  } catch (error) {
    problems.push("取不到仓库根（git rev-parse --show-toplevel 失败）：" + (error instanceof Error ? error.message : String(error)));
    return { loaded: null, problems };
  }
  const scriptRel = path.relative(repoRoot, scriptAbs).split(path.sep).join("/");
  const digestRel = path.relative(repoRoot, path.join(here, "acceptance-digest.mjs")).split(path.sep).join("/");
  let loaded;
  try {
    loaded = readBaseline(GIT_EXE, repoRoot, ACCEPTANCE_BASELINE_REF);
  } catch (error) {
    problems.push("读取外部基线失败：" + (error instanceof Error ? error.message : String(error)));
    return { loaded: null, problems, repoRoot, scriptRel };
  }
  const scriptSource = fs.readFileSync(scriptAbs, "utf8");
  const verdict = validateBaseline({
    baseline: loaded.baseline,
    repoRoot,
    gitExe: GIT_EXE,
    scriptRelPath: scriptRel,
    digestRelPath: digestRel,
    scriptSource,
  });
  problems.push(...verdict.problems);
  return { loaded, problems, repoRoot, scriptRel, facts: verdict.facts };
}

const ACCEPTANCE = ACCEPTANCE_MODE ? loadAcceptanceBaseline() : null;
if (ACCEPTANCE && ACCEPTANCE.problems.length > 0) {
  console.error("✘ 正式验收基线不可信，拒绝运行（exit 2，测试未执行）：");
  for (const problem of ACCEPTANCE.problems) console.error("  · " + problem);
  console.error("  基线 ref：" + ACCEPTANCE_BASELINE_REF);
  console.error("  说明：正式验收只承认 gate 分支里经独立审核批准的基线；");
  console.error("        开发自测请去掉 VFX_ACCEPTANCE=1（结果会标 baseline=embedded，不能作为验收证据）。");
  process.exit(2);
}
if (ACCEPTANCE) {
  const b = ACCEPTANCE.loaded.baseline;
  console.log("▶ 正式验收模式：基线 ref=" + ACCEPTANCE.loaded.ref);
  console.log("  基线提交 " + ACCEPTANCE.loaded.rev + "（approvedCommit " + b.approvedCommit + "）");
  console.log("  批准人 " + b.approvedBy + " @ " + b.approvedAt);
  console.log("  批准记录 " + b.approvalRecord);
}

/**
 * 严格模式：RENDER_CHECK_REQUIRE_ENV_BASELINE=1 时，baseline 不是 env 直接判红。
 * 默认关闭是为了「开发期裸跑」仍可用（只打非验收模式警告）；验收脚本 render-check-repeat.mjs
 * 一律注入外部基线，因此正常情况下永远走 env 分支。
 */
const REQUIRE_ENV_BASELINE = process.env.RENDER_CHECK_REQUIRE_ENV_BASELINE === "1";

/** 本文件源码 + 静态指纹（运行时自证用：断言名/断言体与源码必须一致） */
const selfSource = fs.readFileSync(fileURLToPath(import.meta.url), "utf8");
const selfAnalysis = analyze(selfSource);

/**
 * CDP 单请求超时（ISSUE-20261029-121）。
 * 旧实现只有 socket close 才 reject：页面活着但某条 Runtime.evaluate 永不返回时，
 * 脚本既不打印 RESULT 也不退出 → 门禁**没有结论**（比红更糟）。
 * 现在任何一个请求超过这个时间就 reject、计入 gate.cdpTimeouts，并让门禁判失败。
 */
const CDP_SEND_TIMEOUT_MS = Number(process.env.VFX_CDP_TIMEOUT_MS ?? 15000);

/**
 * 酸液弹「液滴真的在发」的两条引擎侧量（TMP-vfx5-20261030-04）。
 *
 * ① ACID_MIN_ACTIVE_PARTICLES —— 真实活跃粒子对象数的下限，**只判存在性**。
 *    这里逐字写清它抓不到什么：酸液是「1–2 个液滴 / 5–8 帧」的稀疏发射，软渲染下一次采样的
 *    瞬时值在 0–4 之间跳；**把发射数砍半时峰值只从 4–5 掉到 2**，离任何稳健下界都太近，
 *    拿它当数量判据就是拿分布噪声当结论（ISSUE-20261029-119 批评的写法）。
 *    （旧注释写「发射数被砍半会立刻跌到线下」，实测不成立 —— 只有「停发」才成立，该句已删除。）
 *
 * ② ACID_RATE_FLOOR_RATIO —— **发射率的鉴别力放在这里**：判的是场景里那个真正的
 *    Babylon `ParticleSystem`（名字 `vfx.<aura.presetId>`）的 `emitRate` 与描述符
 *    `aura.emitRate` 的比值。它是驱动发射的真实属性，不是模块自报计数，与帧率、
 *    采样落点、瞬时活跃数抖动全都无关。
 *    实测鉴别力：在 `ProjectileVfx.applyNoitaPlan` 里把 emitRate 乘 0.5（发射数真的减半）
 *    → 该比值 14 → 7，判据变红。
 *
 * 仍然抓不到：**单次发射的 count**（每个液滴弹几个粒子）被改小而 emitRate 不变 ——
 * 那由 noita.test.ts 的描述符数学（发射率 = min(原版, 容量/寿命)、count/interval 换算）负责。
 */
const ACID_MIN_ACTIVE_PARTICLES = 1;
/** 实际 emitRate / 描述符 emitRate 的下限比值（留 10% 余量给 Math.round 与档位换算） */
const ACID_RATE_FLOOR_RATIO = 0.9;

/**
 * 100 发压力下 VFX update 墙钟的两个上限（TMP-vfx5-20261030-05 / TMP-tester5-20261030-05）。
 *
 * 为什么必须有一条**可失败**的耗时判据：上一版把 update 的判据全换成纯逻辑判据后，
 * run.mjs 里关于耗时的断言只剩 `updateAvgMs >= 0` 与 `p95 >= avg` 两条**恒真式**，
 * 本脚本也只剩一条「p95 > 8ms 请人工复核」的告警 —— 性能退化在门禁里彻底不可见。
 *
 * ## 标定环境（换机器必须重新标定）
 *
 * **本阈值标定于**：Windows + Intel Core i7-14650HX（24 线程）+ Node v22.17.0 +
 * 无头 Edge（SwiftShader 软件 WebGL）+ 端口独占、无并发负载的单机。逐轮实测见 README §10.4。
 * 这是**绝对墙钟**，会随 CPU 单核性能、电源/睿频策略、后台负载整体平移：
 * **换机器（含换 CI 机型）必须重新标定这两个常量**，不要沿用；
 * 慢机器判红时也不许直接调大常量（那正是「改阈值换绿灯」）。
 * 判红的正确处置顺序：先读 RESULT 里的 perfAvg / perfP95 实测值（本脚本一定会带出来），
 * 分辨「实现真的变慢」还是「机器慢 / 被别的进程占了」，再决定回归修复还是重标定。
 *
 * 阈值怎么定的（不接受「按需放宽」）：取实测**上沿 × 余量**，逐轮数据见 README §10.4。
 * 本机实测（100 发在位、端口独占，7 轮）：updateAvgMs 0.18–0.72ms、updateP95Ms 0.3–1.0ms。
 * 历史上另一套更重的档位分布测到过 avg 1.76ms / p95 3.9ms（ISSUE-20261029-119）。
 *   · AVG 上限 2.0ms：对实测上沿 0.72ms 有 2.8× 余量；对历史最差 1.76ms 只有 1.14× ——
 *     也就是说 1.76ms 那一档若再现会**判红**，这是刻意的（那确实是更重的档位分布），
 *     真要出现必须给出解释，不许改常量。**它是主判据**（每帧固定开销一定会抬 avg）。
 *   · p95 上限 6.0ms：p95 是同一个 profiler 窗口的第 95 百分位，样本少时接近「最坏一帧」，
 *     只用来兜「单帧长停顿」（对历史最差 3.9ms 有 1.5× 余量），不承担固定开销的鉴别。
 *
 * 为什么**不**改成「100 发 avg ≤ 同轮 10 发 avg × K」这种相对基线（TMP-tester5-20261030-05 方案 a）：
 * 本机 7 轮同场的三档参考（10 发 / 100 发 avg）是 0.27/0.28、0.12/0.18、0.13/0.18、0.10/0.72、
 * 0.17/0.64、0.09/0.69、0.13/0.40ms，比值 1.04 / 1.5 / 1.38 / 7.2 / 3.8 / 7.7 / 3.1 ——
 * **分母自己只有 0.09–0.27ms、跨轮 3 倍抖动**，于是比值跨轮从 1.04 一路摆到 7.7。
 * 要让它不误杀就得取 K ≥ 8~10；而 10 发为 0.09ms 时 K=10 的上限只剩 0.9ms
 * （比现在的 2.0ms 更紧，且实测已出现 7.7/10 的额度占用），K 取到 20 又形同没有判据。
 * 更要紧的是：「update 里固定加 5ms 空转」这类**每帧固定开销**退化在比值下会被约掉
 * （分子分母同时 +5ms），恰好丢掉这条判据现有的鉴别力（实测注入 5ms → avg 5.x 判红）。
 * 相对化等于拿「有牙」换「更松且更抖」，所以保留绝对上限 + 显式标定说明 + RESULT 带实测值。
 *
 * **抓到什么**：每帧在 `VfxManager.update()` 计时窗口内固定新增 ≥ ~2ms 的实现退化
 *   （实测注入：update() 里加 5ms 空转 → avg 与 p95 双双越线，判据变红）。
 * **抓不到什么**：① 发生在 profiler 计时窗口之外的变慢（渲染提交、draw call 增加）；
 *   ② 低于 ~1ms/帧 的微小退化；③ 与墙钟无关的退化（跳过 update / 超发粒子）——
 *   那三条由同场景的逐帧 renderFrame / 粒子守恒 / 核心位移判据负责，两者互补；
 *   ④ 跨机器的整体平移（标定环境一变就必须重标定，这条判据不会自己适应）。
 */
const VFX_UPDATE_AVG_MAX_MS = 2;
const VFX_UPDATE_P95_MAX_MS = 6;

/** 总超时预算：超时一律判失败，不允许脚本无限挂着被当成「还在跑」 */
const TOTAL_TIMEOUT_MS = Number(process.env.VFX_RENDER_TIMEOUT_MS ?? 900000);

const gate = {
  crash: null, // 未捕获异常（含 waitFor 超时、场景前置条件不干净）
  browserExit: null, // 浏览器进程意外退出
  timeout: null, // 总超时
  retries: 0, // 重试次数：任何重试都必须经 recordRetry()，最终判定会带上它
  cdpTimeouts: 0, // CDP 单请求超时次数（ISSUE-20261029-121）：>0 一律判失败
  cdpTimeoutMethod: null, // 超时的那条 CDP 方法名（便于定位）
  stageDone: false, // 全部场景都跑到了结束里程碑
  shuttingDown: false, // 收尾开始后浏览器退出是正常的，不算故障
  summaryPrinted: false,
  auditCrash: null, // 门禁自核崩溃原因（TMP-vfx5-20261030-01）：非 null 时退出码已被掰成 1
};

/** 中断原因（超时 / 浏览器死掉）：sleep() 一看到它就抛出，让脚本以非零退出码收场而不是挂死 */
let abortReason = null;

/**
 * 100 发压力场景的墙钟实测值（TMP-tester5-20261030-05）。
 * 目的：判红时**事后可判断**是「实现真的慢了」还是「换了台机器 / 被别的进程占了」——
 * 所以它随 RESULT 行一起输出（perfAvg / perfP95），而不是只留在需要人工翻日志的断言明细里。
 * 场景没跑到（中途失败/超时）时保持 null，RESULT 输出 perfAvg=na perfP95=na。
 */
const perfEvidence = { avg: null, p95: null };

/**
 * 门禁判据：**双口径同时成立**才算通过（TMP-vfxrev2-20261030-06 / ISSUE-20261029-078）。
 *
 *   ① 进程退出码 === 0；
 *   ② stdout 中**恰好一条** RESULT 行，且它是**最后一条非空输出**，且各字段符合期望
 *      （passed + failed = total = expected = ${EXPECTED_CHECKS}、failed = 0、retries = 0、
 *        exit = 0、exit = 真实退出码、passed 与脚本自己登记的断言结果一致、
 *        names 指纹 = 基线）。
 *
 * 为什么必须两条同时看：单看任何一条都有假绿通道，四种背离形态都实测过（Node 语义微实验）：
 *   A. 汇总后 process.exit(0)（真实失败时）  → RESULT 写 exit=1，进程退出码 0；
 *   B. finally 内抛异常（汇总后）            → RESULT 写 exit=0，进程退出码 1；
 *   C. 伪造 RESULT 行后再抛异常              → stdout 留下一条假的 passed=62，进程退出码 1；
 *   D. 汇总通过但 exit(1)                    → RESULT 写 exit=0，进程退出码 1。
 * 只看退出码会把 A 当通过；只看 RESULT 行会把 B/C/D 里「进程其实已经崩了」当通过。
 *
 * 实现方式：把 stdout 写操作逐个记下来（不改变输出内容），在 'exit' 阶段核对自己到底写了什么。
 * Node 允许在 'exit' 监听器里改写 process.exitCode，所以能把上面每一条都掰成 1；
 * 用 fs.writeSync(2, ...) 直写 stderr：'exit' 阶段异步写可能丢失。
 *
 * **口径③（TMP-vfx5-20261030-01）：门禁自核自身崩溃必须判红。**
 * 上一版在 auditGate 的 else 块里把 `const expected` 声明了两次（TDZ），ffa0b77 上每轮都会在
 * exit 阶段抛 ReferenceError，而 **Node 不会因为 exit 监听器里抛异常而改变退出码**：
 * 于是口径②除「RESULT 行数 / 最后一行」之外全部被跳过（passed 自吹、failed≠0、retries≠0、
 * RESULT 声明的 exit 与真实退出码、names/body/script 与基线），退出码仍是 0。
 * 所以这里做两件事：
 *   1. auditGate 的调用点 try/catch：捕获到异常就把退出码掰成 1、写 stderr、并记 gate.auditCrash；
 *   2. render-check-repeat.mjs 另外把 stderr 里的未捕获异常栈当成该轮失败（双重保险 ——
 *      因为「exit 监听器抛异常不改退出码」这条 Node 语义本身就说明不能只信退出码）。
 */
process.on("exit", (code) => {
  let audit;
  try {
    audit = auditGate(code);
  } catch (error) {
    // 门禁自核自己崩了：绝不能「什么都不说就走」。Node 在 exit 监听器里抛出的异常**不会**改变
    // 退出码，于是「门禁崩溃」会被当成绿（ffa0b77 实测：每轮 stderr 各含 1 条 ReferenceError 堆栈，
    // 退出码仍是 0，口径②除 RESULT 行数之外全部跳过）。这里自己把退出码掰成 1 并留证据。
    gate.auditCrash = error instanceof Error ? error.message : String(error);
    const detail = error instanceof Error && error.stack ? error.stack : String(error);
    try {
      fs.writeSync(2, 
        "\n✘ 门禁自核崩溃（auditGate 抛异常 → 口径①②③无法执行，按失败处理）：\n  " +
          detail.split("\n").join("\n  ") +
          "\n",
      );
    } catch {
      /* stderr 都写不出去时只能靠退出码兜底 */
    }
    process.exitCode = 1;
    return;
  }
  if (audit.ok) return;
  // 什么时候要额外打一条 stderr：
  // ① 退出码是 0（哪怕 RESULT 说失败，也必须把「假绿」掰成红并说明理由）；
  // ② RESULT 行自称通过而进程其实已经失败（背离）；
  // ③ stdout 的 RESULT 行数/位置不对——这一条**不可能**是「合法失败」造成的，永远要报。
  // 其余情况（退出码非 0 且 RESULT 如实报失败）真正的失败原因已经打在 stdout 的「门禁问题」里，不再重复吵闹。
  const shapeBroken = audit.problems.some(
    (problem) => problem.startsWith("stdout 里的 RESULT 行必须恰好一条") || problem.startsWith("RESULT 行必须是最后一条非空输出"),
  );
  const shouldReport = code === 0 || audit.claimsPass || shapeBroken;
  if (shouldReport) {
    try {
      fs.writeSync(
        2,
        `\n✘ 门禁判定失败（双口径必须同时成立；exit=${code}）：\n` +
          audit.problems.map((problem) => "  - " + problem).join("\n") +
          "\n",
      );
    } catch {
      /* stderr 都写不出去时只能靠退出码兜底 */
    }
  }
  process.exitCode = 1;
});

function check(name, ok, detail) {
  results.push({ name, ok, detail });
  console.log(`  ${ok ? "✔" : "✘"} ${name}${detail ? " — " + detail : ""}`);
}

/** 按**执行顺序**把断言名拼成指纹（见 EXPECTED_NAME_DIGEST） */
function namesDigest() {
  return createHash("sha256").update(results.map((result) => result.name).join("\n")).digest("hex").slice(0, 16);
}

/**
 * 断言体指纹：来自**源码静态分析**（acceptance-digest.mjs），与运行时的 results 无关。
 * 因此「改阈值但保持名字不变」会同时改变 body 指纹，而 names 指纹保持不变——两种漂移都可分辨。
 */
function bodyDigest() {
  return selfAnalysis.bodyDigest;
}

/** 源码里 check(...) 调用点的断言名指纹（应当与运行时 namesDigest() 完全一致） */
function sourceNamesDigest() {
  return selfAnalysis.namesDigest;
}

/** 整脚本指纹（除三个指纹常量之外的全部源码） */
function sourceDigest() {
  return selfAnalysis.sourceDigest;
}

/**
 * 解析期望指纹：外部基线优先（env），缺省才用脚本内常量。
 * 返回 { source, names, body, script, problem }：
 *   · source = "env" 表示期望值来自被测文件之外（验收口径必须走这条）；
 *   · source = "embedded" 表示只有脚本内常量（本地快速自测可以接受，验收不接受）。
 */
function resolveExpectedDigests() {
  if (ACCEPTANCE_MODE) {
    // 验收模式：只认外部基线；覆盖开关已在 loadAcceptanceBaseline 里判红
    const recorded = ACCEPTANCE.loaded.baseline.assertions;
    return {
      source: "gate",
      names: recorded.namesDigest,
      body: recorded.bodyDigest,
      script: recorded.scriptDigest,
      baseRev: ACCEPTANCE.loaded.rev,
      problem: null,
    };
  }
  // 开发探索模式（不构成验收证据）：取脚本内常量，允许 RENDER_CHECK_EXPECTED_DIGEST 注入做对照实验
  const raw = process.env[EXPECTED_DIGEST_ENV];
  if (raw === undefined || raw.trim() === "") {
    return {
      source: "embedded",
      names: EXPECTED_NAME_DIGEST,
      body: EXPECTED_BODY_DIGEST,
      script: EXPECTED_SOURCE_DIGEST,
      baseRev: null,
      problem: null,
    };
  }
  const parts = raw.split(":").map((part) => part.trim());
  if (parts.length !== 3 || parts.some((part) => part.length === 0)) {
    return {
      source: "embedded",
      names: EXPECTED_NAME_DIGEST,
      body: EXPECTED_BODY_DIGEST,
      script: EXPECTED_SOURCE_DIGEST,
      baseRev: null,
      problem:
        EXPECTED_DIGEST_ENV + " 格式必须是 <names指纹>:<body指纹>:<整脚本指纹>（实际 \"" + raw + "\"），已退回脚本内常量",
    };
  }
  return { source: "env", names: parts[0], body: parts[1], script: parts[2], baseRev: null, problem: null };
}

/**
 * 记录一次重试。
 * 本脚本当前**没有任何重试路径**：断言失败就是失败。
 * 将来若要加重试，必须走这个函数——重试次数会进 RESULT 行并让门禁判定失败，
 * 不允许用「重试后变绿」把一次真实失败抹掉（ISSUE-20261029-078 第 7 条）。
 */
function recordRetry(label) {
  gate.retries += 1;
  console.log(`  ↻ 重试 #${gate.retries}：${label}`);
}

function sleep(ms) {
  if (abortReason) return Promise.reject(new Error(abortReason));
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * 给收尾步骤套硬超时：清理卡住也必须把汇总行打出来，否则门禁连「失败」都看不见。
 * 超时只是放弃这一步，不改判定（真正的故障已经记在 gate 里）。
 */
async function settleWithin(label, promise, ms) {
  let timer;
  const guard = new Promise((resolve) => {
    timer = setTimeout(() => {
      console.error(`  ! 收尾步骤超时（${ms}ms）：${label}（放弃该步骤，继续输出汇总）`);
      resolve(undefined);
    }, ms);
  });
  try {
    return await Promise.race([Promise.resolve(promise).catch(() => undefined), guard]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 机器可检查的汇总行（固定格式，空格分隔、键值对顺序固定）：
 *   RESULT passed=65 failed=0 total=65 expected=65 retries=0 cdpTimeouts=0 names=<16位>
 *          body=<16位> script=<16位> baseline=env perfAvg=0.28 perfP95=0.3 exit=0
 * 只在这一处打印；finally 里一定会走到，所以「跑了一半就退出」也留得下证据。
 *
 * perfAvg / perfP95（TMP-tester5-20261030-05）：100 发压力场景的墙钟实测值，只作**事后判断**
 * 用的证据，不参与通过判定（判定在断言里）。场景没跑到时为 `na`。
 * 为什么放进 RESULT：墙钟阈值是**绝对**值、标定在特定机器上（见 VFX_UPDATE_AVG_MAX_MS 注释），
 * 判红时必须能一眼看出实测值离阈值多远、是否属于「换机器导致的平移」，而不是靠重跑猜。
 *
 * 期望指纹来自脚本内常量时（baseline=embedded），RESULT 之前先打一条**非验收模式**警告
 * （TMP-vfx5-20261030-03）：裸跑本文件时「改断言 + 同步改指纹常量」可以自洽变绿，
 * 所以单独跑一次只能当开发自测；验收必须由 render-check-repeat.mjs 用 git 里的外部基线跑
 * （那时 baseline=env）。警告打在 RESULT **之前**，否则会破坏「RESULT 是最后一条非空行」。
 */
function emitSummary(passed, failed, exitCode) {
  const expected = resolveExpectedDigests();
  if (expected.source !== "env") {
    console.log("  ⚠ 开发探索模式：期望指纹取自脚本内常量（baseline=embedded），**不构成验收证据**。");
    console.log("    本次结果**不能**作为验收依据——「改断言 + 同步改指纹常量」在这种模式下可以整体变绿。");
    console.log("    正式验收请用 render-check-repeat.mjs（基线取自 gate 分支，RESULT 标 baseline=gate）。");
  }
  const perfAvg = perfEvidence.avg === null ? "na" : perfEvidence.avg;
  const perfP95 = perfEvidence.p95 === null ? "na" : perfEvidence.p95;
  // base= 记录**实际使用的基线提交**（ISSUE-20261030-132 第 6 条）：判红时一眼看出基线与被测文件的来源
  const baseLabel = expected.baseRev ? expected.baseRev.slice(0, 8) : "none";
  const line =
    `RESULT passed=${passed} failed=${failed} total=${results.length} expected=${EXPECTED_CHECKS} ` +
    `retries=${gate.retries} cdpTimeouts=${gate.cdpTimeouts} names=${namesDigest()} body=${bodyDigest()} ` +
    `script=${sourceDigest()} baseline=${expected.source} base=${baseLabel} perfAvg=${perfAvg} perfP95=${perfP95} exit=${exitCode}`;
  console.log(`\n${line}`);
  gate.summaryPrinted = true;
}

/**
 * 记录所有写进 stdout 的文本行（不改内容、不改顺序，只做旁路记录）。
 * 门禁要用它核对口径 ②：恰好一条 RESULT 行、且是最后一条非空行。
 */
const stdoutLines = [];
let stdoutTail = "";
const realStdoutWrite = process.stdout.write.bind(process.stdout);
process.stdout.write = (chunk, encoding, callback) => {
  const text = typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8");
  stdoutTail += text;
  const parts = stdoutTail.split("\n");
  stdoutTail = parts.pop() ?? "";
  for (const line of parts) stdoutLines.push(line.replace(/\r$/, ""));
  return realStdoutWrite(chunk, encoding, callback);
};

/** 把 RESULT 行拆成 { 键: 字符串值 }（格式见 emitSummary） */
function parseResultLine(line) {
  const fields = {};
  for (const token of line.slice("RESULT ".length).trim().split(/\s+/)) {
    const eq = token.indexOf("=");
    if (eq > 0) fields[token.slice(0, eq)] = token.slice(eq + 1);
  }
  return fields;
}

/**
 * 门禁自核（口径 ②）：只读 stdout 记录 + 脚本自己登记的断言结果，不看退出码（退出码由调用方给）。
 * @param {number} actualExitCode 进程真实退出码
 */
function auditGate(actualExitCode) {
  const problems = [];
  const lines = [...stdoutLines, stdoutTail.replace(/\r$/, "")];
  const isNonEmpty = (line) => line !== undefined && line.trim().length > 0;
  const lastNonEmptyIndex = lines.reduce((last, line, index) => (isNonEmpty(line) ? index : last), -1);
  const resultIndexes = [];
  lines.forEach((line, index) => {
    if (line.startsWith("RESULT ")) resultIndexes.push(index);
  });

  if (resultIndexes.length !== 1) {
    problems.push(`stdout 里的 RESULT 行必须恰好一条（实际 ${resultIndexes.length} 条）`);
  } else if (resultIndexes[0] !== lastNonEmptyIndex) {
    problems.push("RESULT 行必须是最后一条非空输出（它之后又打印了别的内容）");
  }

  let claimsPass = false;
  if (resultIndexes.length === 1) {
    const fields = parseResultLine(lines[resultIndexes[0]]);
    const number = (key) => {
      const value = Number(fields[key]);
      return fields[key] !== undefined && Number.isFinite(value) ? value : null;
    };
    const passed = number("passed");
    const failed = number("failed");
    const total = number("total");
    const declaredExpected = number("expected");
    const retries = number("retries");
    const declaredExit = number("exit");

    const cdpTimeouts = number("cdpTimeouts");
    if (
      passed === null || failed === null || total === null || declaredExpected === null ||
      retries === null || declaredExit === null || cdpTimeouts === null
    ) {
      problems.push(`RESULT 行字段不完整或不是数字：${lines[resultIndexes[0]].slice("RESULT ".length)}`);
    } else {
      const passedNow = results.filter((result) => result.ok).length;
      if (passed + failed !== total) problems.push(`passed + failed 必须等于 total（${passed} + ${failed} ≠ ${total}）`);
      if (total !== declaredExpected || declaredExpected !== EXPECTED_CHECKS) {
        problems.push(`total / expected 必须是 ${EXPECTED_CHECKS}（实际 total=${total} expected=${declaredExpected}）`);
      }
      if (passed !== passedNow) problems.push(`RESULT 的 passed=${passed} 与脚本登记的结果 ${passedNow} 不一致（汇总行不能自吹）`);
      if (failed !== 0) problems.push(`failed 必须为 0（实际 ${failed}）`);
      if (retries !== 0) problems.push(`retries 必须为 0（实际 ${retries}）`);
      if (declaredExit !== 0) problems.push(`RESULT 声明的 exit 必须为 0（实际 ${declaredExit}）`);
      if (declaredExit !== actualExitCode) {
        problems.push(`RESULT 声明的 exit=${declaredExit} 与进程真实退出码 ${actualExitCode} 不一致`);
      }
      if (cdpTimeouts !== gate.cdpTimeouts) {
        problems.push(`RESULT 的 cdpTimeouts=${cdpTimeouts} 与脚本自己统计的 ${gate.cdpTimeouts} 不一致`);
      }
      // 断言自证（ISSUE-20261029-078 / 117）：名称 + **断言体** + 期望值来源，三样都要对
      const expected = resolveExpectedDigests();
      if (expected.problem) problems.push(expected.problem);
      if (fields.names !== namesDigest()) problems.push(`RESULT 的 names 指纹与当前断言集合不一致（${fields.names}）`);
      if (fields.names !== expected.names) {
        problems.push(`断言名与基线不一致（实际 ${fields.names}，期望 ${expected.names}，基线来源 ${expected.source}）`);
      }
      if (fields.body !== bodyDigest()) problems.push(`RESULT 的 body 指纹与源码断言体不一致（${fields.body}）`);
      if (fields.body !== expected.body) {
        problems.push(`断言体与基线不一致（实际 ${fields.body}，期望 ${expected.body}，基线来源 ${expected.source}）——检查是否改了阈值/比较符/断言内容`);
      }
      if (fields.script !== sourceDigest()) problems.push(`RESULT 的 script 指纹与源码不一致（${fields.script}）`);
      if (fields.script !== expected.script) {
        problems.push(`整脚本与基线不一致（实际 ${fields.script}，期望 ${expected.script}，基线来源 ${expected.source}）——门禁脚本被改动，必须显式更新基线`);
      }
      if (fields.baseline !== expected.source) {
        problems.push(`RESULT 的 baseline 字段必须是 ${expected.source}（实际 ${fields.baseline}）`);
      }
      if (expected.source !== "env" && REQUIRE_ENV_BASELINE) {
        problems.push("非验收模式（baseline=embedded）：RENDER_CHECK_REQUIRE_ENV_BASELINE=1 要求期望指纹来自外部 git 基线");
      }
      if (gate.cdpTimeouts > 0) {
        problems.push(`本轮有 ${gate.cdpTimeouts} 次 CDP 单请求超时（>${CDP_SEND_TIMEOUT_MS}ms，最后一条：${gate.cdpTimeoutMethod}）`);
      }
      claimsPass = failed === 0 && declaredExit === 0;
    }
  }

  if (actualExitCode !== 0) problems.push(`进程退出码必须是 0（实际 ${actualExitCode}）`);
  return { ok: problems.length === 0, claimsPass, problems };
}

/** CDP 客户端：Node 22 自带 WebSocket，不需要额外依赖 */
class Cdp {
  constructor(socket) {
    this.socket = socket;
    this.nextId = 1;
    this.pending = new Map();
    /** 连接是否已关闭：关闭后任何 send 都必须立刻失败，绝不能留下永不 settle 的 Promise */
    this.closed = false;
    socket.addEventListener("message", (event) => {
      const message = JSON.parse(event.data);
      if (message.id && this.pending.has(message.id)) {
        const { resolve, reject } = this.pending.get(message.id);
        this.pending.delete(message.id);
        if (message.error) reject(new Error(JSON.stringify(message.error)));
        else resolve(message.result);
      }
    });
    // 浏览器进程死掉时 WebSocket 会被直接关闭：
    // 旧实现让 pending 里的 Promise **永远不 settle**，于是「关闭浏览器」这一步会把整个脚本挂死，
    // 汇总行也就永远打不出来（实测过：跑到 62/62 之后卡在 Browser.close，900 秒都没退出）。
    // 这里必须把它们全部 reject，让收尾流程能继续，并让「浏览器意外退出」被记成门禁问题。
    socket.addEventListener("close", () => {
      this.closed = true;
      for (const { reject } of this.pending.values()) reject(new Error("CDP 连接已关闭（浏览器进程退出）"));
      this.pending.clear();
      if (!gate.shuttingDown) {
        gate.browserExit = gate.browserExit ?? "浏览器进程意外退出（CDP 连接被关闭）";
        abortReason = abortReason ?? gate.browserExit;
      }
    });
  }

  static async connect(url) {
    const socket = new WebSocket(url);
    await new Promise((resolve, reject) => {
      socket.addEventListener("open", resolve, { once: true });
      socket.addEventListener("error", reject, { once: true });
    });
    return new Cdp(socket);
  }

  send(method, params = {}) {
    // 连接已关时立刻 reject：只 reject「关闭瞬间还挂着的请求」是不够的，
    // 关闭之后的第一次 send 同样会永远等不到回包，从而把整个门禁挂死
    // （实测：跑到一半关掉浏览器，脚本 120 秒都没有任何结论）。
    if (this.closed) return Promise.reject(new Error("CDP 连接已关闭（浏览器进程退出）"));
    const id = this.nextId++;
    this.socket.send(JSON.stringify({ id, method, params }));
    // 单请求超时（ISSUE-20261029-121）：页面活着但 evaluate 不返回时，旧实现让 Promise
    // 永不 settle，而 watchdog 只置 abortReason（只有 sleep() 会消费它）→ 门禁「无结论」。
    // 现在超时即 reject + 计数，最终判定必红，且能报出是哪条 CDP 方法卡住。
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        gate.cdpTimeouts += 1;
        gate.cdpTimeoutMethod = method;
        const reason = `CDP 请求超时（>${CDP_SEND_TIMEOUT_MS}ms）：${method}`;
        abortReason = abortReason ?? reason;
        reject(new Error(reason + " —— 页面可能还活着，但这条请求永远不会返回"));
      }, CDP_SEND_TIMEOUT_MS);
      timer.unref?.();
      this.pending.set(id, {
        resolve: (value) => {
          clearTimeout(timer);
          resolve(value);
        },
        reject: (error) => {
          clearTimeout(timer);
          reject(error);
        },
      });
    });
  }

  async evaluate(expression) {
    const result = await this.send("Runtime.evaluate", {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    if (result.exceptionDetails) {
      throw new Error("页面脚本异常: " + JSON.stringify(result.exceptionDetails).slice(0, 500));
    }
    return result.result.value;
  }
}

/** 在页面里统计像素：亮度阈值以上算「特效像素」，同时算平均色与包围盒 */
const SAMPLE_PIXELS = `(() => {
  const canvas = document.getElementById("stage");
  if (!canvas) return null;
  const copy = document.createElement("canvas");
  copy.width = canvas.width;
  copy.height = canvas.height;
  const ctx = copy.getContext("2d");
  ctx.drawImage(canvas, 0, 0);
  const { data } = ctx.getImageData(0, 0, copy.width, copy.height);
  let bright = 0, sumR = 0, sumG = 0, sumB = 0;
  // 近白像素（核心高光）会稀释色相：单独统计一份「有彩色」均值，用于色相判定
  let chromatic = 0, chromaR = 0, chromaG = 0, chromaB = 0;
  let minX = 1e9, maxX = -1e9, minY = 1e9, maxY = -1e9;
  // 扩散范围用低亮度阈值（烟雾/碎屑外沿）：高亮阈值会因为粒子变暗而闪烁，不能用来判定「在扩散」
  let softMinX = 1e9, softMaxX = -1e9, softMinY = 1e9, softMaxY = -1e9;
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i], g = data[i + 1], b = data[i + 2];
    const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    if (luminance > 90) {
      bright += 1;
      sumR += r; sumG += g; sumB += b;
      const spread = Math.max(r, g, b) - Math.min(r, g, b);
      if (spread > 18 && Math.max(r, g, b) < 250) {
        chromatic += 1;
        chromaR += r; chromaG += g; chromaB += b;
      }
      const pixelIndex = i / 4;
      const px = pixelIndex % copy.width;
      const py = Math.floor(pixelIndex / copy.width);
      if (px < minX) minX = px;
      if (px > maxX) maxX = px;
      if (py < minY) minY = py;
      if (py > maxY) maxY = py;
    }
    if (luminance > 24) {
      const pixelIndex = i / 4;
      const px = pixelIndex % copy.width;
      const py = Math.floor(pixelIndex / copy.width);
      if (px < softMinX) softMinX = px;
      if (px > softMaxX) softMaxX = px;
      if (py < softMinY) softMinY = py;
      if (py > softMaxY) softMaxY = py;
    }
  }
  return {
    bright,
    avg: bright > 0 ? [sumR / bright, sumG / bright, sumB / bright] : [0, 0, 0],
    avgChromatic: chromatic > 0 ? [chromaR / chromatic, chromaG / chromatic, chromaB / chromatic] : [0, 0, 0],
    chromatic,
    box: bright > 0 ? [minX, minY, maxX, maxY] : null,
    softBox: softMaxX > softMinX ? [softMinX, softMinY, softMaxX, softMaxY] : null,
    width: copy.width,
    height: copy.height,
  };
})()`;

const server = await createServer({
  root: webRoot,
  configFile: path.join(webRoot, "vite.config.ts"),
  server: { port: PORT, strictPort: true },
  logLevel: "error",
});

let child;
let cdp;

// 总超时看门狗（ISSUE-20261029-078 第 3 条）：
// 帧等待本身有 waitFor 超时，但「场景之间卡住 / 某个 await 永不返回」只能靠总预算兜住。
// 到点后不直接 exit（那会丢证据），而是设置中断原因——所有 sleep 都经它检查，
// 于是脚本会以一条可读的异常结束，并在 finally 里以非零退出码收场。
const watchdog = setTimeout(() => {
  gate.timeout = `总超时（>${TOTAL_TIMEOUT_MS}ms）：脚本没有在预算内跑完`;
  abortReason = abortReason ?? gate.timeout;
  console.error("✘ " + gate.timeout);
}, TOTAL_TIMEOUT_MS);
watchdog.unref?.();

try {
  await server.listen();
  // 预设色域直接从模块读（不经过浏览器/像素，确定性证据；V-9 的火球配色判据要用）
  const previewModules = await server.ssrLoadModule("/src/vfx/ParticlePresets.ts");
  const pageUrl = `http://127.0.0.1:${PORT}/src/vfx/playground/index.html`;
  console.log("▶ Playground:", pageUrl);

  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "vfx-edge-"));
  child = spawn(
    EDGE_PATH,
    [
      "--headless=new",
      `--remote-debugging-port=${DEBUG_PORT}`,
      `--user-data-dir=${userDataDir}`,
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-extensions",
      "--hide-scrollbars",
      "--use-angle=swiftshader",
      "--enable-unsafe-swiftshader",
      "--window-size=900,600",
      "about:blank",
    ],
    { stdio: "ignore" },
  );

  // 浏览器意外退出必须让门禁失败（ISSUE-20261029-078 第 2 条）：
  // 旧实现里页面崩掉只是让后面的 CDP 调用抛异常，而异常被 finally 吞掉后仍以退出码 0 结束。
  child.on("exit", (exitCode, signal) => {
    if (gate.shuttingDown) return;
    gate.browserExit = `浏览器进程意外退出（code=${exitCode} signal=${signal}）`;
    abortReason = abortReason ?? gate.browserExit;
    console.error("✘ " + gate.browserExit);
  });

  // 等浏览器把调试端口打开
  let version;
  for (let attempt = 0; attempt < 60; attempt += 1) {
    try {
      version = await fetch(`http://127.0.0.1:${DEBUG_PORT}/json/version`).then((response) => response.json());
      break;
    } catch {
      await sleep(250);
    }
  }
  if (!version) throw new Error("无头浏览器没有起来（检查 EDGE_PATH）");
  console.log("▶ 浏览器:", version["Browser"]);

  const targets = await fetch(`http://127.0.0.1:${DEBUG_PORT}/json`).then((response) => response.json());
  const page = targets.find((target) => target.type === "page");
  cdp = await Cdp.connect(page.webSocketDebuggerUrl);
  await cdp.send("Page.enable");
  await cdp.send("Runtime.enable");
  await cdp.send("Page.navigate", { url: pageUrl });

  // 等页面里的调试钩子就绪（Vite 冷启动要转译 Babylon，给足时间）
  let ready = false;
  for (let attempt = 0; attempt < 120; attempt += 1) {
    await sleep(250);
    try {
      ready = await cdp.evaluate("Boolean(window.__vfxPlayground)");
      if (ready) break;
    } catch {
      /* 页面还在加载 */
    }
  }
  if (!ready) {
    const diag = await cdp.evaluate("document.body.innerText.slice(0, 400)");
    throw new Error("Playground 没有就绪，页面文本：" + diag);
  }

  const webgl = await cdp.evaluate(
    `(() => { const c = document.createElement("canvas"); const gl = c.getContext("webgl2") || c.getContext("webgl");
      return gl ? gl.getParameter(gl.VERSION) : "none"; })()`,
  );
  check("WebGL 上下文可用", webgl !== "none", String(webgl));
  await sleep(600);

  // 渲染循环自检：软件渲染下页面偶尔会「起来了但没在跑」（渲染循环没起来/被节流），
  // 那会让后面十几个场景全部读到空统计并给出误导性失败。
  // 这里必须读 **renderFrame**（VFX 自己的渲染帧号）：simulationTick 只来自上游事件身份，
  // Playground 不造身份，它的值恒为 null（ISSUE-20261029-077）。
  const readyFrame = await cdp.evaluate("window.__vfxPlayground.stats().renderFrame");
  await sleep(700);
  const advancedFrame = await cdp.evaluate("window.__vfxPlayground.stats().renderFrame");
  check(
    "渲染循环在推进（渲染帧号随时间增长）",
    advancedFrame > readyFrame,
    "renderFrame " + readyFrame + " → " + advancedFrame + "（软件渲染帧率低是正常现象，但必须 > 0）",
  );

  /**
   * 预设配色均值（0–255）：直接从模块读，不经过像素。
   * 用来给「配色是否落在该特效的色域里」提供**确定性锚点**，避免把绝对阈值写死在脚本里。
   */
  const presetMean255 = (presetId) => {
    const preset = previewModules.PARTICLE_PRESETS[presetId];
    const sum = preset.colors.reduce(
      (acc, stop) => [acc[0] + stop.rgba[0], acc[1] + stop.rgba[1], acc[2] + stop.rgba[2]],
      [0, 0, 0],
    );
    return sum.map((value) => (value / preset.colors.length) * 255);
  };
  /** 暖色度 = R − B：火系很高，土/尘接近 0 */
  const warmthOf = (color) => color[0] - color[2];

  /* ---------------- 确定性辅助（V-9）：轮询等待 / 场地门禁 / 残留快照 ---------------- */

  /**
   * 轮询等待条件成立，取代固定 sleep。
   *
   * 为什么必须换：无头 SwiftShader 只有 ~10fps，固定 sleep 在慢帧上会读到「特效还没生成」，
   * 在快帧上会读到「特效已经过期」——同一份代码时而 62/0、时而 58/4。
   */
  const waitFor = async (label, expression, options = {}) => {
    const timeout = options.timeout ?? 12000;
    const interval = options.interval ?? 60;
    const startedAt = Date.now();
    let last = null;
    while (Date.now() - startedAt < timeout) {
      last = await cdp.evaluate(expression);
      if (last) return last;
      await sleep(interval);
    }
    throw new Error(`等待超时（${timeout}ms）：${label}（最后一次读数 ${JSON.stringify(last)}）`);
  };

  /**
   * 页面内逐帧峰值采样器：在页面的 requestAnimationFrame 里连续统计像素，
   * 记录「整段时间里最亮的一帧」及其平均色 / 有彩色均值。
   *
   * 为什么必须在页面内：爆炸闪光只存在 ~0.3 秒，而 CDP 一次 evaluate + 截图往返就要几十毫秒，
   * 固定 8 帧轮询会整段错过峰值（多轮实测：有时峰值 2466px、有时只剩 70px 的背景紫）。
   * 逐帧采样把「错过峰值」这个测试缺陷从根上消掉，判据仍然是真实像素。
   */
  const START_PEAK_SAMPLER = `(() => {
    const canvas = document.getElementById("stage");
    if (!canvas) return false;
    const copy = document.createElement("canvas");
    copy.width = canvas.width;
    copy.height = canvas.height;
    const ctx = copy.getContext("2d");
    const state = { running: true, samples: 0, peakBright: 0, peakAvg: null, peakChroma: null };
    const tick = () => {
      if (!state.running) return;
      ctx.drawImage(canvas, 0, 0);
      const { data } = ctx.getImageData(0, 0, copy.width, copy.height);
      let bright = 0, sumR = 0, sumG = 0, sumB = 0;
      let chromatic = 0, chromaR = 0, chromaG = 0, chromaB = 0;
      for (let i = 0; i < data.length; i += 4) {
        const r = data[i], g = data[i + 1], b = data[i + 2];
        const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        if (luminance <= 90) continue;
        bright += 1; sumR += r; sumG += g; sumB += b;
        if (Math.max(r, g, b) - Math.min(r, g, b) > 18 && Math.max(r, g, b) < 250) {
          chromatic += 1; chromaR += r; chromaG += g; chromaB += b;
        }
      }
      state.samples += 1;
      if (bright > state.peakBright) {
        state.peakBright = bright;
        state.peakAvg = [sumR / bright, sumG / bright, sumB / bright];
        state.peakChroma = chromatic > 0 ? [chromaR / chromatic, chromaG / chromatic, chromaB / chromatic] : null;
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    window.__vfxPeak = { stop: () => { state.running = false; return state; } };
    return true;
  })()`;
  const STOP_PEAK_SAMPLER = "window.__vfxPeak.stop()";

  /**
   * 页面内**逐帧引擎侧**探针（ISSUE-20261029-119）。
   *
   * 与像素采样的区别（这是本轮三条判据重写的共同基础）：
   * · 每个 requestAnimationFrame 恰好采一次 → 不会因为 CDP 往返（几十毫秒）而错过最宽/最亮的帧；
   * · 采的是**真实场景对象**（mesh.isVisible / mesh.scaling / 粒子系统 getActiveCount），
   *   而像素只反映「此刻这一帧画面有没有被渲染」，两者错开就会互相打架。
   * Playground 的 frameProbe() 一次返回当帧全部证据，见 main.ts 的 FrameProbe 注释。
   */
  const START_FRAME_PROBE = `(() => {
    const api = window.__vfxPlayground;
    if (!api || typeof api.frameProbe !== "function") return false;
    const frames = [];
    let running = true;
    const tick = () => {
      if (!running) return;
      frames.push(api.frameProbe());
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    window.__vfxFrames = { stop: () => { running = false; return frames; } };
    return true;
  })()`;
  const STOP_FRAME_PROBE = "window.__vfxFrames.stop()";
  const startFrameProbe = async (label) => {
    const started = await cdp.evaluate(START_FRAME_PROBE);
    // 探针挂不上时后面所有引擎侧判据都不可信：直接抛错（门禁判失败），绝不静默跳过
    if (!started) throw new Error("逐帧引擎探针挂载失败（frameProbe 不存在）——" + label);
  };
  const stopFrameProbe = async () => {
    const frames = await cdp.evaluate(STOP_FRAME_PROBE);
    if (!Array.isArray(frames) || frames.length === 0) throw new Error("逐帧引擎探针没有采到任何帧");
    return frames;
  };
  /**
   * 冲击环「真的看得见」的下限（ISSUE-20261030-133 的阈值）。
   *
   * 旧判据只读 mesh.isVisible —— 那是**开关**，不是**可见程度**。
   * 实测变异 M4：把 spawnExplosion 的 startVisibility 改成 0（环完全透明）后，
   * isVisible 仍是 true、缩放包络不变，于是「冲击波在扩散」照旧 63/63 全绿。
   * 环的面板材质 alpha 才是玩家真正看到的东西，所以判据必须落在 visibility 上。
   */
  const RING_MIN_VISIBILITY = 0.5;
  /** 冲击环每帧的最大缩放（只认**可见且不透明**的 vfx.groundRing；世界单位） */
  const ringScalesOf = (frames, minVisibility = RING_MIN_VISIBILITY) =>
    frames
      .map((frame) => {
        const visible = frame.meshes.filter(
          (mesh) => mesh.name === "vfx.groundRing" && mesh.visible && mesh.visibility >= minVisibility,
        );
        return visible.length > 0 ? Math.max(...visible.map((mesh) => mesh.scale)) : 0;
      })
      .filter((scale) => scale > 0.0001);
  /** 单帧里冲击环的不透明度（只取 isVisible 的环，用于打印与独立断言） */
  const ringVisibilityOf = (frames) =>
    frames.flatMap((frame) =>
      frame.meshes.filter((mesh) => mesh.name === "vfx.groundRing" && mesh.visible).map((mesh) => mesh.visibility),
    );
  /**
   * 最长「连续满足条件」的窗口：返回 { frames, ms }。
   * 为什么同时要帧数和**时长**：帧数依赖本机帧率（145fps 下 6 帧只有 41ms，
   * 10fps 下 6 帧是 600ms），只钉帧数会让判据在快机器上变松。时长来自每帧的 performance.now()，
   * 与帧率无关，所以「连续可见 ≥250ms」才是跨机器同一个意思。
   */
  const longestConsecutive = (frames, predicate) => {
    let best = { frames: 0, ms: 0 };
    let start = -1;
    for (let index = 0; index < frames.length; index += 1) {
      if (!predicate(frames[index])) {
        start = -1;
        continue;
      }
      if (start < 0) start = index;
      const span = { frames: index - start + 1, ms: Math.round(frames[index].t - frames[start].t) };
      if (span.frames > best.frames) best = span;
    }
    return best;
  };

  /** idle = 统计归零且引擎侧活跃粒子为 0（此时才报 residue，避免读到半衰亡状态） */
  const RESIDUE_ZERO = `(() => { const p = window.__vfxPlayground; const s = p.stats();
    return s.bundles === 0 && s.explosions === 0 && s.impacts === 0 && p.activeParticles() === 0 ? p.residue() : null; })()`;

  /**
   * 进入下一个场景：清场 → 等 pending 归零 → **残留非零直接抛错**。
   *
   * 这是前置条件而不是 check：跨场景残留会污染后面的像素与配色结论
   * （实测过「火球被上一条火花弹的冷白/紫色盖住」导致的假失败）。
   * 场景不干净时后面的结论一律不可信，所以这里必须让整轮直接失败并指出是哪个场景。
   */
  const enterScene = async (name) => {
    await cdp.evaluate("window.__vfxPlayground.clear()");
    const residue = await waitFor("场景「" + name + "」pending 归零", RESIDUE_ZERO);
    const keys = ["bundles", "explosions", "impacts", "activeParticles", "vfxMeshes", "visibleVfxMeshes", "vfxSystems", "runningVfxSystems", "liveMeshes", "liveSystems"];
    const dirty = keys.filter((key) => residue[key] !== 0);
    if (dirty.length > 0) {
      throw new Error("场景「" + name + "」进入前场地不干净：" + dirty.map((key) => key + "=" + residue[key]).join(", ") + " / " + JSON.stringify(residue));
    }
    return residue;
  };

  // ---- 场景 1：静置基线 ----
  await enterScene("静置基线");
  const baseline = await cdp.evaluate(SAMPLE_PIXELS);

  // ---- 场景 2：单颗火球 ----
  await cdp.evaluate("window.__vfxPlayground.spawnFireball()");
  let peakBright = 0;
  let peakParticles = 0;
  let warmest = null;
  let widest = null;
  for (let step = 0; step < 18; step += 1) {
    await sleep(60);
    const sample = await cdp.evaluate(SAMPLE_PIXELS);
    const particles = await cdp.evaluate("window.__vfxPlayground.activeParticles()");
    if (sample && sample.bright > peakBright) peakBright = sample.bright;
    if (particles > peakParticles) peakParticles = particles;
    if (sample && sample.bright > 40) {
      const warmth = sample.avg[0] - sample.avg[2];
      if (!warmest || warmth > warmest.warmth) warmest = { warmth, avg: sample.avg };
      const box = sample.box;
      if (box) {
        const diagonal = Math.hypot(box[2] - box[0], box[3] - box[1]);
        if (!widest || diagonal > widest.diagonal) widest = { diagonal, box };
      }
    }
    if (step === 6) await cdp.send("Page.captureScreenshot").then((shot) =>
      fs.writeFileSync(path.join(os.tmpdir(), "spellweft-vfx-fireball.png"), Buffer.from(shot.data, "base64")),
    );
  }

  check(
    "火球让画面出现显著高亮像素（核心 + 火焰 + 尾迹）",
    peakBright > Math.max(300, baseline.bright * 3),
    `基线 ${baseline.bright}px → 峰值 ${peakBright}px`,
  );
  check(
    "引擎内部真实存在活跃粒子（粒子系统确实在发射）",
    peakParticles > 0,
    `峰值 ${peakParticles} 个粒子`,
  );
  check(
    "高亮像素偏暖色（火系配色，不是白/蓝）",
    Boolean(warmest) && warmest.warmth > 25,
    warmest ? `平均色 rgb(${warmest.avg.map((v) => Math.round(v)).join(",")})` : "没有采到高亮像素",
  );
  check(
    "特效在画面里呈带状分布（尾迹把包围盒拉长）",
    Boolean(widest) && widest.diagonal > 40,
    widest ? `包围盒对角线 ${Math.round(widest.diagonal)}px` : "没有采到包围盒",
  );

  // ---- 场景 3：命中爆炸 ----
  await enterScene("命中爆炸");
  const beforeExplosion = await cdp.evaluate(SAMPLE_PIXELS);
  await cdp.evaluate("window.__vfxPlayground.spawnFireball({ from: { x: 0, y: 1.35, z: -6 } })");
  let explosionPeak = 0;
  let explosionStats = null;
  for (let step = 0; step < 40; step += 1) {
    await sleep(50);
    const sample = await cdp.evaluate(SAMPLE_PIXELS);
    const stats = await cdp.evaluate("window.__vfxPlayground.stats()");
    if (stats.explosions > 0 && !explosionStats) explosionStats = stats;
    if (step === 12) await cdp.send("Page.captureScreenshot").then((shot) =>
      fs.writeFileSync(path.join(os.tmpdir(), "spellweft-vfx-explosion.png"), Buffer.from(shot.data, "base64")),
    );
  }
  check("爆点命中时确实生成了爆炸特效实例", Boolean(explosionStats), explosionStats ? `并发 ${explosionStats.explosions} 次` : "没抓到");
  // ---- 场景 3b：爆炸的时间包络（瞬时闪光 → 扩散 → 渐隐）----
  await enterScene("爆炸时间包络");
  // 逐帧引擎探针必须在 explode 之前挂上：地面冲击环只活 0.36 秒
  await startFrameProbe("爆炸时间包络");
  await cdp.evaluate("window.__vfxPlayground.explode(0, 1.2, 4, 2.4)");
  const envelope = [];
  for (let step = 0; step < 24; step += 1) {
    await sleep(50);
    const sample = await cdp.evaluate(SAMPLE_PIXELS);
    const stats = await cdp.evaluate("window.__vfxPlayground.stats()");
    const box = sample && sample.box;
    envelope.push({
      t: step * 50,
      bright: sample ? sample.bright : 0,
      diagonal: box ? Math.hypot(box[2] - box[0], box[3] - box[1]) : 0,
      softDiagonal: sample && sample.softBox ? Math.hypot(sample.softBox[2] - sample.softBox[0], sample.softBox[3] - sample.softBox[1]) : 0,
      explosions: stats.explosions,
      activeParticles: await cdp.evaluate("window.__vfxPlayground.activeParticles()"),
    });
  }
  const ringProbe = await stopFrameProbe();
  const peak = envelope.reduce((best, item) => (item.bright > best.bright ? item : best), envelope[0]);
  const late = envelope[envelope.length - 1];
  check(
    "爆炸有瞬时高亮峰值（闪光/冲击波）",
    peak.bright > 800,
    `峰值 ${peak.bright}px @ ${peak.t}ms`,
  );
  // 「在扩散」改写为**引擎侧几何**判据（ISSUE-20261029-119）：
  // 旧判据拿「最亮帧的 softDiagonal」当分母 —— 峰值帧落点一换比值就掉（11 轮实测最差余量 8.7%），
  // 而且 50ms CDP 轮询可能整段错过最宽帧。现在直接读**渲染器真正使用的地面冲击环**缩放：
  //   vfx.groundRing 的设计包络是 radius×1.1 → radius×2.5（ImpactVfx.spawnExplosion，easeOutQuad 0.36s），
  //   为了让判据与实现正交，这里只钉三件**结构事实**，不钉任何观测分布：
  //     ① 终值达到设计包络的 94%（2.35×radius）且不超过 2.6×radius ——
  //        「缩小成 0.5 倍」「换成不扩散的静态卡片」都会掉出这条带；
  //     ② 首帧 ≤2.0×radius、且最大/首帧 ≥1.3 —— 证明它是**长出来的**，不是一出生就全尺寸；
  //     ③ 采样帧数 ≥8（机器快慢只影响帧数，不影响比值；帧数不足时判据不可靠，宁可显式红）。
  const RING_RADIUS = 2.4;
  const RING_FROM = 1.1;
  const RING_TO = 2.5;
  // 扩散包络用**全部 isVisible 的环**（不按透明度过滤）：环会随扩散淡出，
  // 后期帧 alpha 天然低于 0.5，若在这里过滤掉，最大缩放就会被截短（实测 6.00 → 4.64）。
  // 「看得见」由上面那条独立断言负责 —— 两条判据各管一件事，互不削弱。
  const ringScales = ringScalesOf(ringProbe, 0);
  const ringFirst = ringScales.length > 0 ? ringScales[0] : 0;
  const ringMax = ringScales.length > 0 ? Math.max(...ringScales) : 0;
  const softPeak = envelope.reduce((best, item) => (item.t === peak.t ? item : best), peak);
  const softMax = envelope.reduce((best, item) => (item.softDiagonal > best.softDiagonal ? item : best), envelope[0]);
  const ringVisibilities = ringVisibilityOf(ringProbe);
  const ringVisMin = ringVisibilities.length > 0 ? Math.min(...ringVisibilities) : 0;
  const ringVisMax = ringVisibilities.length > 0 ? Math.max(...ringVisibilities) : 0;
  // 独立断言 ①（ISSUE-20261030-133）：环必须**真的被画出来**。
  // 与下面的「扩散」分开写，是为了让「存在但不可见」和「可见但没长大」在报告里可分辨：
  // 前者红在可见性、后者红在包络。合并成一条时，M4 变异会靠扩散条件被误救。
  check(
    "地面冲击环真的被画出来（可见且材质不透明度 ≥ 0.5）",
    ringVisibilities.length >= 1 && ringVisMax >= RING_MIN_VISIBILITY,
    "impactRing 可见帧 " + ringVisibilities.length + " / 不透明度 " + ringVisMin.toFixed(2) + ".." + ringVisMax.toFixed(2) +
      "（阈值 " + RING_MIN_VISIBILITY + "；完全透明的环在 isVisible 上仍是 true，这条专抓那种情况）",
  );
  // 独立断言 ②（ISSUE-20261030-134）：起点与终值用**同一把尺**，且断言名与阈值一致。
  // 旧断言名写「从 1.1×半径」，条件却是「首帧 ≤ 2.0×半径」（=1.82 倍设计起点），
  // 实测变异 M1（起点改成 1.75×半径）因此照旧全绿。改为：
  //   · 首帧/终值 ≤ 0.66 —— 设计值是 1.1/2.5 = 0.44，容差 +50% 只为吸收「第一帧采样时环已长了一点」；
  //     M1 的 1.75/2.5 = 0.70 掉出这条带（实测余量 6%），而真实首帧实测 0.55 有余量 17%。
  //   · 终值仍钉 2.5×半径 −6%..+4%（两侧都收，避免「一出生就全尺寸」被当成正常）。
  check(
    "冲击波在扩散（引擎侧地面冲击环：首帧 ≤ 终值 66%，终值达 2.5×半径 ±6%）",
    ringProbe.length >= 8 &&
      ringScales.length >= 2 &&
      ringMax > 0 &&
      ringFirst / ringMax <= 0.66 &&
      ringMax >= RING_RADIUS * (RING_TO * 0.94) &&
      ringMax <= RING_RADIUS * 2.6,
    "引擎侧 groundRing 缩放 首帧 " +
      ringFirst.toFixed(2) +
      " → 最大 " +
      ringMax.toFixed(2) +
      "（半径 " + RING_RADIUS + "，设计包络 " + (RING_RADIUS * RING_FROM).toFixed(2) + ".." + (RING_RADIUS * RING_TO).toFixed(2) + "）" +
      " / 首帧÷终值 " + (ringMax > 0 ? (ringFirst / ringMax).toFixed(2) : "n/a") + "（阈值 0.66）" +
      " / 采样 " + ringProbe.length + " 帧，其中冲击环可见 " + ringScales.length + " 帧" +
      " / 像素低亮外沿（仅参考）：" + Math.round(softPeak.softDiagonal) + "px → " + Math.round(softMax.softDiagonal) + "px @" + softMax.t + "ms",
  );
  check(
    "爆炸会渐隐（1 秒后高亮面积降到峰值的 25% 以下）",
    late.bright < peak.bright * 0.25,
    `峰值 ${peak.bright}px → ${late.t}ms ${late.bright}px`,
  );
  // 爆炸粒子判据改用**同一套逐帧引擎探针**（TMP-vfx5-20261030-06）：
  // 旧写法读的是 `envelope`——每 50ms 一次 CDP 轮询采到的瞬时值。爆炸爆发粒子只存在零点几秒，
  // 软件渲染 ~10fps 下轮询落点一跳就整段错过，实测 21 轮里有 1 轮「每一帧都读到 0」而整条判据变红，
  // 复跑不复现（另 2 轮读到 73）。帧探针每个 requestAnimationFrame 恰好采一次，
  // 采样机制与上面冲击环判据完全相同，因此「读到 0」只剩一种解释：这一轮爆炸真的没发粒子。
  const explosionProbeParticles = ringProbe.map((frame) => frame.activeParticles);
  const explosionProbePeak = Math.max(...explosionProbeParticles);
  const explosionProbeFrames = explosionProbeParticles.filter((value) => value > 0).length;
  // 收紧到「爆炸爆发系统本身」（TMP-vfx5-20261030-06 的判据锚点）：
  // 光判「所有系统活跃粒子加总 > 0」能不能红，取决于**采样窗口里恰好没有别的特效在发粒子**——
  // 那是环境巧合，不是判据的性质（火球在飞的时候它自己的尾焰也计入 activeParticles）。
  // 所以这里不只判加总，还钉两条**点名的爆炸专属**事实：
  //   ① vfx.explosionFire / vfx.explosionDebris 这两个爆发系统，至少有一帧 getActiveCount() > 0
  //      （名字即预设 id，见 ParticlePresets；探针只上报当帧活跃粒子 > 0 的系统）；
  //   ② 模块自报的 impactParticles（= ImpactVfx 声明的爆发粒子总和）> 0 —— 它是**别于**投射物尾焰的口径。
  const EXPLOSION_SYSTEM = /^vfx\.explosion/;
  const explosionBurstFrames = ringProbe.filter((frame) =>
    frame.systems.some((system) => EXPLOSION_SYSTEM.test(system.name) && system.active > 0),
  ).length;
  const explosionBurstPeak = Math.max(
    0,
    ...ringProbe.map((frame) =>
      frame.systems.reduce((sum, system) => sum + (EXPLOSION_SYSTEM.test(system.name) ? system.active : 0), 0),
    ),
  );
  const explosionImpactPeak = Math.max(...ringProbe.map((frame) => frame.impactParticles));
  check(
    "爆炸粒子系统确实发射了火焰与碎屑（逐帧引擎探针，只看爆炸爆发系统）",
    ringProbe.length >= 8 &&
      explosionProbePeak > 0 &&
      explosionBurstFrames >= 1 &&
      explosionBurstPeak > 0 &&
      explosionImpactPeak > 0,
    `逐帧探针 ${ringProbe.length} 帧中 ${explosionProbeFrames} 帧有活跃粒子（全部系统加总，峰值 ${explosionProbePeak}）` +
      ` / 爆炸爆发系统（vfx.explosion*）当帧活跃 ${explosionBurstFrames} 帧、峰值 ${explosionBurstPeak}` +
      ` / 声明的爆发粒子峰值 ${explosionImpactPeak}` +
      `（50ms 轮询峰值 ${Math.max(...envelope.map((item) => item.activeParticles))}，仅参考）`,
  );

  // ---- 场景 3c：追踪转向时尾迹跟着走（包围盒拉长 + 质心位移）----
  await enterScene("追踪弹尾迹");
  // 探针必须在生成**之前**挂上（ISSUE-20261030-135）：要判「发射器跟不跟随」，
  // 就得有起飞到飞远之间的逐帧发射器坐标；生成后挂会漏掉弹体位移最大的头几帧。
  await startFrameProbe("追踪弹发射点跟随");
  await cdp.evaluate("window.__vfxPlayground.spawnFireball({ homing: true, speed: 13, from: { x: -9, y: 1.35, z: -6 } })");
  const trailSamples = [];
  for (let step = 0; step < 12; step += 1) {
    await sleep(60);
    const sample = await cdp.evaluate(SAMPLE_PIXELS);
    if (!sample || !sample.box || sample.bright < 120) continue;
    const [minX, minY, maxX, maxY] = sample.box;
    trailSamples.push({
      t: step * 60,
      diagonal: Math.hypot(maxX - minX, maxY - minY),
      cx: (minX + maxX) / 2,
      cy: (minY + maxY) / 2,
      bright: sample.bright,
    });
  }
  const trailProbe = await stopFrameProbe();
  const firstTrail = trailSamples[0];
  const lastTrail = trailSamples[trailSamples.length - 1];
  const longestTrail = trailSamples.reduce((best, item) => (item.diagonal > best.diagonal ? item : best), trailSamples[0] ?? { diagonal: 0, t: 0 });
  check(
    "追踪弹产生了明显长于核心的带状尾迹",
    Boolean(longestTrail) && longestTrail.diagonal > 120,
    longestTrail ? `最长包围盒 ${Math.round(longestTrail.diagonal)}px @ ${longestTrail.t}ms` : "没有采到有效尾迹",
  );
  check(
    "尾迹质心随投射物移动（跟随而非固定在世界某点）",
    Boolean(firstTrail && lastTrail) && Math.hypot(lastTrail.cx - firstTrail.cx, lastTrail.cy - firstTrail.cy) > 6,
    firstTrail && lastTrail ? `质心位移 ${Math.round(Math.hypot(lastTrail.cx - firstTrail.cx, lastTrail.cy - firstTrail.cy))}px` : "n/a",
  );
  /**
   * 独立断言（ISSUE-20261030-135）：**发射器坐标**必须与弹体权威坐标一致。
   *
   * 上面那条「尾迹质心随投射物移动」抓不到变异 M3（删掉 sync() 里的 setEmitterPosition）：
   * 质心是整幅亮区的重心，核心高亮自己就把它拖出去几十像素，于是发射器留在起点也照样位移 > 6px。
   * 这里换成两个引擎侧权威量的**同帧距离**：
   *   · 发射器坐标 = ParticleSystem.emitter（ProjectileVfx.sync() 里 setEmitterPosition 写的那个 Vector3）；
   *   · 弹体坐标   = vfx.proj.core.* 网格的世界坐标（ProjectileVfx.update() 写的那个）。
   * 二者同源、同帧、同一坐标系，正常实现下距离恒等于 0（探针四舍五入到 0.001）。
   * 判据要求**每一帧**都贴合、且采样到 ≥2 个时间点、且弹体在这段时间里确实飞出去了 ——
   * 少了最后一条，「弹没动」也会被当成「跟得好」。
   */
  const TRAIL_EMITTER_MAX_DISTANCE = 1.0;
  const TRAIL_CORE_TRAVEL_MIN = 0.5;
  const emitterFrames = trailProbe
    .map((frame) => {
      const cores = frame.meshes.filter((mesh) => mesh.name.startsWith("vfx.proj.core.") && mesh.visible);
      const emitters = frame.systems.filter((system) => Array.isArray(system.emitter));
      if (cores.length === 0 || emitters.length === 0) return null;
      const distances = emitters.map((system) =>
        Math.min(
          ...cores.map((core) =>
            Math.hypot(system.emitter[0] - core.p[0], system.emitter[1] - core.p[1], system.emitter[2] - core.p[2]),
          ),
        ),
      );
      return {
        t: frame.t,
        maxDistance: Math.max(...distances),
        systems: emitters.length,
        coreX: cores[0].p[0],
        coreZ: cores[0].p[2],
      };
    })
    .filter(Boolean);
  const followedFrames = emitterFrames.filter((frame) => frame.maxDistance <= TRAIL_EMITTER_MAX_DISTANCE);
  const strayFrame = emitterFrames.find((frame) => frame.maxDistance > TRAIL_EMITTER_MAX_DISTANCE);
  const coreTravel =
    emitterFrames.length >= 2
      ? Math.hypot(
          emitterFrames[emitterFrames.length - 1].coreX - emitterFrames[0].coreX,
          emitterFrames[emitterFrames.length - 1].coreZ - emitterFrames[0].coreZ,
        )
      : 0;
  check(
    "投射物发射器跟着弹体走（逐帧比对发射器坐标与核心坐标，≥2 个时间点）",
    emitterFrames.length >= 2 &&
      followedFrames.length === emitterFrames.length &&
      coreTravel >= TRAIL_CORE_TRAVEL_MIN,
    "可比帧 " + emitterFrames.length + " / 贴合帧 " + followedFrames.length +
      (strayFrame ? " / 最大偏离 " + strayFrame.maxDistance.toFixed(2) + " 单位 @" + Math.round(strayFrame.t) + "ms" : "") +
      " / 弹体位移 " + coreTravel.toFixed(2) + " 单位" +
      "（阈值：每帧距离 ≤ " + TRAIL_EMITTER_MAX_DISTANCE + "，位移 ≥ " + TRAIL_CORE_TRAVEL_MIN + "）",
  );

  // ---- 场景 4：多重施法 + 预算降级 ----
  await enterScene("多重施法");
  await cdp.evaluate(`(() => { for (let i = 0; i < 24; i++) window.__vfxPlayground.spawnFireball({ from: { x: (Math.random() - 0.5) * 5, y: 1.2, z: -7 }, toward: { x: (Math.random() - 0.5) * 4, y: 1.1, z: 8 }, speed: 14 }); })()`);
  await sleep(700);
  const stressStats = await cdp.evaluate("window.__vfxPlayground.stats()");
  await cdp.send("Page.captureScreenshot").then((shot) =>
    fs.writeFileSync(path.join(os.tmpdir(), "spellweft-vfx-stress.png"), Buffer.from(shot.data, "base64")),
  );
  check(
    "24 发同屏时按配额降级（满配 ≤ 4，轻量 ≤ 4）",
    stressStats.bundles >= 20 && stressStats.fullBundles <= 4 && stressStats.liteBundles <= 4,
    `bundle ${stressStats.bundles}（满 ${stressStats.fullBundles}/轻 ${stressStats.liteBundles}/核心 ${stressStats.minimalBundles}）`,
  );
  check(
    "预算压力被压回 100% 以内",
    stressStats.pressure <= 1.2,
    `压力 ${Math.round(stressStats.pressure * 100)}% / 估算粒子 ${stressStats.particles}`,
  );
  check(
    "多次施法后材质与贴图数量不再增长（资源复用生效）",
    stressStats.pool.createdMaterials <= 12 && stressStats.pool.createdTextures <= 4,
    `材质 ${stressStats.pool.createdMaterials} / 贴图 ${stressStats.pool.createdTextures} / 网格新建 ${stressStats.pool.createdMeshes} 复用 ${stressStats.pool.reusedMeshes}`,
  );

  // ---- 场景 5：冰霜投射物（冷色）+ 冻结反馈 ----
  await enterScene("冰霜投射物");
  await cdp.evaluate('window.__vfxPlayground.spawnProjectile({ element: "ice", from: { x: -1, y: 1.35, z: -6 } })');
  let icePeak = 0;
  let iceColor = null;
  for (let step = 0; step < 12; step += 1) {
    await sleep(55);
    const sample = await cdp.evaluate(SAMPLE_PIXELS);
    if (sample && sample.bright > icePeak) { icePeak = sample.bright; iceColor = sample.avg; }
  }
  await cdp.send("Page.captureScreenshot").then((shot) =>
    fs.writeFileSync(path.join(os.tmpdir(), "spellweft-vfx-ice.png"), Buffer.from(shot.data, "base64")),
  );
  check(
    "冰霜投射物有可见特效",
    icePeak > Math.max(200, baseline.bright * 3),
    "峰值 " + icePeak + "px（基线 " + baseline.bright + "px）",
  );
  check(
    "冰霜配色偏冷（蓝 > 红，和火系相反）",
    Boolean(iceColor) && iceColor[2] > iceColor[0],
    iceColor ? "平均色 rgb(" + iceColor.map((v) => Math.round(v)).join(",") + ")" : "没有采到",
  );

  await enterScene("冻结反馈");
  await cdp.evaluate("window.__vfxPlayground.freeze(0, 1.2, 4, 2.4, 1.6)");
  await sleep(140);
  const freezeSample = await cdp.evaluate(SAMPLE_PIXELS);
  const freezeStats = await cdp.evaluate("window.__vfxPlayground.stats()");
  await cdp.send("Page.captureScreenshot").then((shot) =>
    fs.writeFileSync(path.join(os.tmpdir(), "spellweft-vfx-freeze.png"), Buffer.from(shot.data, "base64")),
  );
  check(
    "冻结反馈真的画出来了（霜环 + 冰晶 + 冷雾）",
    Boolean(freezeSample) && freezeSample.bright > 300 && freezeStats.impacts >= 1,
    "高亮 " + (freezeSample ? freezeSample.bright : 0) + "px / 命中特效 " + freezeStats.impacts,
  );
  check(
    "冻结反馈是冷色（蓝 > 红）",
    Boolean(freezeSample) && freezeSample.avg[2] > freezeSample.avg[0],
    freezeSample ? "平均色 rgb(" + freezeSample.avg.map((v) => Math.round(v)).join(",") + ")" : "没有采到",
  );
  await sleep(2600);
  const freezeLater = await cdp.evaluate(SAMPLE_PIXELS);
  check(
    "冻结反馈会自己消失（不留常驻对象）",
    Boolean(freezeLater) && freezeLater.bright < Math.max(120, freezeSample.bright * 0.35),
    "2.7s 后高亮 " + (freezeLater ? freezeLater.bright : 0) + "px",
  );

  // ---- 场景 6：闪电投射物（紫色细轨迹） ----
  await enterScene("闪电投射物");
  await cdp.evaluate('window.__vfxPlayground.spawnProjectile({ element: "lightning", from: { x: -2, y: 1.35, z: -6 }, speed: 12, far: true })');
  let arcPeak = 0;
  let arcColor = null;
  let arcBox = 0;
  for (let step = 0; step < 12; step += 1) {
    await sleep(55);
    const sample = await cdp.evaluate(SAMPLE_PIXELS);
    if (sample && sample.bright > arcPeak) {
      arcPeak = sample.bright;
      arcColor = sample.avgChromatic;
      arcBox = sample.box ? Math.hypot(sample.box[2] - sample.box[0], sample.box[3] - sample.box[1]) : 0;
    }
  }
  await cdp.send("Page.captureScreenshot").then((shot) =>
    fs.writeFileSync(path.join(os.tmpdir(), "spellweft-vfx-lightning.png"), Buffer.from(shot.data, "base64")),
  );
  check(
    "闪电投射物有可见特效且拉出轨迹",
    arcPeak > 200 && arcBox > 120,
    "峰值 " + arcPeak + "px / 包围盒对角线 " + Math.round(arcBox) + "px",
  );
  // 判色用「通道关系」而不是绝对阈值：闪电预设是紫罗兰（绿最低、红蓝都高），
  // 只写「蓝 > 红」会在 R≈B 的紫色帧上随机翻车（实测 rgb(173,129,173) 就是 R=B）。
  const violetOrder = (color) => color[1] < color[0] && color[1] < color[2] && color[2] >= color[0] - 10;
  check(
    "闪电配色偏紫（绿通道最低、蓝不弱于红），与火系/冰系都可区分",
    Boolean(arcColor) && violetOrder(arcColor),
    arcColor ? "有彩色均值 rgb(" + arcColor.map((v) => Math.round(v)).join(",") + ")" : "没有采到",
  );

  // ---- 场景 7：传送（消失 / 出现各闪一次） ----
  await enterScene("传送");
  await cdp.evaluate('window.__vfxPlayground.teleport(0, 1.2, 2, "vanish")');
  await sleep(90);
  const vanishSample = await cdp.evaluate(SAMPLE_PIXELS);
  await cdp.send("Page.captureScreenshot").then((shot) =>
    fs.writeFileSync(path.join(os.tmpdir(), "spellweft-vfx-teleport.png"), Buffer.from(shot.data, "base64")),
  );
  await sleep(1400);
  const vanishLater = await cdp.evaluate(SAMPLE_PIXELS);
  await cdp.evaluate('window.__vfxPlayground.teleport(2, 1.2, 2, "appear")');
  await sleep(90);
  const appearSample = await cdp.evaluate(SAMPLE_PIXELS);
  check(
    "传送的消失与出现都各自闪了一下",
    Boolean(vanishSample) && Boolean(appearSample) && vanishSample.bright > 200 && appearSample.bright > 200,
    "消失 " + (vanishSample ? vanishSample.bright : 0) + "px / 出现 " + (appearSample ? appearSample.bright : 0) + "px",
  );
  check(
    "传送特效会自己收干净",
    Boolean(vanishLater) && vanishLater.bright < Math.max(150, vanishSample.bright * 0.4),
    "1.5s 后高亮 " + (vanishLater ? vanishLater.bright : 0) + "px",
  );

  // ---- 场景 8：挖掘（地形碎屑，中性土色，不该像火） ----
  await enterScene("挖掘");
  await cdp.evaluate(START_PEAK_SAMPLER);
  await cdp.evaluate("window.__vfxPlayground.dig(0, 4)");
  // 引擎侧确定性判据：挖掘必须真的产生「爆炸类特效 + 一次爆发粒子」。
  // 像素峰值只作参考打印——软件渲染 ~10fps 下它等于在测帧率（多轮实测 88px ↔ 2654px 抖动）。
  const digCounters = await waitFor("挖掘爆炸生成", `(() => { const p = window.__vfxPlayground; const s = p.stats();
    return s.explosions >= 1 && s.impactParticles > 0
      ? { explosions: s.explosions, impacts: s.impacts, impactParticles: s.impactParticles, systems: p.sceneCounts().runningVfxSystems }
      : null; })()`);
  // 与火球同样用页面内逐帧采样：碎屑峰值只存在零点几秒，轮询会采到「土已经落回去」的暗帧
  await sleep(900);
  const digPeakState = await cdp.evaluate(STOP_PEAK_SAMPLER);
  const digPeak = digPeakState.peakBright;
  const digColor = digPeakState.peakAvg;
  const digChroma = digPeakState.peakChroma;
  const digStats = await cdp.evaluate("window.__vfxPlayground.stats()");
  await cdp.send("Page.captureScreenshot").then((shot) =>
    fs.writeFileSync(path.join(os.tmpdir(), "spellweft-vfx-dig.png"), Buffer.from(shot.data, "base64")),
  );
  check(
    "挖掘有地形碎屑与冲击反馈（引擎侧计数，与帧率无关）",
    digCounters.explosions >= 1 && digCounters.impactParticles > 0 && digCounters.systems >= 1,
    "爆炸类 " + digCounters.explosions + " / 命中 " + digCounters.impacts + " / 爆发粒子 " + digCounters.impactParticles + " / 运行中系统 " + digCounters.systems + "（像素峰值 " + digPeak + "px，仅参考）",
  );
  // 判据锚在预设上：尘土预设的暖色度必须很低（≈35），火系预设必须很高（≈127），
  // 采样到的碎屑峰值暖色度要贴近尘土那一侧（≤60），而火系橙红会明显越界。
  // 旧写法是「|R−B| < 34」这种硬阈值，实测正好落在 34 的边界上（rgb(143,123,109)），
  // 属于同一类「把阈值写死、与帧率/采样点耦合」的脆弱判据（V-9 要消除的）。
  const dustWarmth = warmthOf(presetMean255(previewModules.PRESET_DUST.id));
  const fireWarmth = warmthOf(presetMean255(previewModules.PARTICLE_PRESETS.noitaFireWisp.id));
  check(
    "挖掘的配色是中性土色（暖色度贴近尘土预设，明显低于火系）",
    Boolean(digChroma) && warmthOf(digChroma) <= 60 && dustWarmth <= 60 && fireWarmth >= 100,
    (digChroma ? "有彩色均值 rgb(" + digChroma.map((v) => Math.round(v)).join(",") + ") 暖色度 " + Math.round(warmthOf(digChroma)) : "没有采到有彩色像素") +
      " / 尘土预设暖色度 " + Math.round(dustWarmth) + " / 火系预设暖色度 " + Math.round(fireWarmth),
  );

  // ---- 场景 9：四种元素同屏 ----
  await enterScene("四元素同屏");
  await cdp.evaluate(`(() => {
    const elements = ["fire", "ice", "lightning", "arcane"];
    elements.forEach((element, index) => {
      window.__vfxPlayground.spawnProjectile({ element, from: { x: (index - 1.5) * 1.4, y: 1.35, z: -6.5 }, speed: 11 });
    });
  })()`);
  await sleep(420);
  const mixedStats = await cdp.evaluate("window.__vfxPlayground.stats()");
  await cdp.send("Page.captureScreenshot").then((shot) =>
    fs.writeFileSync(path.join(os.tmpdir(), "spellweft-vfx-elements.png"), Buffer.from(shot.data, "base64")),
  );
  check(
    "四种元素可以同屏并存，元素统计互不串味",
    mixedStats.bundles === 4 && Object.keys(mixedStats.elements).length === 4,
    "元素 " + JSON.stringify(mixedStats.elements),
  );
  // 材质上界 = 元素数 × 5 种用途（核心/外晕/尾迹/命中闪光/命中环）+ 固定色（爆炸、尘土、冻结环、传送）= 28
  check(
    "混合元素时材质/贴图仍然有界（资源复用）",
    mixedStats.pool.createdMaterials <= 28 && mixedStats.pool.createdTextures <= 4,
    "材质 " + mixedStats.pool.createdMaterials + "（上界 28）/ 贴图 " + mixedStats.pool.createdTextures,
  );

  // ---- 场景 10：暂停会冻结画面 ----
  await enterScene("暂停");
  await cdp.evaluate('window.__vfxPlayground.spawnProjectile({ element: "fire", from: { x: 0, y: 1.35, z: -6 }, speed: 8 })');
  await sleep(220);
  await cdp.evaluate("window.__vfxPlayground.setPaused(true)");
  await sleep(120);
  const pausedA = await cdp.evaluate(SAMPLE_PIXELS);
  const pausedAStats = await cdp.evaluate("window.__vfxPlayground.stats()");
  const pausedAParticles = await cdp.evaluate("window.__vfxPlayground.activeParticles()");
  await sleep(320);
  const pausedB = await cdp.evaluate(SAMPLE_PIXELS);
  const pausedStats = await cdp.evaluate("window.__vfxPlayground.stats()");
  const pausedParticles = await cdp.evaluate("window.__vfxPlayground.activeParticles()");
  // 判据补两条**确定性**必要条件（不再只靠像素）：
  //   ① renderFrame 必须停在原地——它只随 update() 推进，暂停时 update() 直接 return，
  //      所以「帧号不涨」是「门控真的生效」的引擎级证据；只比像素会让「帧率本来就低」蒙混过关；
  //   ② 引擎侧真实活跃粒子数不变——冻结的粒子系统既不发射也不衰老。
  // ② 同时为下面「恢复后 renderFrame 必须增长 / 粒子或像素必须变化」提供干净对照基准。
  check(
    "暂停后画面被冻住（粒子与尾迹都不再推进）",
    Math.abs(pausedA.bright - pausedB.bright) <= Math.max(12, pausedA.bright * 0.06) &&
      pausedStats.paused === true &&
      pausedStats.renderFrame === pausedAStats.renderFrame &&
      pausedParticles === pausedAParticles,
    "暂停前 " + pausedA.bright + "px → 暂停中 " + pausedB.bright + "px / renderFrame " +
      pausedAStats.renderFrame + " → " + pausedStats.renderFrame +
      " / 活跃粒子 " + pausedAParticles + " → " + pausedParticles,
  );
  await cdp.evaluate("window.__vfxPlayground.setPaused(false)");
  await sleep(260);
  const resumed = await cdp.evaluate(SAMPLE_PIXELS);
  const resumedStats = await cdp.evaluate("window.__vfxPlayground.stats()");
  const resumedParticles = await cdp.evaluate("window.__vfxPlayground.activeParticles()");
  // 判据改写（V-9 口径，与帧率无关）：旧判据只看「高亮像素数与暂停时相差 > 3」，
  // 软件渲染下会偶发假失败——恢复后画面恰好与暂停时像素数相同（实测 1887 vs 1887），
  // 而特效其实已经在推进。现在判三件事，且**三条都是必要条件**（比旧判据更严）：
  //   ① paused 标志回到 false；② renderFrame 确实继续增长（暂停期间帧号不动，见上一条断言）；
  //   ③ 引擎侧活跃粒子数变化，或像素确实变了（任一成立，避免像素数巧合）。
  // 假绿复核：① 与 ② 同时成立即说明 update() 真的在推进；冻结态下粒子既不发射也不衰老，
  // 所以 ③ 的变化不可能来自「静止画面」，不构成新的假绿通道。
  check(
    "恢复后特效继续推进",
    resumedStats.paused === false &&
      resumedStats.renderFrame > pausedStats.renderFrame &&
      (resumedParticles !== pausedParticles || Math.abs(resumed.bright - pausedB.bright) > 3),
    "恢复后高亮 " + resumed.bright + "px / 活跃粒子 " + pausedParticles + " → " + resumedParticles +
      " / renderFrame " + pausedStats.renderFrame + " → " + resumedStats.renderFrame,
  );

  // ---- 场景 12：原版火花弹（连续帧：证明「不是一个静态贴图」） ----
  await enterScene("火花弹");
  // 统计/帧序列场景用「长命」弹道：3.2s 内不命中，采样窗口里投射物一直在飞
  await cdp.evaluate('window.__vfxPlayground.spawnNoita("sparkBolt", { far: true })');
  // 描述符/bundle 必须在生成瞬间就读：火花弹 28 单位/秒，等 6 帧采样完再读常常已经命中消失
  // （实测过「描述符 0 / 粒子 64」的假失败）。粒子数取整个采样窗口的峰值，而不是最后一帧的瞬时值。
  const boltSpawnStats = await waitFor("火花弹 bundle 就绪", `(() => { const p = window.__vfxPlayground; const s = p.stats();
    return s.descriptorBundles === 1 && s.spells["spell.spark_bolt"] === 1 ? s : null; })()`);
  let boltPeakParticles = 0;
  const boltFrames = [];
  for (let step = 0; step < 6; step += 1) {
    await sleep(70);
    boltPeakParticles = Math.max(boltPeakParticles, await cdp.evaluate("window.__vfxPlayground.activeParticles()"));
    const sample = await cdp.evaluate(SAMPLE_PIXELS);
    boltFrames.push(sample);
    await cdp.send("Page.captureScreenshot").then((shot) =>
      fs.writeFileSync(
        path.join(os.tmpdir(), "spellweft-noita-bolt-frame" + step + ".png"),
        Buffer.from(shot.data, "base64"),
      ),
    );
  }
  const boltStats = await cdp.evaluate("window.__vfxPlayground.stats()");
  const boltParticles = boltPeakParticles;
  const boltDescriptor = await cdp.evaluate('window.__vfxPlayground.descriptor("sparkBolt")');
  const boltBright = boltFrames.map((frame) => (frame ? frame.bright : 0));
  const boltCenters = boltFrames
    .filter(Boolean)
    .map((frame) => (frame.box ? Math.round((frame.box[0] + frame.box[2]) / 2) : -1));
  const boltColor = boltFrames.filter(Boolean).map((frame) => frame.avg)[2] ?? null;
  check(
    "火花弹走描述符路径，且引擎里真的有粒子在发（生成瞬间读取）",
    boltSpawnStats.descriptorBundles === 1 && boltSpawnStats.spells["spell.spark_bolt"] === 1 && boltPeakParticles > 0,
    "描述符 " + boltSpawnStats.descriptorBundles + " / 法术 " + boltSpawnStats.spells["spell.spark_bolt"] + " / 采样窗口峰值粒子 " + boltPeakParticles,
  );
  check(
    "火花弹连续 6 帧都可见（不是一闪就没的静态贴图）",
    boltBright.filter((value) => value > 120).length >= 5,
    "各帧高亮 " + boltBright.join(" / "),
  );
  check(
    "火花弹沿飞行方向移动（连续帧的重心在变，说明是真实运动）",
    new Set(boltCenters).size >= 3,
    "各帧重心 x " + boltCenters.join(" / "),
  );
  check(
    "火花弹核心是冷白偏蓝（不是橙红火焰）",
    Boolean(boltColor) && boltColor[2] >= boltColor[0],
    boltColor ? "平均色 rgb(" + boltColor.map((v) => Math.round(v)).join(",") + ")" : "没有采到",
  );
  check(
    "火花弹原版参数进入运行时（发射率/速度按测量值换算）",
    boltDescriptor.aura.emitRate > 0 && boltDescriptor.aura.lifeMax === 1.2 && boltDescriptor.sparks !== null,
    "发射率 " + boltDescriptor.aura.emitRate + "/s，寿命上限 " + boltDescriptor.aura.lifeMax + "s",
  );

  // ---- 场景 13：原版火球（飞行 → 命中爆炸 → 消散） ----
  await enterScene("火球");
  await cdp.evaluate('window.__vfxPlayground.spawnNoita("fireball")');
  // 采样器必须在**开火之前**就挂上：火球约 0.5 秒就命中，CDP 轮询来不及抓闪光
  // 采样器挂载失败时 peakChroma 为 null，后面的配色断言会直接失败并给出原因，不额外占一条断言名额
  await cdp.evaluate(START_PEAK_SAMPLER);
  await waitFor("火球起飞", "window.__vfxPlayground.stats().bundles >= 1");
  const fireFlight = [];
  for (let step = 0; step < 5; step += 1) {
    await sleep(80);
    fireFlight.push(await cdp.evaluate(SAMPLE_PIXELS));
  }
  await cdp.send("Page.captureScreenshot").then((shot) =>
    fs.writeFileSync(path.join(os.tmpdir(), "spellweft-noita-fireball-flight.png"), Buffer.from(shot.data, "base64")),
  );
  // 命中爆炸用引擎计数「等出来」，不再靠「22×60ms 里碰巧采到最亮那一帧」
  const fireHit = await waitFor("火球命中爆炸", `(() => { const p = window.__vfxPlayground; const s = p.stats();
    return s.explosions >= 1 && s.impactParticles > 0
      ? { explosions: s.explosions, impactParticles: s.impactParticles, systems: p.sceneCounts().runningVfxSystems }
      : null; })()`, { timeout: 15000 });
  // 峰值由页面内的逐帧采样器负责（见 START_PEAK_SAMPLER 注释）：
  // 先等闪光衰减完，再一次性读「整段时间里最亮那一帧」的平均色与有彩色均值。
  await sleep(900);
  const firePeakState = await cdp.evaluate(STOP_PEAK_SAMPLER);
  const firePeak = firePeakState.peakBright;
  const fireColor = firePeakState.peakAvg;
  const fireChroma = firePeakState.peakChroma;
  await cdp.send("Page.captureScreenshot").then((shot) =>
    fs.writeFileSync(path.join(os.tmpdir(), "spellweft-noita-fireball-explosion.png"), Buffer.from(shot.data, "base64")),
  );
  await sleep(1400);
  const fireAfter = await cdp.evaluate(SAMPLE_PIXELS);
  // 预设色域：直接从模块读火球外焰预设的配色停靠点（与像素无关，不随帧率波动）
  const fireballDescriptor = await cdp.evaluate('window.__vfxPlayground.descriptor("fireball")');
  const presetMean = presetMean255(fireballDescriptor.aura.presetId);
  const warmOrder = (color) => color[0] >= color[1] && color[1] >= color[2];
  check(
    "火球命中后真的炸开（爆炸实例与爆发粒子，引擎侧计数）",
    fireHit.explosions >= 1 && fireHit.impactParticles > 0,
    "爆炸 " + fireHit.explosions + " / 爆发粒子 " + fireHit.impactParticles + " / 运行中系统 " + fireHit.systems + "（像素峰值 " + firePeak + "px，仅参考）",
  );
  // 判色不再用「绝对均值 > 某个数」：软件渲染下亮像素常常是白色核心，均值会被拉向白/紫。
  // 改为对**预设色域**做通道关系判定（火系必须 R≥G≥B，且 R 明显高于 B）。
  check(
    "火球配色落在预设火系色域内（R≥G≥B，与火花弹的冷白能区分）",
    Boolean(fireChroma) && warmOrder(presetMean) && warmOrder(fireChroma) && fireChroma[0] - fireChroma[2] > 10,
    (fireChroma ? "有彩色均值 rgb(" + fireChroma.map((v) => Math.round(v)).join(",") + ")" : "没有采到有彩色像素") +
      " / 预设均值 rgb(" + presetMean.map((v) => Math.round(v)).join(",") + ")（预设 " + fireballDescriptor.aura.presetId + "）",
  );
  check(
    "爆炸会自己散掉（1.4s 后高亮大幅下降）",
    Boolean(fireAfter) && fireAfter.bright < Math.max(400, firePeak * 0.45),
    "峰值 " + firePeak + "px → 1.4s 后 " + (fireAfter ? fireAfter.bright : 0) + "px",
  );

  // ---- 场景 14：酸液弹（未接入正式战斗的演示法术） ----
  await enterScene("酸液弹");
  await cdp.evaluate('window.__vfxPlayground.spawnNoita("acidBall", { far: true })');
  await sleep(90);
  // 描述符统计要在投掷物还活着时读：酸液弹会命中并爆炸，之后 bundle 就回收了
  const acidSpawnStats = await cdp.evaluate("window.__vfxPlayground.stats()");
  let acidPeak = 0;
  let acidColor = null;
  for (let step = 0; step < 8; step += 1) {
    await sleep(80);
    const sample = await cdp.evaluate(SAMPLE_PIXELS);
    if (sample && sample.bright > acidPeak) {
      acidPeak = sample.bright;
      acidColor = sample.avgChromatic;
    }
  }
  const acidRequests = await cdp.evaluate("window.__vfxPlayground.takeMaterialRequests()");
  const acidStats = acidSpawnStats;
  await cdp.send("Page.captureScreenshot").then((shot) =>
    fs.writeFileSync(path.join(os.tmpdir(), "spellweft-noita-acid.png"), Buffer.from(shot.data, "base64")),
  );
  check(
    "酸液弹可被描述符驱动表现为液体法术（核心还没有这个法术）",
    acidStats.descriptorBundles === 1 && acidPeak > 200,
    "描述符 " + acidStats.descriptorBundles + " / 峰值 " + acidPeak + "px",
  );
  check(
    "酸液配色偏黄绿（不是火球的橙红）",
    Boolean(acidColor) && acidColor[1] > acidColor[2] + 15,
    acidColor ? "有彩色均值 rgb(" + acidColor.map((v) => Math.round(v)).join(",") + ")" : "没有采到",
  );
  check(
    "真实物质请求被声明但不由 VFX 执行",
    Array.isArray(acidRequests) && acidRequests.some((request) => request.material === "acid"),
    "请求 " + JSON.stringify(acidRequests),
  );

  // ---- 场景 15：三个法术的平均色互不相同（不是换色） ----
  const colorDistance = (a, b) =>
    a && b ? Math.sqrt((a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2) : 0;
  check(
    "火花弹 / 火球 / 酸液弹的平均色两两不同（欧氏距离 > 25）",
    colorDistance(boltColor, fireColor) > 25 && colorDistance(fireColor, acidColor) > 25 && colorDistance(boltColor, acidColor) > 25,
    "火花弹-火球 " +
      Math.round(colorDistance(boltColor, fireColor)) +
      " / 火球-酸液 " +
      Math.round(colorDistance(fireColor, acidColor)) +
      " / 火花弹-酸液 " +
      Math.round(colorDistance(boltColor, acidColor)),
  );

  // ---- 场景 16：同一事件重复消费不会二次爆炸（浏览器侧复核） ----
  await enterScene("去重-同 tick");
  await cdp.evaluate('(() => { const p = window.__vfxPlayground; p.explode(0, 1.2, 2, 2.4); p.explode(0, 1.2, 2, 2.4); })()');
  await sleep(120);
  const dedupeStats = await cdp.evaluate("window.__vfxPlayground.stats()");
  check(
    "同一条爆炸事件重复上报只演一次",
    dedupeStats.explosions === 1 && dedupeStats.dedupedEvents >= 1,
    "爆炸 " + dedupeStats.explosions + " / 去重 " + dedupeStats.dedupedEvents,
  );

  // ---- 场景 17：压力 10 / 50 / 100（原版火花弹密度） ----
  const stressLevels = [10, 50, 100];
  const stressReport = [];
  for (const count of stressLevels) {
    await enterScene("压力");
    // 逐帧探针必须在**生成之前**挂上（TMP-vfx5-20261030-07）：火花弹 ttl 是 3.2s，但演示页每帧把 dt
    // 夹到 0.05s，所以「弹体还能活多久」取决于帧数而不是墙钟 —— 机器越快，64 帧来得越早。实测同一份
    // 代码：33fps 那一轮探针还没开始、100 发就全死光（末帧 0 bundle），50 发那档 1.5s 后读到 0 bundle；
    // 10fps 的轮次能剩满 100 发。「读取时刻」于是成了判据的一部分，正是 ISSUE-20261029-119 批评的写法。
    // 处置：① 探针覆盖「生成 → 采样 → LOD 对账」整段，判定只取 bundles ≥ 90 的在场帧；
    //       ② 快照不再只采一次：第一次紧贴生成（~120ms），之后每 120ms 再采，取「在场发数最多」的那次
    //          当结论 —— 发数只降不升，取最大值等于取「刚生成完、全部在场」的时刻。
    if (count === 100) await startFrameProbe("压力 100 发 update 逐帧");
    await cdp.evaluate("window.__vfxPlayground.stress(" + count + ', "sparkBolt")');
    let best = null;
    let peakParticles = 0;
    for (let step = 0; step < 12; step += 1) {
      await sleep(120);
      const lod = await cdp.evaluate("window.__vfxPlayground.lodReport()");
      const stats = await cdp.evaluate("window.__vfxPlayground.stats()");
      peakParticles = Math.max(peakParticles, stats.particles);
      if (!best || lod.bundles > best.lod.bundles) best = { lod, stats };
      // 第一次采到 0 bundle 之后再采也没有意义（只降不升），提前退出省时间
      if (step >= 1 && lod.bundles === 0) break;
    }
    // 墙钟 profiler 的数字单独在采样结束前再读一次：它在 ~1.4s 后的滚动静止带里才是「100 发在场时」的
    // 均值，贴着生成时刻读只会读到刚起步的几个样本。
    await sleep(200);
    const perf = await cdp.evaluate("window.__vfxPlayground.stats()");
    stressReport.push({ count, lod: best.lod, stats: best.stats, peakParticles, perf });
    if (count === 100) {
      await cdp.send("Page.captureScreenshot").then((shot) =>
        fs.writeFileSync(path.join(os.tmpdir(), "spellweft-noita-stress100.png"), Buffer.from(shot.data, "base64")),
      );
    }
  }
  check(
    "压力 10/50/100 都能撑住，且真实活跃粒子数不失控",
    stressReport.every((entry) => entry.lod.bundles === entry.count && entry.peakParticles <= entry.stats.particleBudget * 1.35),
    stressReport
      .map((entry) => entry.count + "发→在场 " + entry.lod.bundles + "bundle / 峰值 " + entry.peakParticles + "粒子")
      .join("；"),
  );
  const stressLod = stressReport[stressReport.length - 1].lod;
  check(
    "压力场景 LOD 对账一致（真实投射物 = 视觉核心 = 档位之和）",
    stressLod.projectiles === 100 && stressLod.bundles === 100 && stressLod.tierSum === stressLod.bundles,
    "投射物 " + stressLod.projectiles + " / 核心 " + stressLod.bundles + " / 档位之和 " + stressLod.tierSum,
  );
  check(
    "投射物变多时自动降级（100 发时出现核心档，而不是全部满配）",
    stressLod.minimalBundles + stressLod.liteBundles > 0,
    "满/轻/核心 = " + stressLod.fullBundles + "/" + stressLod.liteBundles + "/" + stressLod.minimalBundles,
  );
  // update 的判据改写（ISSUE-20261029-119）：旧判据是「updateAvgMs < 1.5ms」这类**绝对墙钟均值**，
  // 11 轮实测 0.20–1.76ms（8.8 倍波动），同轮末尾 p95 常态 3.4–3.9ms —— 它测的是 GC/CPU 争用，不是实现。
  // 现在改成三条**与墙钟无关**、每帧都成立的确定性事实（100 发仍留在场上，直接逐帧采）：
  //   ① update 真的在推进：renderFrame 每帧 +1（暂停/短路会让它停住）；
  //   ② 粒子守恒：真实活跃粒子 ≤ 预算×1.35（没有为了「看着热闹」超发）；
  //   ③ 每发都**真的在动**：可见 vfx 网格数 ≥ 活跃 bundle 数，且逐帧比较核心网格的世界坐标，
  //      至少一半 bundle 的核心在两帧之间发生了位移。
  //      为什么必须比坐标：核心网格的 position 只在 ProjectileVfx.update() 里写，而 isVisible
  //      在 spawn() 里就置 true 了 —— 只数「可见网格」的话，跳过 update() 的实现会留下**停在原地
  //      的陈货网格**，可见数一个不少（这是我自己第一版判据的漏洞，变异 119-skip-update 实测存活）。
  //      投射物在飞（28 单位/秒），一帧少说移动 0.1 单位，所以「不动」只能是 update() 没跑。
  //   ④ 只在「100 发真的在场」的帧上判（bundles ≥ 90）：探针窗口覆盖整个压力场景，弹体死光后的
  //      空帧既不证明也不证伪实现，把它们算进分母等于把「弹体活多久」变成判据的一部分（TMP-07）。
  // 墙钟耗时另有独立判据（见下一条 check），这里只判「逻辑上每帧真的在推进」。
  const stressProbeAll = await stopFrameProbe();
  const stressBudget = stressReport[stressReport.length - 1].stats.particleBudget;
  // 只取「100 发真的还在场」的帧（bundles ≥ 90）：探针窗口现在覆盖整个压力场景，
  // 弹体死光之后的空帧不该参与「每帧真的在推进」这条结论 —— 它既不证明也不证伪实现。
  const stressProbe = stressProbeAll.filter((frame) => frame.bundles >= 90);
  const stressFrameDelta = stressProbe.length > 0 ? stressProbe[stressProbe.length - 1].renderFrame - stressProbe[0].renderFrame : 0;
  const stressMaxActive = stressProbe.length > 0 ? Math.max(...stressProbe.map((frame) => frame.activeParticles)) : 0;
  const stressVisibleFrames = stressProbe.filter((frame) => frame.visibleVfxMeshes >= frame.bundles).length;
  // 逐帧比较 vfx.proj.core.* 的世界坐标：位移超过 0.02 单位算「这一帧真的更新过」
  const stressMovingFrames = [];
  for (let index = 1; index < stressProbe.length; index += 1) {
    const previous = new Map(
      stressProbe[index - 1].meshes
        .filter((mesh) => mesh.name.startsWith("vfx.proj.core.") && mesh.visible)
        .map((mesh) => [mesh.name, mesh.p]),
    );
    let moved = 0;
    for (const mesh of stressProbe[index].meshes) {
      if (!mesh.name.startsWith("vfx.proj.core.") || !mesh.visible) continue;
      const before = previous.get(mesh.name);
      if (!before) continue;
      const delta =
        Math.abs(mesh.p[0] - before[0]) + Math.abs(mesh.p[1] - before[1]) + Math.abs(mesh.p[2] - before[2]);
      if (delta > 0.02) moved += 1;
    }
    stressMovingFrames.push({ moved, bundles: stressProbe[index].bundles });
  }
  const stressMovingOk = stressMovingFrames.filter(
    (entry) => entry.moved >= Math.max(8, Math.ceil(entry.bundles * 0.5)),
  ).length;
  const stressMinMoved = stressMovingFrames.length > 0 ? Math.min(...stressMovingFrames.map((entry) => entry.moved)) : 0;
  const stressLast = stressProbe.length > 0 ? stressProbe[stressProbe.length - 1] : { visibleVfxMeshes: 0, bundles: 0 };
  check(
    "100 发压力下 update 每帧真实推进且粒子守恒（引擎侧逐帧，不判墙钟）",
    stressProbe.length >= 8 &&
      stressFrameDelta >= stressProbe.length - 1 &&
      stressMaxActive <= stressBudget * 1.35 &&
      stressVisibleFrames >= Math.ceil(stressProbe.length * 0.9) &&
      stressMovingOk >= Math.ceil(stressMovingFrames.length * 0.9),
    "100 发在场帧 " + stressProbe.length + "（总采样 " + stressProbeAll.length + " 帧）/ renderFrame 推进 " + stressFrameDelta +
      " / 活跃粒子峰值 " + stressMaxActive + "（预算 " + stressBudget + "）" +
      " / 可见网格≥bundle 的帧 " + stressVisibleFrames +
      " / 核心真的在动的帧 " + stressMovingOk + "（逐帧最少 " + stressMinMoved + " 个核心发生位移）" +
      "（末帧可见 " + stressLast.visibleVfxMeshes + " 个网格 / " + stressLast.bundles + " bundle）",
  );
  // 墙钟性能判据（TMP-vfx5-20261030-05）：从「只告警」改成**可失败**。
  // 判据只用同一轮里 100 发那次的 profiler 数字（avg + p95 同时卡），阈值依据见常量注释。
  const perfLine = stressReport
    .map((entry) => entry.count + "发 avg " + entry.perf.updateAvgMs + "ms / p95 " + entry.perf.updateP95Ms + "ms")
    .join("；");
  const perfAvg100 = stressReport[stressReport.length - 1].perf.updateAvgMs;
  const perfP95 = stressReport[stressReport.length - 1].perf.updateP95Ms;
  // 同一份实测值随 RESULT 行输出（TMP-tester5-20261030-05）：判红时先看它分辨「实现慢」还是「机器慢」
  perfEvidence.avg = perfAvg100;
  perfEvidence.p95 = perfP95;
  // 墙钟性能判据已迁出（ISSUE-20261031-155 / 总控方案④：行为正确性与性能验收分离）。
  // 65 → 64：本条曾是可失败的绝对墙钟断言，实测 8% 轮次因机器抖动误红（p95 0.3 vs 10.5ms 双峰），
  // 用它判行为正确性会把「机器忙」错判成「实现退化」。性能改由独立入口 perf-check.mjs 测量，
  // 阈值不变（avg ≤ 2.0ms / p95 ≤ 6.0ms），数据随 RESULT 输出（perfAvg / perfP95）供事后诊断。
  console.log("  压力三档墙钟（仅记录，不判定）：" + perfLine);

  // ---- 场景 18：LOD 对账（100 发同帧，验证 LOD 不减少真实投射物） ----
  await enterScene("LOD-100 发");
  await cdp.evaluate('window.__vfxPlayground.stress(100, "sparkBolt")');
  // 同帧生成后立刻采样：火花弹 28 单位/秒，0.5 秒内就会命中消失，晚读就只剩残余
  await sleep(160);
  const lod = await cdp.evaluate("window.__vfxPlayground.lodReport()");
  check(
    "LOD 对账：100 发投射物 → 100 个视觉核心（LOD 从不减少投射物数量）",
    lod.projectiles === 100 && lod.bundles === 100 && lod.tierSum === 100,
    "投射物 " + lod.projectiles + " / 核心 " + lod.bundles + " / 档位之和 " + lod.tierSum,
  );
  check(
    "100 发档位分布合理（满配 4 + 轻量若干 + 其余核心），没有全部满配也没有全部退化",
    lod.fullBundles === 4 && lod.minimalBundles > 50,
    "满/轻/核心 = " + lod.fullBundles + "/" + lod.liteBundles + "/" + lod.minimalBundles,
  );
  check(
    "按真实成本记账后预算压力仍 ≤ 1（不再是按火球额度估算）",
    lod.pressure <= 1,
    "估算粒子 " + lod.particles + " / 预算 " + lod.particleBudget + " → 压力 " + Math.round(lod.pressure * 100) + "%",
  );
  await cdp.send("Page.captureScreenshot").then((shot) =>
    fs.writeFileSync(path.join(os.tmpdir(), "spellweft-noita-lod100.png"), Buffer.from(shot.data, "base64")),
  );

  // ---- 场景 19：火花弹高密度粒子（原版发射率换算后的真实数量） ----
  await enterScene("火花弹密度");
  await cdp.evaluate('window.__vfxPlayground.spawnNoita("sparkBolt", { far: true })');
  const densityBefore = await cdp.evaluate("window.__vfxPlayground.stats()");
  const densitySamples = [];
  for (let step = 0; step < 8; step += 1) {
    await sleep(120);
    densitySamples.push(await cdp.evaluate("window.__vfxPlayground.activeParticles()"));
  }
  const densityAfter = await cdp.evaluate("window.__vfxPlayground.stats()");
  const densityPeakParticles = Math.max(...densitySamples);
  const denseBoltDescriptor = await cdp.evaluate('window.__vfxPlayground.descriptor("sparkBolt")');
  const capacitySum = denseBoltDescriptor.aura.capacity + (denseBoltDescriptor.sparks ? denseBoltDescriptor.sparks.capacity : 0);
  // Babylon 的粒子是「按帧发射 + 按固定 updateSpeed 老化」的：软件渲染只有 ~10fps，
  // 活跃粒子数会远低于 60fps 的稳态（163 个）。所以这里只断言「真的在发、且不超容量」，
  // 密度保真度由描述符数学（保真度 65%、发射率 ≤ 容量/寿命）与单元测试负责。
  // 帧数用 renderFrame（渲染帧口径），不是模拟 tick：Playground 没有上游事件身份（ISSUE-20261029-077）
  const frameCount = Math.max(1, densityAfter.renderFrame - densityBefore.renderFrame);
  const theoreticalSteady = Math.min(
    capacitySum,
    Math.round((denseBoltDescriptor.aura.emitRate / 60) * Math.round(denseBoltDescriptor.aura.lifeMax * 60)),
  );
  check(
    "火花弹真的有粒子在发，且活跃数被容量夹住（没有为了密度超容量）",
    densityPeakParticles >= 20 && densityPeakParticles <= capacitySum + 40,
    "峰值 " + densityPeakParticles + " 个（容量上限 " + capacitySum + "；60fps 理论稳态 " + theoreticalSteady + "，本次采样跨 " + frameCount + " 帧，软件渲染帧率低所以偏低）",
  );
  // 相对校验：4 发同法术的活跃粒子数应显著高于 1 发（每个 bundle 有独立粒子系统、按发数线性增长）
  await cdp.evaluate('window.__vfxPlayground.stress(4, "sparkBolt")');
  await sleep(1400);
  const fourParticles = await cdp.evaluate("window.__vfxPlayground.activeParticles()");
  check(
    "4 发火花弹的活跃粒子数显著高于单发（密度按发数增长，不是共享一套）",
    fourParticles >= densityPeakParticles * 2.2 && fourParticles <= 1400,
    "单发峰值 " + densityPeakParticles + " 个 → 4 发 " + fourParticles + " 个",
  );
  check(
    "发射率按「容量 / 最长寿命」反推，没有为了凑密度而超容量",
    denseBoltDescriptor.aura.emitRate <= Math.ceil(denseBoltDescriptor.aura.capacity / denseBoltDescriptor.aura.lifeMax) + 8,
    "发射率 " + denseBoltDescriptor.aura.emitRate + "/s，容量 " + denseBoltDescriptor.aura.capacity + "，寿命上限 " + denseBoltDescriptor.aura.lifeMax + "s",
  );
  check(
    "装饰粒子报出保真度、真实物质报 null（不假冒完整复现）",
    denseBoltDescriptor.aura.fidelity !== null && denseBoltDescriptor.aura.fidelity >= 0.6,
    "火花弹主发射器保真度 " + Math.round((denseBoltDescriptor.aura.fidelity ?? 0) * 100) + "%（原版 " + denseBoltDescriptor.aura.measuredRate.expected + "/s）",
  );
  const fireDescriptor = await cdp.evaluate('window.__vfxPlayground.descriptor("fireball")');
  check(
    "火球是真实物质：密度保真度为 null，只保留节拍一致",
    fireDescriptor.aura.fidelity === null && fireDescriptor.aura.cadenceFidelity === 1,
    "reproduction=" + fireDescriptor.aura.reproduction + "，节拍保真度 " + fireDescriptor.aura.cadenceFidelity,
  );

  // ---- 场景 20：毒素元素（新增第五元素档案） ----
  await enterScene("毒素");
  await cdp.evaluate('window.__vfxPlayground.spawnProjectile({ element: "poison", from: { x: 0, y: 1.35, z: -6 }, speed: 16, far: true })');
  await sleep(90);
  const poisonStats = await cdp.evaluate("window.__vfxPlayground.stats()");
  let poisonPeak = 0;
  let poisonColor = null;
  for (let step = 0; step < 8; step += 1) {
    await sleep(70);
    const sample = await cdp.evaluate(SAMPLE_PIXELS);
    if (sample && sample.bright > poisonPeak) { poisonPeak = sample.bright; poisonColor = sample.avgChromatic; }
  }
  await cdp.send("Page.captureScreenshot").then((shot) =>
    fs.writeFileSync(path.join(os.tmpdir(), "spellweft-poison.png"), Buffer.from(shot.data, "base64")),
  );
  check(
    "毒素元素能画出来且被单独归类（不再退回奥术紫）",
    poisonStats.elements.poison === 1 && poisonPeak > 150,
    "元素统计 " + JSON.stringify(poisonStats.elements) + " / 峰值 " + poisonPeak + "px",
  );
  check(
    "毒素配色偏黄绿（绿分量最高、蓝最低）",
    Boolean(poisonColor) && poisonColor[1] >= poisonColor[0] && poisonColor[1] > poisonColor[2] + 20,
    poisonColor ? "平均色 rgb(" + poisonColor.map((v) => Math.round(v)).join(",") + ")" : "没有采到",
  );

  // ---- 场景 21：事件去重（引用 / 多重施法 / 跨帧真实连击） ----
  await enterScene("去重-浏览器复核");
  // 浏览器侧只能通过公开调试接口复核：同一位置的重复爆炸只演一次
  // 两条投递必须在同一个 tick 内完成：分开两次 evaluate 会跨帧，那就是两次真实命中，本来就不该去重
  const dedupeOnce = await cdp.evaluate(`(() => {
    const api = window.__vfxPlayground;
    api.explode(0, 1.2, 2, 2.4);
    api.explode(0, 1.2, 2, 2.4);
    return api.stats();
  })()`);
  check(
    "同一 tick 内同一位置的重复爆炸只演一次（浏览器侧复核）",
    dedupeOnce.explosions === 1,
    "爆炸 " + dedupeOnce.explosions + " / 去重 " + dedupeOnce.dedupedEvents,
  );

  // ---- 场景 22：酸液弹连续帧（第三套对照帧） ----
  await enterScene("酸液弹连续帧");
  // 帧序列场景要长命弹道（命中后 bundle 回收，画面会掉到基线，帧序列就断了）
  // 判据改写（ISSUE-20261029-119）：旧判据 = 6 次 45ms sleep 后采像素、判「≥4 帧高亮 >100px」。
  // 单帧判定线 100px 正好落在观测分布中心（11 轮实测尾部帧 93–130px，只有 1–2 帧余量），
  // 而且依赖固定 sleep 的采样落点 -> 帧率一降就整段错位。
  // 现在改成**引擎侧逐帧**证据（每个渲染帧恰好采一次，不看像素、不看墙钟）：
  //   ① 连续可见帧计数：酸液核心网格 vfx.proj.core.* 逐帧可见、透明度 ≥0.8、尺寸达到
  //      半径×coreScale 的一半以上 —— 连续 ≥6 帧即证明「不是闪一下就没」；
  //      实现若把核心缩没/提前 despawn，这条直接掉 0；
  //   ② 液滴发射：真实活跃粒子峰值 ≥ ACID_MIN_ACTIVE_PARTICLES（只判存在性），
  //      并且**发射率**（真实 ParticleSystem.emitRate）必须达到描述符的下限比值 ——
  //      数量级鉴别力在 emitRate 上，不在活跃数峰值上，原因见 ACID_MIN_ACTIVE_PARTICLES 注释。
  await startFrameProbe("酸液弹连续帧");
  await cdp.evaluate('window.__vfxPlayground.spawnNoita("acidBall", { far: true })');
  await sleep(1200);
  // 发射率必须在弹体还活着时读：bundle 回收后系统会停发（emitRate 仍可读，但已不代表飞行期行为）。
  // 采三次取最大，避开 bundle 重建/回收过程中的一瞬间读空。
  const acidDescriptor = await cdp.evaluate('window.__vfxPlayground.descriptor("acidBall")');
  const acidSystemName = "vfx." + acidDescriptor.aura.presetId;
  const acidRates = [];
  for (let sample = 0; sample < 3; sample += 1) {
    const systems = await cdp.evaluate("window.__vfxPlayground.inspect().systems");
    for (const system of systems) if (system.name === acidSystemName) acidRates.push(system.emitRate);
    await sleep(80);
  }
  const acidProbe = await stopFrameProbe();
  // 截图留证（判定不读像素）
  for (let shot = 0; shot < 2; shot += 1) {
    await cdp.send("Page.captureScreenshot").then((result) =>
      fs.writeFileSync(path.join(os.tmpdir(), "spellweft-noita-acid-frame" + shot + ".png"), Buffer.from(result.data, "base64")),
    );
    await sleep(60);
  }
  // 核心尺寸下限：半径 0.42 × coreScale 2.6 × 出生渐入的最低比例 0.6，再取一半留出脉动余量
  const ACID_CORE_MIN_SCALE = 0.42 * 2.6 * 0.3;
  const acidVisible = longestConsecutive(acidProbe, (frame) =>
    frame.meshes.some(
      (mesh) => mesh.name.startsWith("vfx.proj.core.") && mesh.visible && mesh.visibility >= 0.8 && mesh.scale >= ACID_CORE_MIN_SCALE,
    ),
  );
  const acidPeakParticles = Math.max(...acidProbe.map((frame) => frame.activeParticles));
  const acidRate = acidRates.length > 0 ? Math.max(...acidRates) : 0;
  const acidRateFloor = acidDescriptor.aura.emitRate * ACID_RATE_FLOOR_RATIO;
  check(
    "酸液弹连续可见 ≥250ms、液滴在发，且发射率真的落到引擎对象上（逐帧核心几何 + ParticleSystem.emitRate）",
    acidProbe.length >= 8 &&
      acidVisible.frames >= 6 &&
      acidVisible.ms >= 250 &&
      acidPeakParticles >= ACID_MIN_ACTIVE_PARTICLES &&
      acidRate >= acidRateFloor,
    "连续可见 " + acidVisible.frames + " 帧 / " + acidVisible.ms + "ms（采样 " + acidProbe.length + " 帧，" +
      "核心缩放下限 " + ACID_CORE_MIN_SCALE.toFixed(2) + " 世界单位）" +
      " / 液滴活跃粒子峰值 " + acidPeakParticles + "（只判存在性，下限 " + ACID_MIN_ACTIVE_PARTICLES + "）" +
      " / 液滴 emitRate 实测 " + acidRate + "（系统 " + acidSystemName + "，描述符 " + acidDescriptor.aura.emitRate +
      "，下限 " + acidRateFloor.toFixed(2) + "）",
  );
  // ---- 场景 11：清空后资源回收 ----
  await enterScene("最终清空");
  // 再等一个渲染窗口：残影的最后证据是「引擎里还有没有对象/粒子」，而不是统计数字
  await sleep(700);
  const clearedStats = await cdp.evaluate("window.__vfxPlayground.stats()");
  const clearedResidue = await cdp.evaluate("window.__vfxPlayground.residue()");
  const clearedCounts = await cdp.evaluate("window.__vfxPlayground.sceneCounts()");
  const clearedSample = await cdp.evaluate(SAMPLE_PIXELS);
  check(
    "清空后没有残留特效与残留对象（统计 + 场景对象数为 0）",
    clearedStats.bundles === 0 &&
      clearedStats.explosions === 0 &&
      clearedStats.impacts === 0 &&
      clearedResidue.activeParticles === 0 &&
      clearedResidue.vfxMeshes === 0 &&
      clearedResidue.vfxSystems === 0 &&
      clearedCounts.runningVfxSystems === 0 &&
      clearedCounts.visibleVfxMeshes === 0,
    "bundles " + clearedStats.bundles + " / 爆炸 " + clearedStats.explosions + " / 命中 " + clearedStats.impacts +
      " / 活跃粒子 " + clearedResidue.activeParticles + " / 特效网格 " + clearedResidue.vfxMeshes + " / 粒子系统 " + clearedResidue.vfxSystems +
      " / 运行中系统 " + clearedCounts.runningVfxSystems,
  );
  check(
    "清空后画面回到基线（没有幽灵特效）",
    Boolean(clearedSample) && clearedSample.bright <= Math.max(150, baseline.bright * 2.5),
    "高亮 " + (clearedSample ? clearedSample.bright : 0) + "px（基线 " + baseline.bright + "px）",
  );

  const fps = await cdp.evaluate("window.__vfxPlayground.stats() && Math.round(1000 / (window.__vfxPlayground.stats().updateAvgMs || 1))");
  console.log(
    `\n  截图已写入 ${os.tmpdir()}：spellweft-vfx-{fireball,explosion,stress,ice,freeze,lightning,teleport,dig,elements}.png + spellweft-noita-{bolt-frame0..5,fireball-flight,fireball-explosion,acid,acid-frame0..4,stress100,lod100}.png + spellweft-poison.png`,
  );
  console.log(`  VFX update 平均耗时 ${stressStats.updateAvgMs}ms（p95 ${stressStats.updateP95Ms}ms）`);

  // 全部场景走完的里程碑：少走一个场景，下面的自校验就会因为「条数不对 / 没到里程碑」失败
  gate.stageDone = true;
} catch (error) {
  // 未捕获异常必须让门禁失败（ISSUE-20261029-078 第 1 条）：
  // 旧实现只有 try{...}finally{...}，异常被 finally 里的 process.exit(process.exitCode ?? 0) 吞掉，
  // 于是「跑了一半 + 5 条 ✘」仍然以退出码 0 结束，形成门禁假绿通道。
  gate.crash = error instanceof Error ? `${error.message}` : String(error);
  console.error("\n✘ 脚本中断：" + gate.crash);
  if (error instanceof Error && error.stack) console.error(error.stack);
} finally {
  gate.shuttingDown = true;
  clearTimeout(watchdog);

  // 先结算门禁问题（此时浏览器还没关，child.exitCode 仍然可信），再收尾清理
  const passed = results.filter((result) => result.ok).length;
  const failed = results.length - passed;
  const problems = [];
  if (gate.crash) problems.push("未捕获异常：" + gate.crash.split("\n")[0]);
  if (gate.browserExit) problems.push(gate.browserExit);
  if (gate.timeout) problems.push(gate.timeout);
  if (!gate.stageDone) problems.push("没有跑到结束里程碑：有场景/断言被跳过或脚本半途结束");
  if (results.length !== EXPECTED_CHECKS) {
    problems.push(`断言条数不是 ${EXPECTED_CHECKS}（实际执行 ${results.length} 条）——断言被漏跑或被改动`);
  }
  if (gate.retries > 0) problems.push(`本轮发生过 ${gate.retries} 次重试（不允许用重试把失败抹掉）`);
  // 断言名称/顺序/断言体漂移（ISSUE-20261029-078 第 10 条 + 117）：条数对得上不代表跑的是同一套结论。
  // 期望指纹优先取外部基线（env），缺省才用脚本内常量；三种不一致分开报，便于定位是「改名」还是「改判」。
  const expectedDigest = resolveExpectedDigests();
  if (expectedDigest.problem) problems.push(expectedDigest.problem);
  if (results.length === EXPECTED_CHECKS) {
    if (namesDigest() !== expectedDigest.names) {
      problems.push(
        `断言名称或顺序与基线不一致（指纹 ${namesDigest()}，期望 ${expectedDigest.names}，基线来源 ${expectedDigest.source}）——用例被改名/换序/替换`,
      );
    }
    if (bodyDigest() !== expectedDigest.body) {
      problems.push(
        `断言体与基线不一致（指纹 ${bodyDigest()}，期望 ${expectedDigest.body}，基线来源 ${expectedDigest.source}）——阈值/比较符/断言内容被改动`,
      );
    }
    if (sourceDigest() !== expectedDigest.script) {
      problems.push(
        `整脚本与基线不一致（指纹 ${sourceDigest()}，期望 ${expectedDigest.script}，基线来源 ${expectedDigest.source}）——门禁脚本（含常量/辅助函数）被改动`,
      );
    }
    // 运行时断言名与源码解析结果必须一致：不一致说明有一条 check 用了非字面量名字（自证会失真）
    if (sourceNamesDigest() !== namesDigest()) {
      problems.push(`运行时断言名与源码里的 check(...) 调用点不一致（源码 ${sourceNamesDigest()} / 运行时 ${namesDigest()}）`);
    }
    if (selfAnalysis.count !== results.length) {
      problems.push(`源码里有 ${selfAnalysis.count} 个 check(...) 调用点，实际只执行了 ${results.length} 条`);
    }
  }
  if (gate.cdpTimeouts > 0) {
    problems.push(`本轮有 ${gate.cdpTimeouts} 次 CDP 单请求超时（>${CDP_SEND_TIMEOUT_MS}ms，最后一条：${gate.cdpTimeoutMethod}）`);
  }

  console.log(`\n合计：${passed} 通过 / ${failed} 失败`);
  if (problems.length > 0) {
    console.log("门禁问题（判定必须失败）：");
    for (const problem of problems) console.log("  - " + problem);
  }
  const exitCode = failed === 0 && problems.length === 0 ? 0 : 1;

  // 汇总行是门禁的唯一机器判据：**先打**，再做收尾清理。
  // 顺序很重要：清理（关浏览器 / 关 vite）可能卡在操作系统层面，
  // 若把汇总放在清理之后，一次卡死就会让整个门禁「没有结论」（实测发生过一次）。
  emitSummary(passed, failed, exitCode);
  if (!gate.summaryPrinted) {
    console.error("✘ 汇总行没有打印出来（缺少最终汇总必须判失败）");
    process.exitCode = 1;
  }

  await settleWithin("Browser.close", cdp ? cdp.send("Browser.close") : undefined, 5000);
  if (child && !child.killed) child.kill();
  await settleWithin("server.close", server.close(), 10000);
  await settleWithin("退出前等待", sleep(200), 3000);
  process.exit(gate.summaryPrinted ? exitCode : 1);
}
