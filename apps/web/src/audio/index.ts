/**
 * 音频模块公共出口。
 *
 * 外部只需要从这里拿：
 * - gameAudio：统一音频服务（生命周期、音量、音乐、场景状态）；
 * - uiAudio：给菜单/HUD 用的 UI 音效 API；
 * - CombatAudioBinding：把 CombatEvent 接到音频的服务（由 GameApp 持有）。
 *
 * 不导出内部合成细节，避免其他模块绕过音量/并发策略直接操作 WebAudio。
 */
export { gameAudio, GameAudioService } from "./GameAudioService";
export { uiAudio, UiAudio, type UiSound } from "./uiAudio";
export { CombatAudioBinding, resolveCombatSounds, type BossAudioEvent, type SoundCue } from "./combatAudio";
export { SOUNDS, CLIP_PATHS, ELEMENT_SOUNDS } from "./library";
export { renderMusicLoop } from "./music";
export { analyzeAudioBuffer, analyzeSamples, fingerprintDistance, type AudioFingerprint } from "./analysis";
export type {
  AudioBus,
  AudioDebugState,
  ClipId,
  DistanceSpec,
  GameAudioPhase,
  MusicScene,
  MusicTrackId,
  SoundId,
  SoundLayer,
  SoundSpec,
  VoiceGroup,
} from "./types";
