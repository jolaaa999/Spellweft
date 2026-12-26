/**
 * Game acceptance scripts must launch Chromium through this module.
 * The guard owns the actual ChildProcess. It survives the runner exiting and
 * never looks up a process to kill by name, port, or a PID from a file.
 */
import { fork, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { lstat, mkdir } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const HOST = '127.0.0.1';
const GUARD = '--spellweft-browser-guard';

export function browserOptions({
  executablePath,
  profileDir = path.join(tmpdir(), 'spellweft-' + randomUUID()),
  port = 0,
  windowSize = [1280, 760],
  timeoutMs = 600_000,
  renderer = 'software',
} = {}) {
  for (const [name, value] of Object.entries({ executablePath, profileDir })) {
    if (typeof value !== 'string' || !path.isAbsolute(value) || /["\0\r\n]/.test(value)) {
      throw new Error(name + ' must be an absolute path');
    }
  }
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('Invalid CDP port');
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 3_600_000) throw new Error('Invalid timeoutMs');
  if (renderer !== 'software' && renderer !== 'native') throw new Error('Invalid renderer');
  if (!Array.isArray(windowSize) || windowSize.length !== 2 ||
      ![windowSize[0], windowSize[1]].every((size) => Number.isInteger(size) && size > 0 && size <= 16384)) {
    throw new Error('Invalid windowSize');
  }
  return {
    executablePath: path.resolve(executablePath), profileDir: path.resolve(profileDir),
    port, windowSize: [...windowSize], timeoutMs, renderer,
  };
}

// No caller-provided command-line arguments. An automation script cannot
// accidentally override the mute flag, profile, debugging endpoint or page.
export function browserArgs({ profileDir, port, windowSize, launchId, renderer }) {
  return [
    '--headless=new', '--mute-audio',
    ...(renderer === 'native' ? [] : ['--disable-gpu', '--use-angle=swiftshader']),
    // Edge on Windows can otherwise exit 0 and silently hand off to a new
    // browser outside the ChildProcess handle held by this guard.
    '--edge-skip-compat-layer-relaunch',
    '--hide-scrollbars', '--no-first-run', '--no-default-browser-check',
    '--disable-extensions', '--disable-component-update', '--disable-background-networking',
    '--enable-precise-memory-info', '--enable-automation',
    '--disable-features=Translate,MediaRouter,OptimizationHints,CalculateNativeWinOcclusion',
    '--user-data-dir=' + profileDir,
    '--remote-debugging-address=' + HOST,
    '--remote-debugging-port=' + port,
    '--window-size=' + windowSize.join(','),
    '--spellweft-launch-id=' + launchId,
    'about:blank',
  ];
}

async function availablePort(port) {
  const server = createServer();
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen({ host: HOST, port, exclusive: true }, resolve);
  });
  const selected = server.address().port;
  await new Promise((resolve) => server.close(resolve));
  return selected;
}

export function verifyOwner(args, { launchId, profileDir, port }) {
  // A free port is only a preflight. A different browser might win the bind
  // race. Never send Browser.close without a proof on this very connection.
  if (!Array.isArray(args) || !args.includes('--spellweft-launch-id=' + launchId) ||
      !args.includes('--user-data-dir=' + profileDir) || !args.includes('--remote-debugging-port=' + port) ||
      !args.includes('--mute-audio') || !args.includes('--headless=new')) {
    throw new Error('Refusing unverified browser');
  }
}

async function connectCdp(url, options) {
  const endpoint = new URL(url);
  if (endpoint.origin !== 'ws://' + HOST + ':' + options.port ||
      !endpoint.pathname.startsWith('/devtools/browser/') || endpoint.username || endpoint.password) {
    throw new Error('Unexpected CDP endpoint');
  }
  const ws = new WebSocket(url);
  const pending = new Map();
  let id = 0;
  ws.addEventListener('message', (event) => {
    const message = JSON.parse(String(event.data));
    const request = pending.get(message.id);
    if (!request) return;
    if (message.error) request.reject(new Error(message.error.message));
    else request.resolve(message.result);
  });
  ws.addEventListener('close', () => {
    for (const request of pending.values()) request.reject(new Error('Browser disconnected'));
  });
  function send(method, params = {}, sessionId, timeoutMs = 60_000) {
    if (ws.readyState !== WebSocket.OPEN) return Promise.reject(new Error('Browser disconnected'));
    const requestId = ++id;
    const request = Promise.withResolvers();
    pending.set(requestId, request);
    const timer = setTimeout(() => request.reject(new Error('CDP timeout ' + method)), timeoutMs);
    ws.send(JSON.stringify({ id: requestId, method, params, sessionId }));
    return request.promise.finally(() => {
      clearTimeout(timer);
      pending.delete(requestId);
    });
  }
  try {
    await new Promise((resolve, reject) => {
      ws.addEventListener('open', resolve, { once: true });
      ws.addEventListener('error', () => reject(new Error('CDP connection failed')), { once: true });
    });
    const command = await send('Browser.getBrowserCommandLine', {}, undefined, 5000);
    verifyOwner(command.arguments, options);
    return { send };
  } catch (error) {
    ws.close();
    throw error;
  }
}

