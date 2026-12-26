#!/usr/bin/env node
/**
 * 最小环境自检（AGENTS.local.md §7.4）+ 第 42 轮 C1 增强。
 *
 * 用途：关键测试前确认依赖完整，避免把「环境被削坏」误判成产品缺陷或测试不稳定。
 * 用法：
 *   node scripts/check-env.mjs [仓库根] [--readonly|--strict|--json]
 *   返回 0 = 环境可信（或只读工作树已正确豁免）；非 0 = 环境不可信。
 *
 * 第 42 轮增强（ISSUE-096）：
 *  - 旧版只查 .bin 存在、几个包可解析、lockfile 存在；会漏检「软链接断链」、
 *    「包目录在但 package.json/入口被截断」、「.pnpm store 损坏」三类现场。
 *  - 旧版对「本来就不该有依赖的只读/基准 worktree」误报 UNRELIABLE
 *    （Agent D 在 main-merge 实测：源码与基线逐字节等价，却被判不可信）。
 *    这里引入职责判定：--readonly 显式豁免，或缺 apps/web/node_modules 时
 *    自动降级为 READONLY_SKIP（仅 --strict 才判失败）。
 *  - 判定口径改为「bin 命令 + require.resolve + 目标 stat + 关键文件非空」四者结合，
 *    避免 pnpm 布局下「顶层目录名可缺省」造成的假阳性。
 */
