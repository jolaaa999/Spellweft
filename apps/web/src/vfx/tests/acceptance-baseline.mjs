/**
 * 正式验收基线（ISSUE-20261030-132）：**基线必须来自被测分支之外**。
 *
 * 上一版的问题（独立 Reviewer 实测）：基线常量 `REVIEWED_BASE_REV` 写在
 * `render-check-repeat.mjs` 里，而该文件就在被审分支上。于是「削弱断言 + 顺手改这一行」
 * 只要 2 个提交就自洽；更省的是设一个环境变量，脚本只打一行 ⚠ 照旧 exit 0。
 * 把常量从这个文件搬到同分支另一个文件**不算修复**——那仍然是自证。
 *
 * 本模块的做法：
 *   1. 基线内容存放在**独立 git 分支** `refs/heads/gate/vfx-render-baseline` 的
 *      `gate/vfx-render-baseline.json`。被测分支（feat/vfx-0.3r2）**不包含**这个文件，
 *      因此被审代码的任何提交都无法改动基线；要改基线只能提交到 gate 分支，
 *      而该分支的每次提交都留下 diff，可被独立 diff 出来。
 *   2. 基线文件自带 `selfHash`（除自身外全部字段的稳定 JSON 摘要），手改 JSON 而不重算
 *      摘要会被当场发现。
 *   3. 基线显式记录**被批准提交 + 测试文件 blob + 断言名称清单 + 三份指纹 + 场景配置 +
 *      审核负责人 + 批准记录**，缺一项都判红。
 *   4. 校验时**重新从当前源码解析**断言清单与三份指纹，与基线逐条比对；不一致即红，
 *      且**不跑测试**（跑出全绿也没意义）。
 *
 * 为什么用「文件 blob」而不是「文件内容摘要」：blob SHA-1 由 git 计算，与
 * `git show <rev>:<path>` 同源，审核者能用一条 git 命令独立复核，不需要相信我们的哈希实现。
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { analyze } from "./acceptance-digest.mjs";

/** 基线文件格式版本。任何字段语义变化都必须升版本，旧基线随之失效。 */
export const BASELINE_SCHEMA = "spellweft-vfx-render-baseline/1";

/** 基线所在分支（**不在被测分支上**）。 */
export const DEFAULT_BASELINE_REF = "refs/heads/gate/vfx-render-baseline";

/** 基线文件在仓库里的路径。 */
export const BASELINE_PATH = "gate/vfx-render-baseline.json";

/** 允许的基线 ref 白名单：只承认 gate 命名空间，避免有人把 ref 指到被测分支自己。 */
export const ALLOWED_REF_PATTERN = /^refs\/heads\/gate\/[A-Za-z0-9._\/-]+$/;

/** 稳定序列化：对象键排序、无多余空白。用于 selfHash 与审批记录复核。 */
export function stableJson(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return "[" + value.map(stableJson).join(",") + "]";
  const keys = Object.keys(value).sort();
  return "{" + keys.map((k) => JSON.stringify(k) + ":" + stableJson(value[k])).join(",") + "}";
}

/** 基线自摘要：除 selfHash 以外全部字段。 */
export function selfHashOf(baseline) {
  const clone = { ...baseline };
  delete clone.selfHash;
  return createHash("sha256").update(stableJson(clone), "utf8").digest("hex").slice(0, 32);
}

/** git 调用统一入口（失败抛出，由调用方决定退出码）。 */
function git(gitExe, repoRoot, args, encoding = "utf8") {
  return execFileSync(gitExe, args, { cwd: repoRoot, encoding, maxBuffer: 32 * 1024 * 1024 });
}

/** 仓库根目录 */
export function repoRootOf(gitExe, cwd) {
  return git(gitExe, cwd, ["rev-parse", "--show-toplevel"]).trim();
}

/**
 * 从 git 对象读取基线（**不读工作区文件**：工作区可能被未提交改动污染，
 * 也不读被测分支上的同名路径，那里根本没有这个文件）。
 * @returns {{ ref: string, rev: string, baseline: object }}
 */
