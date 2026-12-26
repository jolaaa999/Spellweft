import { analyzeAudioBuffer, analyzeSamples, fingerprintDistance, type AudioFingerprint } from "./analysis";
import { CombatAudioBinding } from "./combatAudio";
import { gameAudio } from "./GameAudioService";
import { CLIP_PATHS, SOUNDS } from "./library";
import { renderMusicLoop } from "./music";
import type { ClipId, GameAudioPhase, SoundId } from "./types";
import { uiAudio } from "./uiAudio";

/**
 * 音频验收台（独立页面，不属于游戏 UI）。
 *
 * 存在理由：Game Hub 还在 Agent 10 手里开发，音频不能等它接完才能验证。
 * 这一页直接调用与游戏内完全相同的 GameAudioService / CombatAudioBinding / uiAudio，
 * 因此这里通过的结论对游戏内同样成立。
 */

type CheckResult = { name: string; pass: boolean; detail: string };

const byId = <T extends HTMLElement>(id: string): T => {
  const element = document.getElementById(id);
  if (!element) throw new Error("缺少元素 #" + id);
  return element as T;
};

const statusState = byId<HTMLElement>("st-state");
const statusUnlocked = byId<HTMLElement>("st-unlocked");
const statusMusic = byId<HTMLElement>("st-music");
const statusVoices = byId<HTMLElement>("st-voices");
const statusClips = byId<HTMLElement>("st-clips");
const statusPlayed = byId<HTMLElement>("st-played");
const statusDropped = byId<HTMLElement>("st-dropped");
const statusMeter = byId<HTMLElement>("st-meter");
const report = byId<HTMLElement>("report");

const wait = (ms: number): Promise<void> => new Promise((resolve) => window.setTimeout(resolve, ms));

let results: CheckResult[] = [];

function check(name: string, pass: boolean, detail: string): void {
  results.push({ name, pass, detail });
}

function renderReport(): void {
  const lines = results.map((entry) => (entry.pass ? "[PASS] " : "[FAIL] ") + entry.name + " — " + entry.detail);
  const passed = results.filter((entry) => entry.pass).length;
  lines.unshift("自检结果：" + passed + "/" + results.length + " 通过");
  report.textContent = lines.join("\n");
}

void gameAudio.initialize();

// ---------------------------------------------------------------- 状态栏
window.setInterval(() => {
  const state = gameAudio.getDebugState();
  statusState.textContent = state.supported ? state.contextState : "不支持";
  statusUnlocked.textContent = state.unlocked ? "是" : "否";
  statusMusic.textContent = state.musicPlaying ? state.musicScene : state.musicScene === "none" ? "无" : state.musicScene + "（渲染中）";
  statusVoices.textContent = String(state.activeVoices);
  statusClips.textContent = state.clipsLoaded + "/" + Object.keys(CLIP_PATHS).length;
  statusPlayed.textContent = String(state.playedCount);
  statusDropped.textContent = String(state.droppedCount);
  const meter = gameAudio.readMeter();
  statusMeter.textContent = meter.peak.toFixed(3);
  const volumes = gameAudio.getVolumes();
  byId<HTMLElement>("lbl-master").textContent = Math.round(volumes.master * 100) + "%";
  byId<HTMLElement>("lbl-sfx").textContent = Math.round(volumes.sfx * 100) + "%";
  byId<HTMLElement>("lbl-music").textContent = Math.round(volumes.music * 100) + "%";
  (byId<HTMLInputElement>("vol-master")).value = String(Math.round(volumes.master * 100));
  (byId<HTMLInputElement>("vol-sfx")).value = String(Math.round(volumes.sfx * 100));
  (byId<HTMLInputElement>("vol-music")).value = String(Math.round(volumes.music * 100));
}, 400);

// ---------------------------------------------------------------- 交互
byId<HTMLButtonElement>("btn-unlock").addEventListener("click", () => {
  void gameAudio.unlock().then((ok) => {
    gameAudio.enableMeter();
    if (!ok) report.textContent = "解锁失败：浏览器拒绝了 AudioContext.resume()";
  });
});

byId<HTMLButtonElement>("btn-mute").addEventListener("click", () => {
  gameAudio.toggleMuted();
});

for (const id of ["vol-master", "vol-sfx", "vol-music"] as const) {
  byId<HTMLInputElement>(id).addEventListener("input", (event) => {
    const value = Number((event.target as HTMLInputElement).value) / 100;
    if (id === "vol-master") gameAudio.setMasterVolume(value);
    if (id === "vol-sfx") gameAudio.setSfxVolume(value);
    if (id === "vol-music") gameAudio.setMusicVolume(value);
  });
}

