import type { MusicScene } from "./types";

type Track = Exclude<MusicScene, "none">;

/** 两首原创器乐的正式循环，交接已烘入音频。只从随游戏分发的同源资源读取。 */
export const SCORE: Readonly<Record<Track, { file: string; seconds: number }>> = {
  hall: { file: "Lantern-Hall.mp3", seconds: 64 },
  battle: { file: "Woven-Path.mp3", seconds: 93 },
};

/** 复用既有声音总线。独立声音预览可传采样率，不会创建实时播放设备。 */
export async function renderMusicLoop(scene: Track, sampleRate = 44100,
    decoder?: Pick<BaseAudioContext, "decodeAudioData">): Promise<AudioBuffer> {
  const track = SCORE[scene];
  const response = await fetch(import.meta.env.BASE_URL + "assets/audio/score/" + track.file);
  if (!response.ok) throw Error("场景配乐读取失败 " + response.status);
  const context = decoder ?? new OfflineAudioContext(2, 1, sampleRate);
  const loop = await context.decodeAudioData(await response.arrayBuffer());
  if (!Number.isFinite(loop.duration) || Math.abs(loop.duration - track.seconds) > .15)
    throw Error("配乐长度异常 " + scene);
  return loop;
}
