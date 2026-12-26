/**
 * 真实 Chromium + 原生 IndexedDB 验证运行器。
 *
 * 做的事：
 * 1. 用 esbuild 把 tests/browser/entry.ts 打成单文件 ESM（源码是 TS，浏览器不认）；
 * 2. 起一个本地静态服务器（IndexedDB 需要真实 origin，file:// 是 opaque origin 不可用）；
 * 3. 用 CDP 驱动 headless Chrome：跑各 stage、测两个页面并发、重启浏览器验证持久化；
 * 4. 打印逐条检查结果，失败时以非 0 退出。
 *
 * 反过来说：这不是模拟测试——断言对象是 Chromium 原生 IndexedDB 的真实行为。
 * 找不到 Chrome 时会明确报「未执行」，绝不冒充通过。
 */

import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { mkdir, readdir, readFile, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PKG_DIR = path.resolve(HERE, '..', '..');
const REPO_ROOT = path.resolve(PKG_DIR, '..', '..');
const PROFILE_DIR = path.join(PKG_DIR, '.browser-profile');
const DIST_DIR = path.join(HERE, 'dist');

const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
].filter(Boolean);

const failures = [];
let totalChecks = 0;

/** 给任意 promise 加超时：CDP 请求在 socket 先断开时可能永不 settle，必须有兜底 */
function withTimeout(promise, ms, label) {
  return Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error('超时（' + ms + 'ms）：' + label)), ms)),
  ]);
}

function report(title, stage) {
  console.log('\n── ' + title);
  for (const item of stage.checks ?? []) {
    totalChecks += 1;
    if (item.ok) {
      console.log('   ✓ ' + item.name + (item.info ? '  [' + item.info + ']' : ''));
    } else {
      failures.push(title + ' :: ' + item.name + (item.info ? ' :: ' + item.info : ''));
      console.log('   ✗ ' + item.name + (item.info ? '  [' + item.info + ']' : ''));
    }
  }
  if (stage.state && Object.keys(stage.state).length > 0) {
    console.log('   · state: ' + JSON.stringify(stage.state));
  }
  return stage.state ?? {};
}

async function findChrome() {
  for (const candidate of CHROME_CANDIDATES) {
    try {
      await stat(candidate);
      return candidate;
    } catch {
      /* 继续找 */
    }
  }
  return null;
}

async function importEsbuild(file) {
  const mod = await import(pathToFileURL(file).href);
  const esbuild = mod.build ? mod : mod.default;
  return typeof esbuild?.build === 'function' ? esbuild : null;
}

/**
 * 定位 esbuild。
 * 本仓库是多 worktree 并行开发：包目录往上找 node_modules 可能命中主工作树的 .pnpm，
 * 因此这里同时尝试「标准解析」与「逐级向上找 node_modules/.pnpm/esbuild@*」。
 */
async function loadEsbuild() {
  try {
    const { createRequire } = await import('node:module');
    const require = createRequire(path.join(PKG_DIR, 'package.json'));
    const resolved = require.resolve('esbuild');
    const esbuild = await importEsbuild(resolved);
    if (esbuild) return esbuild;
  } catch {
    /* 继续走下面的人工查找 */
  }

  let dir = PKG_DIR;
  for (let depth = 0; depth < 8; depth += 1) {
    const pnpmDir = path.join(dir, 'node_modules', '.pnpm');
    const directEntry = path.join(dir, 'node_modules', 'esbuild', 'lib', 'main.js');
    try {
      await stat(directEntry);
      const esbuild = await importEsbuild(directEntry);
      if (esbuild) return esbuild;
    } catch {
      /* 没有直连安装 */
    }
    const entries = await readdir(pnpmDir).catch(() => []);
    const candidate = entries.find((name) => /^esbuild@/.test(name));
    if (candidate) {
      const entry = path.join(pnpmDir, candidate, 'node_modules', 'esbuild', 'lib', 'main.js');
      const esbuild = await importEsbuild(entry);
      if (esbuild) return esbuild;
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return null;
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
};

function startStaticServer() {
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      const relative = url.pathname === '/' ? '/tests/browser/index.html' : url.pathname;
      const full = path.join(PKG_DIR, path.normalize(relative));
      // 目录穿越防护：只允许读包内文件
      if (!full.startsWith(PKG_DIR)) {
        res.writeHead(403).end('forbidden');
        return;
      }
      const body = await readFile(full);
      res.writeHead(200, { 'content-type': MIME[path.extname(full)] ?? 'application/octet-stream' });
      res.end(body);
    } catch {
      res.writeHead(404).end('not found');
    }
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port }));
  });
}

