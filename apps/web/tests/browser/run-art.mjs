/**
 * Integration-Art-0.3 真实浏览器视觉与性能验收。
 *
 * 为什么必须是真浏览器：本轮要证明的是「画面真的变成了美术资源、而且没有把地形的
 * 破坏/存档/驻留弄坏」。截图与像素统计只有真实 GPU 进程 + 真实 IndexedDB 才有意义。
 *
 * 同一份脚本跑两次（ART_LABEL=before / after，各自指向自己的 worktree 与端口），
 * 得到可以逐项对照的画面与性能数据；两侧世界种子、推进 Tick、相机与分辨率完全一致。
 *
 * 用法：
 *   ART_LABEL=after  ART_PORT=5199 ART_PKG_DIR=<packages/web 路径> node run-art.mjs
 *   ART_LABEL=before ART_PORT=5197 ART_PKG_DIR=<主线 worktree 的 packages/web 路径> node run-art.mjs
 */

import { createServer } from 'vite';
import { prefetchReady, sampleEviction } from './worldSamples.mjs';
import { withGameServer, openAdventure } from './gameHarness.mjs';
import { mkdir, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchQuietBrowser } from './quietBrowser.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PKG_DIR = path.resolve(process.env.ART_PKG_DIR ?? path.resolve(HERE, '..', '..'));
const LABEL = process.env.ART_LABEL ?? 'after';
const PORT = Number(process.env.ART_PORT ?? 5199);
const OUT_DIR = path.resolve(process.env.ART_OUT ?? path.join(PKG_DIR, '.verify', 'art', LABEL));
const WINDOW = [1280, 900];
/** 推进到同一个模拟时刻：两侧都用这个 Tick 数，截图才有可比性 */
const WARMUP_TICKS = 240;

const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
].filter(Boolean);

const checks = [];
const metrics = { label: LABEL, shots: [] };

function check(name, ok, info) {
  checks.push({ name, ok, info });
  console.log((ok ? '   OK ' : '   NG ') + name + (info === undefined ? '' : '  [' + String(info) + ']'));
}

function note(name, value) {
  console.log('   -- ' + name + '  ' + JSON.stringify(value));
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
  const result = await cdp.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise, userGesture: true }, sessionId);
  if (result.exceptionDetails) {
    const detail = result.exceptionDetails.exception?.description ?? result.exceptionDetails.text;
    throw new Error('页面内异常：' + String(detail).slice(0, 1500));
  }
  return result.result.value;
}

async function waitFor(cdp, sessionId, expression, label, timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const value = await evaluate(cdp, sessionId, expression, true).catch(() => false);
    if (value) return value;
    await sleep(150);
  }
  throw new Error('等待条件超时：' + label);
}

/** 落一张 PNG 到输出目录，并把字节数记进指标 */
async function shot(cdp, sid, name) {
  const result = await cdp.send('Page.captureScreenshot', { format: 'png' }, sid, 60000);
  const buffer = Buffer.from(result.data, 'base64');
  const file = path.join(OUT_DIR, name + '.png');
  await writeFile(file, buffer);
  metrics.shots.push({ name, bytes: buffer.length });
  return buffer.length;
}

/**
 * 画面客观度量：把渲染画布缩小采样后统计平均色与颜色多样性。
 * 截图只能靠人眼看，这几个数字用来证明「画面确实变了、而且不是全黑/全白」。
 */
async function pixelStats(cdp, sid) {
  return evaluate(
    cdp,
    sid,
    '(() => {' +
      'const app = window.__spellweft;' +
      'const src = app.engine.getRenderingCanvas();' +
      'const width = 160;' +
      'const height = 100;' +
      'const canvas = document.createElement(' + JSON.stringify('canvas') + ');' +
      'canvas.width = width;' +
      'canvas.height = height;' +
      'const ctx = canvas.getContext(' + JSON.stringify('2d') + ');' +
      'ctx.drawImage(src, 0, 0, width, height);' +
      'const data = ctx.getImageData(0, 0, width, height).data;' +
      'let r = 0;' +
      'let g = 0;' +
      'let b = 0;' +
      'let luma = 0;' +
      'const buckets = new Set();' +
      'for (let i = 0; i < data.length; i += 4) {' +
        'r += data[i];' +
        'g += data[i + 1];' +
        'b += data[i + 2];' +
        'luma += 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];' +
        'buckets.add((data[i] >> 4) + ' + JSON.stringify(':') + ' + (data[i + 1] >> 4) + ' + JSON.stringify(':') + ' + (data[i + 2] >> 4));' +
      '}' +
      'const n = data.length / 4;' +
      'return { avgR: Math.round(r / n), avgG: Math.round(g / n), avgB: Math.round(b / n), avgLuma: Math.round(luma / n), colors: buckets.size };' +
    '})()',
    true,
  );
}

/**
 * 每帧 draw call 探针。
 *
 * Babylon 的 `engine._drawCalls.current` 是**引擎启动以来的累计值**（只有 SceneInstrumentation
 * 会调 fetchNewFrame 归零，本项目没有引用它），直接读它会把几十秒的累计当成一帧，
 * 得出「9492 draw calls/帧」这种荒谬结论。这里在每帧渲染后读一次并归零，才是真·每帧值。
 */
