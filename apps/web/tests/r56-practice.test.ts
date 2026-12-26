import { FreeCamera, NullEngine, Scene, Vector3 } from "@babylonjs/core";
import { VfxManager } from "../src/vfx/VfxManager";
import { Shape } from "../src/vfx/weave/InkBatch";
import { inkFor } from "../src/vfx/weave/SpellFlight";
import { describe, expect, it } from "vitest";
import { previewWandCycle } from "@spellweft/spell-core";
import { PRACTICE_WAND, SpellTrial, trialSetup } from "../src/hub/trial/trial";
import { practicePlan } from "../src/game/draft/practice";
import { PLAY_SPELLS } from "../src/game/draft/pacedSpells";
import { WakeMeter } from "../src/vfx/kinetics/WakeMeter";
import type { VfxProjectileState } from "../src/vfx/types";

describe("进化试演与冒险隔离", () => {
  it("练习杖的冰锥可以同时碎裂和铺霜，回到原型不污染共享目录", () => {
    const { mode, wand, slots } = trialSetup({ slots:["spell.icicle"] });
    const ids = ["gift.evolution.split.icicle","gift.evolution.frost.icicle",
      "gift.evolution.pierce.icicle","gift.hero.ward","gift.potion.flare","gift.wand.prism","gift.wand.prism"];
    const plan = practicePlan(wand,slots,ids);
    expect(plan.selected).toEqual([ids[0],ids[1],ids[5]]);
    expect(plan.groups.get("spell.icicle")?.filter(x => x.enabled)).toHaveLength(2);
    const trial = new SpellTrial(mode,wand,slots,ids);
    trial.step({x:1,y:0,z:0},true);
    expect(trial.state.projectiles.filter(p=>p.spellId==="gift.wand.prism")).toHaveLength(2);
    expect(trial.state.projectiles.find(p=>p.spellId==="spell.icicle")?.weave).toMatchObject({field:"frost",split:6});
    let burst=false;
    for (let i=0; i<58; i++) {
      trial.step({x:1,y:0,z:0},false);
      if (trial.state.projectiles.filter(p=>p.spellId==="spell.icicle").length>=5) burst=true;
    }
    expect(burst).toBe(true);
    expect(trial.state.fields.some(f=>f.kind==="frost")).toBe(true);
    expect(trial.state.run.takenUpgrades).toEqual([]);
    expect(trial.state.run.progressionEnabled).toBe(false);
    const plain = new SpellTrial(mode,wand,slots);
    expect(plain.state.weapon.catalog).toBe(PLAY_SPELLS);
    expect(previewWandCycle(plain.state.weapon).casts[0]?.projectiles[0]?.weave?.split).toBeUndefined();
    expect(plain.state.projectiles).toHaveLength(0);
  });

  it("练习时复用修正器覆盖、杖箍适用和耗尽检查，无暗中替换牌序", () => {
    const freeze = "gift.evolution.frost.icicle";
    const slots = ["spell.kiln_dye","spell.icicle"];
    const plan = practicePlan(PRACTICE_WAND,slots,[freeze,"gift.evolution.split.icicle"]);
    expect(plan.selected).toEqual(["gift.evolution.split.icicle"]);
    expect(slots).toEqual(["spell.kiln_dye","spell.icicle"]);
    expect(practicePlan(PRACTICE_WAND,["spell.glass_chisel"],["gift.wand.rebound"]).selected).toEqual([]);
    expect(practicePlan(PRACTICE_WAND,[],["gift.wand.echo"]).groups.size).toBe(0);
  });

  it("恢复后的第一段跳变不留下贯穿断点的飞屑，恢复正常位移后继续采样", () => {
    const meter=new WakeMeter();
    const shot: VfxProjectileState = {id:21, age:1, position:{x:1,y:1,z:0}, alive:true, owner:"player",
      element:"fire", spellId:"spell.fireball", radius:.32, homing:false,velocity:{x:30,y:0,z:0}};
    meter.prime(shot);
    shot.age+=1/60; shot.position.x=4;
    expect(meter.measure(shot,1,1,0,1)).toBe(0);
    expect(meter.opacity(shot.id,1,1,0)).toBe(0);
    shot.age+=1/60; shot.position.x=4.5;
    expect(meter.measure(shot,4,1,0,1)).toBeGreaterThan(0);
  });
});

describe("同批次击杀的施法颜色", () => {
  it.each([false,true])("最后一击决定消散颜色，死亡先于命中 = %s", (deathFirst) => {
    const engine=new NullEngine(), scene=new Scene(engine);
    new FreeCamera("eye",new Vector3(0,12,-10),scene).setTarget(Vector3.Zero());
    const manager=new VfxManager(scene);
    try {
      const position={x:1.5,y:0,z:1};
      const last={type:"projectile-hit",source:"direct",projectileId:2,enemyId:4,element:"ice",
        damage:80,spellId:"spell.icicle",position} as const;
      const death={type:"enemy-died",enemyId:4,definitionId:"enemy.slime",xp:6,position} as const;
      manager.consumeEvent({...last,projectileId:1,element:"fire",spellId:"spell.fireball"});
      for (let i=0; i<5; i++) manager.update(.1);
      manager.consumeEvents(deathFirst ? [death,last,death] : [last,death,death]);
      manager.update(1/60);
      const mesh=scene.getMeshByName("vfx.weave")!;
      const uv=mesh.getVerticesData("uv")!, colors=mesh.getVerticesData("color")!;
      const blooms:number[]=[];
      for (let i=0; i<mesh.subMeshes[0]!.indexCount/6; i++) {
        if (Math.floor(uv[i*12+2]) !== Shape.Bloom) continue;
        const rgb=Array.from(colors.slice(i*16,i*16+3));
        blooms.push(rgb.reduce((hex,x)=>hex*256+Math.round(x*255),0));
      }
      expect(blooms).toEqual([inkFor("ice").light]);
      expect(manager.getStats().events?.["enemy-died"]).toBe(1);
    } finally { manager.dispose(); engine.dispose(); }
  });
});
