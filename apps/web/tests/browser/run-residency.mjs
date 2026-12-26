/**
 * Integration-0.4B 真实浏览器驻留验收：Chunk 动态驻留、逐出、往返与恢复。
 *
 * 为什么必须是真浏览器：逐出要把载荷写进 Chromium 原生 IndexedDB，
 * 「关闭浏览器再打开，被炸过的区块还是原样」只有在真正的进程重启 + 同一 profile 下才成立。
 * 内存适配器证明不了这件事。
 *
 * 驱动方式与 run.mjs 相同（CDP 直连 + Vite dev server + 持久化 profile），
 * 断言全部读游戏内真实状态（__spellweft 调试钩子），不靠截图。
 *
 * 场景：
 *   1. 长距离探索：累计生成 25 / 100 / 200+ 区块，常驻数受调度约束
 *   2. 逐出与往返：远处区块被逐出 → 走回来重新加载 → 校验和一致
 *   3. 未加载区域与传送：世界外拒绝、目标区块预热后才提交位置
 *   4. 保存 / 关闭浏览器 / 重开 / 继续冒险：被炸过的区块缺口仍在
 *   5. 指标：常驻字节、加载与逐出延迟、帧时间、JS heap、Babylon 资源数
 */

import { createServer } from 'vite';
import { prefetchReady } from './worldSamples.mjs';
import { withGameServer, openAdventure } from './gameHarness.mjs';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchQuietBrowser } from './quietBrowser.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PKG_DIR = path.resolve(HERE, '..', '..');
const PORT = Number(process.env.RESIDENCY_PORT ?? process.env.E2E_PORT ?? 5198);

const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
].filter(Boolean);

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

async function waitFor(cdp, sessionId, expression, label, timeoutMs = 25000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const value = await evaluate(cdp, sessionId, expression, true).catch(() => false);
    if (value) return value;
    await sleep(150);
  }
  throw new Error('等待条件超时：' + label);
}

