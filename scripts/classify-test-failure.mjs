#!/usr/bin/env node
/**
 * 测试失败分类器（ISSUE-096 可执行判据）。
 *
 * 为什么需要它：同一条红色日志，可能是「环境坏了」「IO 阻塞/超时」「真的代码失败」，
 * 三者的正确处理完全不同。靠"多跑几次"区分是赌博，也不可复现。
 * 本脚本把 docs/testing-diagnostics.md 里的人工判定树固化成可执行规则：
 *   输入 = 原始日志（文件或 stdin）+ 可选的环境自检结论
 *   输出 = 分类 + 命中的证据行 + 建议动作；退出码可直接给 CI/Agent 使用。
 *
 * 退出码约定（与 check-env.mjs 的 0=可信 互补）：
 *   0 REAL_FAILURE  真的是代码问题，必须修代码，不许加大 timeout / 跳过测试
 *   2 ENV_BROKEN    环境不可信，先修环境（由总控执行 pnpm install，Agent 不得自行安装）
 *   3 IO_TIMEOUT    IO/资源争用，串行重跑并保留现场，不判定产品缺陷
 *   4 UNKNOWN       证据不足，不得据此把测试判成通过
 *
 * 用法：
 *   node scripts/classify-test-failure.mjs <log-file> [--json] [--env-check]
 *   pnpm exec vitest run xxx | node scripts/classify-test-failure.mjs -
 *   node scripts/classify-test-failure.mjs --self-test   # 内置样例自检
 *
 * 重要：分类是**纯文本函数**（同一输入永远同一输出），因此可以当门禁使用，
 * 不会因为重跑而改变结论——这正是 ISSUE-096 要求"不要靠多跑几次"的部分。
 */
import { existsSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));

/** 环境损坏的明确指纹。命中即说明"测试根本没跑起来"，与代码对错无关。 */
const ENV_SIGNALS = [
  [/Cannot find module '(vitest|vite|@babylonjs\/core|vue|typescript)'/i, '关键测试依赖不可解析'],
  [/Cannot find package '(vitest|vite|@babylonjs\/core|vue|typescript)'/i, '关键包缺失'],
  [/ERR_MODULE_NOT_FOUND/i, 'ESM 解析失败'],
  [/is not recognized as an internal or external command/i, '命令不存在（Windows，多为 .bin 缺失）'],
  [/command not found: (vitest|vite|pnpm|node)/i, '命令不存在（POSIX）'],
  [/ENOENT[^\n]*[\\/]\.bin[\\/]/i, '.bin 入口缺失'],
  [/EPERM[^\n]*node_modules|EACCES[^\n]*node_modules/i, 'node_modules 权限/被锁'],
  [/failed to load config|Error loading .*vite\.config/i, '配置无法加载'],
];

/** IO / 资源争用 / 超时的指纹：这类红灯重跑可能变绿，但**不能**据此判定产品无缺陷。 */
const IO_SIGNALS = [
  [/Test timed out in \d+ ?ms/i, 'vitest 用例超时'],
  [/Timed out \d+ ?ms/i, '超时'],
  [/ETIMEDOUT|EAGAIN|EBUSY|EMFILE|ENFILE|ENOSPC/i, '系统级 IO 错误'],
  [/JavaScript heap out of memory|heap out of memory/i, '内存耗尽'],
  [/ECONNRESET|socket hang up|ECONNREFUSED/i, '本地服务连接中断'],
  [/Worker (?:exited|terminated)|tinypool|worker_threads/i, 'worker 池异常'],
];

/** 真实代码失败的指纹。只有环境可信时才有资格落到这一类。 */
const REAL_SIGNALS = [
  [/AssertionError/i, '断言失败'],
  [/expected\s+.+\s+to\s+(?:be|equal|deep(?:ly)? equal|match|contain|throw)/i, '断言失败（期望值不符）'],
  [/^\s*FAIL\s+\S+\.(?:test|spec)\.[cm]?[jt]s/m, '测试文件内失败'],
  [/^\s*[×✗]\s+\S/m, '用例失败标记'],
  [/\bTS\d{4}\b/, 'TypeScript 编译错误'],
];

const CLASS = {
  REAL: 'REAL_FAILURE',
  ENV: 'ENV_BROKEN',
  IO: 'IO_TIMEOUT',
  UNKNOWN: 'UNKNOWN',
};

const EXIT = { [CLASS.REAL]: 0, [CLASS.ENV]: 2, [CLASS.IO]: 3, [CLASS.UNKNOWN]: 4 };

const NEXT = {
  [CLASS.REAL]: '修代码；禁止加大 timeout / 跳过测试 / 减少断言',
  [CLASS.ENV]: '先修环境：node scripts/check-env.mjs；安装由总控按 AGENTS.local.md §7.2 执行',
  [CLASS.IO]: '串行重跑（同一命令、降低并发），保留现场日志；不得据此判产品无缺陷',
  [CLASS.UNKNOWN]: '证据不足：补齐完整日志/环境自检输出后再判定，不得判通过',
};

function hits(text, signals) {
  const found = [];
  for (const [re, label] of signals) {
    const m = text.match(re);
    if (m) found.push({ label, sample: String(m[0]).replace(/\s+/g, ' ').slice(0, 120) });
  }
  return found;
}

/**
 * 纯分类函数。
 * @param {string} log 原始日志
 * @param {{ envTrust?: 'trusted'|'untrusted'|'unknown' }} ctx 环境自检结论
 */
