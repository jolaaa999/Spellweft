import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

// Calling Vite in-process makes the listener ours. Never poll an arbitrary
// pre-existing URL for readiness or kill a process by a cached PID.
export async function withGameServer(webRoot, port, run, createServer) {
  if (!path.isAbsolute(webRoot)) throw new Error('webRoot 必须是绝对路径');
  if (!Number.isInteger(port) || port < 1 || port > 65535 || port === 8787) {
    throw new Error('无效的游戏验收端口 ' + String(port));
  }
  const host = '127.0.0.1';
  const configFile = path.join(webRoot, 'vite.config.ts');
  const server = await createServer({
    root: webRoot, configFile, server: { host, port, strictPort: true }, logLevel: 'error',
  });
  try {
    await server.listen();
    const address = server.httpServer?.address();
    if (address?.address !== host || address.port !== port) throw new Error('Vite 监听地址与指定地址不符');
    const url = 'http://' + host + ':' + port + '/';
    console.log('本次进程的 Vite 已就绪 ' + url);
    return await run(url, server);
  } finally {
    await server.close();
  }
}

// Executed inside the page. No game-state mutation or fake storage. Support
// the genuine historical menu as well, for ART_PKG_DIR comparisons.
export function pageControl(action) {
  const query = (selector) => document.querySelector(selector);
  const text = (item) => item?.textContent?.trim() ?? '';
  const button = (selector, label) => [...document.querySelectorAll(selector)]
    .find((item) => text(item.querySelector('.entry-label, .gbtn-label') ?? item) === label);
  const blocked = (item) => !item || item.disabled || item.getAttribute('aria-disabled') === 'true' ||
    item.classList.contains('is-locked');
  const click = (item) => {
    if (blocked(item)) throw new Error('验收操作不可用 ' + action);
    item.click();
    return true;
  };
  const input = query('#nickname');
  if (input) {
    if (query('.login-error')) throw new Error(text(query('.login-error')));
    if (button('.login-card button', '注册并进入')) throw new Error('拒绝注册远程账号');
    if (action === 'focus') {
      input.focus();
      return document.activeElement === input;
    }
    const local = button('.login-card button', '以本地档案进入');
    if (action === 'login') return click(local);
    return { kind: 'login', canSubmit: !blocked(local), busy: input.disabled };
  }

  const legacy = Boolean(query('.menu .actions') && query('.menu .save-info') && window.__spellweft?.saves);
  if (legacy || query('.menu-nav')) {
    const selector = legacy ? '.menu .actions button' : '.menu-nav .menu-entry';
    const start = button(selector, legacy ? '开始新冒险' : '开始冒险');
    const resume = button(selector, '继续冒险');
    if (action === 'start') return click(start);
    if (action === 'resume') return click(resume);
    if (legacy && query('.menu .busy')) return { kind: 'loading' };
    const failure = text(query('.resume-error, .login-error, .menu .error'));
    if (failure) throw new Error(failure);
    return {
      kind: 'menu', legacy, hasStart: !!start, canStart: !blocked(start),
      hasResume: !!resume, canResume: !blocked(resume),
      disabled: legacy ? resume?.disabled === true : resume?.getAttribute('aria-disabled') === 'true',
      savedTick: resume?.getAttribute("data-resume-tick") ?? null,
      summary: text(legacy ? query('.menu .save-text') : resume?.querySelector('.entry-sub')),
      details: text(query('.resume-card .resume-stats')),
      nickname: text(query('.profile-name')), local: text(query('.profile-sub')).includes('本地档案'),
      suspended: !!query('.game-frame.is-hidden'),
    };
  }
  const enter = button('.gbtn', '进入遗迹');
  if (enter) {
    if (action === 'enter') return click(enter);
    return { kind: 'prepare', canEnter: !blocked(enter) };
  }
  if (window.__spellweft?.saves && !query('.game-frame.is-hidden')) {
    const game = query('.game-frame');
    const pending = query('#reward-title') && query('.cards button.card') && window.__spellweft.state?.().run.phase === 'levelup';
    if (!game || (location.hash === '#/game' && (query('.game-hint') || pending) && query('.game-canvas')
      && !query('.restore-layer') && !query('.game-frame .veil'))) {
      return { kind: 'game', legacy: !game };
    }
  }
  return { kind: 'loading', route: location.hash, detail: text(query('.hub-toast, [role="alert"]')) };
}

async function evaluate(cdp, sessionId, expression) {
  const response = await cdp.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true, userGesture: true }, sessionId);
  if (response.exceptionDetails) throw new Error(response.exceptionDetails.exception?.description ?? response.exceptionDetails.text);
  return response.result.value;
}

function controls(cdp, sid) {
  return (action = 'inspect') => evaluate(cdp, sid, '(' + pageControl.toString() + ')(' + JSON.stringify(action) + ')');
}

async function waitForView(read, match, label, timeoutMs = 90_000) {
  const end = Date.now() + timeoutMs;
  let last;
  do {
    try {
      last = await read();
      if (match(last)) return last;
    } catch (error) {
      // Page.navigate may finish before the initial execution context switches.
      if (!/Execution context was destroyed|Cannot find context/.test(error.message)) throw error;
    }
    await delay(120);
  } while (Date.now() < end);
  throw new Error('等待' + label + '超时，最后状态 ' + JSON.stringify(last));
}