async function installDrawCallProbe(cdp, sid) {
  return evaluate(
    cdp,
    sid,
    '(() => {' +
      'if (window.__drawProbe) return true;' +
      'const engine = window.__spellweft.engine;' +
      'const scene = window.__spellweft.scene;' +
      'if (!engine._drawCalls) return false;' +
      'const probe = { frames: 0, perFrame: [] };' +
      'window.__drawProbe = probe;' +
      'scene.onAfterRenderObservable.add(() => {' +
        'const counter = engine._drawCalls;' +
        'const value = typeof counter.current === ' + JSON.stringify('number') + ' ? counter.current : counter._current;' +
        'if (typeof value === ' + JSON.stringify('number') + ') {' +
          'probe.frames += 1;' +
          'probe.perFrame.push(value);' +
        '}' +
        'if (typeof counter.fetchNewFrame === ' + JSON.stringify('function') + ') counter.fetchNewFrame();' +
      '});' +
      'return true;' +
    '})()',
    true,
  );
}

async function drawCallStats(cdp, sid) {
  return evaluate(
    cdp,
    sid,
    '(() => {' +
      'const probe = window.__drawProbe;' +
      'if (!probe || probe.perFrame.length === 0) return null;' +
      'const values = probe.perFrame.slice(-120);' +
      'const sorted = values.slice().sort((a, b) => a - b);' +
      'const sum = values.reduce((acc, value) => acc + value, 0);' +
      'return {' +
        'frames: probe.frames,' +
        'samples: values.length,' +
        'avg: Math.round((sum / values.length) * 10) / 10,' +
        'p95: sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))],' +
        'max: sorted[sorted.length - 1],' +
      '};' +
    '})()',
    true,
  );
}

/** 渲染与性能指标（GPU 侧数据在 headless 下拿不到，会显式返回 null） */
async function collectMetrics(cdp, sid) {
  return evaluate(
    cdp,
    sid,
    '(() => {' +
      'const app = window.__spellweft;' +
      'const engine = app.engine;' +
      'const scene = app.scene;' +
      'const perf = app.perf();' +
      'const art = typeof app.art === ' + JSON.stringify('function') + ' ? app.art() : null;' +
      'const managers = scene.spriteManagers ?? [];' +
      'let sprites = 0;' +
      'for (const manager of managers) sprites += (manager.sprites ?? []).length;' +
      'return {' +
        'fps: perf.fps,' +
        'frameAvg: perf.frameAvg, frameP95: perf.frameP95, samples: perf.samples,' +
        'simAvg: perf.simAvg, simP95: perf.simP95,' +
        'renderCpuAvg: perf.renderAvg, renderCpuP95: perf.renderP95,' +
        'activeMeshesMax: perf.activeMeshesMax,' +
        'meshes: scene.meshes.length, activeMeshes: scene.getActiveMeshes().length,' +
        'materials: scene.materials.length, textures: scene.textures.length,' +
        'particleSystems: scene.particleSystems.length,' +
        'spriteManagers: managers.length, sprites,' +
        'heap: performance.memory ? performance.memory.usedJSHeapSize : null,' +
        'terrainMeshes: art ? art.terrainMeshes : null,' +
        'art,' +
      '};' +
    '})()',
    true,
  );
}

// ------------------------------------------------------------------ 主流程

async function main() {
  const chromePath = await findChrome();
  if (!chromePath) {
    console.error('未找到 Chrome/Edge，视觉验收未执行（不算通过）');
    process.exit(2);
  }
  await withGameServer(PKG_DIR, PORT, (url, server) => runScenarios(chromePath, url, server), createServer);

  await writeFile(path.join(OUT_DIR, 'metrics.json'), JSON.stringify(metrics, null, 2), 'utf8');
  const failed = checks.filter((item) => !item.ok);
  console.log('\n===== 汇总（' + LABEL + '） =====');
  console.log('检查项：' + String(checks.length) + '，失败：' + String(failed.length));
  console.log('输出目录：' + OUT_DIR);
  if (failed.length > 0) {
    console.log('失败项：');
    for (const item of failed) console.log('  NG ' + item.name + (item.info === undefined ? '' : '  [' + String(item.info) + ']'));
    process.exit(1);
  }
  console.log('全部通过');
}

