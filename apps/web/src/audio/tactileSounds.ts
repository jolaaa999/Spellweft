import type { ClipId, SampleLayer, SoundLayer, SoundSpec, TactileSoundId, VoiceGroup } from "./types";

/** 只截取已有短采样的起音。每个配方另有独立的滤波噪声，未解码时仍能辨别。 */
function tap(clip: ClipId, gain: number, rate: number, maxDuration: number, delay = 0): SampleLayer {
  return { kind: "sample", clip, gain, rate, maxDuration, delay };
}

function cue(
  id: TactileSoundId, group: VoiceGroup, priority: number, gain: number, minIntervalMs: number,
  layers: SoundLayer[],
): SoundSpec {
  return { id, bus: "sfx", group, priority, gain, minIntervalMs, maxVoices: 1, layers };
}

const battlefield = { ref: 9, rolloff: 1.5, floor: .18 };
const shoeJitter: [number, number] = [.93, 1.06];

export const TACTILE_SOUNDS: Record<TactileSoundId, SoundSpec> = {
  // 我方击穿是短促的裂声，敌方蓄力是上扬的气流，真正受创才落到沉闷的低频。
  "critical.strike": {
    ...cue("critical.strike", "hit", 7, .83, 115, [
      tap("impact.hit-plate", .41, 1.18, .095),
      { kind: "noise", duration: .076, gain: .27, attack: .002, filter: { type: "bandpass", freq: 5100, to: 1350, q: 1.2 } },
      { kind: "noise", duration: .137, delay: .019, gain: .22, filter: { type: "lowpass", freq: 930, to: 180 } },
    ]),
    distance: battlefield, pitchJitter: [.96, 1.04],
  },
  "critical.warning": {
    ...cue("critical.warning", "voice", 7, .72, 260, [
      { kind: "noise", duration: .26, attack: .074, gain: .33, filter: { type: "bandpass", freq: 860, to: 4500, q: 1.6 } },
      tap("folks.metal-click", .31, .79, .083, .047),
      { kind: "noise", duration: .103, delay: .105, gain: .19, filter: { type: "highpass", freq: 3900, to: 6600 } },
    ]),
    distance: battlefield,
  },
  "critical.hurt": cue("critical.hurt", "combat", 10, 1, 190, [
    tap("impact.punch", .79, .72, .218),
    tap("impact.hit-metal", .44, .71, .148, .026),
    { kind: "noise", duration: .31, gain: .54, filter: { type: "lowpass", freq: 1270, to: 110, q: 1.8 } },
    { kind: "noise", duration: .13, delay: .057, gain: .22, filter: { type: "bandpass", freq: 1470, to: 360 } },
  ]),
  "combat.near-miss": cue("combat.near-miss", "combat", 3, .45, 390, [
    { kind: "noise", duration: .175, attack: .026, gain: .24, filter: { type: "bandpass", freq: 1100, to: 4800 } },
    { kind: "noise", duration: .114, delay: .046, gain: .18, filter: { type: "bandpass", freq: 4300, to: 1040 } },
  ]),
  "combat.momentum": cue("combat.momentum", "combat", 7, .69, 590, [
    tap("folks.slice", .38, .94, .13),
    tap("impact.glass-light", .34, 1.46, .128, .053),
    { kind: "noise", duration: .23, attack: .041, gain: .21, filter: { type: "bandpass", freq: 640, to: 3100 } },
  ]),

  // 开匣与取物分开。受罚和取物同一步时先听见碰撞，后听见碎响。
  // 起盾是短促的金属合拢，碎盾有玻璃尾声，回复用相反的收束风声。
  "ward.active": {
    ...cue("ward.active", "combat", 6, .64, 280, [
      { kind: "noise", duration: .19, attack: .04, gain: .24, filter: { type: "bandpass", freq: 320, to: 1750, q: 1.2 } },
      tap("impact.hit-plate", .38, .8, .132, .055),
    ]),
    distance: battlefield,
  },
  "ward.broken": {
    ...cue("ward.broken", "combat", 9, .81, 180, [
      tap("impact.glass-medium", .59, 1.09, .241),
      { kind: "noise", duration: .22, gain: .36, attack: .004, filter: { type: "lowpass", freq: 3100, to: 140 } },
      tap("impact.glass-light", .28, 1.37, .155, .086),
    ]),
    distance: battlefield,
  },
  "ward.healed": {
    ...cue("ward.healed", "combat", 7, .66, 320, [
      tap("folks.cloth", .32, .78, .173),
      { kind: "noise", duration: .38, attack: .143, gain: .42, filter: { type: "bandpass", freq: 1960, to: 425, q: 1.6 } },
    ]),
    distance: battlefield,
  },
  "trail.cache": cue("trail.cache", "loot", 5, .68, 200, [
    tap("folks.metal-click", .51, .78, .13),
    tap("impact.wood", .25, .77, .096, .045),
    { kind: "noise", duration: .138, gain: .21, filter: { type: "bandpass", freq: 2490, to: 540 } },
  ]),
  "trail.reward": cue("trail.reward", "loot", 6, .71, 230, [
    tap("folks.coins", .47, 1.07, .235, .07),
    { kind: "noise", duration: .103, delay: .07, gain: .16, filter: { type: "bandpass", freq: 5600, to: 2240, q: 1.7 } },
  ]),
  "trail.trial": cue("trail.trial", "loot", 6, .77, 230, [
    tap("impact.glass-light", .39, .83, .17),
    tap("folks.metal-click", .3, 1.14, .1, .074),
    { kind: "noise", duration: .2, gain: .22, filter: { type: "highpass", freq: 1900, to: 6200 } },
  ]),
  "trail.seal": cue("trail.seal", "loot", 8, .86, 500, [
    tap("impact.hit-metal", .46, .75, .222),
    { kind: "noise", duration: .284, gain: .34, filter: { type: "lowpass", freq: 1460, to: 230 } },
    { kind: "noise", duration: .18, delay: .088, gain: .2, filter: { type: "bandpass", freq: 1620, to: 4230 } },
  ]),
  // 同一步可完成传送。直接在声层内错开吸入与落地，不依赖上一站听者或页面定时器。
  "trail.gate": cue("trail.gate", "combat", 6, .7, 340, [
    { kind: "noise", duration: .171, attack: .069, gain: .38, filter: { type: "bandpass", freq: 440, to: 4300 } },
    { kind: "noise", duration: .086, delay: .04, gain: .18, filter: { type: "highpass", freq: 3300, to: 6800 } },
  ]),
  "trail.arrive": cue("trail.arrive", "combat", 6, .76, 340, [
    { kind: "noise", duration: .265, delay: .085, gain: .31, filter: { type: "lowpass", freq: 3970, to: 420 } },
    tap("folks.drop-leather", .45, .89, .172, .123),
  ]),
  "trail.boss": cue("trail.boss", "voice", 9, .88, 700, [
    tap("impact.mining", .48, .66, .265),
    { kind: "noise", duration: .43, gain: .54, attack: .032, filter: { type: "lowpass", freq: 1040, to: 97, q: 2 } },
    { kind: "noise", duration: .26, delay: .114, gain: .18, filter: { type: "bandpass", freq: 1700, to: 330 } },
  ]),
  "trail.mistake": cue("trail.mistake", "combat", 7, .69, 225, [
    tap("impact.mining", .39, 1.22, .104),
    { kind: "noise", duration: .185, gain: .37, filter: { type: "lowpass", freq: 2100, to: 196 } },
  ]),

  // 最低优先级，任何战斗冲击都能抢占。脚步只用柔和的短噪声，避免高频金属敲击。
  "foot.step": {
    ...cue("foot.step", "hit", 0, .3, 132, [
      { kind: "noise", duration: .093, gain: .22, attack: .008, filter: { type: "lowpass", freq: 1040, to: 315 } },
      { kind: "noise", duration: .063, gain: .09, delay: .017, filter: { type: "bandpass", freq: 1970, to: 830 } },
    ]),
    pitchJitter: shoeJitter,
  },
  "foot.turn": cue("foot.turn", "hit", 0, .31, 186, [
    { kind: "noise", duration: .123, gain: .21, attack: .018, filter: { type: "bandpass", freq: 620, to: 2100 } },
    tap("folks.cloth", .17, 1.04, .112),
  ]),
  "foot.stop": cue("foot.stop", "hit", 0, .32, 207, [
    { kind: "noise", duration: .128, gain: .25, attack: .013, filter: { type: "lowpass", freq: 1650, to: 350 } },
  ]),
  "foot.land": cue("foot.land", "hit", 1, .43, 245, [
    tap("folks.drop-leather", .24, .81, .145),
    { kind: "noise", duration: .158, gain: .31, filter: { type: "lowpass", freq: 1220, to: 218 } },
  ]),
};
