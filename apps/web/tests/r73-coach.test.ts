import { afterEach, describe, expect, it, vi } from "vitest";
import { GameApp } from "../src/game/GameApp";
import { createHudState, hud } from "../src/ui/hud";
import { TipTracker } from "../src/ui/tips";

// 只隔离浏览器音频单例，保留真实教学、可见性判断和战斗 HUD。
vi.mock("../src/audio/GameAudioService",()=>({gameAudio:{}}));

const state=()=>{
  Object.assign(hud,createHudState(),{phase:"playing",entering:true,menu:"none",tip:null});
  const getItem=vi.fn(()=>null);
  const setItem=vi.fn();
  vi.stubGlobal("window",{localStorage:{getItem,setItem}});
  vi.stubGlobal("document",{hidden:false});
  const app=Object.assign(Object.create(GameApp.prototype),{
    introPending:true,tipTimer:0,tips:new TipTracker(),combat:{run:{phase:"playing"}},
    saveGate:{paused:false}
  });
  return {app,setItem};
};

afterEach(()=>{vi.unstubAllGlobals();Object.assign(hud,createHudState())});
describe("首局教学跟随实际可见帧",()=>{
  it("慢加载、地图遮挡和切出窗口不消耗首条提示，显示后只记一次",()=>{
    const {app,setItem}=state();
    app.advanceCoach(18);
    expect(hud.tip).toBeNull();
    expect(setItem).not.toHaveBeenCalled();
    hud.entering=false;
    hud.map.open=true;
    app.advanceCoach(8);
    expect(setItem).not.toHaveBeenCalled();
    hud.map.open=false;
    app.advanceCoach(0);
    expect(hud.tip?.title).toBe("起步与瞄准");
    expect(setItem).toHaveBeenCalledOnce();
    hud.map.open=true;
    app.advanceCoach(8);
    hud.map.open=false;
    vi.stubGlobal("document",{hidden:true});
    app.advanceCoach(8);
    vi.stubGlobal("document",{hidden:false});
    app.advanceCoach(4);
    expect(hud.tip?.text).toContain("WASD");
    app.advanceCoach(2);
    expect(hud.tip).toBeNull();
    app.showTip("auto-attack");
    expect(hud.tip).toBeNull();
    expect(setItem).toHaveBeenCalledOnce();
  });
  it("静音或读档不补首局提示",()=>{
    const {app}=state();
    hud.entering=false;
    app.introPending=false;
    app.advanceCoach(0);
    expect(hud.tip).toBeNull();
    app.introPending=true;
    app.tips.mute();
    app.advanceCoach(0);
    expect(hud.tip).toBeNull();
  });
});