async function runScenarios(chromePath, url, server) {
  await mkdir(OUT_DIR, { recursive: true });
  // 只在本次 Vite 上预热，不向未核实归属的地址发请求。
  await server.transformRequest('/src/main.ts');
  let chrome;
  try {
    chrome = await launchQuietBrowser({
      executablePath: chromePath, windowSize: WINDOW,
      port: Number(process.env.E2E_CDP_PORT ?? 0), profileDir: process.env.E2E_PROFILE_DIR,
    });
    console.log('浏览器：' + chrome.browser + '（' + LABEL + '，' + String(WINDOW).replace(',', 'x') + '）');
    section('场景 1：开局森林（同种子 / 同 Tick / 同分辨率）');
    const page = await openAdventure(chrome.cdp, url, null, { replay: true });
    const sid = page.sessionId;
    await waitFor(chrome.cdp, sid, 'window.__spellweft.saves.info().then((i) => i.menu === ' + JSON.stringify('none') + ')', '进入游戏');
    await evaluate(chrome.cdp, sid, 'window.__spellweft.saves.freeze()');
    // 固定 Tick 数推进：两侧必须在同一个模拟时刻截图，否则地形与敌人位置没法对照
    const tick = await evaluate(chrome.cdp, sid, 'window.__spellweft.saves.advanceTicks(' + String(WARMUP_TICKS) + ')');
    await sleep(1200);
    const playerStart = await evaluate(chrome.cdp, sid, 'window.__spellweft.state().player.position');
    metrics.warmupTick = tick;
    metrics.playerStart = playerStart;
    metrics.forest = { pixels: await pixelStats(chrome.cdp, sid), bytes: await shot(chrome.cdp, sid, '01-forest-open') };
    // 美术层是异步加载的（30 张纹理，headless 无 GPU 上传很慢，实测可达 40 秒以上）。
    // 后续所有美术相关断言都依赖它，所以在这里一次性等就绪，
    // 而不是等到场景 7 才发现「精灵层还没建好」而把传送断言误判成失败（ISSUE-20261029-056）。
    if (await evaluate(chrome.cdp, sid, 'typeof window.__spellweft.characterRender === ' + JSON.stringify('function'))) {
      await waitFor(chrome.cdp, sid, 'window.__spellweft.characterRender().dev !== null', '精灵层就绪', 90000).catch(() => {});
    }
    await installDrawCallProbe(chrome.cdp, sid);
    check('开局画面已渲染（不是黑屏）', metrics.forest.pixels.avgLuma > 8, JSON.stringify(metrics.forest.pixels));

    section('场景 2/3：森林岩壁与靠近墙体');
    // 找一处「中心空、四周实心」的墙边空地：这才是玩家会贴着走的地形
    const cliff = await evaluate(
      chrome.cdp,
      sid,
      '(() => {' +
        'const app = window.__spellweft;' +
        'const range = app.saves.worldChunks();' +
        'const span = app.saves.chunkSpan();' +
        'let best = null;' +
        'const home = app.saves.chunkOf(app.state().player.position.x, app.state().player.position.z);' +
        'const minX = Math.max(range.minChunkX, home.chunkX - 3);' +
        'const maxX = Math.min(range.maxChunkX, home.chunkX + 3);' +
        'const minZ = Math.max(range.minChunkZ, home.chunkZ - 3);' +
        'const maxZ = Math.min(range.maxChunkZ, home.chunkZ + 3);' +
        'for (let cz = minZ; cz <= maxZ && !best; cz += 1) {' +
          'for (let cx = minX; cx <= maxX && !best; cx += 1) {' +
            'const outcome = app.saves.loadChunk(cx, cz);' +
            'if (outcome === ' + JSON.stringify('outside') + ') continue;' +
            'for (let lz = 2; lz < span - 2 && !best; lz += 3) {' +
              'for (let lx = 2; lx < span - 2 && !best; lx += 3) {' +
                'const cellX = cx * span + lx;' +
                'const cellZ = cz * span + lz;' +
                'const world = app.saves.cellToWorld(cellX, cellZ);' +
                'const self = app.terrainAt(world.x, world.z);' +
                'if (self !== ' + JSON.stringify('empty') + ') continue;' +
                'const neighbours = [' +
                  'app.terrainAt(world.x + 0.6, world.z),' +
                  'app.terrainAt(world.x - 0.6, world.z),' +
                  'app.terrainAt(world.x, world.z + 0.6),' +
                  'app.terrainAt(world.x, world.z - 0.6),' +
                '];' +
                'const solid = neighbours.filter((value) => value === ' + JSON.stringify('solid') + ').length;' +
                'if (solid >= 2) best = { x: world.x, z: world.z, chunkX: cx, chunkZ: cz, solid, cellX, cellZ };' +
              '}' +
            '}' +
          '}' +
        '}' +
        'return best;' +
      '})()',
      true,
    );
    check('找到一处森林岩壁（中心空地 + 相邻实心格 ≥ 2）', Boolean(cliff), JSON.stringify(cliff));
    if (cliff) {
      const arrived = await evaluate(chrome.cdp, sid, 'window.__spellweft.saves.teleportTo(' + String(cliff.x) + ',' + String(cliff.z) + ')', true);
      check('传送到岩壁旁成功（预热 + 碰撞校验后才提交位置）', arrived?.ok === true, JSON.stringify(arrived));
      // 地形重建是 2 块/帧：多等几秒让周围区块补齐，否则截图会抓到尚未建好的暗画面
      await sleep(3500);
      metrics.cliff = { point: cliff, pixels: await pixelStats(chrome.cdp, sid), bytes: await shot(chrome.cdp, sid, '02-forest-cliff') };
      metrics.nearWall = { pixels: await pixelStats(chrome.cdp, sid), bytes: await shot(chrome.cdp, sid, '03-near-wall') };
      // 只判「不同」会被「地形还没建完的暗帧」骗过（实测出现过 avgLuma 32 / colors 5），
      // 所以先要求画面本身有效：有内容、不是纯色或近黑（ISSUE-20261029-050）。
      check(
        '岩壁旁画面有效（有内容，不是暗帧/纯色帧）',
        metrics.cliff.pixels.avgLuma >= 25 && metrics.cliff.pixels.colors >= 15,
        JSON.stringify(metrics.cliff.pixels),
      );
      check('岩壁旁画面与开阔区不同（材质/明暗确实变了）', metrics.cliff.pixels.avgLuma !== metrics.forest.pixels.avgLuma || metrics.cliff.pixels.colors !== metrics.forest.pixels.colors, String(metrics.forest.pixels.avgLuma) + ' vs ' + String(metrics.cliff.pixels.avgLuma));
    }

    section('场景 4：地形破坏（材质是否跟着更新）');
    const dig = await evaluate(chrome.cdp, sid, 'window.__spellweft.saves.digNear(2)');
    const digAfter = await evaluate(chrome.cdp, sid, 'window.__spellweft.terrainAt(' + String(dig.worldX) + ',' + String(dig.worldZ) + ')');
    metrics.dig = { dug: dig, terrain: digAfter };
    check('爆炸破坏真的改了地形', dig.before === 'solid' && dig.after === 'empty' && digAfter === 'empty', JSON.stringify(dig));
    // 爆炸会重排受影响区块的网格（2 块/帧）：重建没完成时截图会抓到暗帧（实测 avgLuma 32 / colors 5）。
    // 先等地形队列排空再采画面，否则断言测的是「重建速度」而不是「材质是否正确」（ISSUE-20261029-053）。
    await waitFor(chrome.cdp, sid, 'window.__spellweft.world().meshes.pending === 0', '爆炸后地形重建完成', 20000).catch(() => {});
    await sleep(1200);
    metrics.destroyed = { pixels: await pixelStats(chrome.cdp, sid), bytes: await shot(chrome.cdp, sid, '04-terrain-destroyed') };
    check(
      '地形破坏后画面有效（有内容，不是暗帧/纯色帧）',
      metrics.destroyed.pixels.avgLuma >= 25 && metrics.destroyed.pixels.colors >= 15,
      JSON.stringify(metrics.destroyed.pixels),
    );
    const digChunk = await evaluate(chrome.cdp, sid, 'window.__spellweft.saves.chunkOf(' + String(dig.worldX) + ',' + String(dig.worldZ) + ')');
    const checksumDug = await evaluate(chrome.cdp, sid, 'window.__spellweft.saves.checksumOf(' + String(digChunk.chunkX) + ',' + String(digChunk.chunkZ) + ')');
    metrics.checksumDug = checksumDug;

    // 弹丸可见性：美术接管的是**角色**，弹丸必须仍能被看到（否则玩家丢了瞄准反馈）。
    // 按弹丸归属核对玩家的光流批次与独立几何体。
    // 直接要求 live>0 会退化成「此刻是否刚好有敌人在射程内」的抽奖（ISSUE-20261029-025）。
    // 弹丸必须在**真实渲染帧**里采样：advanceTicks 只跑模拟（stepCombat），
    // 不跑渲染循环，`views.update` 根本不会被调用，网格状态永远停在上一帧；
    // 只在模拟后查 mesh 会得到「明明打了却看不见」的假红（ISSUE-20261029-035）。
    await evaluate(
      chrome.cdp,
      sid,
      '(() => {' +
        'const app = window.__spellweft;' +
        'if (window.__projProbe) {' +
          'window.__projProbe.maxLive = 0;' +
          'window.__projProbe.maxSim = 0;' +
          'window.__projProbe.paired = 0;' +
          'window.__projProbe.ghost = 0;' +
          'window.__projProbe.frames = 0;' +
          'return true;' +
        '}' +
        // 每帧对齐真实可见几何体和光流批次。不能用敌方弹丸替玩家弹体证明显示成功。
        'const probe = { maxLive: 0, maxSim: 0, paired: 0, ghost: 0, missing: 0, frames: 0, trace: [] };' +
        'window.__projProbe = probe;' +
        'app.scene.onAfterRenderObservable.add(() => {' +
          'probe.frames++;' +
          'const shots = app.state().projectiles.filter(p=>p.alive);' +
          'const stats = app.vfxStats();' +
          'const woven = shots.filter(p => p.owner === "player" && stats && ["fire","ice","lightning","arcane","poison"].includes(p.element));' +
          'const layout = new Map(); for(const p of woven) layout.set(p.spellId,1+(layout.get(p.spellId)||0));' +
          'const mesh = app.scene.meshes.filter(m => m.name === "projectile" && m.isVisible && m.isEnabled()).length;' +
          'const ink = app.scene.getMeshByName("vfx.weave");' +
          'const drawn = !!(ink?.isVisible && ink.isEnabled() && ink.subMeshes[0]?.indexCount>0);' +
          'const active = stats?.bundles ?? 0;' +
          'const mapped = [...layout].every(([id,n]) => stats.spells[id] === n);' +
          'const fallback = shots.length - woven.length;' +
          'probe.maxSim = Math.max(probe.maxSim,shots.length);' +
          'probe.maxLive = Math.max(probe.maxLive,mesh+(drawn?active:0));' +
          'if(woven.length>0 && drawn && mapped && active===woven.length && mesh===fallback) probe.paired++;' +
          'const ids = [...(app.app.vfx?.weave.paths ?? [])].filter(([,p])=>p.active).map(([id])=>id);' +
          'const meshes = [...app.app.views.projectileMeshes.keys()];' +
          'const wrong = ids.some(id=>!woven.some(p=>p.id===id)) || meshes.some(id=>!shots.some(p=>p.id===id&&!woven.includes(p)));' +
          'const absent = woven.some(p=>!ids.includes(p.id)) || shots.some(p=>!woven.includes(p)&&!meshes.includes(p.id));' +
          'if(mesh>fallback || active>woven.length || wrong) probe.ghost++;' +
          'if(absent || mesh<fallback || active<woven.length || (woven.length && !drawn)) probe.missing++;' +
          'if(probe.trace.length<64) probe.trace.push({n:probe.frames,tick:app.state().run.tick,phase:app.state().run.phase,' +
            'frozen:app.saves.frozen(),paused:stats.paused,frame:stats.renderFrame,mesh,ids,meshes,active,drawn,' +
            'sim:shots.map(p=>[p.id,p.owner,p.spellId]),mapped,wrong,absent});' +
        '});' +
        'return true;' +
      '})()',
      true,
    );
    await evaluate(
      chrome.cdp,
      sid,
      '(() => {' +
        'const app = window.__spellweft;' +
        // headless 里没有真实光标，必须显式给瞄准点：manual + pointerAim 才会真的施法
        'const p = app.state().player.position;' +
        'app.setControl({ mode: ' + JSON.stringify('manual') + ', aimX: p.x + 6, aimZ: p.z, fireHeld: true });' +
        'app.saves.unfreeze();' +
        'return true;' +
      '})()',
      true,
    );
    await waitFor(chrome.cdp, sid, '(window.__projProbe.paired >= 2 && window.__projProbe.frames >= 14) || window.__projProbe.frames >= 160', '捕获实弹渲染帧', 50000);
    const projectiles = await evaluate(
      chrome.cdp,
      sid,
      '(() => {' +
        'const app = window.__spellweft;' +
        'app.setControl({ fireHeld: false });' +
        'const probe = window.__projProbe;' +
        'return { maxLive: probe.maxLive, maxSim: probe.maxSim, paired: probe.paired, ghost: probe.ghost, missing: probe.missing, frames: probe.frames, trace: probe.trace };' +
      '})()',
      true,
    );
    await evaluate(chrome.cdp, sid, 'window.__spellweft.saves.freeze()');
    metrics.projectiles = projectiles;
    check('弹丸在画面上确实可见（存在「模拟有弹丸且渲染层有可见网格」的帧）', projectiles.paired > 0, JSON.stringify(projectiles));
    check('没有残留的「幽灵弹丸」网格（可见网格数从不超过模拟弹丸数）', projectiles.ghost === 0, 'ghost=' + String(projectiles.ghost));

    check('每一帧都能按编号追溯真实投射物', projectiles.missing === 0, 'missing=' + String(projectiles.missing));

    section('场景 7：新区块加载后的材质');
    // P0-A（ISSUE-20261029-049）：传送是位置突变，表现层必须**首帧**就对齐权威位置，
    // 不能从旧坐标滑过来。这里在真实渲染帧里采样「精灵渲染位置 vs 权威位置」的偏差。
    const beforeTp = await evaluate(chrome.cdp, sid, '(() => { const p = window.__spellweft.state().player.position; return { x: p.x, z: p.z }; })()');
    await waitFor(chrome.cdp, sid, 'typeof window.__spellweft.characterRender === ' + JSON.stringify('function') + ' && window.__spellweft.characterRender().dev !== null', '精灵层就绪', 25000).catch(() => {});
    const tpSupport = await evaluate(
      chrome.cdp,
      sid,
      '(() => {' +
        'const app = window.__spellweft;' +
        'if (typeof app.characterRender !== \'function\') return { hasHook: false, ready: false };' +
        'const probe = { armed: false, samples: [], nullFrames: 0, frames: 0 };' +
        'window.__tpProbe = probe;' +
        'app.scene.onAfterRenderObservable.add(() => {' +
          'if (!probe.armed) return;' +
          'probe.frames += 1;' +
          'if (probe.samples.length >= 24) return;' +
          'const snap = app.characterRender();' +
          'if (snap.dev === null) { probe.nullFrames += 1; return; }' +
          'probe.samples.push(Math.round(snap.dev * 1000) / 1000);' +
        '});' +
        'const first = app.characterRender();' +
        // hasHook 决定「这一侧该不该做这条断言」；dev 是否为 null 只说明当下是否就绪。
        // 之前用 dev !== null 当 supported，美术加载慢时会静默跳过三条断言（ISSUE-20261029-056）。
        'return { hasHook: true, ready: first.dev !== null };' +
      '})()',
      true,
    );
    const far = await evaluate(
      chrome.cdp,
      sid,
      '(() => {' +
        'const app = window.__spellweft;' +
        'const range = app.saves.worldChunks();' +
        'const span = app.saves.chunkSpan();' +
        'const cx = Math.min(range.maxChunkX - 1, Math.max(range.minChunkX + 1, ' + String(cliff?.chunkX ?? 0) + ' + 6));' +
        'const cz = Math.min(range.maxChunkZ - 1, Math.max(range.minChunkZ + 1, ' + String(cliff?.chunkZ ?? 0) + ' + 6));' +
        'const cellX = cx * span + Math.floor(span / 2);' +
        'const cellZ = cz * span + Math.floor(span / 2);' +
        'const world = app.saves.cellToWorld(cellX, cellZ);' +
        'return { x: world.x, z: world.z, chunkX: cx, chunkZ: cz };' +
      '})()',
      true,
    );
    // 先让探针开始工作，再在同一次调用里真的走 teleportTo（触发真实的传送逻辑，不是直接调 reset）
    const farArrive = await evaluate(
      chrome.cdp,
      sid,
      '(() => {' +
        'if (window.__tpProbe) window.__tpProbe.armed = true;' +
        'return window.__spellweft.saves.teleportTo(' + String(far.x) + ',' + String(far.z) + ');' +
      '})()',
      true,
    );
    check('传送到远处新区块成功', farArrive?.ok === true, JSON.stringify(farArrive));
    await sleep(700);
    const tpProbe = tpSupport?.hasHook === true ? await evaluate(chrome.cdp, sid, '({ samples: window.__tpProbe.samples.slice(), frames: window.__tpProbe.frames, nullFrames: window.__tpProbe.nullFrames })') : { samples: [], frames: 0, nullFrames: 0 };
    const tpSamples = tpProbe.samples;
    const tpJump = Math.hypot(far.x - beforeTp.x, far.z - beforeTp.z);
    metrics.teleportAlign = { before: beforeTp, target: { x: far.x, z: far.z }, jumped: Math.round(tpJump * 100) / 100, samples: tpSamples };
    if (tpSupport?.hasHook === true) {
      check('传送造成大幅位置跳变（断言前提成立）', tpJump > 5, Math.round(tpJump * 100) / 100 + ' 单位');
      check(
        '传送后首帧角色精灵已对齐权威位置（没有从旧坐标滑过来）',
        tpSamples.length > 0 && tpSamples[0] <= 0.5,
        tpSamples.length > 0 ? JSON.stringify(tpSamples.slice(0, 5)) : '未采到样本 frames=' + String(tpProbe.frames) + ' nullFrames=' + String(tpProbe.nullFrames),
      );
      check(
        '传送后前若干帧偏差始终很小（没有缓慢滑动）',
        tpSamples.length >= 3 && Math.max(...tpSamples) <= 0.5,
        'frames=' + String(tpSamples.length) + ' max=' + String(Math.max(...tpSamples)),
      );
    } else {
      note('该侧没有精灵层（对照组），跳过传送对齐断言');
    }
    await waitFor(chrome.cdp, sid, '(' + prefetchReady + ')()', '远处点位已完成预取', 90000);
    metrics.newChunks = { point: far, pixels: await pixelStats(chrome.cdp, sid), bytes: await shot(chrome.cdp, sid, '05-new-chunks') };

    section('场景 6：保存并继续（视觉 + 摘要一致性）');
    const checksumBeforeSave = await evaluate(
      chrome.cdp,
      sid,
      'window.__spellweft.saves.checksumOf(' + String(digChunk.chunkX) + ',' + String(digChunk.chunkZ) + ')',
    );
    metrics.checksumBeforeSave = checksumBeforeSave;
    const saved = await evaluate(
      chrome.cdp,
      sid,
      '(async () => {' +
        'const before = window.__spellweft.saves.digest();' +
        'const report = await window.__spellweft.saves.saveNow(' + JSON.stringify('quit') + ');' +
        'return { before, report };' +
      '})()',
      true,
    );
    metrics.save = saved.report;
    check('保存成功', saved.report?.ok === true, 'revision=' + String(saved.report?.revision) + ' envelope=' + String(saved.report?.envelopeBytes) + 'B 分片=' + String(saved.report?.storedChunkBytes) + 'B');
    const digestBefore = saved.before.hash;
    // 等待 IndexedDB 事务提交后再正常关闭并重启浏览器（ISSUE-20261029-054）。
    await sleep(2500);
    chrome = await chrome.restart();
    const page2 = await openAdventure(chrome.cdp, url, saved.report, { replay: true });
    const sid2 = page2.sessionId;
    const info2 = page2.info;
    check('重开后能读到存档', info2.hasSave === true, 'revision=' + String(info2.revision));
    // openAdventure 已经点过正式的继续按钮，不在同一页重复加载一次。
    const continued = { ...info2, tick: await evaluate(chrome.cdp, sid2, 'window.__spellweft.state().run.tick') };
    check('继续冒险的首帧与保存 Tick 对齐', continued.tick === saved.report.tick, String(continued.tick));
    check('继续冒险成功', continued?.menu === 'none' && !continued?.error, 'error=' + String(continued?.error) + ' tick=' + String(continued?.tick));
    const digestAfter = await evaluate(chrome.cdp, sid2, 'window.__spellweft.saves.digest()');
    metrics.digest = { before: digestBefore, after: digestAfter.hash };
    check('恢复后模拟状态摘要与保存时一致', digestAfter.hash === digestBefore, String(digestAfter.hash) + ' vs ' + String(digestBefore));
    // 保持玩家和敌人不动，世界预取与画面仍按帧刷新。
    // 探针挂在 window 上：换了页面（关浏览器再重开）必须重新安装
    await installDrawCallProbe(chrome.cdp, sid2);
    await sleep(800);
    // 走回被炸的区块再判断缺口：距离远时它是 unloaded（未加载 ≠ 空，这是 0.4B 的三态语义），
    // 只有真的把区块加载回来才能证明「被炸开的岩壁不会重新出现」。
    const backToDig = await evaluate(chrome.cdp, sid2, 'window.__spellweft.saves.teleportTo(' + String(dig.worldX) + ',' + String(dig.worldZ) + ')', true);
    check('恢复后能走回被炸的区块（传送成功）', backToDig?.ok === true, JSON.stringify(backToDig));
    await waitFor(chrome.cdp, sid2, '(' + prefetchReady + ')()', '返回岩壁后预取完成', 90000);
    await waitFor(chrome.cdp, sid2, 'window.__spellweft.art().terrainMeshes.pending === 0 && window.__spellweft.art().terrainMeshes.microPending === 0', '恢复后地形重建完成', 120000);
    metrics.afterRestore = { pixels: await pixelStats(chrome.cdp, sid2), bytes: await shot(chrome.cdp, sid2, '06-after-restore') };
    const digAfterRestore = await evaluate(chrome.cdp, sid2, 'window.__spellweft.terrainAt(' + String(dig.worldX) + ',' + String(dig.worldZ) + ')');
    check('恢复后炸开的缺口仍然是空的（被炸的岩壁没有重新出现）', digAfterRestore === 'empty', String(digAfterRestore));
    const checksumRestored = await evaluate(chrome.cdp, sid2, 'window.__spellweft.saves.checksumOf(' + String(digChunk.chunkX) + ',' + String(digChunk.chunkZ) + ')');
    // 基准取「保存那一刻」：digNear 到 saveNow 之间模拟还在跑，法术爆炸会继续改地形
    check('恢复后该区块校验和与保存前一致（地形视觉一致）', checksumRestored === checksumBeforeSave, String(checksumRestored) + ' vs ' + String(checksumBeforeSave));
    metrics.afterRestore.pixelsDig = { terrain: digAfterRestore, checksum: checksumRestored };
    const artRestored = await evaluate(
      chrome.cdp,
      sid2,
      '(() => {' +
        'const app = window.__spellweft;' +
        'const scene = app.scene;' +
        'const managers = scene.spriteManagers ?? [];' +
        'let sprites = 0;' +
        'for (const manager of managers) sprites += (manager.sprites ?? []).length;' +
        'const art = typeof app.art === ' + JSON.stringify('function') + ' ? app.art() : null;' +
        'return { art, textures: scene.textures.length, materials: scene.materials.length, sprites, meshes: scene.meshes.length };' +
      '})()',
      true,
    );
    metrics.artAfterRestore = artRestored;
    if (artRestored.art) {
      // 判据放在**渲染层**而不是 art() 钩子：art() 只说明对象存在，
      // 就算 adoptRestored 忘了重新 setArt 它照样为真（独立 Tester 的变异实验已证明）。
      // 判据必须落在**渲染层**：art() 的两个布尔只说明对象非空，
      // 删掉 adoptRestored 的 setArt 它们照样为真（独立 Tester 变异实验，ISSUE-20261029-040）。
      // atlasBound / forestSkin / texturedMeshes 由 worldScene 直接读材质与网格得出。
      const terrainRestored = artRestored.art.terrainMeshes;
      check(
        '恢复后美术仍在（地形材质真带贴图 + 森林皮肤已建 + 精灵层在位）',
        terrainRestored.atlasBound === true &&
          terrainRestored.forestSkin === true &&
          terrainRestored.forestTexturedMeshes > 0 &&
          terrainRestored.texturedMeshes > 0 &&
          terrainRestored.chunkMeshes > 0 &&
          artRestored.sprites > 0,
        JSON.stringify({
          atlasBound: terrainRestored.atlasBound,
          forestSkin: terrainRestored.forestSkin,
          forestTexturedMeshes: terrainRestored.forestTexturedMeshes,
          texturedMeshes: terrainRestored.texturedMeshes,
          chunkMeshes: terrainRestored.chunkMeshes,
          sprites: artRestored.sprites,
          textures: artRestored.textures,
        }),
      );
    }

    section('场景 8：区块逐出与重新加载（美术资源释放与重建）');
    const beforeEvict = await collectMetrics(chrome.cdp, sid2);
    const removal = await evaluate(chrome.cdp, sid2, '(' + sampleEviction + ')()', true);
    metrics.evictionObjects = removal;
    const { forced } = removal;
    check('强制逐出一批区块', (forced?.evicted ?? 0) > 0 && forced.pending === 0 && forced.failures === 0, JSON.stringify(forced));
    check('逐出坐标的地形、装饰和旧引用全部释放', removal.gone.length >= forced.evicted &&
      removal.releasedMeshes > 0 && removal.releasedProps > 0 && removal.leaked.length === 0, JSON.stringify(removal));
    const afterEvict = await collectMetrics(chrome.cdp, sid2).finally(() =>
      evaluate(chrome.cdp, sid2, 'window.__spellweft.app.world.residency.resume()'));
    metrics.evict = { forced, before: beforeEvict, after: afterEvict, bytes: await shot(chrome.cdp, sid2, '07-evicted') };
    if (afterEvict.terrainMeshes && beforeEvict.terrainMeshes) {
      check('逐出后地形网格数下降（渲染资源确实被释放）', afterEvict.terrainMeshes.chunkMeshes < beforeEvict.terrainMeshes.chunkMeshes, String(beforeEvict.terrainMeshes.chunkMeshes) + ' -> ' + String(afterEvict.terrainMeshes.chunkMeshes));
      check('逐出时没有残留待重建队列（不会为已逐出区块建网格）', afterEvict.terrainMeshes.pending <= 3, 'pending=' + String(afterEvict.terrainMeshes.pending));
      if (beforeEvict.sprites > 0) {
        // 用装饰自己的计数（art().props，来自 PropScatter）而不是全场 Sprite 总数：
        // 后者含角色精灵，敌人死亡也会让它下降，存在假通过通道（ISSUE-20261029-043）。
        const propsBefore = beforeEvict.art?.props ?? -1;
        const propsAfter = afterEvict.art?.props ?? -1;
        check(
          '逐出后植被装饰数下降（装饰资源确实被释放）',
          propsBefore > 0 && propsAfter < propsBefore,
          String(propsBefore) + ' -> ' + String(propsAfter),
        );
        check('逐出后全场 Sprite 数也下降（无残留装饰精灵）', afterEvict.sprites < beforeEvict.sprites, String(beforeEvict.sprites) + ' -> ' + String(afterEvict.sprites));
      }
    } else {
      note('该侧没有美术层地形统计（主线尚未接入 Art-0.3）', null);
    }
    await evaluate(chrome.cdp, sid2, 'window.__spellweft.saves.unfreeze()');
    const backTrip = await evaluate(chrome.cdp, sid2, 'window.__spellweft.saves.teleportTo(' + String(far.x) + ',' + String(far.z) + ')', true);
    check('传送回被逐出的区块成功（逐出后可重新加载）', backTrip?.ok === true, JSON.stringify(backTrip));
    await sleep(3500);
    metrics.reloaded = { pixels: await pixelStats(chrome.cdp, sid2), bytes: await shot(chrome.cdp, sid2, '08-reloaded-chunk') };

    section('性能与资源计数（同分辨率、同世界、同 Tick 区段）');
    const perf = await collectMetrics(chrome.cdp, sid2);
    metrics.perf = perf;
    note('fps=' + String(perf.fps) + ' frameAvg=' + String(perf.frameAvg) + 'ms frameP95=' + String(perf.frameP95) + 'ms renderCpuAvg=' + String(perf.renderCpuAvg) + 'ms', { samples: perf.samples });
    note('meshes=' + String(perf.meshes) + ' materials=' + String(perf.materials) + ' textures=' + String(perf.textures) + ' sprites=' + String(perf.sprites) + ' heap=' + String(perf.heap), null);
    // rAF 在 headless 下被限频：这里只检查「指标有值」，不把 fps 当作 GPU 性能结论
    check('性能指标已采集（帧时间 / 渲染提交 / 资源计数）', perf.samples > 0 && perf.frameAvg > 0, 'samples=' + String(perf.samples));
    const drawStats = await drawCallStats(chrome.cdp, sid2);
    metrics.drawCallsPerFrame = drawStats;
    note('drawCalls/帧 ' + JSON.stringify(drawStats) + '（每帧读取后归零，不是引擎累计值）', null);
    if (perf.art) {
      check('该侧已接入美术资源（图集 + 材质包 + 精灵层）', perf.art.loaded === true, JSON.stringify({ loaded: perf.art.loaded, materials: perf.art.materials, characters: perf.art.characters, props: perf.art.props }));
      // 只看 art().materials（= this.materials !== null）会被「加载了但没注入」骗过（ISSUE-20261029-042）
      check(
        '森林材质包已生效（地形皮肤真的建出来并挂上了贴图）',
        perf.art.terrainMeshes.forestSkin === true &&
          perf.art.terrainMeshes.forestTexturedMeshes > 0 &&
          perf.art.terrainMeshes.texturedMeshes > 0,
        JSON.stringify(perf.art.terrainMeshes),
      );
      check('植被装饰确实生成了（Sprite 数 > 0）', perf.sprites > 0, 'sprites=' + String(perf.sprites));
    } else {
      note('美术层', '该侧未接入（对照组）');
    }
  } finally {
    await chrome?.close();
  }
}

main().catch((error) => {
  console.error('验收中断：' + String(error && error.stack ? error.stack : error));
  process.exit(1);
});
