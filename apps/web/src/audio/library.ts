import { TACTILE_SOUNDS } from "./tactileSounds";
import type { ClipId, SoundId, SoundSpec } from "./types";

/**
 * 音频素材与音效配方表。
 *
 * 素材来源（全部 CC0 / 公共领域，来源与快照 SHA 见 docs/audio-0.1/ASSET_LICENSES.md）：
 * - Kenney Interface Sounds 1.0（CC0）——用于 UI 提示音；
 * - Kenney Impact Sounds（CC0）——用于打击/碎裂的质感层；
 * - Kenney RPG Audio（CC0）——用于金币/金属/布料等生活化摩擦声。
 *
 * 重要原则：**素材只做质感层，元素辨识度由合成层负责**。
 * 这样即使素材因为网络/解码失败全部没加载，法术仍然各有各的声音（降级路径）。
 */

/** 素材相对路径；base 用 Vite 的 BASE_URL 拼，构建后部署到子路径也不会 404 */
export const CLIP_PATHS: Record<ClipId, string> = {
  "ui.hover": "assets/audio/ui/hover.wav",
  "ui.click": "assets/audio/ui/click.wav",
  "ui.confirm": "assets/audio/ui/confirm.wav",
  "ui.back": "assets/audio/ui/back.wav",
  "ui.page-open": "assets/audio/ui/page-open.wav",
  "ui.page-close": "assets/audio/ui/page-close.wav",
  "ui.error": "assets/audio/ui/error.wav",
  "ui.unlock": "assets/audio/ui/unlock.wav",
  "ui.select": "assets/audio/ui/select.wav",
  "ui.pickup": "assets/audio/ui/pickup.wav",
  "impact.hit-soft": "assets/audio/impact/hit-soft.ogg",
  "impact.hit-heavy": "assets/audio/impact/hit-heavy.ogg",
  "impact.hit-metal": "assets/audio/impact/hit-metal.ogg",
  "impact.hit-plate": "assets/audio/impact/hit-plate.ogg",
  "impact.glass-light": "assets/audio/impact/glass-light.ogg",
  "impact.glass-medium": "assets/audio/impact/glass-medium.ogg",
  "impact.punch": "assets/audio/impact/punch.ogg",
  "impact.wood": "assets/audio/impact/wood.ogg",
  "impact.mining": "assets/audio/impact/mining.ogg",
  "folks.metal-click": "assets/audio/folks/metal-click.ogg",
  "folks.coins": "assets/audio/folks/coins.ogg",
  "folks.slice": "assets/audio/folks/slice.ogg",
  "folks.cloth": "assets/audio/folks/cloth.ogg",
  "folks.drop-leather": "assets/audio/folks/drop-leather.ogg",
  "folks.pot": "assets/audio/folks/pot.ogg",
};

/**
 * 法术元素 → 三套声音（施放/命中/爆炸）。
 * combatAudio.ts 用同一张表把 CombatEvent 翻译成 SoundId，避免"事件语义"和"声音 id"两处各写一份。
 */
export const ELEMENT_SOUNDS = {
  fire: {
    cast: "spell.fire.cast",
    impact: "spell.fire.impact",
    explode: "spell.fire.explode",
  },
  ice: {
    cast: "spell.ice.cast",
    impact: "spell.ice.impact",
    explode: "spell.ice.explode",
  },
  lightning: {
    cast: "spell.lightning.cast",
    impact: "spell.lightning.impact",
    explode: "spell.lightning.explode",
  },
  arcane: {
    cast: "spell.arcane.cast",
    impact: "spell.arcane.impact",
    explode: "spell.arcane.explode",
  },
  poison: {
    cast: "spell.poison.cast",
    impact: "spell.poison.impact",
    explode: "spell.poison.explode",
  },
} as const satisfies Record<string, { cast: SoundId; impact: SoundId; explode: SoundId }>;

function reactionSound(id: SoundId, layers: SoundSpec["layers"]): SoundSpec {
  return {
    id, layers, group: "combat", bus: "sfx", gain: .82, priority: 5,
    minIntervalMs: 165, maxVoices: 2, pitchJitter: [.978, 1.022],
    distance: { ref: 9, rolloff: 1.45, floor: .12 },
  };
}

/**
 * 全部音效配方。
 * 每一项都必须有真实发声层；不允许出现"只有 id 没有声音"的占位。
 */
