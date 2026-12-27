import { afterEach, expect, it, vi } from "vitest";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.resetModules();
});

it.each([
  { interacted: true, hidden: false, expected: 1 },
  { interacted: false, hidden: false, expected: 0 },
  { interacted: true, hidden: true, expected: 0 },
])("懒加载继续冒险，激活=$interacted，隐藏=$hidden，进入战斗前不请求音频解锁",async ({interacted,hidden,expected})=>{
  const win=Object.assign(new EventTarget(),{localStorage:{getItem:()=>null}});
  vi.stubGlobal("navigator",{userActivation:{hasBeenActive:interacted}});
  vi.stubGlobal("window",win);
  vi.stubGlobal("document",Object.assign(new EventTarget(),{hidden}));
  const {gameAudio} = await import("../src/audio/GameAudioService");
  const unlock=vi.spyOn(gameAudio,"unlock").mockResolvedValue(false);
  vi.spyOn(gameAudio,"playMusic").mockResolvedValue(undefined);
  expect(unlock).not.toHaveBeenCalled();
  gameAudio.enterRun();
  expect(unlock).toHaveBeenCalledTimes(expected);
  // 尝试失败后仍然保留下一次真实手势，不能在后台重播已收取的经验。
  if (!hidden) {
    win.dispatchEvent(new Event("keydown"));
    expect(unlock).toHaveBeenCalledTimes(expected+1);
  }
  gameAudio.dispose();
});

it.each(["playing","menu","inactive","disposed"] as const)("加载中隐藏再回前台，状态 %s", async mode => {
  const win = Object.assign(new EventTarget(), { localStorage: { getItem:()=>null } });
  const doc = Object.assign(new EventTarget(), {hidden:true});
  vi.stubGlobal("navigator", {userActivation:{hasBeenActive:mode!=="inactive"}});
  vi.stubGlobal("window",win);
  vi.stubGlobal("document",doc);
  const {gameAudio} = await import("../src/audio/GameAudioService");
  const unlock=vi.spyOn(gameAudio,"unlock").mockResolvedValue(false);
  vi.spyOn(gameAudio,"playMusic").mockResolvedValue(undefined);
  gameAudio.enterRun();
  expect(unlock).not.toHaveBeenCalled();
  if (mode==="menu") gameAudio.returnToMenu();
  if (mode==="disposed") gameAudio.dispose();
  doc.hidden=false;
  doc.dispatchEvent(new Event("visibilitychange"));
  await Promise.resolve();
  expect(unlock).toHaveBeenCalledTimes(mode==="playing"?1:0);
  gameAudio.dispose();
});
