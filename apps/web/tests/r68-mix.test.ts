import { afterEach, expect, it, vi } from "vitest";

afterEach(() => {
  vi.resetModules();
  vi.unstubAllGlobals();
});

it.each([[1,0],[0,1]])("总音量 %s、音效 %s 时受伤不占声部，也不减弱配乐",async (master,sfx) => {
  const win = Object.assign(new EventTarget(), {localStorage:{getItem:()=>null,setItem:vi.fn()}});
  vi.stubGlobal("window",win);
  vi.stubGlobal("document",Object.assign(new EventTarget(),{hidden:false}));
  const {gameAudio} = await import("../src/audio/GameAudioService");
  gameAudio.setMasterVolume(master);
  gameAudio.setSfxVolume(sfx);
  const duckForHit = vi.fn();
  Object.assign(gameAudio, {ctx:{state:"running",currentTime:1,close:async()=>{}}, buses:{},
    unlocked:true,musicDirector:{duckForHit,dispose:vi.fn()}});
  try {
    expect(gameAudio.playSfx("player.hurt")).toBe(false);
    expect(gameAudio.playSfx("critical.hurt")).toBe(false);
    expect(gameAudio.playSfx("enemy.death")).toBe(false);
    expect(gameAudio.getDropReasons()).toEqual({muted:3});
    expect(duckForHit).not.toHaveBeenCalled();
  } finally {
    gameAudio.dispose();
  }
});

it("分轨在战斗模块懒加载前保存，关闭音乐和主静音互不覆盖，旧档沿用默认值", async () => {
  const win = Object.assign(new EventTarget(), {localStorage:{getItem:()=>null,setItem:vi.fn()}});
  vi.stubGlobal("window", win);
  vi.stubGlobal("document", Object.assign(new EventTarget(),{hidden:false}));
  const {battleMix, publishBattleMix, DEFAULT_MIX} = await import("../src/audio/pageAudio");
  expect(battleMix({sfxVolume:Infinity,musicVolume:NaN})).toEqual(DEFAULT_MIX);
  expect(battleMix({sfxVolume:-1,musicVolume:2})).toEqual({sfxVolume:0,musicVolume:1});
  publishBattleMix({sfxVolume:.74,musicVolume:0});
  const {gameAudio} = await import("../src/audio/GameAudioService");
  const initial = gameAudio.getMasterVolume();
  gameAudio.setMasterVolume(0);
  expect(gameAudio.getVolumes()).toMatchObject({master:0,sfx:.74,music:0});
  gameAudio.setMasterVolume(initial);
  expect(gameAudio.getVolumes()).toMatchObject({master:initial,sfx:.74,music:0});
  publishBattleMix({});
  expect(gameAudio.getVolumes()).toMatchObject({sfx:.9,music:.55});
  gameAudio.dispose();
});
