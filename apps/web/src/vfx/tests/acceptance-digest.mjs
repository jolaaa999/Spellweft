/**
 * 断言自证指纹（ISSUE-20261029-117）：把「断言名」和「断言体」一起钉死。
 *
 * 为什么必须单列一个模块：
 * 1. render-check.mjs 需要**运行时**自证（脚本自己算出来的指纹 vs 期望指纹）；
 * 2. 期望指纹还必须能来自「被测文件之外」——render-check-repeat.mjs 用 `git show <rev>:<file>`
 *    取历史版本的源码，用**同一份**算法算出期望值，再通过环境变量 RENDER_CHECK_EXPECTED_DIGEST
 *    传给被测脚本。这样「同一次改动里既削弱断言又改指纹常量」在验收口径下不再成立：
 *    外部基线来自 git 对象，不来自被改的那个文件。
 *
 * 算法（确定性，纯文本，无依赖）：
 *   · 先把注释替换成空格（字符串字面量原样保留），长度不变；
 *   · 再逐个提取 `check(...)` 调用的完整源码片段（括号配平，跳过字符串）；
 *   · 每段折叠空白成单个空格并去首尾；
 *   · names 指纹 = 各 check 第一个实参（断言名）用换行连接后的 SHA-256 前 16 位；
 *   · body 指纹  = 各 check 完整源码片段用 "\n---\n" 连接后的 SHA-256 前 16 位。
 *
 * 为什么 body 用「完整调用片段」而不是 `fn.toString()`：本脚本的断言体是**调用点表达式**
 * （ok 是布尔值，不是函数），拿不到 Function 对象；源码片段是唯一既能覆盖阈值/比较符、
 * 又能在变异后必然变化的确定性表示。
 */
import { createHash } from "node:crypto";

/** 把注释替换成空格（保留字符串字面量与换行位置），供断言体提取使用 */
export function stripComments(source) {
  const out = [...source];
  let state = "code";
  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i];
    const next = source[i + 1];
    if (state === "code") {
      if (ch === "/" && next === "/") {
        state = "line";
        out[i] = " ";
      } else if (ch === "/" && next === "*") {
        state = "block";
        out[i] = " ";
      } else if (ch === '"') state = "double";
      else if (ch === "'") state = "single";
      else if (ch === "`") state = "backtick";
    } else if (state === "line") {
      if (ch === "\n") state = "code";
      else out[i] = " ";
    } else if (state === "block") {
      if (ch === "*" && next === "/") {
        out[i] = " ";
        out[i + 1] = " ";
        i += 1;
        state = "code";
      } else if (ch !== "\n") out[i] = " ";
    } else if (ch === "\\") {
      i += 1;
    } else if (
      (state === "double" && ch === '"') ||
      (state === "single" && ch === "'") ||
      (state === "backtick" && ch === "`")
    ) {
      state = "code";
    }
  }
  return out.join("");
}

/**
 * 把**字符串字面量的内容**替换成空格（保留引号与换行位置），长度不变。
 * 用途：定位 `check(` 调用点时不要把注释/文档字符串里出现的 "check(" 当成用例。
 */
export function blankStrings(source) {
  const out = [...source];
  let state = "code";
  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i];
    if (state === "code") {
      if (ch === '"') state = "double";
      else if (ch === "'") state = "single";
      else if (ch === "`") state = "backtick";
    } else if (ch === "\\") {
      out[i] = " ";
      if (i + 1 < source.length && source[i + 1] !== "\n") out[i + 1] = " ";
      i += 1;
    } else if (
      (state === "double" && ch === '"') ||
      (state === "single" && ch === "'") ||
      (state === "backtick" && ch === "`")
    ) {
      state = "code";
    } else if (ch !== "\n") {
      out[i] = " ";
    }
  }
  return out.join("");
}

/** 提取源码里所有 check(...) 调用的完整片段 + 断言名（按执行顺序） */
export function extractChecks(source) {
  const code = stripComments(source);
  // 定位用「连字符串内容也抹掉」的版本，切片仍从 code（只抹注释）取，保证断言体原样
  const scan = blankStrings(code);
  const calls = [];
  let index = 0;
  while (index < scan.length) {
    const at = scan.indexOf("check(", index);
    if (at < 0) break;
    const before = at === 0 ? "" : scan[at - 1];
    index = at + "check(".length;
    // 排除 `recordCheck(`、`gate.check(` 这类同后缀调用，以及 `function check(` 声明：只认独立的调用点
    if (/[A-Za-z0-9_$.]/.test(before)) continue;
    if (/function\s+$/.test(scan.slice(0, at))) continue;
    let depth = 0;
    let i = at + "check".length;
    let state = "code";
    for (; i < code.length; i += 1) {
      const ch = code[i];
      if (state === "code") {
        if (ch === '"') state = "double";
        else if (ch === "'") state = "single";
        else if (ch === "`") state = "backtick";
        else if (ch === "(") depth += 1;
        else if (ch === ")") {
          depth -= 1;
          if (depth === 0) break;
        }
      } else if (ch === "\\") i += 1;
      else if (
        (state === "double" && ch === '"') ||
        (state === "single" && ch === "'") ||
        (state === "backtick" && ch === "`")
      ) {
        state = "code";
      }
    }
    const text = code.slice(at, i + 1).replace(/\s+/g, " ").trim();
    const nameMatch = /^check\(\s*(["'`])([\s\S]*?)\1/.exec(text);
    calls.push({ text, name: nameMatch ? nameMatch[2] : "(无法解析断言名)" });
    index = i + 1;
  }
  return calls;
}

export function digestOf(parts, separator) {
  return createHash("sha256").update(parts.join(separator)).digest("hex").slice(0, 16);
}

/**
 * 指纹常量自身的赋值（这两个值不参与 sourceDigest，否则「填好指纹」会把自己算成不同）
 */
const DIGEST_ASSIGNMENT = /const EXPECTED_(?:NAME|BODY|SOURCE)_DIGEST = "[0-9a-f]*";/g;

/**
 * 整个脚本（去掉注释、去掉指纹常量本身）的指纹。
 *
 * 为什么在 names/body 之外还要这一层：断言体指纹只覆盖 `check(...)` 调用**内部**的东西。
 * 削弱者完全可以把阈值挪到调用外面（例如 `const ACID_CORE_MIN_SCALE = 0.42 * 2.6 * 0.3`
 * 改成 `* 0.01`、或把 `EXPECTED_CHECKS` 从 62 改小），断言体一字不动 —— 只钉断言体是抓不到的。
 * sourceDigest 覆盖「除指纹常量以外的全部源码」，于是**任何**改动都必须显式更新基线。
 */
export function settingsDigestOf(source) {
  const code = stripComments(source).replace(DIGEST_ASSIGNMENT, 'const DIGEST = "";');
  return digestOf([code.replace(/\s+/g, " ").trim()], "");
}

/** 源码 → { count, names, namesDigest, bodyDigest, sourceDigest } */
export function analyze(source) {
  const calls = extractChecks(source);
  const names = calls.map((call) => call.name);
  return {
    count: calls.length,
    names,
    namesDigest: digestOf(names, "\n"),
    bodyDigest: digestOf(calls.map((call) => call.text), "\n---\n"),
    sourceDigest: settingsDigestOf(source),
  };
}