document.querySelectorAll<HTMLButtonElement>("[data-sfx]").forEach((button) => {
  button.addEventListener("click", () => {
    const id = button.dataset.sfx as SoundId;
    if (!gameAudio.playSfx(id)) {
      report.textContent = "未能播放 " + id + "：可能尚未解锁、正被节流，或该文件缺失。查看状态栏「丢弃」计数。";
    }
  });
});

document.querySelectorAll<HTMLButtonElement>("[data-ui]").forEach((button) => {
  button.addEventListener("click", () => {
    const kind = button.dataset.ui as string;
    if (kind === "transition") uiAudio.transition();
    else uiAudio.play(kind as never);
  });
  // 悬停试听：重复划过同一按钮时只响一次（180ms 去重）
  button.addEventListener("mouseenter", () => uiAudio.hover(kindKey(button)));
});

function kindKey(button: HTMLButtonElement): string {
  return "ui-demo-" + (button.dataset.ui ?? "x");
}

document.querySelectorAll<HTMLButtonElement>("[data-phase]").forEach((button) => {
  button.addEventListener("click", () => {
    const phase = button.dataset.phase as GameAudioPhase;
    gameAudio.setPhase(phase);
    report.textContent = "阶段已切换到 " + phase;
  });
});

byId<HTMLButtonElement>("btn-music-hall").addEventListener("click", () => void gameAudio.playMusic("hall", 1200));
byId<HTMLButtonElement>("btn-music-battle").addEventListener("click", () => void gameAudio.playMusic("battle", 1200));
byId<HTMLButtonElement>("btn-music-stop").addEventListener("click", () => gameAudio.stopMusic(600));
byId<HTMLButtonElement>("btn-restart").addEventListener("click", () => gameAudio.restartRun());
byId<HTMLButtonElement>("btn-return").addEventListener("click", () => gameAudio.returnToMenu());

byId<HTMLButtonElement>("btn-clear").addEventListener("click", () => {
  results = [];
  report.textContent = "等待运行。";
});

