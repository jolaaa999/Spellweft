import { describe, it, expect, vi } from "vitest";
import { createCombatState, detonatePlayerArea, drainEvents, spawnEnemy, vec3 } from "@spellweft/combat-core";
import { ARCANE_GUARDIAN, SLIME } from "@spellweft/game-data";
import { GameApp } from "../src/game/GameApp";
import { createHudState, hud } from "../src/ui/hud";
import { SpellTrial, PRACTICE_WAND } from "../src/hub/trial/trial";
import { TrialScene } from "../src/hub/trial/trialScene";
import { makeWeapon } from "./support";

vi.mock("../src/audio/GameAudioService",()=>({gameAudio:{}}));

describe("实战与试法庭的边界",()=>{
  it("同次爆炸先击败守卫再击败小怪，胜利卡与正式汇总取步末总数，只结束一次",()=>{
    const s=createCombatState({weapon:makeWeapon(["spell.icicle"]),arenaHalfSize:20,spawn:null,
      run:{seed:63,progressionEnabled:true}});
    const boss=spawnEnemy(s,{...ARCANE_GUARDIAN,maxHp:1},vec3(2,0,0));
    s.boss.spawned=true;
    s.boss.enemyId=boss.id;
    spawnEnemy(s,{...SLIME,maxHp:1},vec3(2,0,1));
    detonatePlayerArea(s,vec3(2,0,0),{radius:4,damage:90,falloff:.9},"skill.ember.nova","fire");
    const events=drainEvents(s);
    expect(events.filter(e=>e.type==="enemy-died")).toHaveLength(2);
    expect(events.filter(e=>e.type==="victory")).toHaveLength(1);
    expect(s.run.phase).toBe("victory");
    expect(s.run.stats?.kills).toBe(1);
    expect(s.run.kills).toBe(2);
    const app=Object.assign(Object.create(GameApp.prototype),{
      combat:s,boot:{},world:{bakedChunkCount:0},effects:{getActiveCount:()=>0},
      lastIntent:null,lastClear:-Infinity,streak:0,hurtFlash:0,wandVariantIndex:0,presetIndex:null,
      cameraRig:{getMode:()=>"tilted"},wandRun:{runId:"run.snapshot",pickups:[]},
      skillHudState:()=>({entries:[]}),describeWandStash:()=>[],describeWandOffer:()=>null,
      updateExploration(){},syncNearestLocation(){},syncBiomeSpawn(){},
    });
    try {
      app.syncHud(0);
      expect(hud.stats?.kills).toBe(2);
      expect(hud.stats?.kills).toBe(hud.kills);
      expect(hud.stats?.kills).toBe(app.getRunSummary().kills);
      const snapshot=hud.stats, applied=hud.traits;
      for (let frame=0; frame<5; ++frame) app.syncHud(1/60);
      expect(hud.stats).toBe(snapshot);
      expect(hud.traits).toBe(applied);
      s.run.kills++;
      app.syncHud(0);
      expect(hud.stats).not.toBe(snapshot);
      expect(hud.stats?.kills).toBe(3);
      const next=createCombatState({weapon:makeWeapon(["spell.icicle"]),arenaHalfSize:20,spawn:null,
        run:{seed:64,progressionEnabled:true}});
      app.combat=next;
      app.syncHud(0);
      expect(hud.stats).toBeNull();
      expect(hud.traits).not.toBe(applied);
    } finally {Object.assign(hud,createHudState());}
  });

  it.each(["E","Q"] as const)("冷却期间排队的下一发不能被 %s 技能吃掉",slot=>{
    const trial=new SpellTrial("rank",PRACTICE_WAND,["spell.icicle"]);
    const view=Object.assign(Object.create(TrialScene.prototype),{
      trial,keys:new Set<string>(),pointerHeld:false,auto:false,queued:false,actions:[],age:0,text:[],
      wall:{sync(){}},syncActors(){},displayLabels(){},vfx:{
        syncResonance(){},syncFields(){},syncProjectiles(){},update(){},consumeEvents(){},
      },
    });
    view.shoot();
    view.tick();
    expect(trial.state.weapon.state.castCount).toBe(1);
    expect(view.queued).toBe(false);
    // 通过与面板相同的入口提交，覆盖冷却期间的施法与技能队列。
    view.shoot();
    view.use(slot);
    expect(view.queued).toBe(true);
    view.tick();
    expect(trial.lastSkill).toBe(slot);
    expect(view.queued).toBe(true);
    for(let i=0;i<85;i++)view.tick();
    expect(view.queued).toBe(false);
    expect(trial.state.weapon.state.castCount).toBe(2);
  });

  it.each(["pending","failed"])("预热 %s 的降级仅释放一次，不留下下一帧继续抛错的实例",caseName=>{
    const dispose=vi.fn();
    const renderer={ready(){if(caseName==="failed")throw Error("编译失败"); return false;},dispose};
    const app=Object.assign(Object.create(GameApp.prototype),{vfx:renderer,vfxError:null});
    expect(app.prepareMagic(false)).toBe(caseName==="failed");
    expect(dispose).toHaveBeenCalledTimes(caseName==="failed"?1:0);
    expect(app.prepareMagic(true)).toBe(true);
    expect(app.vfx).toBeNull();
    expect(app.vfxError).toBeTruthy();
    expect(app.prepareMagic(true)).toBe(true);
    expect(dispose).toHaveBeenCalledTimes(1);
  });
});