async function discover({ port }) {
  const url = 'http://' + HOST + ':' + port + '/json/version';
  for (;;) {
    try {
      const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(1000) });
      if (response.ok) return await response.json();
    } catch {
      // Chromium has not opened its listener yet. The guard bounds startup.
    }
    await delay(100);
  }
}

// The IPC pipe closes even when the runner is terminated without running
// finally. A wall-clock limit also covers an unresponsive runner.
export function watchRunner(runner, timeoutMs, stop) {
  runner.once('disconnect', () => stop('Runner disconnected'));
  runner.once('SIGINT', () => stop('Interrupted'));
  runner.once('SIGTERM', () => stop('Terminated'));
  runner.once('message', (message) => stop(message === 'close' ? null : 'Unexpected guard message'));
  return setTimeout(() => stop('Browser lifetime exceeded'), timeoutMs);
}

// Edge can take more than three seconds to flush the profile under load.
// A timeout or a vanished runner must still trigger prompt reclamation.
export async function releaseBrowser({ control, exited, force }, failure) {
  if (!control) {
    force(); // startup failed before we could verify a CDP connection
    await exited;
    return failure;
  }
  const fallback = setTimeout(() => {
    failure ??= 'Browser did not shut down cleanly';
    force();
  }, failure ? 3000 : 15_000);
  control.send('Browser.close').catch(() => {});
  await exited;
  clearTimeout(fallback);
  return failure;
}

// This function runs only in a separate, forked Node process.
async function guardBrowser(options) {
  const stop = Promise.withResolvers();
  const exited = Promise.withResolvers();
  const child = spawn(options.executablePath, browserArgs(options), { stdio: 'ignore', windowsHide: true });
  const force = () => {
    if (child.pid && child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
  };
  process.once('exit', force);
  const onExit = (reason) => {
    exited.resolve();
    stop.resolve(reason);
  };
  child.once('error', (error) => onExit(error.message));
  child.once('exit', (code) => onExit('Unexpected browser exit ' + code));
  const deadline = watchRunner(process, options.timeoutMs, stop.resolve);
  const startup = setTimeout(() => stop.resolve('Browser startup timed out'), 30_000);
  let control;
  discover(options).then(async ({ Browser, webSocketDebuggerUrl }) => {
    control = await connectCdp(webSocketDebuggerUrl, options);
    clearTimeout(startup);
    process.send({ browser: Browser, webSocketDebuggerUrl, pid: child.pid }, (error) => {
      if (error) stop.resolve(error.message);
    });
  }).catch((error) => stop.resolve(error.message));

  const reason = await stop.promise;
  clearTimeout(startup);
  clearTimeout(deadline);
  const failure = await releaseBrowser({ control, exited: exited.promise, force }, reason);
  if (failure && process.connected) await new Promise((resolve) => process.send({ failure }, resolve));
  process.exit(failure ? 1 : 0);
}

async function start(options, identity) {
  const current = await lstat(options.profileDir, { bigint: true });
  if (!current.isDirectory() || current.dev !== identity.dev || current.ino !== identity.ino) {
    throw new Error('Browser profile changed');
  }
  const settings = { ...options, launchId: randomUUID(), port: await availablePort(options.port) };
  const guard = fork(new URL(import.meta.url), [GUARD], {
    execArgv: [], stdio: ['ignore', 'ignore', 'ignore', 'ipc'], windowsHide: true,
  });
  const ready = Promise.withResolvers();
  const exited = Promise.withResolvers();
  let failure;
  let closing = false;
  guard.on('message', (message) => {
    if (message.failure) failure = new Error(message.failure);
    else ready.resolve(message);
  });
  guard.once('error', (error) => {
    failure = error;
    ready.reject(error);
    if (!guard.pid) exited.resolve();
  });
  guard.once('exit', (code) => {
    if (code !== 0 || !closing) failure ??= new Error('Browser guard exited ' + code);
    ready.reject(failure ?? new Error('Browser closed before startup'));
    exited.resolve();
  });
  async function close() {
    if (!closing) {
      closing = true;
      if (guard.connected) guard.send('close', () => {});
    }
    await exited.promise;
    if (failure) throw failure;
  }
  async function restart() {
    if (closing) throw new Error('Browser already closed');
    await close();
    return start(options, identity);
  }
  try {
    guard.send(settings);
    const info = await ready.promise;
    const cdp = await connectCdp(info.webSocketDebuggerUrl, settings);
    return Object.freeze({
      ...info, port: settings.port, profileDir: settings.profileDir, cdp, close, restart, exited: exited.promise,
    });
  } catch (error) {
    await close().catch(() => {});
    throw error;
  }
}

/**
 * Supply an absolute executablePath and optionally a never-created profileDir.
 * Use let b = await launchQuietBrowser(...), b = await b.restart() to keep the
 * same profile, and await b.close() in finally. port=0 chooses a free port.
 * b.exited resolves on any exit. b.close() rejects on timeout or abnormal exit.
 * renderer='native' omits software rendering overrides, retaining all guards.
 */
export async function launchQuietBrowser(input) {
  const options = browserOptions(input);
  await mkdir(options.profileDir, { mode: 0o700 }); // exclusive, never delete or adopt another profile
  return start(options, await lstat(options.profileDir, { bigint: true }));
}

if (process.send && process.argv[2] === GUARD) {
  process.once('message', (options) => {
    if (process.connected) void guardBrowser(options);
  });
}