// ---------------------------------------------------------------- 自检
async function runSelfTest(): Promise<CheckResult[]> {
  results = [];
  report.textContent = "自检运行中…";
  gameAudio.enableMeter();

  // 1) 解锁
  const unlocked = await gameAudio.unlock();
  await wait(250);
  const state = gameAudio.getDebugState();
  check(
    "用户手势后 AudioContext 处于 running",
    unlocked && state.contextState === "running",
    "context=" + state.contextState + " unlocked=" + String(state.unlocked),
  );

  // 2) CC0 素材
  await gameAudio.preload(Object.keys(CLIP_PATHS) as ClipId[]);
  const clips = gameAudio.getClipDiagnostics();
  const okClips = clips.filter((clip) => clip.state === "ok");
  check(
    "CC0 素材全部解码成功",
    okClips.length === clips.length && clips.length > 0,
    okClips.length + "/" + clips.length + " 已解码；失败：" + clips.filter((clip) => clip.state === "failed").length,
  );

  // 3) 元素音色指纹
  const elements = ["fire", "ice", "lightning", "arcane"] as const;
  const fingerprints: Record<string, AudioFingerprint> = {};
  for (const element of elements) {
    const fingerprint = await gameAudio.renderSoundOffline(("spell." + element + ".explode") as SoundId);
    if (!fingerprint) {
      check(element + " 爆炸可离线渲染", false, "渲染返回 null");
      continue;
    }
    fingerprints[element] = fingerprint;
    check(
      element + " 爆炸非静音",
      fingerprint.peak > 0.05 && fingerprint.rms > 0.003,
      "peak=" + fingerprint.peak.toFixed(3) + " rms=" + fingerprint.rms.toFixed(4) +
        " 质心=" + Math.round(fingerprint.centroidHz) + "Hz 低/中/高=" +
        fingerprint.lowRatio.toFixed(2) + "/" + fingerprint.midRatio.toFixed(2) + "/" + fingerprint.highRatio.toFixed(2),
    );
  }
  const pairs: [typeof elements[number], typeof elements[number]][] = [
    ["fire", "ice"],
    ["fire", "lightning"],
    ["fire", "arcane"],
    ["ice", "lightning"],
    ["ice", "arcane"],
    ["lightning", "arcane"],
  ];
  const distances = pairs
    .filter(([a, b]) => fingerprints[a] && fingerprints[b])
    .map(([a, b]) => ({ pair: a + "/" + b, value: fingerprintDistance(fingerprints[a], fingerprints[b]) }));
  const minDistance = distances.length > 0 ? Math.min(...distances.map((entry) => entry.value)) : 0;
  check(
    "四种元素爆炸两两可区分（指纹距离）",
    minDistance > 0.35,
    "最小距离=" + minDistance.toFixed(3) + "；" + distances.map((entry) => entry.pair + "=" + entry.value.toFixed(2)).join(" "),
  );

  // 3b) 施放层也要各自不同：既要有指纹，也要真的超过静音阈值（只看质心会放过静音 buffer）
  const castCentroids: number[] = [];
  let castSilent = false;
  for (const element of elements) {
    const fp = await gameAudio.renderSoundOffline(("spell." + element + ".cast") as SoundId);
    if (!fp || fp.peak <= 0.02 || fp.rms <= 0.002) {
      castSilent = true;
      continue;
    }
    castCentroids.push(fp.centroidHz);
  }
  check(
    "四种元素施放音均非静音",
    !castSilent && castCentroids.length === 4,
    "质心=" + castCentroids.map((value) => Math.round(value) + "Hz").join(", ") + (castSilent ? "（存在静音/过弱样本）" : ""),
  );

  // 4) 音乐场景
  const hall = await renderMusicLoop("hall");
  const battle = await renderMusicLoop("battle");
  const hallFp = analyzeAudioBuffer(hall);
  const battleFp = analyzeAudioBuffer(battle);
  check(
    "大厅/战斗两条循环均已渲染且非静音",
    hallFp.rms > 0.01 && battleFp.rms > 0.01 && hall.duration > 19 && battle.duration > 15,
    "hall=" + hall.duration.toFixed(1) + "s rms=" + hallFp.rms.toFixed(3) +
      "；battle=" + battle.duration.toFixed(1) + "s rms=" + battleFp.rms.toFixed(3),
  );
  await gameAudio.playMusic("hall", 300);
  await wait(450);
  const hallState = gameAudio.getDebugState();
  check(
    "音乐切到大厅",
    hallState.musicScene === "hall" && hallState.musicPlaying,
    "scene=" + hallState.musicScene + " playing=" + String(hallState.musicPlaying),
  );
  await gameAudio.playMusic("battle", 300);
  await wait(450);
  const battleState = gameAudio.getDebugState();
  check(
    "音乐切到战斗（交叉淡入淡出）",
    battleState.musicScene === "battle" && battleState.musicPlaying,
    "scene=" + battleState.musicScene,
  );

  // 5) 总并发上限：把整个声音库一次性请求一遍（50 条不同 id，绕开同 id 节流），
  //    真正考察的是 26 条总数上限，而不是"同一种命中被节流"
  gameAudio.stopAllTransient();
  gameAudio.setPhase("playing");
  // 只爆发"普通优先级"的声音：高优先级 id 不参与这次压测，
  // 这样紧接着的 boss.defeat 不会被它自己的最小间隔拦掉，能真正考察"让位"。
  const burstIds = (Object.keys(SOUNDS) as SoundId[]).filter((id) => (SOUNDS[id].priority ?? 0) < 9);
  const beforeBurst = gameAudio.getDebugState();
  for (const id of burstIds) gameAudio.playSfx(id);
  const afterBurst = gameAudio.getDebugState();
  const burstDrops = afterBurst.droppedCount - beforeBurst.droppedCount;
  check(
    "整库普通音效同时请求受总并发上限约束",
    afterBurst.activeVoices <= 26 && afterBurst.activeVoices >= 24 && burstDrops >= 5,
    "active=" + afterBurst.activeVoices + " 新增丢弃=" + burstDrops + " / 参与 " + burstIds.length + " 条，库内 " + Object.keys(SOUNDS).length + " 条",
  );
  // 满了之后高优先级声音仍然要能插进来（Boss 击败不能被小怪命中音挤掉）
  const bossAtCap = gameAudio.playSfx("boss.defeat");
  const capState = gameAudio.getDebugState();
  check(
    "并发已满时高优先级声音仍能占位",
    bossAtCap && capState.activeVoices <= 26,
    "boss.defeat=" + String(bossAtCap) + " active=" + capState.activeVoices,
  );

  // 5b) 阶段衰减：只压 sfx/music，UI 保持可听；这是"暂停时还能点菜单"的根据
  gameAudio.setPhase("paused");
  await wait(500);
  const pausedGains = gameAudio.getDebugState().busGains;
  check(
    "暂停只压战斗与音乐总线，UI 总线不受影响",
    pausedGains.sfx < 0.02 && Math.abs(pausedGains.ui - 1) < 0.02 && pausedGains.music < 0.25,
    "sfx=" + pausedGains.sfx.toFixed(3) + " ui=" + pausedGains.ui.toFixed(3) + " music=" + pausedGains.music.toFixed(3),
  );
  gameAudio.setPhase("playing");
  await wait(500);
  const playingGains = gameAudio.getDebugState().busGains;
  const currentVolumes = gameAudio.getVolumes();
  check(
    "恢复后总线路回到设定音量",
    Math.abs(playingGains.sfx - currentVolumes.sfx) < 0.06 && Math.abs(playingGains.music - currentVolumes.music) < 0.08,
    "sfx=" + playingGains.sfx.toFixed(3) + "/" + currentVolumes.sfx.toFixed(2) +
      " music=" + playingGains.music.toFixed(3) + "/" + currentVolumes.music.toFixed(2),
  );

  // 5c) 距离衰减：同一声音在近处 vs 60 单位外，实时电平必须明显下降（且有下限）
  gameAudio.stopMusic(200);
  await wait(600);
  const peakAt = async (position: { x: number; z: number }): Promise<number> => {
    gameAudio.stopAllTransient();
    await wait(80);
    gameAudio.playSfx("enemy.death", { position });
    let peak = 0;
    for (let i = 0; i < 14; i += 1) {
      await wait(35);
      const reading = gameAudio.readMeter();
      peak = Math.max(peak, reading.peak);
    }
    return peak;
  };
  const nearPeak = await peakAt({ x: 0, z: 0 });
  const farPeak = await peakAt({ x: 60, z: 0 });
  check(
    "敌人死亡音在 60 单位外明显衰减但仍有底噪",
    nearPeak > 0.004 && farPeak > 0.0005 && farPeak < nearPeak * 0.55,
    "近=" + nearPeak.toFixed(4) + " 远=" + farPeak.toFixed(4) + " 比值=" + (farPeak / Math.max(nearPeak, 1e-6)).toFixed(2),
  );

  // 6) 事件去重
  await wait(200);
  gameAudio.stopAllTransient();
  const binding = new CombatAudioBinding(gameAudio);
  const fakeEvents = [
    { type: "cast", projectileCount: 1, manaCost: 4, position: { x: 0, y: 1, z: 0 }, mode: "auto", aimSource: "auto", targetId: null, element: "fire" },
    { type: "projectile-hit", projectileId: 99001, enemyId: 7, damage: 12, position: { x: 1, y: 1, z: 1 }, element: "fire", spellId: "p.fire", source: "direct" },
    { type: "explosion", projectileId: 99001, position: { x: 1, y: 1, z: 1 }, radius: 2.2, affected: 1, element: "fire" },
  ] as unknown as Parameters<CombatAudioBinding["handleEvents"]>[0];
  const firstPass = binding.handleEvents(fakeEvents);
  const secondPass = binding.handleEvents(fakeEvents);
  check(
    "同一批事件重复投递不会二次发声",
    firstPass.length >= 2 && secondPass.length === 0,
    "第一次 " + firstPass.length + " 条（" + firstPass.map((cue) => cue.id).join(",") + "），第二次 " + secondPass.length + " 条",
  );

  // 7) 暂停降噪
  gameAudio.setPhase("paused");
  const pausedSfx = gameAudio.playSfx("combat.terrain-break");
  const pausedUi = gameAudio.playSfx("ui.unlock");
  check("暂停时战斗音效被压掉、UI 反馈保留", !pausedSfx && pausedUi, "sfx=" + String(pausedSfx) + " ui=" + String(pausedUi));
  gameAudio.setPhase("playing");

  // 8) 重开清理
  gameAudio.stopAllTransient();
  gameAudio.playSfx("spell.fire.explode");
  await wait(30);
  const beforeRestart = gameAudio.getDebugState().activeVoices;
  gameAudio.restartRun();
  await wait(40);
  const afterRestart = gameAudio.getDebugState().activeVoices;
  check("重开一局清理残留音效", afterRestart === 0, "重开前 " + beforeRestart + " → 重开后 " + afterRestart);

  // 9) 音量总线
  const original = gameAudio.getVolumes();
  gameAudio.setSfxVolume(0.33);
  gameAudio.setMusicVolume(0.22);
  const volumes = gameAudio.getVolumes();
  check(
    "音效与音乐音量互相独立",
    Math.abs(volumes.sfx - 0.33) < 0.001 && Math.abs(volumes.music - 0.22) < 0.001 && Math.abs(volumes.master - original.master) < 0.001,
    "master=" + volumes.master.toFixed(2) + " sfx=" + volumes.sfx.toFixed(2) + " music=" + volumes.music.toFixed(2),
  );
  gameAudio.setMuted(true);
  const mutedPlay = gameAudio.playSfx("ui.click");
  gameAudio.setMuted(false);
  check("静音后不再请求发声", !mutedPlay, "muted playSfx=" + String(mutedPlay));
  gameAudio.setSfxVolume(original.sfx);
  gameAudio.setMusicVolume(original.music);

  // 10) 实时电平表：必须排除背景音乐的贡献。
  // 先停掉音乐与残留音效、等总线落定，取静默基线；再单独播一条 UI 音效，
  // 只有"相对基线显著上升"才算证明音效真的输出了波形（见 ISSUE-20261101-026）。
  gameAudio.stopMusic(0);
  gameAudio.stopAllTransient();
  await wait(400);
  const baseline = gameAudio.readMeter();
  const playedLevelup = gameAudio.playSfx("ui.levelup");
  await wait(220);
  const meter = gameAudio.readMeter();
  check(
    "实时电平表检测到输出波形",
    playedLevelup && meter.peak > 0.004 && meter.peak > baseline.peak * 2,
    "基线 peak=" + baseline.peak.toFixed(4) + " → 播放后 peak=" + meter.peak.toFixed(4) + " rms=" + meter.rms.toFixed(5),
  );

  // 11) UI hover 去重
  const hoverBefore = gameAudio.getDebugState().playCounts["ui.hover"] ?? 0;
  for (let i = 0; i < 6; i += 1) uiAudio.hover("selftest-target");
  await wait(80);
  const hoverAfter = gameAudio.getDebugState().playCounts["ui.hover"] ?? 0;
  check("重复 hover 不堆叠", hoverAfter - hoverBefore <= 1, "6 次 hover 实际发声 " + (hoverAfter - hoverBefore) + " 次");

  gameAudio.stopAllTransient();
  renderReport();
  const summary = { passed: results.filter((entry) => entry.pass).length, total: results.length, at: new Date().toISOString() };
  (window as unknown as { __audioLab: unknown }).__audioLab = { ...(window as unknown as { __audioLab?: object }).__audioLab, lastReport: { results, summary } };
  return results;
}

