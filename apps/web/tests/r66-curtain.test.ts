import { describe, expect, it, vi } from "vitest";
import { GameApp } from "../src/game/GameApp";

vi.mock("../src/audio/GameAudioService", () => ({ gameAudio: {} }));
import { FreeCamera, NullEngine, Scene, Vector3 } from "@babylonjs/core";
import {
  createCombatState, drainEvents, spawnEnemy, stepCombat, triggerTrap, vec3, spawnSkillProjectile,
  type CombatEvent, type InputCommand,
} from "@spellweft/combat-core";
import { SPAWN_CONFIG } from "@spellweft/game-data";
import { FinaleSequence, lastLook } from "../src/game/finale/sequence";
import { HitLabels } from "../src/game/critical/HitLabels";
import { belowHeader } from "../src/game/critical/header";
import { FIXED_DT, makeWeapon } from "./support";

const command: InputCommand = {
  moveX:0, moveZ:0, dash:false,
  cast:{mode:"manual",aimSource:"none",aimDirection:null,targetId:null,wantsToFire:false},
};
const fresh = () => createCombatState({
  weapon:makeWeapon(["spell.spark_bolt"]), arenaHalfSize:48, spawn:null, critical:true,
  run: { progressionEnabled:true },
});
function victory() {
  const s=fresh();
  const target=spawnEnemy(s,SPAWN_CONFIG.boss!.definition,vec3(5,0,0));
  spawnSkillProjectile(s,{
    spellId:"spell.icicle", element:"ice", origin:{...target.position,y:.74}, direction:vec3(1,0,0),
    speed:15, damage:target.maxHp*5, radius:.17,lifetime:1,explosion:null,
  });
  stepCombat(s,command,FIXED_DT);
  const events=drainEvents(s);
  expect(s.run.phase).toBe("victory");
  expect(events.filter(e=>e.type==="boss-defeated")).toHaveLength(1);
  return {s,events};
}