import { existsSync, readdirSync, readFileSync, statSync, lstatSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const argv = process.argv.slice(2);
const flag = (name) => argv.includes(name);
const readonlyMode = flag('--readonly') || flag('--no-deps');
const strict = flag('--strict');
const jsonOut = flag('--json');
const rootArg = argv.find((a) => !a.startsWith('--'));
const root = rootArg ? resolve(rootArg) : join(dirname(fileURLToPath(import.meta.url)), "..");

const problems = [];
const warnings = [];
const checks = [];
const ok = [];
const win = process.platform === "win32";
const webNm = join(root, "apps", "web", "node_modules");
const rootNm = join(root, "node_modules");
const webPkg = join(root, "apps", "web", "package.json");
const role = { hasWebPkg: existsSync(webPkg), hasWebNm: existsSync(webNm), hasRootNm: existsSync(rootNm) };

// 职责判定：源码在、但没有任何 node_modules → 只读/基准工作树，不该承担构建/测试
const looksReadonly = readonlyMode || (role.hasWebPkg && !role.hasWebNm && !role.hasRootNm);
if (looksReadonly && !readonlyMode) {
  warnings.push("检测到 apps/web/package.json 存在但完全没有 node_modules：判定为只读/基准工作树，" +
    "跳过依赖完整性检查（如需强制校验请加 --strict；显式豁免用 --readonly）");
}
checks.push({ name: "role", ...role, mode: looksReadonly ? "READONLY_SKIP" : "TESTABLE" });

if (looksReadonly && !strict) {
  // 只读工作树仍校验 lockfile 与源码存在，但不要求依赖
  if (existsSync(join(root, "pnpm-lock.yaml"))) ok.push("lockfile 存在（只读工作树）");
  else problems.push("缺少 pnpm-lock.yaml");
  const report = { checkedAt: new Date().toISOString(), cwd: root,
    verdict: problems.length ? "UNRELIABLE" : "TRUSTWORTHY_READONLY",
    mode: "READONLY_SKIP", role, problems, warnings, checks, ok };
  console.log(JSON.stringify(report, null, 2));
  process.exit(problems.length ? 1 : 0);
}

// ── 1) 关键可执行文件（本机事故形态：.bin 整个消失 → 「vitest 不是命令」）
for (const bin of ["vitest", "vite", "vue-tsc"]) {
  const candidates = [
    join(webNm, ".bin", bin + (win ? ".CMD" : "")),
    join(rootNm, ".bin", bin + (win ? ".CMD" : "")),
    join(rootNm, ".bin", bin),
  ];
  const hit = candidates.find((c) => existsSync(c));
  if (hit) { ok.push("bin:" + bin); checks.push({ name: "bin:" + bin, path: hit, ok: true }); }
  else { problems.push("缺少可执行文件 " + bin + "（apps/web 与根 node_modules/.bin 均无）");
    checks.push({ name: "bin:" + bin, ok: false }); }
}

// ── 2) 关键依赖可解析、非空壳、且关键文件未截断（新增 C1④ 漏检项）
const requireWeb = createRequire(webPkg);
for (const dep of ["@babylonjs/core", "vue", "typescript", "vitest", "vite"]) {
  try {
    const pkgJson = requireWeb.resolve(dep + "/package.json");
    const dir = dirname(pkgJson);
    const entries = readdirSync(dir);
    const real = entries.filter((e) => !e.startsWith(".ignored_"));
    if (real.length < 2) {
      problems.push("依赖疑似空壳：" + dep + " → " + dir + "，实际条目 " + JSON.stringify(entries.slice(0, 5)));
      continue;
    }
    // 新增：package.json 必须非空且能 JSON 解析（防「目录在但文件被截断/清空」）
    let pkg;
    try { pkg = JSON.parse(readFileSync(pkgJson, "utf8")); }
    catch (e) { problems.push("依赖 package.json 不可解析/被截断：" + dep + "：" + String(e.message).slice(0, 100)); continue; }
    if (!pkg || typeof pkg.name !== "string" || pkg.name.length === 0) {
      problems.push("依赖 package.json 内容异常：" + dep); continue;
    }
    // 新增：主入口（main/module/exports）若声明为相对路径文件，必须存在且非空
    const mainRel = typeof pkg.main === "string" ? pkg.main : (typeof pkg.module === "string" ? pkg.module : null);
    if (mainRel && mainRel.startsWith(".")) {
      const mainFile = join(dir, mainRel);
      if (existsSync(mainFile)) {
        const sz = statSync(mainFile).size;
        if (sz === 0) problems.push("依赖主入口为 0 字节（疑似截断）：" + dep + " → " + mainRel);
      }
    }
    ok.push("dep:" + dep + "(" + real.length + " 项)");
    checks.push({ name: "dep:" + dep, dir, entries: real.length, pkgName: pkg.name, ok: true });
  } catch (e) {
    problems.push("无法解析依赖 " + dep + "：" + String(e.message).slice(0, 120));
    checks.push({ name: "dep:" + dep, ok: false, error: String(e.message).slice(0, 120) });
  }
}

// ── 3) 软链接断链检测（新增 C1④ 漏检项：.bin 或包目录 symlink 指向不存在目标）
for (const base of [webNm, rootNm]) {
  if (!existsSync(base)) continue;
  let links = 0, dangling = 0; const samples = [];
  let ents = [];
  try { ents = readdirSync(base); } catch (e) { continue; }
  for (const e of ents) {
    const p = join(base, e);
    let st; try { st = lstatSync(p); } catch { continue; }
    if (!st.isSymbolicLink()) continue;
    links += 1;
    try { realpathSync(p); statSync(p); }
    catch { dangling += 1; if (samples.length < 8) samples.push(e); }
  }
  if (dangling > 0) {
    problems.push("发现 " + dangling + " 个断链软链接：" + base + " → " + JSON.stringify(samples));
    checks.push({ name: "symlink:" + base, links, dangling, samples, ok: false });
  } else {
    checks.push({ name: "symlink:" + base, links, dangling, ok: true });
    ok.push("symlink:" + base + "(" + links + " 链, 0 断)");
  }
}

// ── 4) .pnpm store 完整性抽查（新增 C1④ 漏检项：store 被削坏但仍能 resolve 到空壳）
const pnpmStore = join(rootNm, ".pnpm");
if (existsSync(pnpmStore)) {
  let storeDirs = [];
  try { storeDirs = readdirSync(pnpmStore).filter((d) => !d.startsWith(".")); } catch (e) {}
  if (storeDirs.length === 0) {
    problems.push(".pnpm store 为空（依赖实体全部缺失）");
    checks.push({ name: "pnpmStore", count: 0, ok: false });
  } else {
    // 抽查最多 8 个包目录：其 node_modules/<pkg>/package.json 必须存在且非空
    let sampled = 0, broken = 0; const bad = [];
    for (const d of storeDirs.slice(0, 8)) {
      const inner = join(pnpmStore, d, "node_modules");
      if (!existsSync(inner)) { broken++; bad.push(d + ":无 node_modules"); continue; }
      let sub = []; try { sub = readdirSync(inner).filter((x) => !x.startsWith(".")); } catch (e) {}
      // pnpm 的 scoped 包在 node_modules 下是 @scope/name 两层，需下探一层
      let probeDir = sub[0] ? join(inner, sub[0]) : null;
      if (sub[0] && sub[0].startsWith("@")) {
        let scoped = []; try { scoped = readdirSync(probeDir).filter((x) => !x.startsWith(".")); } catch (e) {}
        if (scoped.length === 0) { broken++; bad.push(d + ":scope 空"); continue; }
        probeDir = join(probeDir, scoped[0]);
      }
      if (!probeDir) { broken++; bad.push(d + ":空"); continue; }
      const pj = join(probeDir, "package.json");
      if (!existsSync(pj) || statSync(pj).size === 0) { broken++; bad.push(d + ":package.json 缺失/空"); continue; }
      sampled++;
    }
    if (broken > 0) {
      problems.push(".pnpm store 抽查发现 " + broken + " 个损坏包目录：" + JSON.stringify(bad));
      checks.push({ name: "pnpmStore", count: storeDirs.length, sampled, broken, bad, ok: false });
    } else {
      ok.push("pnpmStore(" + storeDirs.length + " 包, 抽查 " + sampled + " 正常)");
      checks.push({ name: "pnpmStore", count: storeDirs.length, sampled, broken: 0, ok: true });
    }
  }
} else {
  warnings.push("未发现 " + pnpmStore + "（非 pnpm 布局或独立安装，跳过 store 抽查）");
  checks.push({ name: "pnpmStore", present: false, ok: true, skipped: true });
}

// ── 5) lockfile 必须存在（避免「旧依赖跑新代码」的假绿）
if (existsSync(join(root, "pnpm-lock.yaml"))) ok.push("lockfile 存在");
else problems.push("缺少 pnpm-lock.yaml");

const report = { checkedAt: new Date().toISOString(), cwd: root,
  verdict: problems.length ? "UNRELIABLE" : "TRUSTWORTHY",
  mode: looksReadonly ? "READONLY_STRICT" : "TESTABLE",
  role, problems, warnings, checks, ok };
if (!jsonOut) {
  // 人类可读摘要（关键测试前一眼能看懂）
  console.error("[check-env] " + report.verdict + " mode=" + report.mode +
    " problems=" + problems.length + " warnings=" + warnings.length);
}
console.log(JSON.stringify(report, null, 2));
process.exit(problems.length ? 1 : 0);
