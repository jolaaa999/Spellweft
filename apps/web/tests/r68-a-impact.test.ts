import { describe, expect, it } from "vitest";
import { FreeCamera, NullEngine, Scene, Vector3 } from "@babylonjs/core";
import { vec3, createCombatState, spawnEnemy, drainEvents, triggerTrap, type CombatEvent } from "@spellweft/combat-core";
import { SLIME } from "@spellweft/game-data";
import { createSSRApp } from "vue";
import { renderToString } from "vue/server-renderer";
import { ImpactFeedback } from "../src/game/feedback/impact";
import ImpactCue from "../src/ui/battleHud/ImpactCue.vue";
import { makeWeapon } from "./support";

async function session(play: (f: ImpactFeedback, s: ReturnType<typeof createCombatState>, camera: FreeCamera) => void | Promise<void>) {
  const engine = new NullEngine({ renderWidth:1366, renderHeight:768, textureSize:256, deterministicLockstep:false, lockstepMaxSteps:4 });
  const scene = new Scene(engine);
  try {
    const camera = new FreeCamera("eye",new Vector3(0,14,-13),scene);
    camera.setTarget(Vector3.Zero());
    const s=createCombatState({weapon:makeWeapon(["spell.spark"]),arenaHalfSize:30,spawn:null,playerPosition:vec3()});
    await play(new ImpactFeedback(),s,camera);
  } finally { scene.dispose(); engine.dispose(); }
}

describe("受击与击破反馈",()=>{
  it("机关减血与生命值一致，不伪造来向，无敌帧和零伤害不重播",()=>session((f,s,cam)=>{
    const lost=triggerTrap(s,9);
    f.consume(drainEvents(s),s);
    expect(lost).toBeGreaterThan(0);
    const frame=f.frame(cam,.12,1366,768)!;
    expect(frame.hit?.damage).toBeCloseTo(lost);
    expect(frame.hit?.angle).toBeUndefined();
    expect(triggerTrap(s,9)).toBe(0);
    f.consume([...drainEvents(s),{type:"player-hit",sourceId:1,sourceKind:"melee",damage:0}],s);
    expect(f.frame(cam,0,1366,768)).toEqual(frame);
    expect(f.frame(cam,.6,1366,768)).toBeUndefined();
  }));
  it("刚被移除的近战敌人仍能指示来向，已显示敌方暴击数值时不重复负数",()=>session(async(f,s,cam)=>{
    const src=spawnEnemy(s,SLIME,vec3(4,0,0));
    f.consume([],s);
    s.enemies.length=0;
    const hit:CombatEvent={type:"player-hit",sourceId:src.id,sourceKind:"melee",damage:18,critical:true};
    f.consume([hit],s);
    const cue=f.frame(cam,.1,1366,768)!;
    expect(cue.hit?.angle).toBeCloseTo(0,1);
    expect(cue.hit?.heavy).toBe(true);
    f.consume([hit],s);
    expect(f.frame(cam,0,1366,768)).toEqual(cue);
    const visible=await renderToString(createSSRApp(ImpactCue,{cue,criticalShown:false}));
    const duplicate=await renderToString(createSSRApp(ImpactCue,{cue,criticalShown:true}));
    expect(visible).toContain("−18");
    expect(duplicate).not.toContain("−18");
    expect(duplicate).toContain("data-received");
    f.reset();
    expect(f.frame(cam,0,1366,768)).toBeUndefined();
  }));
  it("同批清群只保留一个击破印，精英落点优先，旧事件不重复，暂停不衰减",()=>session((f,s,cam)=>{
    const death=(id:number):CombatEvent=>({type:"enemy-died",enemyId:id,xp:3,
      definitionId:id===1?"enemy.crystal_brute":"enemy.slime",position:vec3(id===1?4:-4,0,0)});
    const batch=[death(1),death(2),death(3)];
    f.consume(batch,s);
    const stamp=f.frame(cam,.04,1366,768)!;
    expect(stamp.burst).toMatchObject({count:3,elite:true,visible:true});
    expect(stamp.burst?.x).toBeGreaterThan(683);
    f.consume(batch,s);
    expect(f.frame(cam,0,1366,768)).toEqual(stamp);
    s.time+=.41;
    f.consume([death(4)],s);
    expect(f.frame(cam,0,1366,768)?.burst).toMatchObject({count:1,elite:false});
    expect(f.frame(cam,.4,1366,768)).toBeUndefined();
  }));
});