export function classify(log, ctx = {}) {
  const text = String(log || '');
  const env = hits(text, ENV_SIGNALS);
  const io = hits(text, IO_SIGNALS);
  const real = hits(text, REAL_SIGNALS);
  const envTrust = ctx.envTrust ?? 'unknown';

  // 规则 1：环境损坏指纹在，且环境自检也不可信 → 环境问题优先。
  if (env.length > 0 && envTrust !== 'trusted') {
    return build(CLASS.ENV, env, '命中环境损坏指纹，且环境自检未通过', { env, io, real, envTrust });
  }
  // 规则 2：环境指纹存在但自检通过 → 不直接放行，交给人看（避免"环境背锅"掩盖真实缺陷）。
  if (env.length > 0 && envTrust === 'trusted') {
    return build(CLASS.UNKNOWN, env, '命中环境指纹但 check-env 判定可信：需人工确认该模块是否属于检查范围', { env, io, real, envTrust });
  }
  // 规则 3：断言失败与超时并存 → 必须先串行重跑一次，当前一律不给绿。
  if (real.length > 0 && io.length > 0) {
    return build(CLASS.UNKNOWN, [...real, ...io], '断言失败与超时并存：需串行重跑一次确认稳定性', { env, io, real, envTrust });
  }
  // 规则 4：真实失败指纹 + 环境可信 → 代码问题，证据最硬。
  if (real.length > 0 && envTrust !== 'untrusted') {
    return build(CLASS.REAL, real, '断言/编译失败且环境可信', { env, io, real, envTrust });
  }
  // 规则 5：只有 IO/超时指纹 → 视为资源问题，重跑前先串行化。
  if (io.length > 0) {
    return build(CLASS.IO, io, '仅命中超时/IO 指纹，未见断言失败', { env, io, real, envTrust });
  }
  return build(CLASS.UNKNOWN, [], '未命中任何已知指纹', { env, io, real, envTrust });
}

function build(cls, evidence, reason, extra) {
  return {
    class: cls,
    reason,
    evidence,
    nextAction: NEXT[cls],
    exitCode: EXIT[cls],
    signals: {
      env: extra.env.map((e) => e.label),
      io: extra.io.map((e) => e.label),
      real: extra.real.map((e) => e.label),
    },
    envTrust: extra.envTrust,
  };
}

/** 读环境自检结论；失败（非 0 退出）即 untrusted。 */
function probeEnv() {
  const script = join(HERE, 'check-env.mjs');
  if (!existsSync(script)) return { envTrust: 'unknown', note: 'check-env.mjs 不存在' };
  const r = spawnSync(process.execPath, [script], { encoding: 'utf8' });
  return { envTrust: r.status === 0 ? 'trusted' : 'untrusted', note: 'check-env exit=' + String(r.status) };
}

const FIXTURES = [
  ['ENV_BROKEN', "Error: Cannot find module 'vitest'", { envTrust: 'untrusted' }],
  ['ENV_BROKEN', "'vitest' is not recognized as an internal or external command", { envTrust: 'untrusted' }],
  ['IO_TIMEOUT', 'Test timed out in 5000ms.', { envTrust: 'trusted' }],
  ['IO_TIMEOUT', 'FATAL ERROR: JavaScript heap out of memory', { envTrust: 'trusted' }],
  ['REAL_FAILURE', 'AssertionError: expected 3 to equal 4', { envTrust: 'trusted' }],
  ['UNKNOWN', 'AssertionError: expected 1 to be 2\nTest timed out in 5000ms.', { envTrust: 'trusted' }],
  ['UNKNOWN', 'everything is fine', { envTrust: 'trusted' }],
  ['UNKNOWN', "Cannot find module 'vitest'", { envTrust: 'trusted' }],
];

function selfTest() {
  let bad = 0;
  for (const [want, log, ctx] of FIXTURES) {
    const got = classify(log, ctx);
    const ok = got.class === want;
    if (!ok) bad++;
    console.log((ok ? 'PASS ' : 'FAIL ') + want + ' <- ' + log.replace(/\n/g, ' | ').slice(0, 56) + (ok ? '' : ' (got ' + got.class + ')'));
  }
  console.log('self-test: ' + (FIXTURES.length - bad) + '/' + FIXTURES.length + ' 通过');
  return bad === 0 ? 0 : 1;
}

function main() {
  const argv = process.argv.slice(2);
  if (argv.includes('--self-test')) process.exit(selfTest());
  const asJson = argv.includes('--json');
  const useEnv = argv.includes('--env-check');
  const file = argv.find((a) => !a.startsWith('--'));

  let log = '';
  if (file && file !== '-') log = readFileSync(resolve(file), 'utf8');
  else if (file === '-' || !process.stdin.isTTY) log = readFileSync(0, 'utf8');

  const ctx = useEnv ? probeEnv() : { envTrust: 'unknown' };
  const result = classify(log, { envTrust: ctx.envTrust });

  if (asJson) console.log(JSON.stringify({ ...result, envProbe: ctx.note ?? null }, null, 2));
  else {
    console.log('[classify] ' + result.class + ' — ' + result.reason);
    for (const e of result.evidence) console.log('  证据: ' + e.label + ' :: ' + e.sample);
    console.log('  下一步: ' + result.nextAction);
    if (ctx.note) console.log('  环境自检: ' + ctx.note);
  }
  process.exit(result.exitCode);
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) main();
