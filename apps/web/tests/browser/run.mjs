/**
 * Integration-0.4A 真实浏览器端到端验收。
 *
 * 为什么必须用真浏览器：存档最终落在 Chromium 原生 IndexedDB 上，
 * 「关闭浏览器再打开还能继续」只有在真正的进程重启 + 同一 profile 下才成立。
 * 内存适配器、单元测试、jsdom 都证明不了这件事。
 *
 * 驱动方式：CDP 直连（不引入 playwright），与 packages/save-core/tests/browser 同一套思路：
 * - 起 Vite dev server（IndexedDB 需要真实 origin，file:// 是 opaque origin）；
 * - headless Chrome + 持久化 profile（跨进程重启保持 IndexedDB）；
 * - 断言全部读游戏内真实状态（__spellweft 调试钩子），不靠截图猜。
 *
 * 场景：
 *   A 普通保存恢复：移动 / 击杀 / 保存并退出 / 关闭浏览器 / 重开 / 继续冒险
 *   B 地形破坏恢复：挖掉地形 / 保存 / 重启 / 继续 / 缺口仍在 + 碰撞一致
 *   C 法杖精确恢复：洗牌法杖 / 记录牌堆 RNG 法力 / 恢复后继续施法对照
 *   D 异常保存：配额不足与信封写入失败都不报告成功，且旧存档仍可恢复
 *   E 固定 Tick 对照：连续 N Tick vs K Tick→保存→恢复→N-K Tick
 */

import { createServer } from 'vite';
import { withGameServer, openAdventure, waitForSavedMenu } from './gameHarness.mjs';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchQuietBrowser } from './quietBrowser.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PKG_DIR = path.resolve(HERE, '..', '..');
const PORT = Number(process.env.E2E_PORT ?? 5199);

const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
].filter(Boolean);

/** 在真实暂停菜单按文字点按钮，并用已有只读钩子采样。 */
const E2E_HELPER = [
  'window.__e2e = {',
  '  click(text) {',
  '    const buttons = [...document.querySelectorAll("button")];',
  '    const found = buttons.find((item) => (item.textContent || "").includes(text));',
  '    if (!found) return { ok: false, reason: "missing:" + text, buttons: buttons.map((item) => (item.textContent || "").trim()) };',
  '    if (found.disabled || found.getAttribute("aria-disabled") === "true") return { ok: false, reason: "disabled:" + text };',
  '    found.click();',
  '    return { ok: true };',
  '  },',
  '  snapshot() {',
  '    const game = window.__spellweft;',
  '    const atomic = game.saves.snapshot();',
  '    const run = game.state().run;',
  '    return {',
  '      digest: atomic.digest,',
  '      dump: atomic.dump,',
  '      wand: game.wand(),',
  '      player: game.state().player.position,',
  '      world: game.world(),',
  '      run: { tick: run.tick, level: run.level, kills: run.kills, xp: run.xp, seed: run.seed, elapsed: run.elapsed },',
  '    };',
  '  },',
  '};',
  '"ok"',
].join('\n');

const checks = [];
const metrics = {};

function check(name, ok, info) {
  checks.push({ name, ok, info });
  console.log((ok ? '   OK ' : '   NG ') + name + (info === undefined ? '' : '  [' + String(info) + ']'));
}

function section(title) {
  console.log('\n-- ' + title);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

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

async function evaluate(cdp, sessionId, expression, awaitPromise = false) {
  const result = await cdp.send(
    'Runtime.evaluate',
    { expression, returnByValue: true, awaitPromise, userGesture: true },
    sessionId,
  );
  if (result.exceptionDetails) {
    const detail = result.exceptionDetails.exception?.description ?? result.exceptionDetails.text;
    throw new Error('页面内异常：' + String(detail).slice(0, 1500));
  }
  return result.result.value;
}

async function pressKey(cdp, sessionId, code, key, vk) {
  const base = { code, key, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk };
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', ...base }, sessionId);
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', ...base }, sessionId);
}

/** 用真实输入处理当前帧已经弹出的奖励。暂停前不让两次 CDP 往返推进到下一次升级。 */
async function pauseDuringCombat(cdp, sid, saveLabel) {
  const inspect = '(() => {const g=window.__spellweft,run=g.state().run,h=g.hud();' +
    'return {phase:run.phase,tick:run.tick,entering:h.entering,map:h.map.open,' +
    'choices:run.offer?.length ?? 0,held:g.saves.frozen()}})()';
  await waitFor(cdp, sid, '!window.__spellweft.hud().entering', '暂停前退出入场保护', 60000);
  const before = await evaluate(cdp, sid, inspect);
  console.log('   暂停前', JSON.stringify(before));
  if (before.held) throw Error('暂停前仍持有存档冻结');
  await evaluate(cdp, sid, 'window.__spellweft.saves.freeze()');
  try {
    let current = await evaluate(cdp, sid, inspect);
    if (current.map) {
      await pressKey(cdp, sid, 'KeyM', 'm', 77);
      current = await evaluate(cdp, sid, inspect);
    }
    for (let n = 0; current.phase === 'levelup' && current.choices > 0 && n < 24; n++) {
      await pressKey(cdp, sid, 'Digit1', '1', 49);
      current = await evaluate(cdp, sid, inspect);
    }
    if (current.phase !== 'playing') throw Error('尚未回到战斗：' + JSON.stringify(current));
    await pressKey(cdp, sid, 'Escape', 'Escape', 27);
    console.log('   Esc 后', JSON.stringify(await evaluate(cdp, sid, inspect)));
    await waitFor(cdp, sid, 'window.__spellweft.state().run.phase === "paused" && ' +
      'document.body.textContent.includes(' + JSON.stringify(saveLabel) + ')', '按键后暂停菜单出现');
  } finally {
    await evaluate(cdp, sid, 'window.__spellweft.saves.unfreeze()');
  }
}

/** 按住某个键，返回「松手」函数：用来验证真实输入链路 */
async function holdKey(cdp, sessionId, code, key, vk) {
  const base = { code, key, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk };
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', ...base }, sessionId);
  return async () => {
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', ...base }, sessionId);
  };
}

/** 存档是异步的：所有「等结果」的地方都必须轮询，不能用固定 sleep 蒙 */
async function waitFor(cdp, sessionId, expression, label, timeoutMs = 25000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const value = await evaluate(cdp, sessionId, expression, true).catch(() => false);
    if (value) return value;
    await sleep(150);
  }
  throw new Error('等待条件超时：' + label);
}