class Cdp {
  #ws;
  #nextId = 0;
  #pending = new Map();

  constructor(ws) {
    this.#ws = ws;
    ws.addEventListener('message', (event) => {
      const message = JSON.parse(String(event.data));
      const pending = message.id ? this.#pending.get(message.id) : undefined;
      if (!pending) return;
      this.#pending.delete(message.id);
      if (message.error) pending.reject(new Error(message.error.message ?? 'CDP 错误'));
      else pending.resolve(message.result);
    });
  }

  static async connect(url) {
    const ws = new WebSocket(url);
    await new Promise((resolve, reject) => {
      ws.addEventListener('open', () => resolve(), { once: true });
      ws.addEventListener('error', () => reject(new Error('WebSocket 连接失败: ' + url)), { once: true });
    });
    return new Cdp(ws);
  }

  send(method, params = {}, sessionId) {
    const id = (this.#nextId += 1);
    const payload = { id, method, params };
    if (sessionId) payload.sessionId = sessionId;
    this.#ws.send(JSON.stringify(payload));
    return new Promise((resolve, reject) => this.#pending.set(id, { resolve, reject }));
  }

  close() {
    try {
      this.#ws.close();
    } catch {
      /* 忽略 */
    }
  }
}

async function waitForFile(file, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      return (await readFile(file, 'utf8')).trim();
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
  throw new Error('等待文件超时: ' + file);
}

async function launchChrome(chromePath) {
  // 上一轮遗留的 DevToolsActivePort 会让 waitForFile 立刻读到过期端口，
  // 必须每次启动前清掉（profile 目录本身要保留，持久化测试依赖它）
  await rm(path.join(PROFILE_DIR, 'DevToolsActivePort'), { force: true });
  const child = spawn(
    chromePath,
    [
      '--headless=new',
      '--disable-gpu',
      '--hide-scrollbars',
      '--mute-audio',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-extensions',
      '--disable-component-update',
      '--disable-background-networking',
      '--disable-features=Translate,MediaRouter,OptimizationHints,CalculateNativeWinOcclusion',
      '--user-data-dir=' + PROFILE_DIR,
      '--remote-debugging-port=0',
      '--window-size=1280,900',
      'about:blank',
    ],
    { stdio: ['ignore', 'pipe', 'pipe'] },
  );
  const stderr = [];
  child.stderr.on('data', (chunk) => stderr.push(String(chunk)));
  const devtoolsPortFile = path.join(PROFILE_DIR, 'DevToolsActivePort');
  const content = await waitForFile(devtoolsPortFile, 30000).catch(() => {
    throw new Error('Chrome 未启动成功：' + stderr.join('').slice(0, 2000));
  });
  const port = content.split(/\r?\n/)[0].trim();
  const versionResponse = await fetch('http://127.0.0.1:' + port + '/json/version', {
    signal: AbortSignal.timeout(10000),
  });
  const version = await versionResponse.json();
  const cdp = await Cdp.connect(version.webSocketDebuggerUrl);
  return { child, cdp, port, browser: version.Browser, stderr };
}

async function openPage(cdp, url) {
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  await cdp.send('Runtime.enable', {}, sessionId);
  await cdp.send('Page.enable', {}, sessionId);
  await cdp.send('Page.navigate', { url }, sessionId);
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    const value = await withTimeout(
      evaluate(cdp, sessionId, 'typeof globalThis.SpellweftSaveBrowserSuite'),
      15000,
      '等待验证套件加载',
    );
    if (value === 'object') return { targetId, sessionId };
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error('页面未加载出验证套件');
}

async function reloadPage(cdp, sessionId, url) {
  await cdp.send('Page.navigate', { url }, sessionId);
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    const value = await withTimeout(
      evaluate(cdp, sessionId, 'typeof globalThis.SpellweftSaveBrowserSuite'),
      15000,
      '等待页面重新加载',
    );
    if (value === 'object') return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error('页面重新加载后未找到验证套件');
}

async function evaluate(cdp, sessionId, expression) {
  const result = await cdp.send(
    'Runtime.evaluate',
    { expression, awaitPromise: true, returnByValue: true, userGesture: true },
    sessionId,
  );
  if (result.exceptionDetails) {
    const description = result.exceptionDetails.exception?.description ?? JSON.stringify(result.exceptionDetails);
    throw new Error('页面执行失败: ' + description);
  }
  return result.result.value;
}

async function runStage(cdp, sessionId, name, args = []) {
  const expression =
    'globalThis.SpellweftSaveBrowserSuite.' + name + '(' + args.map((arg) => JSON.stringify(arg)).join(', ') + ')';
  return withTimeout(evaluate(cdp, sessionId, expression), 60000, 'stage ' + name);
}

async function shutdownChrome(browser) {
  if (!browser) return;
  try {
    // Chrome 可能在回包之前就关闭 socket，这里绝不能无限等待
    await withTimeout(browser.cdp.send('Browser.close'), 5000, 'Browser.close');
  } catch {
    /* 关不掉就直接杀 */
  }
  const exited = new Promise((resolve) => browser.child.once('exit', resolve));
  await Promise.race([exited, new Promise((resolve) => setTimeout(resolve, 10000))]);
  try {
    browser.cdp.close();
  } catch {
    /* 忽略 */
  }
  try {
    browser.child.kill();
  } catch {
    /* 忽略 */
  }
  await new Promise((resolve) => setTimeout(resolve, 1000));
}

async function main() {
  console.log('save-core · 真实 Chromium 原生 IndexedDB 验证');

  const chromePath = await findChrome();
  if (!chromePath) {
    console.log('\n⚠ 未找到 Chrome/Chromium，浏览器验证【未执行】。');
    console.log('  可通过环境变量 CHROME_PATH 指定浏览器可执行文件。');
    process.exitCode = 77;
    return;
  }
  console.log('浏览器: ' + chromePath);

  const esbuild = await loadEsbuild();
  if (!esbuild) {
    console.log('\n⚠ 未找到 esbuild（node_modules/.pnpm/esbuild@*），浏览器验证【未执行】。');
    process.exitCode = 77;
    return;
  }

  await mkdir(DIST_DIR, { recursive: true });
  await esbuild.build({
    entryPoints: [path.join(HERE, 'entry.ts')],
    outfile: path.join(DIST_DIR, 'entry.js'),
    bundle: true,
    format: 'esm',
    target: ['chrome120'],
    sourcemap: false,
    logLevel: 'warning',
  });
  console.log('已打包页面验证套件: tests/browser/dist/entry.js');

  // 每次运行都用全新 profile，避免上一轮残留影响「首次保存」断言
  await rm(PROFILE_DIR, { recursive: true, force: true });
  await mkdir(PROFILE_DIR, { recursive: true });

  const { server, port } = await startStaticServer();
  const url = 'http://127.0.0.1:' + port + '/tests/browser/index.html';
  console.log('本地 origin: ' + url);

  let browser = null;
  try {
    browser = await launchChrome(chromePath);
    console.log('浏览器版本: ' + browser.browser + '（headless）');
    const page = await openPage(browser.cdp, url);

    console.log('\n【阶段 1】写入、重复保存、失败语义、中断与损坏（单页面）');
    report('重置数据库', await runStage(browser.cdp, page.sessionId, 'stageReset'));
    report('空库自愈（同版本但缺 store）', await runStage(browser.cdp, page.sessionId, 'stageEmptyDatabaseRecovery'));
    await runStage(browser.cdp, page.sessionId, 'stageReset');
    report('创建存档（Tick 120 / hp 73 / revision 1）', await runStage(browser.cdp, page.sessionId, 'stageCreateSave'));

    console.log('\n  ↻ 重新加载页面（同一浏览器，模拟关闭页签再打开）');
    await reloadPage(browser.cdp, page.sessionId, url);
    report('重新打开页面后恢复', await runStage(browser.cdp, page.sessionId, 'stageLoadAfterReload'));

    report('连续保存（revision 与 current/previous 指针）', await runStage(browser.cdp, page.sessionId, 'stageConsecutiveSaves'));
    report('保存失败语义（序列化失败不报成功）', await runStage(browser.cdp, page.sessionId, 'stageSaveFailureSemantics'));
    report('事务中断（abort）后旧版本仍可读', await runStage(browser.cdp, page.sessionId, 'stageAbortMidWrite'));
    report('引擎级事务失败（ConstraintError）整笔回滚', await runStage(browser.cdp, page.sessionId, 'stageConstraintFailure'));
    report('只写记录不推指针（孤儿记录）', await runStage(browser.cdp, page.sessionId, 'stageOrphanRecord'));
    const corrupted = report(
      '损坏最新存档：回退与「不踩掉最后有效数据」',
      await runStage(browser.cdp, page.sessionId, 'stageCorruptLatest'),
    );

    console.log('\n【阶段 2】两个页面用旧 revision 并发写入');
    const pageB = await openPage(browser.cdp, url);
    const pointerA = report('页面 A 读取指针', await runStage(browser.cdp, page.sessionId, 'stageReadPointer'));
    const pointerB = report('页面 B 读取指针', await runStage(browser.cdp, pageB.sessionId, 'stageReadPointer'));
    if (pointerA.revision !== pointerB.revision) {
      failures.push('两个页面读到的 revision 不一致（' + pointerA.revision + ' vs ' + pointerB.revision + '）');
    }
    const baseRevision = pointerA.revision;
    const writeA = report('页面 A 以旧 revision 提交', await runStage(browser.cdp, page.sessionId, 'stageStaleWrite', [baseRevision, 900]));
    const writeB = report('页面 B 以同一旧 revision 提交（应冲突）', await runStage(browser.cdp, pageB.sessionId, 'stageStaleWrite', [baseRevision, 901]));
    if (writeA.ok !== true) failures.push('页面 A 的首次提交本应成功，实际失败');
    if (writeB.ok !== false) failures.push('页面 B 使用旧 revision 的提交本应被拒，实际成功');
    if (writeB.reason !== 'revision-conflict') failures.push('页面 B 的失败原因应为 revision-conflict，实际 ' + writeB.reason);
    const afterConflict = report('冲突后指针状态', await runStage(browser.cdp, page.sessionId, 'stageReadPointer'));
    if (afterConflict.revision !== baseRevision + 1) {
      failures.push('冲突后 revision 应为 ' + (baseRevision + 1) + '，实际 ' + afterConflict.revision);
    }

    console.log('\n【阶段 3】分片快照（真实 IDB + 真实 CompressionStream）');
    const chunkSave = report('写入分片快照', await runStage(browser.cdp, page.sessionId, 'stageChunkedSave'));
    const chunkRestore = report('恢复分片快照', await runStage(browser.cdp, page.sessionId, 'stageChunkedRestore'));
    if (chunkRestore.digestAfterRestore !== chunkSave.digest) {
      failures.push('分片恢复后的世界摘要与保存时不一致（' + chunkRestore.digestAfterRestore + ' ≠ ' + chunkSave.digest + '）');
    }
    report('旧 revision 提交分片快照', await runStage(browser.cdp, page.sessionId, 'stageChunkedStaleCommit'));
    report('篡改片段后拒绝恢复', await runStage(browser.cdp, page.sessionId, 'stageChunkedTamper'));

    console.log('\n【阶段 4】关闭浏览器并重新启动（验证持久化）');
    await shutdownChrome(browser);
    browser = await launchChrome(chromePath);
    console.log('浏览器已重启: ' + browser.browser);
    const restarted = await openPage(browser.cdp, url);
    report(
      '重启浏览器后读取存档',
      await runStage(browser.cdp, restarted.sessionId, 'stageVerifyPersisted', [baseRevision + 1]),
    );
    report(
      '重启浏览器后恢复分片快照',
      await runStage(browser.cdp, restarted.sessionId, 'stageChunkedVerify', [chunkSave.digest ?? '']),
    );

    void corrupted;
  } finally {
    if (browser) await shutdownChrome(browser);
    server.close();
    await rm(PROFILE_DIR, { recursive: true, force: true });
  }

  console.log('\n──────────────────────────────────────────');
  console.log('检查项: ' + totalChecks + '，失败: ' + failures.length);
  if (failures.length > 0) {
    console.log('\n失败明细:');
    for (const failure of failures) console.log('  - ' + failure);
    process.exitCode = 1;
  } else {
    console.log('真实浏览器验证全部通过。');
  }
}

await main();