/** 读一帧驻留账目 + 浏览器侧资源计数（每次采样都带上，报告直接引用） */
async function sample(cdp, sid) {
  return evaluate(
    cdp,
    sid,
    '(() => {' +
      'const app = window.__spellweft;' +
      'const residency = app.saves.residency();' +
      'const scene = app.scene;' +
      'return {' +
        'residency,' +
        'perf: app.perf(),' +
        'heap: performance.memory ? performance.memory.usedJSHeapSize : null,' +
        'babylon: { meshes: scene.meshes.length, materials: scene.materials.length, textures: scene.textures.length },' +
      '};' +
    '})()',
  );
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
    section('会话 1：长距离探索（25 / 100 / 200+ 区块）');
    const page = await openAdventure(chrome.cdp, url, null, { replay: true });
    const sid = page.sessionId;
    await waitFor(chrome.cdp, sid, 'window.__spellweft.saves.info().then((i) => i.menu === "none")', '进入游戏');
    await evaluate(chrome.cdp, sid, 'window.__spellweft.saves.freeze()');
    await waitFor(chrome.cdp, sid, '(' + prefetchReady + ')()', '开局预取完成', 90000);

    const home = await evaluate(
      chrome.cdp,
      sid,
      'window.__spellweft.saves.chunkOf(window.__spellweft.state().player.position.x, window.__spellweft.state().player.position.z)',
    );
    const range = await evaluate(chrome.cdp, sid, 'window.__spellweft.saves.worldChunks()');
    metrics.home = home;
    metrics.chunkRange = range;
    check('拿到了玩家所在区块与世界范围', Boolean(home) && Boolean(range), JSON.stringify(home) + ' / ' + JSON.stringify(range));

    const boot = await sample(chrome.cdp, sid);
    metrics.boot = boot.residency.chunks;
    check(
      '开局常驻区块数受半径约束（<= 36：5×5 再留一格错位余量）且没有逐出记录',
      boot.residency.chunks.resident <= 36 && boot.residency.chunks.evicted === 0,
      'resident=' + String(boot.residency.chunks.resident) + ' known=' + String(boot.residency.chunks.known),
    );

    // 24 × 24 的地图从中心只往正方向最多经过 144 个区块。按半径从近到远
    // 覆盖四个方向，累计数只算第一次生成的坐标，已知的区块不重复计入。
    async function explore(targetCount) {
      return evaluate(chrome.cdp, sid, '(' + function visit(target) {
        const g = window.__spellweft, world = g.app.world;
        const at = g.state().player.position, center = g.saves.chunkOf(at.x, at.z);
        const range = g.saves.worldChunks();
        const known = new Set(world.knownChunks().map(c => c.chunkX + ',' + c.chunkZ));
        const goal = target === 25 ? known.size + target : target;
        const route = [];
        for (let x = range.minChunkX; x <= range.maxChunkX; x++) {
          for (let z = range.minChunkZ; z <= range.maxChunkZ; z++) {
            if (!known.has(x + ',' + z)) route.push({ x, z, d: Math.hypot(x - center.chunkX, z - center.chunkZ) });
          }
        }
        route.sort((a, b) => a.d - b.d || a.x - b.x || a.z - b.z);
        const start = performance.now();
        let loaded = 0;
        for (const { x, z } of route) {
          if (known.size + loaded >= goal) break;
          if (g.saves.loadChunk(x, z) === 'generated') loaded++;
        }
        return { loaded, ms: performance.now() - start, goal };
      } + ')(' + targetCount + ')');
    }
    const explore25 = await explore(25);
    await sleep(1200);
    const after25 = await sample(chrome.cdp, sid);
    metrics.after25 = { explore: explore25, chunks: after25.residency.chunks, memory: after25.residency.memory };
    check(
      '额外加载到 25 区块：累计已知区块数增长',
      after25.residency.chunks.known > boot.residency.chunks.known,
      'known ' + String(boot.residency.chunks.known) + ' -> ' + String(after25.residency.chunks.known) + ' (' + String(explore25.ms.toFixed(0)) + 'ms)',
    );

    const explore100 = await explore(100);
    await waitFor(chrome.cdp, sid, 'window.__spellweft.saves.residency().chunks.evicted > 0', '首批自动逐出', 60000);
    const after100 = await sample(chrome.cdp, sid);
    metrics.after100 = { explore: explore100, chunks: after100.residency.chunks, memory: after100.residency.memory };
    check(
      '累计 100+ 区块后开始出现逐出（常驻数不再等于已知数）',
      after100.residency.chunks.known >= 100 && after100.residency.chunks.evicted > 0,
      'resident=' + String(after100.residency.chunks.resident) + ' evicted=' + String(after100.residency.chunks.evicted),
    );

    const explore200 = await explore(220);
    // 调度预算以渲染帧计算。保留原常驻上限，法术和怪物不借等待时间额外推进。
    await waitFor(chrome.cdp, sid, 'window.__spellweft.saves.residency().chunks.resident <= 96', '分帧逐出收敛', 160000);
    const after200 = await sample(chrome.cdp, sid);
    metrics.after200 = { explore: explore200, chunks: after200.residency.chunks, memory: after200.residency.memory };
    check(
      '累计 200+ 区块后常驻数仍受调度上限约束（<= 96）',
      after200.residency.chunks.known >= 220 && after200.residency.chunks.resident <= 96,
      'resident=' + String(after200.residency.chunks.resident) + ' known=' + String(after200.residency.chunks.known) + ' evicted=' + String(after200.residency.chunks.evicted),
    );
    check(
      '常驻逐格字节远小于累计生成的全部区块',
      after200.residency.memory.residentCellBytes < after200.residency.chunks.known * 4096 * 4,
      String(Math.round(after200.residency.memory.residentCellBytes / 1024)) + ' KB vs 累计 ' + String(after200.residency.chunks.known) + ' 块',
    );

    // ================================================================ 逐出与往返
    section('会话 1b：传送到远处 → 挖洞 → 逐出 → 走回来 → 一致性');
    const span = await evaluate(chrome.cdp, sid, 'window.__spellweft.saves.chunkSpan()');
    const homeAgain = await evaluate(chrome.cdp, sid, 'window.__spellweft.saves.chunkOf(window.__spellweft.state().player.position.x, window.__spellweft.state().player.position.z)');
    // 从远处找一格可站立且紧邻同区岩石的位置。必须有真实通路，不假设区块中心是空地。
    const location = await evaluate(chrome.cdp, sid, `(() => {
      const game = window.__spellweft, s = game.saves, p = game.state().player.position;
      const home = s.chunkOf(p.x, p.z), range = s.worldChunks(), span = s.chunkSpan();
      for (let ring = 12; ring >= 7; ring--) {
        for (let offset = -ring; offset <= ring; offset++) {
          for (const [dx, dz] of [[ring, offset], [-ring, offset], [offset, ring], [offset, -ring]]) {
            const chunkX = home.chunkX + dx, chunkZ = home.chunkZ + dz;
            if (chunkX < range.minChunkX || chunkZ < range.minChunkZ || chunkX > range.maxChunkX || chunkZ > range.maxChunkZ) continue;
            const loaded = s.loadChunk(chunkX, chunkZ);
            if (loaded === "outside" || loaded === "blocked") continue;
            for (let z = 2; z < span - 2; z++) for (let x = 2; x < span - 2; x++) {
              const i = chunkX * span + x, j = chunkZ * span + z;
              const w = game.app.world;
              if (!w.isTileStandable(i,j,.48)) continue;
              if ([[0,1],[0,-1],[1,0],[-1,0]].some(([a,b])=>w.grid.getCellAtCell(i+a,j+b).solid)) {
                return {farChunk: {chunkX,chunkZ}, farPoint: s.cellToWorld(i,j)};
              }
            }
          }
        }
      }
      return null;
    })()`);
    if (!location) throw Error("远区找不到同时满足可站立和邻岩条件的落点 " + JSON.stringify(homeAgain));
    const { farChunk, farPoint } = location;
    metrics.farChunk = farChunk;
    metrics.span = span;
    // 回程必须回「原来站着的那一格」，不能回区块中心：中心通常是实心岩石，
    // 那里的正确结果就是 blocked —— 传回中心被拒绝反而说明碰撞校验是有效的
    const startPosition = await evaluate(chrome.cdp, sid, 'window.__spellweft.state().player.position');

    // 1) 先传送到目标区块：这一步必须「先加载 3×3、再校验碰撞、最后才改位置」
    const arrive = await evaluate(
      chrome.cdp,
      sid,
      'window.__spellweft.saves.teleportTo(' + String(farPoint.x) + ',' + String(farPoint.z) + ')',
      true,
    );
    check('传送到远处未加载区域成功（预热 + 碰撞校验后才提交）', arrive.ok === true, JSON.stringify(arrive));
    const arrivalChunk = await evaluate(chrome.cdp, sid, 'window.__spellweft.saves.chunkOf(window.__spellweft.state().player.position.x, window.__spellweft.state().player.position.z)');
    check(
      '传送后玩家真的站在目标区块里',
      arrivalChunk.chunkX === farChunk.chunkX && arrivalChunk.chunkZ === farChunk.chunkZ,
      JSON.stringify(arrivalChunk) + ' vs ' + JSON.stringify(farChunk),
    );

    // 2) 在目标区块里炸一个洞（真实 terrain 写入 + 真实碰撞查询）
    const dug = await evaluate(chrome.cdp, sid, 'window.__spellweft.saves.digNear(1)');
    const dugTerrain = await evaluate(chrome.cdp, sid, 'window.__spellweft.terrainAt(' + String(dug.worldX) + ',' + String(dug.worldZ) + ')');
    check('远处区块的地形被破坏', dug.before === 'solid' && dug.after === 'empty' && dugTerrain === 'empty' &&
      Math.floor(dug.cellX / span) === farChunk.chunkX && Math.floor(dug.cellZ / span) === farChunk.chunkZ, JSON.stringify(dug));
    const checksumDug = await evaluate(chrome.cdp, sid, 'window.__spellweft.saves.checksumOf(' + String(farChunk.chunkX) + ',' + String(farChunk.chunkZ) + ')');
    check('被改过的区块被标记为 modified', (await evaluate(chrome.cdp, sid, 'window.__spellweft.saves.residency().chunks.modified')) >= 1, 'checksum=' + String(checksumDug));

    // 3) 传送回原处 → 远处区块会被逐出（先落盘确认，再释放）
    const returnTrip = await evaluate(
      chrome.cdp,
      sid,
      'window.__spellweft.saves.teleportTo(' + String(startPosition.x) + ',' + String(startPosition.z) + ')',
      true,
    );
    check('传送回原处成功', returnTrip.ok === true, JSON.stringify(returnTrip));

    const forced = await evaluate(chrome.cdp, sid, 'window.__spellweft.saves.forceEvict(8)', true);
    check('强制逐出一批区块（走完整落盘确认）', forced.evicted > 0, JSON.stringify(forced));
    // 逐出即释放渲染资源：不能出现「标记还在、地形已没了」的区块（H2 回归）
    await waitFor(chrome.cdp, sid, 'window.__spellweft.app.world.grid.getChunkResidency(' +
      farChunk.chunkX + ',' + farChunk.chunkZ + ') === "evicted"', '确认目标区块逐出', 65000);
    await waitFor(chrome.cdp, sid, 'window.__spellweft.saves.markerReport().violations.length === 0', '处理逐出通知', 30000);
    const markerReport = await evaluate(chrome.cdp, sid, 'window.__spellweft.saves.markerReport()');
    check(
      '逐出后没有残留的地点标记（已建标记的区块必须都还常驻）',
      markerReport.violations.length === 0,
      'built=' + String(markerReport.built) + '/' + String(markerReport.total) + ' violations=' + JSON.stringify(markerReport.violations).slice(0, 200),
    );
    metrics.markers = markerReport;
    const afterEvict = await sample(chrome.cdp, sid);
    metrics.eviction = { forced, chunks: afterEvict.residency.chunks, store: afterEvict.residency.store };
    check(
      '暂存层确实拿到了区块载荷（压缩后字节 > 0）',
      (afterEvict.residency.store?.stagedChunks ?? 0) > 0,
      'staged=' + String(afterEvict.residency.store?.stagedChunks) + ' 压缩后=' + String(afterEvict.residency.store?.stagedCompressedBytes) + 'B 原始=' + String(afterEvict.residency.store?.stagedRawBytes) + 'B',
    );
    check(
      '强制逐出期间没有写入失败（唯一数据从未冒险）',
      forced.failures === 0,
      'failures=' + String(forced.failures) + ' 当期常驻=' + String(Math.round(afterEvict.residency.memory.residentCellBytes / 1024)) + 'KB 已逐出=' + String(afterEvict.residency.chunks.evicted),
    );
    const evictedFar = await evaluate(chrome.cdp, sid, 'window.__spellweft.saves.checksumOf(' + String(farChunk.chunkX) + ',' + String(farChunk.chunkZ) + ')');
    check('已逐出区块的校验和仍可读（来自逐出索引，不是内存地形）', evictedFar === checksumDug, String(evictedFar) + ' vs ' + String(checksumDug));

    // 4) 再传送回去：这条路径会走「同步恢复暂存载荷」
    const backAgain = await evaluate(
      chrome.cdp,
      sid,
      'window.__spellweft.saves.teleportTo(' + String(farPoint.x) + ',' + String(farPoint.z) + ')',
      true,
    );
    check('再次传送到该区块成功（说明逐出后可恢复）', backAgain.ok === true, JSON.stringify(backAgain));
    const dugTerrainAfter = await evaluate(chrome.cdp, sid, 'window.__spellweft.terrainAt(' + String(dug.worldX) + ',' + String(dug.worldZ) + ')');
    check('逐出再加载后，被炸的缺口仍然是空的（没有回到原始地形）', dugTerrainAfter === 'empty', String(dugTerrainAfter));
    const checksumAfterReload = await evaluate(chrome.cdp, sid, 'window.__spellweft.saves.checksumOf(' + String(farChunk.chunkX) + ',' + String(farChunk.chunkZ) + ')');
    check('逐出再加载后校验和不变', checksumAfterReload === checksumDug, String(checksumAfterReload) + ' vs ' + String(checksumDug));

    // 5) 未加载区域不能直接落人：世界之外必须被拒绝
    const outside = await evaluate(chrome.cdp, sid, 'window.__spellweft.saves.teleportTo(1e7, 1e7)', true);
    check('传送到世界之外被拒绝（不会把玩家塞进未知地形）', outside.ok === false, String(outside.reason));
    const stillThere = await evaluate(chrome.cdp, sid, 'window.__spellweft.saves.chunkOf(window.__spellweft.state().player.position.x, window.__spellweft.state().player.position.z)');
    check(
      '被拒绝的传送没有挪动玩家',
      stillThere.chunkX === farChunk.chunkX && stillThere.chunkZ === farChunk.chunkZ,
      JSON.stringify(stillThere),
    );

    metrics.perf = await evaluate(chrome.cdp, sid, 'window.__spellweft.perf()');
    metrics.latency = afterEvict.residency.stats;
    metrics.heap = afterEvict.heap;
    metrics.babylon = afterEvict.babylon;
    check(
      '帧时间与内存指标已采集',
      typeof metrics.perf.frameP95 === 'number',
      'frameP95=' + String(metrics.perf.frameP95) + 'ms heap=' + String(metrics.heap) + 'B meshes=' + String(metrics.babylon.meshes) + ' materials=' + String(metrics.babylon.materials) + ' textures=' + String(metrics.babylon.textures),
    );
    // ================================================================ 保存与重启
    section('会话 2：保存并退出 → 关闭浏览器 → 重开 → 继续冒险');
    await waitFor(chrome.cdp, sid, '(' + prefetchReady + ')()', '边界区块预取完成', 70000);
    const beforeSaveChecksum = await evaluate(
      chrome.cdp,
      sid,
      'window.__spellweft.saves.checksumOf(' + String(farChunk.chunkX) + ',' + String(farChunk.chunkZ) + ')',
    );
    // 摘要与保存必须在同一个 JS turn 内取完：分两次 CDP 求值中间会插入渲染帧，
    // 帧循环会继续加载玩家周围的区块（进而触发地点发现），那样比较的就不是同一时刻了。
    const saveBatch = await evaluate(
      chrome.cdp,
      sid,
      '(async () => {' +
        'const before = window.__spellweft.saves.digest();' +
        'const report = await window.__spellweft.saves.saveNow("quit");' +
        'return { before, report };' +
      '})()',
      true,
    );
    const snapshotBefore = saveBatch.before;
    const saveReport = saveBatch.report;
    metrics.save = saveReport;
    // 存档体积（阶段十二核查口径）：信封记录字节 + 分片统计都在 info 里
    metrics.saveInfo = await evaluate(chrome.cdp, sid, 'window.__spellweft.saves.info()', true);
    check('长距离探索后保存成功', saveReport.ok === true, 'revision=' + String(saveReport.revision) + ' envelope=' + String(saveReport.envelopeBytes) + 'B chunks=' + String(saveReport.storedChunkBytes) + 'B');

    chrome = await chrome.restart();
    const restoreStart = Date.now();
    const page2 = await openAdventure(chrome.cdp, url, saveReport, { replay: true });
    const sid2 = page2.sessionId;
    const info2 = page2.info;
    check('重开后能读到存档', info2.hasSave === true, 'revision=' + String(info2.revision));

    const continued = { ...info2, tick: await evaluate(chrome.cdp, sid2, 'window.__spellweft.state().run.tick') };
    check('重启后的第一帧仍是保存时刻', continued.tick === saveReport.tick, 'Tick ' + continued.tick);
    const restoreMs = Date.now() - restoreStart;
    metrics.restoreMs = restoreMs;
    check('继续冒险成功', continued.menu === 'none' && !continued.error, 'error=' + String(continued.error) + ' 耗时=' + String(restoreMs) + 'ms');

    const afterRestoreChecksum = await evaluate(
      chrome.cdp,
      sid2,
      'window.__spellweft.saves.checksumOf(' + String(farChunk.chunkX) + ',' + String(farChunk.chunkZ) + ')',
    );
    check(
      '恢复后远处区块校验和与保存前一致（地形没被换掉）',
      afterRestoreChecksum === beforeSaveChecksum,
      String(afterRestoreChecksum) + ' vs ' + String(beforeSaveChecksum),
    );
    const dugTerrainRestored = await evaluate(chrome.cdp, sid2, 'window.__spellweft.terrainAt(' + String(dug.worldX) + ',' + String(dug.worldZ) + ')');
    check('重开浏览器后，被炸的缺口仍然是空的（Modified Chunk 没有丢）', dugTerrainRestored === 'empty', String(dugTerrainRestored));
    const digestAfterRestore = await evaluate(chrome.cdp, sid2, 'window.__spellweft.saves.digest()');
    check(
      '恢复后模拟状态摘要与保存时一致',
      digestAfterRestore.hash === snapshotBefore.hash,
      String(digestAfterRestore.hash) + ' vs ' + String(snapshotBefore.hash),
    );

    const restoredSample = await sample(chrome.cdp, sid2);
    metrics.afterRestore = { chunks: restoredSample.residency.chunks, memory: restoredSample.residency.memory };
    check(
      '恢复后世界里有累计探索过的区块（不是只回来一小块）',
      restoredSample.residency.chunks.known >= after200.residency.chunks.known - 5,
      'known=' + String(restoredSample.residency.chunks.known) + ' vs 保存前 ' + String(after200.residency.chunks.known),
    );

    await waitFor(chrome.cdp, sid2, 'window.__spellweft.saves.residency().chunks.resident <= 96', '冷读后常驻数回落', 160000);
    const settled = await sample(chrome.cdp, sid2);
    metrics.afterRestoreSettled = { chunks: settled.residency.chunks, memory: settled.residency.memory };
    check(
      '恢复后驻留调度把远处区块重新逐出（常驻数回落到上限内）',
      settled.residency.chunks.resident <= 96,
      'resident=' + String(settled.residency.chunks.resident) + ' evicted=' + String(settled.residency.chunks.evicted),
    );

    // ================================================================ 可重复性
    section('会话 3：再保存一次 → 再恢复（可重复性）');
    await evaluate(chrome.cdp, sid2, 'window.__spellweft.saves.advanceTicks(120)');
    const secondBatch = await evaluate(
      chrome.cdp,
      sid2,
      '(async () => {' +
        'const before = window.__spellweft.saves.digest();' +
        'const report = await window.__spellweft.saves.saveNow("quit");' +
        'return { before, report };' +
      '})()',
      true,
    );
    const digestSecond = secondBatch.before;
    const secondSave = secondBatch.report;
    check('第二次保存成功', secondSave.ok === true, 'revision=' + String(secondSave.revision));
    chrome = await chrome.restart();
    const page3 = await openAdventure(chrome.cdp, url, secondSave, { replay: true });
    const secondLoad = page3.info;
    check('第二次继续冒险成功', secondLoad.menu === 'none' && !secondLoad.error &&
      secondLoad.tick === secondSave.tick, 'Tick ' + secondLoad.tick);
    const digestSecondLoad = await evaluate(chrome.cdp, page3.sessionId, 'window.__spellweft.saves.digest()');
    check(
      '第二次恢复后摘要一致（可重复）',
      digestSecondLoad.hash === digestSecond.hash,
      String(digestSecondLoad.hash) + ' vs ' + String(digestSecond.hash),
    );
  } finally {
    await chrome?.close();
  }
}

main().catch((error) => {
  console.error('验收中断：' + String(error?.stack ?? error));
  process.exit(1);
});