export const SOUNDS: Record<SoundId, SoundSpec> = {
  ...TACTILE_SOUNDS,
  // 手工合成的物质变化。反应开始时响一次，后续接触伤害不再反复发声。
  "surface.current": reactionSound("surface.current", [
    { kind: "noise", duration: .078, gain: .25, filter: { type: "bandpass", freq: 5300, to: 1370, q: 1.45 } },
    { kind: "tone", wave: "sawtooth", from: 1560, to: 115, duration: .102, gain: .055,
      warble: { rate: 91, depth: 64 }, filter: { type: "lowpass", freq: 3900, to: 880 } },
    { kind: "tone", wave: "sine", from: 315, to: 528, duration: .154, delay: .059, gain: .125 },
  ]),
  "surface.rime": reactionSound("surface.rime", [
    { kind: "noise", duration: .18, gain: .105, filter: { type: "highpass", freq: 1750, to: 6100 } },
    { kind: "tone", wave: "sine", from: 1170, to: 1260, duration: .26, gain: .078 },
    { kind: "tone", wave: "sine", from: 1840, to: 1851, duration: .36, delay: .069, gain: .066 },
  ]),
  "surface.steam": reactionSound("surface.steam", [
    { kind: "noise", duration: .43, attack: .02, gain: .29, filter: { type: "bandpass", freq: 3900, to: 850, q: .7 } },
    { kind: "noise", duration: .33, delay: .042, gain: .19, filter: { type: "lowpass", freq: 1720, to: 330 } },
    { kind: "tone", wave: "sine", from: 279, to: 552, duration: .11, gain: .063 },
  ]),
  "surface.blaze": reactionSound("surface.blaze", [
    { kind: "noise", duration: .35, attack: .024, gain: .54, filter: { type: "lowpass", freq: 1490, to: 210, q: 1.2 } },
    { kind: "tone", wave: "triangle", from: 155, to: 61, duration: .21, gain: .20 },
    { kind: "noise", duration: .058, delay: .12, gain: .14, filter: { type: "bandpass", freq: 2310, to: 960, q: 1.5 } },
  ]),
  "surface.fume": reactionSound("surface.fume", [
    { kind: "noise", duration: .31, gain: .25, filter: { type: "bandpass", freq: 880, to: 3270, q: 1.6 } },
    { kind: "tone", wave: "sine", from: 151, to: 418, duration: .125, gain: .16 },
    { kind: "tone", wave: "sine", from: 260, to: 708, duration: .094, delay: .086, gain: .098 },
    { kind: "tone", wave: "sine", from: 182, to: 490, duration: .092, delay: .158, gain: .072 },
  ]),
  "surface.crystal": reactionSound("surface.crystal", [
    { kind: "noise", duration: .085, gain: .24, filter: { type: "bandpass", freq: 2900, to: 1250, q: 2 } },
    { kind: "tone", wave: "triangle", from: 628, to: 620, duration: .24, gain: .115 },
    { kind: "tone", wave: "sine", from: 927, to: 932, delay: .041, duration: .39, gain: .096 },
    { kind: "tone", wave: "sine", from: 1563, to: 1551, delay: .071, duration: .27, gain: .043 },
  ]),
  // ------------------------------------------------------------------ UI
  "ui.hover": {
    id: "ui.hover",
    bus: "ui",
    group: "ui",
    gain: 0.5,
    minIntervalMs: 55,
    maxVoices: 2,
    priority: 1,
    layers: [
      { kind: "sample", clip: "ui.hover", gain: 0.5 },
      { kind: "tone", wave: "sine", from: 1600, to: 2100, duration: 0.035, gain: 0.02, attack: 0.002 },
    ],
  },
  "ui.click": {
    id: "ui.click",
    bus: "ui",
    group: "ui",
    gain: 0.75,
    minIntervalMs: 40,
    maxVoices: 3,
    priority: 3,
    layers: [
      { kind: "sample", clip: "ui.click", gain: 0.7 },
      { kind: "tone", wave: "triangle", from: 920, to: 520, duration: 0.06, gain: 0.05, attack: 0.002 },
    ],
  },
  "ui.confirm": {
    id: "ui.confirm",
    bus: "ui",
    group: "ui",
    gain: 0.8,
    minIntervalMs: 90,
    maxVoices: 2,
    priority: 5,
    layers: [
      { kind: "sample", clip: "ui.confirm", gain: 0.55 },
      { kind: "tone", wave: "sine", from: 523.25, to: 523.25, duration: 0.1, gain: 0.05 },
      { kind: "tone", wave: "sine", from: 783.99, to: 783.99, duration: 0.18, gain: 0.045, delay: 0.07 },
    ],
  },
  "ui.cancel": {
    id: "ui.cancel",
    bus: "ui",
    group: "ui",
    gain: 0.7,
    minIntervalMs: 70,
    maxVoices: 2,
    priority: 4,
    layers: [
      { kind: "sample", clip: "ui.back", gain: 0.6 },
      { kind: "tone", wave: "triangle", from: 330, to: 196, duration: 0.14, gain: 0.05 },
    ],
  },
  "ui.back": {
    id: "ui.back",
    bus: "ui",
    group: "ui",
    gain: 0.7,
    minIntervalMs: 80,
    maxVoices: 2,
    priority: 3,
    layers: [
      { kind: "sample", clip: "ui.back", gain: 0.75 },
      { kind: "noise", duration: 0.12, gain: 0.02, filter: { type: "bandpass", freq: 900, to: 400, q: 0.8 } },
    ],
  },
  "ui.page-open": {
    id: "ui.page-open",
    bus: "ui",
    group: "ui",
    gain: 0.7,
    minIntervalMs: 120,
    maxVoices: 2,
    priority: 3,
    layers: [
      { kind: "sample", clip: "ui.page-open", gain: 0.6 },
      { kind: "noise", duration: 0.26, gain: 0.035, attack: 0.06, filter: { type: "lowpass", freq: 600, to: 2600, q: 0.7 } },
      { kind: "tone", wave: "sine", from: 660, to: 990, duration: 0.22, gain: 0.028, attack: 0.05 },
    ],
  },
  "ui.page-close": {
    id: "ui.page-close",
    bus: "ui",
    group: "ui",
    gain: 0.7,
    minIntervalMs: 120,
    maxVoices: 2,
    priority: 3,
    layers: [
      { kind: "sample", clip: "ui.page-close", gain: 0.6 },
      { kind: "noise", duration: 0.22, gain: 0.03, filter: { type: "lowpass", freq: 2200, to: 500, q: 0.7 } },
    ],
  },
  "ui.unlock": {
    id: "ui.unlock",
    bus: "ui",
    group: "ui",
    gain: 0.85,
    minIntervalMs: 250,
    maxVoices: 2,
    priority: 7,
    layers: [
      { kind: "sample", clip: "ui.unlock", gain: 0.6 },
      { kind: "tone", wave: "sine", from: 880, to: 1760, duration: 0.5, gain: 0.05, attack: 0.02 },
      { kind: "tone", wave: "sine", from: 1318.5, to: 1318.5, duration: 0.6, gain: 0.03, delay: 0.08 },
      { kind: "noise", duration: 0.5, gain: 0.018, filter: { type: "highpass", freq: 5200 } },
    ],
  },
  "ui.error": {
    id: "ui.error",
    bus: "ui",
    group: "ui",
    gain: 0.75,
    minIntervalMs: 160,
    maxVoices: 2,
    priority: 5,
    layers: [
      { kind: "sample", clip: "ui.error", gain: 0.65 },
      { kind: "tone", wave: "square", from: 220, to: 165, duration: 0.16, gain: 0.05 },
      { kind: "tone", wave: "square", from: 207.65, to: 155, duration: 0.16, gain: 0.04, delay: 0.05 },
    ],
  },
  "ui.select": {
    id: "ui.select",
    bus: "ui",
    group: "ui",
    gain: 0.6,
    minIntervalMs: 45,
    maxVoices: 3,
    priority: 2,
    layers: [
      { kind: "sample", clip: "ui.select", gain: 0.6 },
      { kind: "tone", wave: "sine", from: 1180, to: 1180, duration: 0.05, gain: 0.022 },
    ],
  },
  "ui.pickup": {
    id: "ui.pickup",
    bus: "ui",
    group: "loot",
    gain: 0.65,
    minIntervalMs: 50,
    maxVoices: 3,
    priority: 3,
    pitchJitter: [0.98, 1.12],
    layers: [{ kind: "sample", clip: "ui.pickup", gain: 0.7 }],
  },
  "ui.levelup": {
    id: "ui.levelup",
    bus: "ui",
    group: "ui",
    gain: 0.9,
    minIntervalMs: 400,
    maxVoices: 1,
    priority: 10,
    layers: [
      { kind: "sample", clip: "ui.confirm", gain: 0.35 },
      { kind: "tone", wave: "sine", from: 523.25, to: 523.25, duration: 0.16, gain: 0.07 },
      { kind: "tone", wave: "sine", from: 659.25, to: 659.25, duration: 0.16, gain: 0.065, delay: 0.12 },
      { kind: "tone", wave: "sine", from: 783.99, to: 783.99, duration: 0.2, gain: 0.065, delay: 0.24 },
      { kind: "tone", wave: "triangle", from: 1046.5, to: 1046.5, duration: 0.55, gain: 0.06, delay: 0.36 },
      { kind: "noise", duration: 0.7, gain: 0.016, delay: 0.2, filter: { type: "highpass", freq: 4800 } },
    ],
  },
  "ui.upgrade": {
    id: "ui.upgrade",
    bus: "ui",
    group: "ui",
    gain: 0.85,
    minIntervalMs: 120,
    maxVoices: 2,
    priority: 7,
    layers: [
      { kind: "sample", clip: "ui.confirm", gain: 0.4 },
      { kind: "tone", wave: "triangle", from: 392, to: 587.33, duration: 0.22, gain: 0.055 },
      { kind: "tone", wave: "sine", from: 1174.66, to: 1567.98, duration: 0.35, gain: 0.035, delay: 0.1 },
      { kind: "noise", duration: 0.3, gain: 0.02, filter: { type: "bandpass", freq: 2400, to: 6000, q: 1.2 } },
    ],
  },
  "ui.victory": {
    id: "ui.victory",
    bus: "ui",
    group: "ui",
    gain: 1,
    minIntervalMs: 1500,
    maxVoices: 1,
    priority: 10,
    layers: [
      { kind: "tone", wave: "triangle", from: 261.63, to: 261.63, duration: 0.3, gain: 0.07 },
      { kind: "tone", wave: "triangle", from: 329.63, to: 329.63, duration: 0.3, gain: 0.07, delay: 0.16 },
      { kind: "tone", wave: "triangle", from: 392, to: 392, duration: 0.3, gain: 0.07, delay: 0.32 },
      { kind: "tone", wave: "sine", from: 523.25, to: 523.25, duration: 0.9, gain: 0.08, delay: 0.48 },
      { kind: "tone", wave: "sine", from: 659.25, to: 659.25, duration: 0.9, gain: 0.06, delay: 0.5 },
      { kind: "tone", wave: "sine", from: 783.99, to: 783.99, duration: 0.9, gain: 0.055, delay: 0.52 },
      { kind: "noise", duration: 1.4, gain: 0.03, delay: 0.05, attack: 0.1, filter: { type: "highpass", freq: 5600 } },
    ],
  },
  "ui.defeat": {
    id: "ui.defeat",
    bus: "ui",
    group: "ui",
    gain: 0.95,
    minIntervalMs: 1500,
    maxVoices: 1,
    priority: 10,
    layers: [
      { kind: "tone", wave: "sine", from: 440, to: 440, duration: 0.35, gain: 0.07 },
      { kind: "tone", wave: "sine", from: 349.23, to: 349.23, duration: 0.35, gain: 0.07, delay: 0.3 },
      { kind: "tone", wave: "sine", from: 293.66, to: 220, duration: 1.2, gain: 0.08, delay: 0.6 },
      { kind: "noise", duration: 1.6, gain: 0.035, delay: 0.2, attack: 0.2, filter: { type: "lowpass", freq: 400, to: 120 } },
    ],
  },

  // ------------------------------------------------------------- 法术施放
  "spell.fire.cast": {
    id: "spell.fire.cast",
    bus: "sfx",
    group: "cast",
    gain: 0.85,
    minIntervalMs: 70,
    maxVoices: 3,
    priority: 4,
    layers: [
      // 火：低频"呼"的一下 + 中频气流，尾音偏暖
      { kind: "noise", duration: 0.3, gain: 0.16, attack: 0.03, filter: { type: "lowpass", freq: 320, to: 1500, q: 0.7 } },
      { kind: "tone", wave: "sine", from: 150, to: 72, duration: 0.22, gain: 0.12 },
      { kind: "noise", duration: 0.4, gain: 0.04, delay: 0.08, filter: { type: "highpass", freq: 2200, q: 0.6 } },
    ],
  },
  "spell.ice.cast": {
    id: "spell.ice.cast",
    bus: "sfx",
    group: "cast",
    gain: 0.8,
    minIntervalMs: 70,
    maxVoices: 3,
    priority: 4,
    layers: [
      // 冰：高频结晶泛音 + 极短的玻璃感噪声
      { kind: "tone", wave: "sine", from: 1320, to: 1980, duration: 0.18, gain: 0.05 },
      { kind: "tone", wave: "sine", from: 1760, to: 2640, duration: 0.22, gain: 0.035, delay: 0.04 },
      { kind: "noise", duration: 0.22, gain: 0.05, filter: { type: "highpass", freq: 3600, q: 0.9 } },
      { kind: "tone", wave: "triangle", from: 660, to: 990, duration: 0.26, gain: 0.035 },
    ],
  },
  "spell.lightning.cast": {
    id: "spell.lightning.cast",
    bus: "sfx",
    group: "cast",
    gain: 0.8,
    minIntervalMs: 60,
    maxVoices: 3,
    priority: 4,
    layers: [
      // 雷：短促、高频、带频率抖动，"啪"完立刻收
      { kind: "tone", wave: "square", from: 1800, to: 260, duration: 0.09, gain: 0.05, warble: { rate: 44, depth: 420 } },
      { kind: "noise", duration: 0.14, gain: 0.09, filter: { type: "highpass", freq: 2600, q: 0.7 } },
      { kind: "noise", duration: 0.3, gain: 0.03, delay: 0.06, filter: { type: "bandpass", freq: 900, to: 300, q: 1.4 } },
    ],
  },
  "spell.arcane.cast": {
    id: "spell.arcane.cast",
    bus: "sfx",
    group: "cast",
    gain: 0.8,
    minIntervalMs: 80,
    maxVoices: 3,
    priority: 4,
    layers: [
      // 奥术：上行的神秘泛音，没有气流噪声，刻意和火/冰/雷区分
      { kind: "tone", wave: "sine", from: 330, to: 880, duration: 0.4, gain: 0.045, attack: 0.05 },
      { kind: "tone", wave: "triangle", from: 440, to: 1174, duration: 0.34, gain: 0.03, delay: 0.06 },
      { kind: "tone", wave: "sine", from: 1760, to: 1760, duration: 0.55, gain: 0.05, delay: 0.12 },
      { kind: "tone", wave: "sine", from: 2637, to: 3520, duration: 0.35, gain: 0.02, delay: 0.2 },
      { kind: "noise", duration: 0.45, gain: 0.03, attack: 0.12, filter: { type: "bandpass", freq: 900, to: 5200, q: 2 } },
    ],
  },
  "spell.poison.cast": {
    id: "spell.poison.cast",
    bus: "sfx",
    group: "cast",
    gain: 0.75,
    minIntervalMs: 90,
    maxVoices: 3,
    priority: 3,
    layers: [
      { kind: "noise", duration: 0.4, gain: 0.08, attack: 0.04, filter: { type: "lowpass", freq: 900, to: 240, q: 3 } },
      { kind: "tone", wave: "sine", from: 110, to: 62, duration: 0.35, gain: 0.08, warble: { rate: 9, depth: 22 } },
    ],
  },

  // ------------------------------------------------------------- 法术命中
  "spell.fire.impact": {
    id: "spell.fire.impact",
    bus: "sfx",
    group: "hit",
    gain: 0.8,
    minIntervalMs: 45,
    maxVoices: 4,
    priority: 5,
    distance: { ref: 9, rolloff: 1.6, floor: 0.25 },
    layers: [
      { kind: "sample", clip: "impact.hit-soft", gain: 0.5 },
      { kind: "noise", duration: 0.16, gain: 0.12, filter: { type: "lowpass", freq: 1400, to: 300, q: 0.8 } },
      { kind: "tone", wave: "sine", from: 190, to: 70, duration: 0.14, gain: 0.12 },
    ],
  },
  "spell.ice.impact": {
    id: "spell.ice.impact",
    bus: "sfx",
    group: "hit",
    gain: 0.8,
    minIntervalMs: 45,
    maxVoices: 4,
    priority: 5,
    distance: { ref: 9, rolloff: 1.6, floor: 0.25 },
    layers: [
      { kind: "sample", clip: "impact.glass-light", gain: 0.55 },
      { kind: "noise", duration: 0.2, gain: 0.06, filter: { type: "highpass", freq: 3000, q: 0.8 } },
      { kind: "tone", wave: "sine", from: 2600, to: 1700, duration: 0.16, gain: 0.04 },
    ],
  },
  "spell.lightning.impact": {
    id: "spell.lightning.impact",
    bus: "sfx",
    group: "hit",
    gain: 0.8,
    minIntervalMs: 45,
    maxVoices: 4,
    priority: 5,
    distance: { ref: 9, rolloff: 1.6, floor: 0.25 },
    layers: [
      { kind: "sample", clip: "impact.hit-metal", gain: 0.4 },
      { kind: "noise", duration: 0.12, gain: 0.1, filter: { type: "bandpass", freq: 4200, q: 1.6 } },
      { kind: "tone", wave: "square", from: 900, to: 120, duration: 0.1, gain: 0.045, warble: { rate: 60, depth: 260 } },
    ],
  },
  "spell.arcane.impact": {
    id: "spell.arcane.impact",
    bus: "sfx",
    group: "hit",
    gain: 0.75,
    minIntervalMs: 45,
    maxVoices: 4,
    priority: 5,
    distance: { ref: 9, rolloff: 1.6, floor: 0.25 },
    layers: [
      { kind: "tone", wave: "sine", from: 720, to: 360, duration: 0.26, gain: 0.06 },
      { kind: "tone", wave: "sine", from: 1440, to: 720, duration: 0.22, gain: 0.03, delay: 0.02 },
      { kind: "noise", duration: 0.24, gain: 0.035, filter: { type: "bandpass", freq: 2200, to: 800, q: 2.4 } },
    ],
  },
  "spell.poison.impact": {
    id: "spell.poison.impact",
    bus: "sfx",
    group: "hit",
    gain: 0.75,
    minIntervalMs: 55,
    maxVoices: 3,
    priority: 3,
    distance: { ref: 9, rolloff: 1.6, floor: 0.25 },
    layers: [
      { kind: "noise", duration: 0.2, gain: 0.07, filter: { type: "lowpass", freq: 700, to: 200, q: 4 } },
      { kind: "tone", wave: "sine", from: 150, to: 90, duration: 0.18, gain: 0.06, warble: { rate: 12, depth: 30 } },
    ],
  },

  // ------------------------------------------------------------- 法术爆炸
  "spell.fire.explode": {
    id: "spell.fire.explode",
    bus: "sfx",
    group: "combat",
    gain: 0.95,
    minIntervalMs: 85,
    maxVoices: 3,
    priority: 8,
    distance: { ref: 10, rolloff: 1.4, floor: 0.3 },
    layers: [
      { kind: "sample", clip: "impact.hit-heavy", gain: 0.45 },
      { kind: "tone", wave: "sine", from: 120, to: 34, duration: 0.55, gain: 0.22 },
      { kind: "noise", duration: 0.5, gain: 0.16, filter: { type: "lowpass", freq: 1400, to: 180, q: 0.9 } },
      { kind: "noise", duration: 0.18, gain: 0.05, delay: 0.02, filter: { type: "highpass", freq: 3200 } },
    ],
  },
  "spell.ice.explode": {
    id: "spell.ice.explode",
    bus: "sfx",
    group: "combat",
    gain: 0.9,
    minIntervalMs: 85,
    maxVoices: 3,
    priority: 8,
    distance: { ref: 10, rolloff: 1.4, floor: 0.3 },
    layers: [
      { kind: "sample", clip: "impact.glass-medium", gain: 0.6 },
      { kind: "noise", duration: 0.35, gain: 0.1, filter: { type: "highpass", freq: 2800, q: 0.8 } },
      { kind: "tone", wave: "sine", from: 2100, to: 1100, duration: 0.3, gain: 0.05 },
      { kind: "tone", wave: "triangle", from: 880, to: 440, duration: 0.4, gain: 0.045, delay: 0.03 },
      { kind: "noise", duration: 0.5, gain: 0.05, delay: 0.12, filter: { type: "bandpass", freq: 5200, to: 2400, q: 1.4 } },
    ],
  },
  "spell.lightning.explode": {
    id: "spell.lightning.explode",
    bus: "sfx",
    group: "combat",
    gain: 0.95,
    minIntervalMs: 85,
    maxVoices: 3,
    priority: 8,
    distance: { ref: 12, rolloff: 1.3, floor: 0.32 },
    layers: [
      // 雷爆：先是一声脆裂，再是低沉的滚雷——和火/冰的听感彻底分开
      { kind: "sample", clip: "impact.hit-metal", gain: 0.35 },
      { kind: "noise", duration: 0.14, gain: 0.16, filter: { type: "highpass", freq: 4200, q: 0.7 } },
      { kind: "tone", wave: "square", from: 220, to: 55, duration: 0.12, gain: 0.06, warble: { rate: 55, depth: 120 } },
      { kind: "noise", duration: 0.8, gain: 0.12, delay: 0.06, attack: 0.04, filter: { type: "lowpass", freq: 420, to: 90, q: 0.7 } },
    ],
  },
  "spell.arcane.explode": {
    id: "spell.arcane.explode",
    bus: "sfx",
    group: "combat",
    gain: 0.9,
    minIntervalMs: 90,
    maxVoices: 3,
    priority: 8,
    distance: { ref: 10, rolloff: 1.4, floor: 0.3 },
    layers: [
      // 奥术爆炸刻意"亮"：低频只做底，主体是上行泛音与高频闪烁，
      // 这样和火的低频轰鸣（质心 ~185Hz）在频谱上拉得开，不会听成同一个爆炸
      { kind: "tone", wave: "sine", from: 150, to: 48, duration: 0.5, gain: 0.1 },
      { kind: "noise", duration: 0.55, gain: 0.07, attack: 0.02, filter: { type: "bandpass", freq: 300, to: 2600, q: 3 } },
      { kind: "tone", wave: "sine", from: 1046.5, to: 523.25, duration: 0.7, gain: 0.1, attack: 0.01 },
      { kind: "tone", wave: "triangle", from: 1567.98, to: 783.99, duration: 0.6, gain: 0.075, delay: 0.1 },
      { kind: "tone", wave: "sine", from: 2637, to: 1976, duration: 0.5, gain: 0.045, delay: 0.16 },
      { kind: "noise", duration: 0.5, gain: 0.045, delay: 0.05, filter: { type: "bandpass", freq: 3200, to: 6800, q: 2.4 } },
    ],
  },
  "spell.poison.explode": {
    id: "spell.poison.explode",
    bus: "sfx",
    group: "combat",
    gain: 0.8,
    minIntervalMs: 95,
    maxVoices: 3,
    priority: 6,
    distance: { ref: 9, rolloff: 1.5, floor: 0.25 },
    layers: [
      { kind: "noise", duration: 0.6, gain: 0.12, filter: { type: "lowpass", freq: 800, to: 120, q: 4 } },
      { kind: "tone", wave: "sine", from: 130, to: 45, duration: 0.45, gain: 0.1, warble: { rate: 7, depth: 18 } },
    ],
  },
  "combat.explosion": {
    id: "combat.explosion",
    bus: "sfx",
    group: "combat",
    gain: 0.85,
    minIntervalMs: 85,
    maxVoices: 3,
    priority: 6,
    distance: { ref: 10, rolloff: 1.4, floor: 0.3 },
    layers: [
      { kind: "sample", clip: "impact.hit-heavy", gain: 0.5 },
      { kind: "tone", wave: "sine", from: 110, to: 38, duration: 0.45, gain: 0.18 },
      { kind: "noise", duration: 0.4, gain: 0.13, filter: { type: "lowpass", freq: 1200, to: 200, q: 0.8 } },
    ],
  },

  // ------------------------------------------------------------- 战斗反馈
  "combat.terrain-hit": {
    id: "combat.terrain-hit",
    bus: "sfx",
    group: "hit",
    gain: 0.65,
    minIntervalMs: 55,
    maxVoices: 3,
    priority: 3,
    distance: { ref: 8, rolloff: 1.8, floor: 0.2 },
    layers: [
      { kind: "sample", clip: "impact.wood", gain: 0.45 },
      { kind: "noise", duration: 0.1, gain: 0.07, filter: { type: "lowpass", freq: 900, to: 300 } },
    ],
  },
  "combat.terrain-break": {
    id: "combat.terrain-break",
    bus: "sfx",
    group: "combat",
    gain: 0.8,
    minIntervalMs: 90,
    maxVoices: 3,
    priority: 5,
    distance: { ref: 10, rolloff: 1.5, floor: 0.25 },
    layers: [
      { kind: "sample", clip: "impact.mining", gain: 0.5 },
      { kind: "noise", duration: 0.42, gain: 0.1, filter: { type: "lowpass", freq: 700, to: 160, q: 1.2 } },
      { kind: "tone", wave: "sine", from: 90, to: 45, duration: 0.3, gain: 0.08 },
    ],
  },
  "combat.trigger": {
    id: "combat.trigger",
    bus: "sfx",
    group: "combat",
    gain: 0.75,
    minIntervalMs: 70,
    maxVoices: 3,
    priority: 5,
    layers: [
      { kind: "tone", wave: "triangle", from: 520, to: 1560, duration: 0.28, gain: 0.05, attack: 0.02 },
      { kind: "noise", duration: 0.3, gain: 0.035, filter: { type: "bandpass", freq: 1200, to: 5000, q: 2 } },
    ],
  },
  "enemy.hit": {
    id: "enemy.hit",
    bus: "sfx",
    group: "hit",
    gain: 0.7,
    minIntervalMs: 45,
    maxVoices: 4,
    priority: 4,
    distance: { ref: 8, rolloff: 1.8, floor: 0.2 },
    pitchJitter: [0.94, 1.08],
    layers: [
      { kind: "sample", clip: "impact.hit-soft", gain: 0.5 },
      { kind: "tone", wave: "triangle", from: 260, to: 120, duration: 0.08, gain: 0.06 },
    ],
  },
  // 小怪的脆裂和短促下坠，尾部的一点瓷响与水滴状的拾取声分开。
  "enemy.death": {
    id: "enemy.death", bus: "sfx", group: "combat", gain: .85,
    minIntervalMs: 83, maxVoices: 3, priority: 7,
    distance: { ref: 9, rolloff: 1.3, floor: .38 }, pitchJitter: [.975, 1.025],
    layers: [
      { kind:"sample", clip:"impact.wood", gain:.51, rate:1.29, maxDuration:.086 },
      { kind:"noise", duration:.059, gain:.22, attack:.002, filter:{type:"bandpass",freq:3800,to:810,q:1.2} },
      { kind:"tone", wave:"sine", from:252, to:72, duration:.107, attack:.002, gain:.21 },
      { kind:"sample", clip:"impact.glass-light", gain:.27, rate:1.34, delay:.028, maxDuration:.109 },
      { kind:"tone", wave:"triangle", from:791, to:1010, duration:.077, delay:.036, gain:.038 },
    ],
  },
  // 精英倒下：先破壳，再听到较低的撞击回声。最终守卫交给独立的落地时点。
  "enemy.break": {
    id:"enemy.break", bus:"sfx", group:"combat", gain:.91, priority:9, minIntervalMs:280, maxVoices:2,
    layers: [
      {kind:"sample",clip:"impact.hit-plate",gain:.59,rate:.89,maxDuration:.19},
      {kind:"tone",wave:"sine",from:191,to:47,attack:.003,duration:.34,gain:.24},
      {kind:"noise",duration:.28,gain:.27,attack:.016,filter:{type:"lowpass",freq:2800,to:275}},
      {kind:"sample",clip:"impact.glass-medium",gain:.52,rate:1.22,maxDuration:.29,delay:.067},
      {kind:"tone",wave:"triangle",from:449,to:699,duration:.26,delay:.102,gain:.06},
    ],
  },
  "enemy.telegraph": {
    id: "enemy.telegraph",
    bus: "sfx",
    group: "voice",
    gain: 0.45,
    minIntervalMs: 180,
    maxVoices: 2,
    priority: 3,
    distance: { ref: 10, rolloff: 1.8, floor: 0.15 },
    layers: [
      { kind: "tone", wave: "sine", from: 320, to: 760, duration: 0.32, gain: 0.05, attack: 0.05 },
      { kind: "tone", wave: "sine", from: 480, to: 1140, duration: 0.3, gain: 0.025, delay: 0.05 },
    ],
  },
  "enemy.shot": {
    id: "enemy.shot",
    bus: "sfx",
    group: "combat",
    gain: 0.6,
    minIntervalMs: 60,
    maxVoices: 3,
    priority: 3,
    distance: { ref: 8, rolloff: 1.8, floor: 0.18 },
    layers: [
      { kind: "tone", wave: "square", from: 760, to: 280, duration: 0.11, gain: 0.04 },
      { kind: "noise", duration: 0.1, gain: 0.05, filter: { type: "bandpass", freq: 1800, q: 1.2 } },
    ],
  },
  "player.hurt": {
    id:"player.hurt", bus:"sfx", group:"combat", gain:1, minIntervalMs:135, maxVoices:2, priority:10,
    layers: [
      {kind:"sample",clip:"impact.punch",gain:.84,rate:.83,maxDuration:.16},
      {kind:"noise",duration:.092,gain:.34,attack:.001,filter:{type:"bandpass",freq:1750,to:420,q:1.2}},
      {kind:"tone",wave:"sine",from:182,to:49,attack:.002,duration:.247,gain:.31},
      {kind:"tone",wave:"triangle",from:395,to:156,attack:.003,duration:.14,delay:.023,gain:.117},
      {kind:"sample",clip:"folks.cloth",gain:.34,rate:.86,delay:.071,maxDuration:.132},
    ],
  },
  "player.dash": {
    id: "player.dash",
    bus: "sfx",
    group: "combat",
    gain: 0.6,
    minIntervalMs: 120,
    maxVoices: 2,
    priority: 3,
    layers: [
      { kind: "sample", clip: "folks.cloth", gain: 0.4 },
      { kind: "noise", duration: 0.2, gain: 0.08, attack: 0.02, filter: { type: "bandpass", freq: 700, to: 2600, q: 1.1 } },
    ],
  },
  "player.death": {
    id: "player.death",
    bus: "sfx",
    group: "combat",
    gain: 1,
    minIntervalMs: 1000,
    maxVoices: 1,
    priority: 10,
    layers: [
      { kind: "tone", wave: "sine", from: 220, to: 40, duration: 1.3, gain: 0.12, attack: 0.02 },
      { kind: "tone", wave: "sawtooth", from: 160, to: 45, duration: 1, gain: 0.05, filter: { type: "lowpass", freq: 500 } },
      { kind: "noise", duration: 1.2, gain: 0.05, attack: 0.05, filter: { type: "lowpass", freq: 600, to: 120 } },
    ],
  },

  // ------------------------------------------------------------------ Boss
  "boss.telegraph": {
    id: "boss.telegraph",
    bus: "sfx",
    group: "voice",
    gain: 0.9,
    minIntervalMs: 600,
    maxVoices: 1,
    priority: 9,
    layers: [
      // 低频号角 + 上行气声：预警要"压迫"但不能像 UI 提示
      { kind: "tone", wave: "sawtooth", from: 82, to: 78, duration: 1.2, gain: 0.1, attack: 0.12, filter: { type: "lowpass", freq: 500 } },
      { kind: "tone", wave: "sawtooth", from: 123, to: 117, duration: 1.2, gain: 0.06, attack: 0.12, filter: { type: "lowpass", freq: 700 } },
      { kind: "noise", duration: 1.4, gain: 0.05, attack: 0.4, filter: { type: "bandpass", freq: 200, to: 900, q: 1.5 } },
    ],
  },
  "boss.skill": {
    id: "boss.skill",
    bus: "sfx",
    group: "combat",
    gain: 1,
    minIntervalMs: 240,
    maxVoices: 2,
    priority: 9,
    layers: [
      { kind: "sample", clip: "impact.hit-heavy", gain: 0.5 },
      { kind: "tone", wave: "sine", from: 90, to: 30, duration: 0.9, gain: 0.2 },
      { kind: "noise", duration: 0.8, gain: 0.14, filter: { type: "lowpass", freq: 900, to: 120 } },
      { kind: "tone", wave: "sawtooth", from: 300, to: 90, duration: 0.6, gain: 0.05, delay: 0.08, filter: { type: "bandpass", freq: 600, q: 1.2 } },
    ],
  },
  "boss.defeat": {
    id: "boss.defeat",
    bus: "sfx",
    group: "combat",
    gain: 1,
    minIntervalMs: 2000,
    maxVoices: 1,
    priority: 10,
    layers: [
      { kind: "tone", wave: "sawtooth", from: 180, to: 35, duration: 2, gain: 0.1, filter: { type: "lowpass", freq: 600 } },
      { kind: "noise", duration: 2.2, gain: 0.08, attack: 0.1, filter: { type: "lowpass", freq: 1200, to: 100 } },
      { kind: "tone", wave: "sine", from: 1046.5, to: 523.25, duration: 1.4, gain: 0.04, delay: 0.6 },
    ],
  },

  // ---------------------------------------------------------- Roguelite 成长
  "loot.xp": {
    id: "loot.xp",
    bus: "sfx",
    group: "loot",
    gain: .68,
    minIntervalMs: 82,
    maxVoices: 3,
    priority: 2,
    layers: [
      // 接触时的一口气、短促的水滴滑音和玉石碰响。余音在 150ms 内结束。
      { kind: "noise", duration: .053, attack: .017, gain: .045,
        filter: { type: "bandpass", freq: 620, to: 2160, q: 1.15 } },
      { kind: "tone", wave: "sine", from: 364, mid: { at: .028, freq: 788 }, to: 708,
        duration: .133, delay: .009, attack: .012, gain: .128 },
      { kind: "sample", clip: "ui.pickup", rate: 1.04, gain: .32, delay: .024, maxDuration: .081 },
      { kind: "tone", wave: "sine", from: 1176, mid: { at: .013, freq: 1548 }, to: 1426,
        duration: .104, delay: .035, attack: .005, gain: .05 },
    ],
  },
  "loot.spell": {
    id: "loot.spell",
    bus: "sfx",
    group: "loot",
    gain: 0.85,
    minIntervalMs: 150,
    maxVoices: 2,
    priority: 7,
    layers: [
      { kind: "sample", clip: "ui.confirm", gain: 0.4 },
      { kind: "tone", wave: "triangle", from: 440, to: 880, duration: 0.4, gain: 0.05, attack: 0.02 },
      { kind: "noise", duration: 0.4, gain: 0.025, filter: { type: "bandpass", freq: 1800, to: 5200, q: 1.6 } },
    ],
  },
  "loot.relic": {
    id: "loot.relic",
    bus: "sfx",
    group: "loot",
    gain: 0.9,
    minIntervalMs: 300,
    maxVoices: 1,
    priority: 8,
    layers: [
      { kind: "sample", clip: "ui.unlock", gain: 0.45 },
      { kind: "tone", wave: "sine", from: 523.25, to: 523.25, duration: 0.8, gain: 0.05, attack: 0.03 },
      { kind: "tone", wave: "sine", from: 659.25, to: 659.25, duration: 0.8, gain: 0.04, delay: 0.05 },
      { kind: "tone", wave: "sine", from: 987.77, to: 987.77, duration: 0.7, gain: 0.03, delay: 0.1 },
    ],
  },
  "loot.material": {
    id: "loot.material",
    bus: "sfx",
    group: "loot",
    gain: 0.6,
    minIntervalMs: 70,
    maxVoices: 3,
    priority: 4,
    pitchJitter: [0.95, 1.1],
    layers: [
      { kind: "sample", clip: "folks.coins", gain: 0.5 },
      { kind: "tone", wave: "sine", from: 1567.98, to: 2093, duration: 0.08, gain: 0.018 },
    ],
  },
  "loot.wand-equip": {
    id: "loot.wand-equip",
    bus: "sfx",
    group: "loot",
    gain: 0.7,
    minIntervalMs: 80,
    maxVoices: 2,
    priority: 4,
    layers: [
      { kind: "sample", clip: "folks.metal-click", gain: 0.6 },
      { kind: "tone", wave: "triangle", from: 660, to: 880, duration: 0.07, gain: 0.035 },
    ],
  },
  "loot.slot-change": {
    id: "loot.slot-change",
    bus: "sfx",
    group: "loot",
    gain: 0.65,
    minIntervalMs: 60,
    maxVoices: 2,
    priority: 3,
    layers: [
      { kind: "sample", clip: "folks.metal-click", gain: 0.5, rate: 0.92 },
      { kind: "sample", clip: "folks.drop-leather", gain: 0.25, delay: 0.02 },
    ],
  },
};

/** 预加载分组：首屏只要 UI + 玩家高频反馈，其余在解锁后空闲加载 */
export const PRELOAD_CRITICAL: ClipId[] = [
  "ui.hover",
  "ui.click",
  "ui.confirm",
  "ui.back",
  "ui.error",
  "ui.pickup",
  "folks.metal-click",
];

export const PRELOAD_REST: ClipId[] = (Object.keys(CLIP_PATHS) as ClipId[]).filter(
  (clip) => !PRELOAD_CRITICAL.includes(clip),
);