describe("终态与渲染解耦",()=>{
  it("切换系统减少动态时同一个游戏实例立即读取新设置", () => {
    const pref = { matches:false };
    const app = Object.assign(Object.create(GameApp.prototype), { motionPreference:pref });
    expect(app.stillPassage).toBe(false);
    pref.matches = true;
    expect(app.stillPassage).toBe(true);
  });
  it("只接收本局守卫的实际击破，不以计时、任意击杀或单个胜利提示接管结果",()=>{
    const player=new FinaleSequence();
    const {s,events}=victory();
    const before=structuredClone(s.run);
    expect(player.observe(s,events.filter(e=>e.type!=="boss-defeated"),[],800,false)).toBe(false);
    const other=events.map(e=>e.type==="boss-defeated"?{...e,enemyId:e.enemyId+1}:e);
    expect(player.observe(s,other,[],800,false)).toBe(false);
    expect(player.observe(s,events.filter(e=>e.type!=="victory"),[],800,false)).toBe(false);
    expect(player.observe(s,events,["forest","abyss","mine"],800,false)).toBe(true);
    expect(player.sample(s,800,false)).toMatchObject({progress:0,kind:"victory",route:["forest","abyss","mine"]});
    expect(player.landing()).toBeUndefined();
    const impact=player.sample(s,1725,false)!;
    expect(player.landing()).toEqual(impact.origin);
    expect(player.landing()).toBeUndefined();
    expect(impact.progress).toBeCloseTo(.5);
    expect(lastLook(impact,false).focus).toEqual(impact.origin);
    expect(lastLook(impact,true).response.scale).toBeGreaterThan(lastLook(impact,false).response.scale);
    expect(player.sample(s,1200,false)!.progress).toBeCloseTo(.5);
    expect(lastLook(player.sample(s,2649,false)!,false).focus).toEqual(impact.hero);
    expect(player.sample(s,2650,false)).toBeUndefined();
    expect(player.active).toBe(false);
    expect(player.observe(s,events,[],2700,false)).toBe(false);
    expect(s.run).toEqual(before);
  });

  it("跳过、减少动态、相同终态重载、挂起或换局都不允许重播",()=>{
    const {s,events}=victory();
    const skipped=new FinaleSequence();
    expect(skipped.observe(s,events,[],0,false)).toBe(true);
    skipped.skip();
    expect(skipped.observe(s,events,[],100,false)).toBe(false);
    const quiet=new FinaleSequence();
    expect(quiet.observe(s,events,[],0,true)).toBe(false);
    expect(quiet.observe(s,events,[],1,false)).toBe(false);
    const restored=new FinaleSequence();
    restored.enter(s);
    expect(restored.observe(s,events,[],0,false)).toBe(false);
    const late=new FinaleSequence();
    late.observe(s,events,[],0,false);
    late.sample(s,1500,false);
    expect(late.landing()).toBeUndefined();
    const interrupted=new FinaleSequence();
    interrupted.observe(s,events,[],0,false);
    expect(interrupted.sample(s,400,true)).toBeUndefined();
    expect(interrupted.sample(s,950,false)).toBeUndefined();
    expect(interrupted.landing()).toBeUndefined();
    const moved=new FinaleSequence();
    moved.observe(s,events,[],0,false);
    expect(moved.sample(fresh(),100,false)).toBeUndefined();
  });
  it("机关导致的真实阵亡只显示冷色余光，过期或非法时钟直接交给战果页",()=>{
    const s=fresh(), f=new FinaleSequence();
    triggerTrap(s,1e5);
    const lost=drainEvents(s);
    expect(f.observe(s,lost,[],0,false)).toBe(true);
    const at=f.sample(s,460,false)!;
    expect(at).toMatchObject({kind:"gameover",progress:.5,origin:at.hero});
    expect(f.landing()).toBeUndefined();
    expect(lastLook(at,false).focus).toBeUndefined();
    expect(f.sample(s,920,false)).toBeUndefined();
    const other=new FinaleSequence();
    expect(other.observe(s,lost,[],0,false)).toBe(true);
    expect(other.sample(s,NaN,false)).toBeUndefined();
  });
});

describe("暴击与实际面板边界",()=>{
  it("只移动有交叠的浮字，并同时避让上方和窄屏下移的另一层",()=>{
    const areas=[{left:0,right:340,top:0,bottom:147},{left:200,right:420,top:119,bottom:194}];
    expect(belowHeader(areas,214,116,68,22)).toBe(216);
    expect(belowHeader(areas,120,116,68,22)).toBe(169);
    expect(belowHeader(areas,540,116,68,22)).toBe(116);
    expect(belowHeader(areas,214,270,68,22)).toBe(270);
  });
  it("区域扩高时使用这一帧的投影，不裁去伤害读数",()=>{
    const engine=new NullEngine({renderWidth:1366,renderHeight:768,textureSize:256,deterministicLockstep:false,lockstepMaxSteps:4});
    const scene=new Scene(engine);
    try{
      const camera=new FreeCamera("hit-readout",new Vector3(0,14,-13),scene);
      camera.setTarget(Vector3.Zero());scene.activeCamera=camera;
      const labels=new HitLabels();
      const sample:CombatEvent={type:"projectile-hit",projectileId:4,enemyId:1,source:"direct",
        spellId:"spell.icicle",element:"ice",position:vec3(0,1,10),damage:11,critical:true};
      labels.consume([sample],vec3());
      const natural=labels.frame(camera,0,1366,768);
      expect(natural).toHaveLength(1);
      const bottom=natural[0].y+4;
      const boxes=[{left:0,right:1366,top:0,bottom}];
      const reserved=labels.frame(camera,0,1366,768,boxes);
      expect(reserved).toHaveLength(1);
      expect(reserved[0].y-21.5).toBeGreaterThanOrEqual(bottom);
      expect(reserved[0].damage).toBe(11);
    }finally{scene.dispose();engine.dispose()}
  });
});