export function readBaseline(gitExe, repoRoot, ref) {
  if (!ALLOWED_REF_PATTERN.test(ref)) {
    throw new Error("基线 ref 不在允许的命名空间（必须 refs/heads/gate/...）：" + ref);
  }
  const rev = git(gitExe, repoRoot, ["rev-parse", "--verify", ref + "^{commit}"]).trim();
  let raw;
  try {
    raw = git(gitExe, repoRoot, ["show", rev + ":" + BASELINE_PATH]);
  } catch (error) {
    throw new Error("基线文件不存在：" + ref + ":" + BASELINE_PATH + "（" + (error instanceof Error ? error.message : String(error)) + "）");
  }
  let baseline;
  try {
    baseline = JSON.parse(raw);
  } catch (error) {
    throw new Error("基线文件不是合法 JSON：" + (error instanceof Error ? error.message : String(error)));
  }
  return { ref, rev, baseline };
}

/**
 * 校验基线是否可信、是否与当前被测源码一致。
 * 返回 { problems: string[], facts: object }：problems 非空即必须判红。
 */
export function validateBaseline({ baseline, repoRoot, gitExe, scriptRelPath, digestRelPath, scriptSource, extraFilePaths = [] }) {
  const problems = [];
  const facts = {};

  if (baseline?.schema !== BASELINE_SCHEMA) {
    problems.push("基线 schema 不符：期望 " + BASELINE_SCHEMA + "，实际 " + JSON.stringify(baseline?.schema));
    return { problems, facts };
  }

  // ① 自摘要：手改 JSON 而不重算会在这里暴露
  const expectedSelf = selfHashOf(baseline);
  if (baseline.selfHash !== expectedSelf) {
    problems.push("基线 selfHash 不符（文件被改动过或篡改后未重算）：记录 " + baseline.selfHash + "，实算 " + expectedSelf);
  }

  // ② 审批记录必须齐全（缺任何一项都说明这份基线不是「批准过」的）
  for (const key of ["approvedCommit", "approvedBy", "approvedAt", "approvalRecord"]) {
    if (typeof baseline[key] !== "string" || baseline[key].trim() === "") {
      problems.push("基线缺少审批字段：" + key);
    }
  }
  if (typeof baseline.approvedCommit === "string" && !/^[0-9a-f]{40}$/.test(baseline.approvedCommit)) {
    problems.push("基线 approvedCommit 不是 40 位提交 SHA：" + baseline.approvedCommit);
  }

  // ③ 被批准提交必须真实存在，且其测试文件 blob 与基线记录一致（基线自洽性）
  if (typeof baseline.approvedCommit === "string" && /^[0-9a-f]{40}$/.test(baseline.approvedCommit)) {
    try {
      const blob = git(gitExe, repoRoot, ["rev-parse", baseline.approvedCommit + ":" + scriptRelPath]).trim();
      facts.approvedCommitBlob = blob;
      if (baseline.files?.[scriptRelPath] !== blob) {
        problems.push("基线记录的 " + scriptRelPath + " blob（" + (baseline.files?.[scriptRelPath] ?? "缺失") +
          "）与 approvedCommit " + baseline.approvedCommit.slice(0, 8) + " 里的实际 blob（" + blob + "）不一致");
      }
    } catch (error) {
      problems.push("approvedCommit " + baseline.approvedCommit.slice(0, 8) + " 里取不到 " + scriptRelPath +
        "：" + (error instanceof Error ? error.message : String(error)));
    }
  }

  // ④ **当前工作区文件**的 blob 必须等于基线记录的 blob —— 这一条堵死「改断言再跑」
  const scriptAbs = path.join(repoRoot, scriptRelPath);
  if (!fs.existsSync(scriptAbs)) {
    problems.push("被测文件不存在：" + scriptRelPath);
  } else {
    const currentBlob = git(gitExe, repoRoot, ["hash-object", "--", scriptRelPath]).trim();
    facts.currentBlob = currentBlob;
    if (baseline.files?.[scriptRelPath] !== currentBlob) {
      problems.push("当前 " + scriptRelPath + " 的 blob（" + currentBlob +
        "）≠ 基线记录的 blob（" + (baseline.files?.[scriptRelPath] ?? "缺失") + "）——文件在批准后被改动过");
    }
  }

  // ⑤ 指纹模块也必须未被改动（否则「同一套算法」这个前提不成立）
  if (digestRelPath) {
    try {
      const digestBlob = git(gitExe, repoRoot, ["hash-object", "--", digestRelPath]).trim();
      facts.digestBlob = digestBlob;
      if (baseline.files?.[digestRelPath] !== digestBlob) {
        problems.push("指纹模块 " + digestRelPath + " 的 blob（" + digestBlob +
          "）≠ 基线记录的 blob（" + (baseline.files?.[digestRelPath] ?? "缺失") + "）——「同一套算法」前提不成立");
      }
    } catch (error) {
      problems.push("指纹模块 blob 计算失败：" + (error instanceof Error ? error.message : String(error)));
    }
  }

  // ⑤b 门禁链上的其它脚本（如 render-check-repeat.mjs）同样要钉 blob：
  // 否则「放松连跑判定」不需要碰被测脚本，只要改 repeat 的判据就够了（ISSUE-20261030-132 的同一类洞）。
  for (const extra of extraFilePaths) {
    if (!extra || extra === scriptRelPath || extra === digestRelPath) continue;
    try {
      const extraBlob = git(gitExe, repoRoot, ["hash-object", "--", extra]).trim();
      if (baseline.files?.[extra] !== extraBlob) {
        problems.push("门禁脚本 " + extra + " 的 blob（" + extraBlob +
          "）≠ 基线记录的 blob（" + (baseline.files?.[extra] ?? "缺失") + "）——门禁链被改动过");
      }
    } catch (error) {
      problems.push("门禁脚本 " + extra + " 的 blob 计算失败：" + (error instanceof Error ? error.message : String(error)));
    }
  }

  // ⑥ 断言清单：数量 + 名称逐条逐序 + 三份指纹，全部从**当前源码重算**
  if (typeof scriptSource === "string") {
    const live = analyze(scriptSource);
    facts.live = live;
    const expected = baseline.assertions ?? {};
    if (expected.count !== live.count) {
      problems.push("断言数量不符：基线 " + JSON.stringify(expected.count) + "，当前源码 " + live.count);
    }
    if (!Array.isArray(expected.names)) {
      problems.push("基线缺少 assertions.names 清单");
    } else if (expected.names.length !== live.names.length || expected.names.some((name, i) => name !== live.names[i])) {
      const diffAt = expected.names.findIndex((name, i) => name !== live.names[i]);
      problems.push("断言名称/顺序与基线不符（首个差异在第 " + (diffAt >= 0 ? diffAt + 1 : expected.names.length + 1) +
        " 条）：基线 " + JSON.stringify(expected.names[diffAt] ?? null) + "，当前 " + JSON.stringify(live.names[diffAt] ?? null));
    }
    for (const [key, liveKey] of [["namesDigest", "namesDigest"], ["bodyDigest", "bodyDigest"], ["scriptDigest", "sourceDigest"]]) {
      if (expected[key] !== live[liveKey]) {
        problems.push(key + " 不符：基线 " + JSON.stringify(expected[key] ?? null) + "，当前源码 " + live[liveKey]);
      }
    }
  }

  return { problems, facts };
}

/** 生成基线对象（供工具脚本使用；不要在被测分支上调用后提交）。 */
export function buildBaseline({ approvedCommit, approvedBy, approvedAt, approvalRecord, files, assertions, scenes, rounds }) {
  const baseline = {
    schema: BASELINE_SCHEMA,
    approvedCommit,
    approvedBy,
    approvedAt,
    approvalRecord,
    scenes,
    rounds,
    files,
    assertions,
  };
  baseline.selfHash = selfHashOf(baseline);
  return baseline;
}