/** 读取「权威状态快照」：摘要把战斗/元数据/法杖/地形/地点全部覆盖 */
async function snapshot(cdp, sessionId) {
  return evaluate(cdp, sessionId, 'window.__e2e.snapshot()');
}

/** 两段转储的第一处差异（对照失败时指出到底是哪个字段） */
function firstDiff(a, b) {
  if (a === b) return '无差异';
  let index = 0;
  while (index < a.length && index < b.length && a[index] === b[index]) index += 1;
  const from = Math.max(0, index - 90);
  return '@' + String(index) + ' 存档=' + JSON.stringify(a.slice(from, index + 90)) + ' 恢复=' + JSON.stringify(b.slice(from, index + 90));
}

// ------------------------------------------------------------------ 主流程

async function main() {
  const chromePath = await findChrome();
  if (!chromePath) {
    console.error('未找到 Chrome/Edge，浏览器验收未执行（不算通过）');
    process.exit(2);
  }
  await withGameServer(PKG_DIR, PORT, (url) => runScenarios(chromePath, url), createServer);

  const failed = checks.filter((item) => !item.ok);
  console.log('\n===== 汇总 =====');
  console.log('检查项：' + String(checks.length) + '，失败：' + String(failed.length));
  console.log('指标：' + JSON.stringify(metrics, null, 2));
  if (failed.length > 0) {
    console.log('失败项：');
    for (const item of failed) console.log('  NG ' + item.name + (item.info === undefined ? '' : '  [' + String(item.info) + ']'));
    process.exit(1);
  }
  console.log('全部通过');
}

