import { describe, it, expect, vi } from "vitest";
import { FreeCamera, NullEngine, Scene, Vector3 } from "@babylonjs/core";
import { createCombatState, vec3, type CombatEvent } from "@spellweft/combat-core";
import { ImpactFeedback } from "../src/game/feedback/impact";
import { BattleResponse } from "../src/game/battleResponse";
import { ContactResponse, compression, contactWeight } from "../src/game/visual/folio/response";
import type { Motion } from "../src/game/visual/folio/sculpt";
import { makeWeapon } from "./support";

const fresh = () => createCombatState({
  weapon:makeWeapon(["spell.icicle"]), arenaHalfSize:30, spawn:null, playerPosition:vec3(),
});
const death = (enemyId:number,x:number,elite=false):CombatEvent => ({
  type:"enemy-died", enemyId, xp:3, position:vec3(x,0,0),
  definitionId:elite ? "enemy.crystal_brute" : "enemy.slime",
});
const hurt: CombatEvent={type:"player-hit",sourceKind:"area",sourceId:0,damage:11};
function view(run:(s:ReturnType<typeof fresh>,f:ImpactFeedback,c:FreeCamera)=>void) {
  const engine=new NullEngine({renderWidth:1366,renderHeight:768,textureSize:256,deterministicLockstep:false,lockstepMaxSteps:4});
  const scene=new Scene(engine);
  try {
    const c=new FreeCamera("eye",new Vector3(0,14,-13),scene);
    c.setTarget(Vector3.Zero());
    run(fresh(),new ImpactFeedback(),c);
  } finally { scene.dispose(); engine.dispose(); }
}

describe("局部击破节拍",()=>{
  it("新落点出现后，上一枚仍按独立年龄收束，重复抽样不改动时间",()=>view((s,f,c)=>{
    f.consume([death(1,4)],s);
    const first=f.frame(c,.08,1366,768)!;
    s.time+=.08;
    f.consume([death(2,-4)],s);
    const next=f.frame(c,0,1366,768)!;
    expect(next.burst).toMatchObject({id:2,count:2,rank:2});
    expect(next.echoes?.[0]).toMatchObject({id:1,life:first.burst!.life,x:first.burst!.x});
    expect(f.frame(c,0,1366,768)).toEqual(next);
    const last=f.frame(c,.27,1366,768)!;
    expect(last.echoes).toBeUndefined();
    expect(last.burst!.life).toBeGreaterThan(0);
    f.reset();
    expect(f.frame(c,0,1366,768)).toBeUndefined();
  }));
  it("同处击杀加深但不重启，连续群杀有界，精英和受击优先",()=>view((s,f,c)=>{
    f.consume([death(1,4,true)],s);
    const life=f.frame(c,.04,1366,768)!.burst!.life;
    f.consume([death(2,4.1),death(3,4.15)],s);
    const close=f.frame(c,0,1366,768)!;
    expect(close.burst).toMatchObject({id:1,elite:true,count:3,life,rank:3});
    expect(close.echoes).toBeUndefined();
    const batch=Array.from({length:60},(_,i)=>death(i+4,[-4,-6,7,-8][i%4]));
    f.consume(batch,s);
    const pack=f.frame(c,.01,1366,768)!;
    expect(pack.burst).toMatchObject({id:1,count:63});
    expect(pack.echoes!.length).toBe(3);
    f.consume([...batch,hurt],s);
    const danger=f.frame(c,0,1366,768)!;
    expect(danger.hit!.damage).toBe(11);
    expect(danger.echoes).toBeUndefined();
    expect(danger.burst!.count).toBe(63);
  }));
  it("减少动态不显示多点拖影",()=>{
    vi.stubGlobal("window",{matchMedia:()=>({matches:true})});
    try {
      const f = new ImpactFeedback();
      vi.unstubAllGlobals();
      view((s,_f,c)=>{
        f.consume([death(1,-4),death(2,4)],s);
        expect(f.frame(c,.01,1366,768)?.echoes).toBeUndefined();
      });
    } finally { vi.unstubAllGlobals(); }
  });
});

describe("命中扭力与回正",()=>{
  it("普通群杀不额外推镜，重击冷却不吞受伤，手操不叠镜头反冲",()=>{
    const s=fresh(),response=new BattleResponse();
    response.consume([death(3,5),death(4,3),death(5,4)],s);
    expect(response.frame(s,.016,false,false)).toEqual({x:0,z:0,scale:1});
    response.kick(.98,1,0);
    response.consume([death(6,4,true),hurt],s);
    response.kick(1,1,0);
    const struck={...response.frame(s,.016,false,false)};
    expect(struck.x).toBe(0);
    expect(struck.z).toBeGreaterThan(0);
    expect(response.frame(s,0,false,false)).toEqual(struck);
    expect(response.frame(s,.016,false,true)).toEqual({x:0,z:0,scale:1});
    for(let i=0;i<20;i++)response.frame(s,.02,false,false);
    expect(response.frame(s,.016,false,false)).toEqual({x:0,z:0,scale:1});
  });
  it("密集直击维持一次压身，并在四分之一秒内回正",()=>{
    const response=new ContactResponse(),m={hurt:0,fall:0} as Motion;
    const force=contactWeight(hurt);
    response.strike(force);
    response.advance(m,.02);
    expect(compression(m)).toBeLessThan(1);
    response.advance(m,.07);
    response.strike(force);
    response.advance(m,.05);
    expect(m.rebound).toBeGreaterThan(0);
    expect(compression(m)).toBeGreaterThan(1);
    response.advance(m,.1);
    expect(compression(m)).toBe(1);
  });
});