// ---------------------------------------------------------------- WAV 导出
function encodeWav(samples: Float32Array, sampleRate: number): Uint8Array<ArrayBuffer> {
  const bytesPerSample = 2;
  const dataSize = samples.length * bytesPerSample;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);
  const writeText = (offset: number, text: string): void => {
    for (let i = 0; i < text.length; i += 1) view.setUint8(offset + i, text.charCodeAt(i));
  };
  writeText(0, "RIFF");
  view.setUint32(4, 36 + dataSize, true);
  writeText(8, "WAVE");
  writeText(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * bytesPerSample, true);
  view.setUint16(32, bytesPerSample, true);
  view.setUint16(34, 16, true);
  writeText(36, "data");
  view.setUint32(40, dataSize, true);
  for (let i = 0; i < samples.length; i += 1) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(44 + i * 2, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
  }
  return new Uint8Array(buffer);
}

function toBase64(bytes: Uint8Array<ArrayBuffer>): string {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

/**
 * 25 秒试听：把游戏里真实使用的同一批音效与两条音乐按时间线混在一起。
 * 用于人工试听与自动化波形分析，不是游戏内的混音器。
 */
async function renderDemo(): Promise<{ buffer: AudioBuffer }> {
  const sampleRate = 44100;
  const seconds = 25;
  const ctx = new OfflineAudioContext(1, sampleRate * seconds, sampleRate);
  const master = ctx.createGain();
  master.gain.value = 0.85;
  master.connect(ctx.destination);

  const timeline: { id: SoundId; at: number; gain?: number }[] = [
    { id: "ui.unlock", at: 0.1 },
    { id: "ui.click", at: 0.9 },
    { id: "spell.fire.cast", at: 1.4 },
    { id: "spell.fire.explode", at: 1.75 },
    { id: "spell.ice.cast", at: 2.7 },
    { id: "spell.ice.explode", at: 3.0 },
    { id: "spell.lightning.cast", at: 4.0 },
    { id: "spell.lightning.explode", at: 4.3 },
    { id: "spell.arcane.cast", at: 5.2 },
    { id: "spell.arcane.explode", at: 5.5 },
    { id: "enemy.hit", at: 6.4 },
    { id: "enemy.death", at: 6.7 },
    { id: "ui.levelup", at: 7.4 },
    { id: "loot.xp", at: 8.6 },
    { id: "loot.xp", at: 8.72 },
    { id: "loot.xp", at: 8.84 },
    { id: "ui.confirm", at: 9.2 },
    { id: "enemy.hit", at: 10.0 },
    { id: "enemy.death", at: 10.2 },
  ];

  for (const cue of timeline) {
    const buffer = await gameAudio.renderSoundBuffer(cue.id);
    if (!buffer) continue;
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    const gain = ctx.createGain();
    gain.gain.value = cue.gain ?? 1;
    source.connect(gain);
    gain.connect(master);
    source.start(cue.at);
  }

  const hall = await renderMusicLoop("hall");
  const battle = await renderMusicLoop("battle");
  const hallSource = ctx.createBufferSource();
  hallSource.buffer = hall;
  hallSource.loop = true;
  const hallGain = ctx.createGain();
  hallGain.gain.setValueAtTime(0.0001, 9.6);
  hallGain.gain.linearRampToValueAtTime(0.55, 10.6);
  hallGain.gain.setValueAtTime(0.55, 15.2);
  hallGain.gain.linearRampToValueAtTime(0.0001, 16.4);
  hallSource.connect(hallGain);
  hallGain.connect(master);
  hallSource.start(9.6);
  hallSource.stop(16.6);

  const battleSource = ctx.createBufferSource();
  battleSource.buffer = battle;
  battleSource.loop = true;
  const battleGain = ctx.createGain();
  battleGain.gain.setValueAtTime(0.0001, 15.2);
  battleGain.gain.linearRampToValueAtTime(0.5, 16.4);
  battleGain.gain.setValueAtTime(0.5, 23.0);
  battleGain.gain.linearRampToValueAtTime(0.0001, 24.2);
  battleSource.connect(battleGain);
  battleGain.connect(master);
  battleSource.start(15.2);
  battleSource.stop(24.4);

  return { buffer: await ctx.startRendering() };
}

async function exportDemo(download: boolean): Promise<{ base64: string; duration: number; fingerprint: AudioFingerprint }> {
  const { buffer } = await renderDemo();
  const samples = buffer.getChannelData(0);
  const wav = encodeWav(samples, buffer.sampleRate);
  const fingerprint = analyzeSamples(samples, buffer.sampleRate);
  if (download) {
    const blob = new Blob([wav], { type: "audio/wav" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "spellweft-audio-demo.wav";
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 4000);
  }
  report.textContent = "试听导出完成：" + buffer.duration.toFixed(1) + "s peak=" + fingerprint.peak.toFixed(3) +
    " rms=" + fingerprint.rms.toFixed(3) + " 质心=" + Math.round(fingerprint.centroidHz) + "Hz";
  return { base64: toBase64(wav), duration: buffer.duration, fingerprint };
}

byId<HTMLButtonElement>("btn-selftest").addEventListener("click", () => {
  void runSelfTest();
});
byId<HTMLButtonElement>("btn-demo").addEventListener("click", () => {
  report.textContent = "正在渲染试听…";
  void exportDemo(true);
});

// 自动化入口：Playwright / 冒烟脚本通过 window.__audioLab 调用，不依赖点击
(window as unknown as { __audioLab: unknown }).__audioLab = {
  lastReport: null as unknown,
  selftest: () => runSelfTest(),
  exportDemo: (download = false) => exportDemo(download),
  state: () => gameAudio.getDebugState(),
  drops: () => gameAudio.getDropReasons(),
  clips: () => gameAudio.getClipDiagnostics(),
  play: (id: SoundId) => gameAudio.playSfx(id),
  playMusic: (scene: "hall" | "battle") => gameAudio.playMusic(scene, 300),
  setPhase: (phase: GameAudioPhase) => gameAudio.setPhase(phase),
  meter: () => gameAudio.readMeter(),
  renderSound: (id: SoundId) => gameAudio.renderSoundOffline(id),
  music: async (scene: "hall" | "battle") => {
    const buffer = await renderMusicLoop(scene);
    return { duration: buffer.duration, fingerprint: analyzeAudioBuffer(buffer) };
  },
};