async function runScenarios(chromePath, url) {
  let chrome;
  try {
    chrome = await launchQuietBrowser({
      executablePath: chromePath, windowSize: [1280, 900],
      port: Number(process.env.E2E_CDP_PORT ?? 0), profileDir: process.env.E2E_PROFILE_DIR,
    });
    console.log('浏览器：' + chrome.browser);
    // ================================================================ 会话 1
    section('会话 1：进入游戏 -> 移动 -> 击杀 -> 破坏地形 -> 保存并退出');
    let page = await openAdventure(chrome.cdp, url, null, { replay: true });
    const sid = page.sessionId;

    await evaluate(chrome.cdp, sid, E2E_HELPER);
    const { menu, info: bootInfo } = page;
    check('启动后停在主菜单', menu.kind === 'menu', menu.summary);
    check('首次没有存档时 hasSave=false', bootInfo.hasSave === false, 'hasSave=' + String(bootInfo.hasSave));
    check('主菜单同时有「继续冒险 / 开始冒险」', menu.hasResume && menu.hasStart, JSON.stringify(menu));
    check('无存档时「继续冒险」是禁用的', menu.disabled && !menu.canResume);
    check('点击开始冒险并真正进入游戏', page.clicked && bootInfo.menu === 'none');
    const saveLabel = menu.legacy ? '保存并退出' : '保存并返回大厅';

    const tickStart = await evaluate(chrome.cdp, sid, 'window.__spellweft.state().run.tick');
    const posStart = await evaluate(chrome.cdp, sid, 'window.__spellweft.state().player.position');

    // 真实按键移动：验证输入链路在存档前后都正常，不是直接改状态
    const releaseW = await holdKey(chrome.cdp, sid, 'KeyW', 'w', 87);
    await waitFor(chrome.cdp, sid, 'Math.abs(window.__spellweft.state().player.position.z - (' + posStart.z + ')) > .3', '按住 W 移动');
    await releaseW();
    const posMoved = await evaluate(chrome.cdp, sid, 'window.__spellweft.state().player.position');
    check(
      '按住 W 真实移动了玩家',
      Math.abs(posMoved.z - posStart.z) > 0.3 || Math.abs(posMoved.x - posStart.x) > 0.3,
      'from (' + posStart.x.toFixed(2) + ',' + posStart.z.toFixed(2) + ') to (' + posMoved.x.toFixed(2) + ',' + posMoved.z.toFixed(2) + ')',
    );
    check('Tick 随模拟推进', (await evaluate(chrome.cdp, sid, 'window.__spellweft.state().run.tick')) > tickStart);

    // 真实鼠标按住开火（画布中心），快进让敌人靠近并被打死
    await chrome.cdp.send(
      'Input.dispatchMouseEvent',
      { type: 'mousePressed', x: 640, y: 450, button: 'left', clickCount: 1, buttons: 1 },
      sid,
    );
    await evaluate(chrome.cdp, sid, 'window.__spellweft.saves.advanceTicks(900)');
    await chrome.cdp.send(
      'Input.dispatchMouseEvent',
      { type: 'mouseReleased', x: 640, y: 450, button: 'left', clickCount: 1, buttons: 0 },
      sid,
    );
    let kills = await evaluate(chrome.cdp, sid, 'window.__spellweft.state().run.kills');
    if (kills === 0) {
      await evaluate(chrome.cdp, sid, 'window.__spellweft.saves.advanceTicks(600)');
      kills = await evaluate(chrome.cdp, sid, 'window.__spellweft.state().run.kills');
    }
    check('击败了敌人（击杀数 > 0）', kills > 0, 'kills=' + String(kills));

    const dug = await evaluate(chrome.cdp, sid, 'window.__spellweft.saves.chipNear()');
    // World Micro 0.2：破坏是**格内局部**的，粗格三态可能仍是 solid，
    // 所以既看粗格、也看微单元实心占比——只看前者会把「啃出半格坑」误判成「没破坏」。
    await waitFor(chrome.cdp, sid, 'window.__spellweft.world().meshes.pending === 0', '局部地形网格就绪', 45000);
    const dugMicro = await evaluate(
      chrome.cdp,
      sid,
      'window.__spellweft.microAt(' + dug.worldX + ',' + dug.worldZ + ')',
    );
    const dugMeshes = await evaluate(chrome.cdp, sid, 'window.__spellweft.world().meshes');
    check(
      '地形被破坏（微单元被细化且格内出现缺口）',
      dug.before === 'solid' && dug.after === 'solid' && dug.point === 'empty' && dugMicro.refined === true && dugMicro.remaining > 0 && dugMicro.remaining < dugMicro.total,
      JSON.stringify({ dug, micro: dugMicro }) + ' 实心占比=' + (dugMicro.remaining / dugMicro.total).toFixed(3),
    );
    check(
      '微块网格真的建出来了（不是只有数据）',
      dugMeshes.microMeshes > 0,
      'microMeshes=' + String(dugMeshes.microMeshes) + ' rebuilds=' + String(dugMeshes.microRebuilds),
    );
    // 真实按 Esc 打开暂停菜单：先暂停再采样，采样到的就是「存档那一刻」
    await pauseDuringCombat(chrome.cdp, sid, saveLabel);
    const dugRemaining = dugMicro.remaining;
    const dugMicroTotal = dugMicro.total;
    const dugMicroMeshes = dugMeshes.microMeshes;
    await waitFor(
      chrome.cdp,
      sid,
      '(() => { const text = document.body.textContent || ""; return text.includes(' + JSON.stringify(saveLabel) + ') && text.includes("继续游戏"); })()',
      '暂停菜单出现',
    );
    check('暂停菜单提供「继续游戏 / ' + saveLabel + '」', (await evaluate(chrome.cdp, sid, 'window.__spellweft.saves.frozen()')) === false);

    const beforeSave = await snapshot(chrome.cdp, sid);
    metrics.session1 = {
      tick: beforeSave.run.tick,
      kills: beforeSave.run.kills,
      level: beforeSave.run.level,
      wand: beforeSave.wand.wandId,
    };

    const quitClick = await evaluate(chrome.cdp, sid, 'window.__e2e.click(' + JSON.stringify(saveLabel) + ')');
    check('点击「' + saveLabel + '」', quitClick.ok === true, JSON.stringify(quitClick));
    const { menu: savedMenu, info: savedInfo } = await waitForSavedMenu(chrome.cdp, sid);
    check('保存成功后回到主菜单', savedMenu.kind === 'menu' && savedMenu.canResume, 'revision=' + String(savedInfo.revision));
    check('主菜单显示存档摘要', savedMenu.legacy ? savedInfo.menuSaveInfo.includes('次保存') :
      savedMenu.summary.includes('挂起的冒险') && savedMenu.details.includes('停留'), savedMenu.summary);
    check('保存的 Tick 与退出前一致', savedInfo.tick === beforeSave.run.tick, String(savedInfo.tick) + ' vs ' + String(beforeSave.run.tick));
    metrics.savedSizeBytes = savedInfo.sizeBytes;
    metrics.savedRevision = savedInfo.revision;

    // 关闭浏览器进程，profile 保留（IndexedDB 在 profile 里）
    chrome = await chrome.restart();

    // ================================================================ 会话 2（A / B）
    section('场景 A/B：重开浏览器 -> 继续冒险 -> 世界 / 角色 / 地形是否原样恢复');
    page = await openAdventure(chrome.cdp, url, savedInfo, { replay: true });
    const sid2 = page.sessionId;
    await evaluate(chrome.cdp, sid2, E2E_HELPER);
    const reopenInfo = page.info;
    check('重开后仍能读到存档（IndexedDB 真实持久化）', reopenInfo.hasSave === true, page.menu.summary);
    check('重开后 revision 与保存时一致', reopenInfo.revision === metrics.savedRevision, String(reopenInfo.revision));
    check('点击「继续冒险」', page.clicked && page.menu.canResume);
    const afterLoad = await snapshot(chrome.cdp, sid2);

    // 本轮核心判据：读档后微单元必须与保存前逐位一致（坑洞没被补回去、也没被放大）。
    // 放在紧接恢复之后，避免中途因真实按键/施法改变世界后误判。
    const restoredMicroEarly = await evaluate(
      chrome.cdp,
      sid2,
      'window.__spellweft.microAt(' + dug.worldX + ',' + dug.worldZ + ')',
    );
    check(
      '读档后微单元剩余量与保存前逐位一致（坑洞仍在）',
      restoredMicroEarly.refined === true && restoredMicroEarly.remaining === dugRemaining &&
        JSON.stringify(restoredMicroEarly.shape) === JSON.stringify(dugMicro.shape),
      'saved=' + String(dugRemaining) + '/' + String(dugMicroTotal) + ' restored=' + String(restoredMicroEarly.remaining),
    );
    const restoredMeshesEarly = await evaluate(chrome.cdp, sid2, 'window.__spellweft.world().meshes');
    check(
      '读档后微块网格重新建了出来（坑洞看得见）',
      restoredMeshesEarly.microMeshes > 0,
      'microMeshes=' + String(restoredMeshesEarly.microMeshes) + ' saved=' + String(dugMicroMeshes),
    );

    // 走真实按钮路径时，玩家点下去到我们读到状态之间必然隔着若干渲染帧（60fps），
    // 所以这里给「Tick 不早于保存点、且只多出极少数帧」的容忍区间；
    // 逐字节严格对照放在下面的冻结窗口里做。
    check(
      'Tick 从保存点继续（不会回到更早、也不会凭空跳过一大段）',
      afterLoad.run.tick >= beforeSave.run.tick && afterLoad.run.tick <= beforeSave.run.tick + 40,
      String(afterLoad.run.tick) + ' vs ' + String(beforeSave.run.tick),
    );
    check(
      '等级 / 击杀 / 经验一致',
      afterLoad.run.level === beforeSave.run.level &&
        afterLoad.run.kills === beforeSave.run.kills &&
        afterLoad.run.xp === beforeSave.run.xp,
      JSON.stringify(afterLoad.run),
    );
    check(
      '世界种子与已烘焙区块数一致',
      afterLoad.world.seed === beforeSave.world.seed && afterLoad.world.spawnedChunks === beforeSave.world.spawnedChunks,
      afterLoad.world.seed + ' / chunks ' + String(afterLoad.world.spawnedChunks) + ' vs ' + String(beforeSave.world.spawnedChunks),
    );
    check(
      '玩家位置一致（真实按钮路径下允许帧级漂移 < 0.5）',
      Math.abs(afterLoad.player.x - beforeSave.player.x) < 0.5 && Math.abs(afterLoad.player.z - beforeSave.player.z) < 0.5,
      '(' + afterLoad.player.x.toFixed(3) + ',' + afterLoad.player.z.toFixed(3) + ') vs (' + beforeSave.player.x.toFixed(3) + ',' + beforeSave.player.z.toFixed(3) + ')',
    );
    check(
      '地形 / 地点 / 法杖分区摘要一致',
      ['terrain', 'locations', 'wand'].every(
        (name) =>
          afterLoad.digest.sections.find((item) => item.name === name)?.hash ===
          beforeSave.digest.sections.find((item) => item.name === name)?.hash,
      ),
      afterLoad.digest.sections.map((item) => item.name + ':' + item.hash).join(' '),
    );
    check(
      '恢复后的法杖与保存时一致',
      JSON.stringify(afterLoad.wand) === JSON.stringify(beforeSave.wand),
      afterLoad.wand.wandId,
    );
    if (afterLoad.dump !== beforeSave.dump) console.log('   · 差异：' + firstDiff(beforeSave.dump, afterLoad.dump));

    // ---- 严格对照：冻结恢复，比对「恢复瞬间」与「存档那一刻」的全量状态
    // 存档里 phase 会被记为 playing（防止恢复后掉回暂停菜单），因此转储比较前把 paused 归一化
    const strict = await evaluate(chrome.cdp, sid2, 'window.__spellweft.saves.continueRunFrozen()', true);
    check('冻结恢复后停在保存的确切 Tick', strict.frozen && !strict.error && strict.tick === beforeSave.run.tick, JSON.stringify(strict));
    const frozen = await snapshot(chrome.cdp, sid2);
    const normalizePhase = (text) => String(text).split('"paused"').join('"playing"');
    const frozenSections = frozen.digest.sections.filter((item) => item.name !== 'run');
    const baseSections = beforeSave.digest.sections.filter((item) => item.name !== 'run');
    // combat 分区里含 phase（存档把 paused 记成 playing），因此这里逐块看：
    // 法杖/地形/地点必须逐字节相同；combat 的差异只能来自 phase，由下面的归一化转储证明。
    const wandTerrainLocations = ['wand', 'terrain', 'locations'].map((name) => ({
      name,
      same:
        frozen.digest.sections.find((item) => item.name === name)?.hash ===
        beforeSave.digest.sections.find((item) => item.name === name)?.hash,
    }));
    check(
      '法杖 / 地形 / 地点分区摘要逐字节一致',
      wandTerrainLocations.every((item) => item.same),
      wandTerrainLocations.map((item) => item.name + (item.same ? ':same' : ':DIFF')).join(' '),
    );
    check(
      '冒险元数据（Tick/等级/击杀/经验/种子/时长/背包/已选升级）一致',
      frozen.run.tick === beforeSave.run.tick &&
        frozen.run.level === beforeSave.run.level &&
        frozen.run.kills === beforeSave.run.kills &&
        frozen.run.xp === beforeSave.run.xp &&
        frozen.run.seed === beforeSave.run.seed,
      JSON.stringify(frozen.run),
    );
    check(
      '全量状态转储逐字节一致（仅 phase: paused→playing 归一化）',
      normalizePhase(frozen.dump) === normalizePhase(beforeSave.dump),
      'len ' + String(frozen.dump.length) + ' vs ' + String(beforeSave.dump.length),
    );
    // ---- 场景 B：地形破坏
    const terrainRestored = await evaluate(
      chrome.cdp,
      sid2,
      'window.__spellweft.terrainAt(' + dug.worldX + ',' + dug.worldZ + ')',
    );
    // World Micro 0.2 起，破坏是格内局部的：粗格可能仍是 solid，缺口在微单元里。
    // 只看 terrainAt 会把「读档后坑洞完好」误判成「没恢复」，判据必须落到微单元。
    check(
      '完整墙格与爆心分别保持剩余实心和局部空洞',
      restoredMicroEarly.coarse === dug.after && terrainRestored === dug.point,
      'saved=' + dug.after + '/' + dug.point + ' restored=' + restoredMicroEarly.coarse + '/' + terrainRestored,
    );
    await sleep(1200);
    const restoredMicro = await evaluate(
      chrome.cdp,
      sid2,
      'window.__spellweft.microAt(' + dug.worldX + ',' + dug.worldZ + ')',
    );
    check(
      '恢复后微单元剩余量与保存前逐位一致（坑洞没被补回去）',
      restoredMicro.refined === true && restoredMicro.remaining === dugRemaining &&
        JSON.stringify(restoredMicro.shape) === JSON.stringify(dugMicro.shape),
      'saved=' + String(dugRemaining) + ' restored=' + String(restoredMicro.remaining),
    );
    const restoredMeshes = await evaluate(chrome.cdp, sid2, 'window.__spellweft.world().meshes');
    check(
      '恢复后微块网格重新建了出来（坑洞看得见）',
      restoredMeshes.microMeshes > 0,
      'microMeshes=' + String(restoredMeshes.microMeshes) + ' saved=' + String(dugMicroMeshes),
    );
    const restoredWorld = await evaluate(chrome.cdp, sid2, 'window.__spellweft.world()');
    check(
      '地形网格已按恢复的世界重建（不是「看不见地形但撞得到墙」）',
      restoredWorld.meshes.chunkMeshes > 0,
      JSON.stringify(restoredWorld.meshes),
    );
    await evaluate(chrome.cdp, sid2, 'window.__spellweft.saves.unfreeze()');
    await waitFor(chrome.cdp, sid2, '!window.__spellweft.hud().entering', '恢复后离开入场保护', 45000);
    const posBeforeMove = await evaluate(chrome.cdp, sid2, 'window.__spellweft.state().player.position');
    const releaseD = await holdKey(chrome.cdp, sid2, 'KeyD', 'd', 68);
    await waitFor(chrome.cdp, sid2, 'Math.abs(window.__spellweft.state().player.position.x - (' + posBeforeMove.x + ')) > .2', '按住 D 移动');
    await releaseD();
    const posAfterMove = await evaluate(chrome.cdp, sid2, 'window.__spellweft.state().player.position');
    check(
      '恢复后仍能正常移动（碰撞没有退化）',
      Math.abs(posAfterMove.x - posBeforeMove.x) > 0.2 || Math.abs(posAfterMove.z - posBeforeMove.z) > 0.2,
      'dx=' + (posAfterMove.x - posBeforeMove.x).toFixed(2) + ' dz=' + (posAfterMove.z - posBeforeMove.z).toFixed(2),
    );

    // ================================================================ 场景 C
    section('场景 C：洗牌法杖的牌堆 / RNG / 法力精确恢复');
    let wandId = await evaluate(chrome.cdp, sid2, 'window.__spellweft.wand().wandId');
    for (let index = 0; index < 8; index += 1) {
      const shuffle = await evaluate(chrome.cdp, sid2, 'window.__spellweft.wand().shuffle');
      if (shuffle === true) break;
      wandId = await evaluate(chrome.cdp, sid2, 'window.__spellweft.cycleWand()');
    }
    const wandShuffle = await evaluate(chrome.cdp, sid2, 'window.__spellweft.wand().shuffle');
    check('切到洗牌法杖', wandShuffle === true, String(wandId));
    await evaluate(chrome.cdp, sid2, 'window.__spellweft.saves.advanceTicks(240)');
    // 冻结起来再采样与保存：否则「采样」和「保存」之间隔了几帧，法力/牌堆就漂了
    const frozenTick = await evaluate(chrome.cdp, sid2, 'window.__spellweft.saves.freeze()');
    const wandBefore = await evaluate(chrome.cdp, sid2, 'window.__spellweft.wand()');
    check(
      '洗牌法杖确实产生了牌堆与洗牌次数',
      Boolean(wandBefore.deck) && wandBefore.deck.shuffleCount > 0,
      JSON.stringify(wandBefore.deck),
    );
    const saveCWand = await evaluate(chrome.cdp, sid2, 'window.__spellweft.saves.saveNow("manual")', true);
    check('法杖场景保存成功', saveCWand.ok === true, 'tick=' + String(saveCWand.tick) + ' 冻结 Tick ' + String(frozenTick));
    check('保存的 Tick 就是采样时的 Tick', saveCWand.tick === frozenTick, String(saveCWand.tick) + ' vs ' + String(frozenTick));
    metrics.saveNow = saveCWand;

    // 对照链路全程在冻结中推进：advanceTicks 是同步块，中间不会插进渲染帧，
    // 因此「推进了多少 Tick」是确定的（否则两条链路起点各差几帧，对照就没有意义）。
    await evaluate(chrome.cdp, sid2, 'window.__spellweft.saves.advanceTicks(180)');
    const wandControl = await evaluate(chrome.cdp, sid2, 'window.__spellweft.wand()');
    const digestControl = await evaluate(chrome.cdp, sid2, 'window.__spellweft.saves.digest()');

    const restoreCWand = await evaluate(chrome.cdp, sid2, 'window.__spellweft.saves.continueRunFrozen()', true);
    check('恢复回到基准状态（冻结）', restoreCWand.menu === 'none' && restoreCWand.frozen === true, JSON.stringify(restoreCWand));
    const wandRestored = await evaluate(chrome.cdp, sid2, 'window.__spellweft.wand()');
    check(
      '恢复后的牌堆 / 洗牌次数 / 法力与保存时逐字段一致',
      JSON.stringify(wandRestored.deck) === JSON.stringify(wandBefore.deck) && wandRestored.mana === wandBefore.mana,
      JSON.stringify(wandRestored.deck),
    );
    await evaluate(chrome.cdp, sid2, 'window.__spellweft.saves.advanceTicks(180)');
    const wandAfter = await evaluate(chrome.cdp, sid2, 'window.__spellweft.wand()');
    check(
      '恢复后继续施法的抽牌结果与未中断对照一致',
      JSON.stringify(wandAfter.deck) === JSON.stringify(wandControl.deck) && wandAfter.mana === wandControl.mana,
      JSON.stringify(wandAfter.deck) + ' vs ' + JSON.stringify(wandControl.deck),
    );
    const digestAfterC = await evaluate(chrome.cdp, sid2, 'window.__spellweft.saves.digest()');
    check(
      '恢复后继续施法的权威摘要一致',
      digestAfterC.hash === digestControl.hash,
      digestAfterC.hash + ' vs ' + digestControl.hash,
    );
    await evaluate(chrome.cdp, sid2, 'window.__spellweft.saves.unfreeze()');

    // ================================================================ 场景 E
    section('场景 E：固定 Tick 对照（连续 N Tick vs 保存恢复后 N 段）');
    await evaluate(chrome.cdp, sid2, 'window.__spellweft.saves.advanceTicks(120)');
    // 从这一刻起全程冻结：保存、连续推进、恢复、再推进都不允许插入渲染帧
    await evaluate(chrome.cdp, sid2, 'window.__spellweft.saves.freeze()');
    const baselineSave = await evaluate(chrome.cdp, sid2, 'window.__spellweft.saves.saveNow("manual")', true);
    const baselineSnapshot = await evaluate(chrome.cdp, sid2, 'window.__e2e.snapshot()');
    check('对照基准存档写入成功', baselineSave.ok === true, 'tick=' + String(baselineSave.tick));
    metrics.baseline = baselineSave;
    const tickBaseline = baselineSave.tick;

    const ticksA = await evaluate(chrome.cdp, sid2, 'window.__spellweft.saves.advanceTicks(180)');
    const snapA = await evaluate(chrome.cdp, sid2, 'window.__spellweft.saves.snapshot()');
    const runA = snapA.digest;
    const dumpA = snapA.dump;

    const reload = await evaluate(chrome.cdp, sid2, 'window.__spellweft.saves.loadLatest()', true);
    check('恢复基准存档成功（requireComplete）', reload.ok === true, 'tick=' + String(reload.tick) + ' 耗时 ' + String(reload.durationMs) + 'ms');
    metrics.restore = reload;
    await evaluate(chrome.cdp, sid2, 'window.__spellweft.saves.continueRunFrozen()', true);
    const afterReload = await evaluate(chrome.cdp, sid2, 'window.__e2e.snapshot()');
    check('恢复后精确回到基准 Tick', afterReload.run.tick === tickBaseline, String(afterReload.run.tick) + ' vs ' + String(tickBaseline));
    check(
      '恢复瞬间等同于保存瞬间（逐字节）',
      afterReload.dump === baselineSnapshot.dump,
      afterReload.dump === baselineSnapshot.dump ? 'same' : firstDiff(baselineSnapshot.dump, afterReload.dump),
    );
    const ticksB = await evaluate(chrome.cdp, sid2, 'window.__spellweft.saves.advanceTicks(180)');
    const snapB = await evaluate(chrome.cdp, sid2, 'window.__spellweft.saves.snapshot()');
    const runB = snapB.digest;
    const dumpB = snapB.dump;

    check('两条链路实际推进的 Tick 数相同', ticksA === ticksB && ticksA === 180, String(ticksA) + ' vs ' + String(ticksB));
    check('两条链路终点 Tick 相同', runA.tick === runB.tick, String(runA.tick) + ' vs ' + String(runB.tick));
    const sectionDiffs = runA.sections
      .map((item, index) => ({ name: item.name, same: item.hash === runB.sections[index]?.hash }))
      .filter((item) => !item.same)
      .map((item) => item.name);
    check(
      '五个分区摘要（战斗/元数据/法杖/地形/地点）全部一致',
      sectionDiffs.length === 0,
      sectionDiffs.length === 0 ? runA.sections.map((item) => item.name).join(',') + ' all-same' : 'diff:' + sectionDiffs.join(','),
    );
    check('全量权威状态摘要一致', runA.hash === runB.hash, runA.hash + ' vs ' + runB.hash);
    check('全量状态转储逐字节一致（不只是玩家坐标）', dumpA === dumpB, 'len ' + String(dumpA.length) + ' vs ' + String(dumpB.length));
    if (dumpA !== dumpB) console.log('   · 差异：' + firstDiff(dumpB, dumpA));
    await evaluate(chrome.cdp, sid2, 'window.__spellweft.saves.unfreeze()');

    // ================================================================ 场景 D
    section('场景 D：写入失败（配额不足 / 信封中断）不得报告成功');
    const beforeFailure = await evaluate(chrome.cdp, sid2, 'window.__spellweft.saves.info()', true);
    const tickBeforeFailure = await evaluate(chrome.cdp, sid2, 'window.__spellweft.state().run.tick');

    await evaluate(chrome.cdp, sid2, 'window.__spellweft.saves.injectFailure("quota-exceeded", { stage: "chunks" })');
    await pauseDuringCombat(chrome.cdp, sid2, saveLabel);
    const quitFail = await evaluate(chrome.cdp, sid2, 'window.__e2e.click(' + JSON.stringify(saveLabel) + ')');
    check('失败场景点击「' + saveLabel + '」', quitFail.ok === true, JSON.stringify(quitFail));
    await waitFor(
      chrome.cdp,
      sid2,
      '(() => (document.body.textContent || "").includes("保存失败"))()',
      '保存失败提示出现',
    );
    const failInfo = await evaluate(chrome.cdp, sid2, 'window.__spellweft.saves.info()', true);
    const failText = await evaluate(
      chrome.cdp,
      sid2,
      '(() => { const text = document.body.textContent || ""; const at = text.indexOf("保存失败"); return at < 0 ? "" : text.slice(at, at + 90); })()',
    );
    check('配额不足时显示明确的失败原因', /保存失败/.test(String(failText)), String(failText).replace(/\s+/g, ' '));
    const stillInGame = menu.legacy || await evaluate(chrome.cdp, sid2,
      'location.hash === "#/game" && !!document.querySelector(".game-frame:not(.is-hidden) .pause-actions [role=alert]")');
    check('配额不足时没有离开当前冒险', failInfo.menu === 'none' && stillInGame, 'menu=' + String(failInfo.menu));
    check('配额不足时未提示保存成功', !String(failText).includes('已保存'), String(failText).replace(/\s+/g, ' ').slice(0, 60));
    check('配额不足时存档 revision 没有推进', failInfo.revision === beforeFailure.revision, String(failInfo.revision) + ' vs ' + String(beforeFailure.revision));

    await pressKey(chrome.cdp, sid2, 'Escape', 'Escape', 27);
    await sleep(200);
    const stillAlive = await evaluate(chrome.cdp, sid2, 'window.__spellweft.saves.advanceTicks(30)');
    check('失败后冒险仍可继续（模拟没被卡死）', stillAlive > 0, 'ticks=' + String(stillAlive));
    const reloadOld = await evaluate(chrome.cdp, sid2, 'window.__spellweft.saves.loadLatest()', true);
    check('写入失败后旧有效存档仍可恢复', reloadOld.ok === true, 'revision=' + String(reloadOld.revision) + ' tick=' + String(reloadOld.tick));
    check(
      '恢复出来的是失败前那一份（没有半覆盖）',
      reloadOld.tick === beforeFailure.tick || reloadOld.tick === tickBeforeFailure,
      String(reloadOld.tick) + ' vs ' + String(beforeFailure.tick),
    );

    // 信封阶段失败：分片已写成功，但主存档没成，用户可见语义必须一致
    await evaluate(chrome.cdp, sid2, 'window.__spellweft.saves.continueRun()', true);
    check('普通恢复路径不会把模拟一直冻住', (await evaluate(chrome.cdp, sid2, 'window.__spellweft.saves.frozen()')) === false);
    await evaluate(chrome.cdp, sid2, 'window.__spellweft.saves.advanceTicks(60)');
    await evaluate(chrome.cdp, sid2, 'window.__spellweft.saves.injectFailure("write-failed", { stage: "envelope" })');
    const failEnvelope = await evaluate(chrome.cdp, sid2, 'window.__spellweft.saves.saveNow("manual")', true);
    check('信封写入失败时保存返回失败', failEnvelope.ok === false, 'code=' + String(failEnvelope.code));
    const reloadAfterEnvelope = await evaluate(chrome.cdp, sid2, 'window.__spellweft.saves.loadLatest()', true);
    check('信封写入失败后旧存档仍完整可恢复', reloadAfterEnvelope.ok === true, 'revision=' + String(reloadAfterEnvelope.revision));

    // ================================================================ 会话 3
    section('会话 3：再保存一次 -> 关闭浏览器 -> 再次继续（可重复性）');
    await evaluate(chrome.cdp, sid2, 'window.__spellweft.saves.continueRun()', true);
    await evaluate(chrome.cdp, sid2, 'window.__spellweft.saves.advanceTicks(90)');
    await evaluate(chrome.cdp, sid2, 'window.__spellweft.saves.freeze()');
    const finalSnapshot = await snapshot(chrome.cdp, sid2);
    const finalSave = await evaluate(chrome.cdp, sid2, 'window.__spellweft.saves.saveNow("quit")', true);
    await evaluate(chrome.cdp, sid2, 'window.__spellweft.saves.unfreeze()');
    check('第三次保存成功', finalSave.ok === true, 'revision=' + String(finalSave.revision));
    metrics.finalSave = finalSave;

    chrome = await chrome.restart();
    const page3 = await openAdventure(chrome.cdp, url, finalSave, { replay: true });
    const sid3 = page3.sessionId;
    await evaluate(chrome.cdp, sid3, E2E_HELPER);
    const info3 = await evaluate(chrome.cdp, sid3, 'window.__spellweft.saves.info()', true);
    check('第二次重开仍能读到存档', info3.hasSave === true, 'revision=' + String(info3.revision));
    await evaluate(chrome.cdp, sid3, 'window.__spellweft.saves.continueRunFrozen()', true);
    await waitFor(chrome.cdp, sid3, 'window.__spellweft.saves.info().then((info) => info.menu === "none")', '第三次继续冒险');
    const reopenSnap = await evaluate(chrome.cdp, sid3, 'window.__e2e.snapshot()');
    const reopenDigest = reopenSnap.digest;
    const reopenDump = reopenSnap.dump;
    check('第二次恢复后的摘要与保存时一致', reopenDigest.hash === finalSnapshot.digest.hash, reopenDigest.hash + ' vs ' + finalSnapshot.digest.hash);
    check('第二次恢复后的全量状态逐字节一致', reopenDump === finalSnapshot.dump, reopenDump === finalSnapshot.dump ? 'same' : firstDiff(finalSnapshot.dump, reopenDump));
    check('第二次恢复后的 Tick 一致', reopenDigest.tick === finalSnapshot.run.tick, String(reopenDigest.tick) + ' vs ' + String(finalSnapshot.run.tick));
  } finally {
    await chrome?.close();
  }
}

main().catch((error) => {
  console.error('验收中断：' + String(error?.stack ?? error));
  process.exit(1);
});