export function verifyMenu(menu, saved) {
  if (!menu.hasStart || !menu.canStart || !menu.hasResume) throw new Error('主菜单缺少可用的开始入口或继续入口');
  if (!saved) {
    if (!menu.disabled || menu.canResume) throw new Error('空档继续按钮未禁用');
  } else {
    if (menu.disabled || !menu.canResume || menu.suspended) throw new Error('磁盘存档不可继续');
    const tick = /\bTick\s+(\d+)\b/.exec(menu.summary);
    const captured = menu.savedTick ?? tick?.[1];
    if (captured == null || !/^\d+$/.test(String(captured)) || Number(captured) !== saved.tick) throw new Error('重启后的大厅存档 Tick 不符 ' + menu.summary);
  }
}

export function verifyLoaded(info, saved) {
  if (info.menu !== 'none') throw new Error('进入游戏后仍有主菜单');
  if (!saved) {
    if (info.hasSave || info.runId !== null || info.revision !== null) throw new Error('新建档案意外读到旧存档');
    return;
  }
  if (!info.hasSave || !saved.runId || info.runId !== saved.runId || !Number.isInteger(saved.revision) ||
      info.revision !== saved.revision || info.tick !== saved.tick) {
    throw new Error('恢复存档与原存档不符 ' + JSON.stringify({ runId: info.runId, revision: info.revision, tick: info.tick }));
  }
}

// 逐帧对照必须捕获存档恢复后的第一帧，不能等 CDP 往返后再读会变化的牌堆。
// 只在指定的定步回放里停止周期落盘，其他入口仍走正常自动保存。
export function armReplay(tick) {
  const end = performance.now() + 90_000;
  function observe() {
    const game = window.__spellweft;
    if (game?.saves && game.app?.autosave) {
      game.app.autosave.stop();
      if (tick === null) return;
      const current = game.state().run.tick;
      if (current === tick) {
        game.saves.freeze();
        return;
      }
      if (current > tick) return;
    }
    if (performance.now() < end) requestAnimationFrame(observe);
  }
  requestAnimationFrame(observe);
}

export async function openAdventure(cdp, url, saved = null, { replay = false } = {}) {
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  const send = (method, params = {}) => cdp.send(method, params, sessionId);
  await send('Runtime.enable');
  await send('Page.enable');
  // Use the real offline profile flow even when a developer's account service
  // is running. Restrict only this test target, before its first navigation.
  await send('Network.enable');
  await send('Network.setBlockedURLs', { urls: ['http://127.0.0.1:8787/*'] });
  const navigation = await send('Page.navigate', { url });
  if (navigation.errorText) throw new Error(navigation.errorText);
  const read = controls(cdp, sessionId);
  let menu = await waitForView(read, (view) => ['login', 'menu'].includes(view.kind), '建档或大厅');
  const name = '遗迹验收';
  if (menu.kind === 'login') {
    if (saved) throw new Error('重开后丢失本地档案，不得重新建档');
    if (await read('focus') !== true) throw new Error('昵称输入框未获得焦点');
    await send('Input.insertText', { text: name });
    await waitForView(read, (view) => view.canSubmit, '本地建档按钮', 10_000);
    if (await read('login') !== true) throw new Error('未点击本地建档按钮');
    menu = await waitForView(read, (view) => view.kind === 'menu', '建档返回大厅');
  } else if (!saved && !menu.legacy) {
    throw new Error('首次进入未出现建档界面');
  }
  if (!menu.legacy && (!menu.local || menu.nickname !== name)) throw new Error('大厅未显示同一本地档案');
  verifyMenu(menu, saved);
  console.log('主菜单已经就绪 · ' + (menu.legacy ? '游戏内主菜单' : '本地档案') + ' · ' + menu.summary);
  if (replay) await evaluate(cdp, sessionId, "(" + armReplay.toString() + ")(" + JSON.stringify(saved?.tick ?? null) + ")");
  const clicked = await read(saved ? 'resume' : 'start');
  if (clicked !== true) throw new Error('冒险入口点击失败');
  if (!saved && !menu.legacy) {
    await waitForView(read, (view) => view.kind === 'prepare' && view.canEnter, '进入遗迹');
    if (await read('enter') !== true) throw new Error('未点击进入遗迹');
    console.log('已确认装配并点击进入遗迹');
  }
  await waitForView(read, (view) => view.kind === 'game' && view.legacy === menu.legacy, '冒险画布和恢复完成');
  const info = await evaluate(cdp, sessionId, 'window.__spellweft.saves.info()');
  verifyLoaded(info, saved);
  if (replay) {
    await evaluate(cdp, sessionId, 'window.__spellweft.app.autosave?.stop()');
    if (saved) {
      const actual = await evaluate(cdp, sessionId, '({ tick: window.__spellweft.state().run.tick, frozen: window.__spellweft.saves.frozen() })');
      if (actual.tick !== saved.tick || !actual.frozen) throw new Error('未捕获真实恢复帧 ' + JSON.stringify({ actual, expected: saved.tick }));
    }
  }
  console.log(saved ? '继续冒险成功 ' + saved.runId + ' · Tick ' + saved.tick : '从主菜单开始冒险成功');
  return { targetId, sessionId, menu, clicked, info };
}

export async function waitForSavedMenu(cdp, sessionId) {
  const menu = await waitForView(controls(cdp, sessionId), (view) => view.kind === 'menu' && view.canResume, '保存后返回大厅');
  const info = await evaluate(cdp, sessionId, 'window.__spellweft.saves.info()');
  if (!info.runId || !Number.isInteger(info.revision) || info.revision < 1) throw new Error('未找到真实存档');
  if (menu.legacy) {
    if (info.menu !== 'main' || !info.hasSave || !info.menuSaveInfo.includes('次保存')) throw new Error('主菜单未显示存档摘要');
  } else if (!menu.suspended || !menu.summary.includes('挂起的冒险') || !menu.details.includes('击杀')) {
    throw new Error('返回大厅后未显示挂起的冒险摘要');
  }
  return { menu, info };
}
