import {describe,it,expect} from "vitest";
import {spawnSkillProjectile,vec3} from "@spellweft/combat-core";
import {PRACTICE_WAND,SpellTrial,trialSetup} from "../src/hub/trial/trial";
import {bundles} from "../src/hub/trial/ensembles";
import {eliteBiomes,eliteDefinition} from "../src/game/expedition/elites";
import {expedition,beginExpedition} from "../src/game/expedition/progress";
import {markerClearance} from "../src/game/forestLantern";
import {reserveSites} from "../src/game/expedition/reservations";
import {trialPlan} from "../src/game/expedition/mechanisms";
import {createRig} from "./support";
import {createSSRApp} from "vue";
import {renderToString} from "vue/server-renderer";
import ExpeditionCompass from "../src/ui/battleHud/ExpeditionCompass.vue";
import {hud} from "../src/ui/hud";
import {readJourney} from "../src/game/expedition/readout";

describe("精英练习独立于正式冒险",()=>{
  it.each(eliteBiomes)("六域对手 %s 可挑战三阶，半血变招，试演结束后不留弹、不发印、不刷新",biome=>{
    const preset=bundles.find(k=>k.name==="鎏金星爆")!;
    const config=trialSetup({wand:PRACTICE_WAND,slots:preset.slots});
    for(const rank of [1,2,3] as const){
      const trial=new SpellTrial("tide",config.wand,config.slots,preset.perks,preset.characterId,13,true,{biome,rank});
      const s=trial.state;
      expect(s.enemies).toHaveLength(1);
      const foe=s.enemies[0];
      const stamp=eliteDefinition(biome,rank);
      expect(foe.definitionId).toBe(stamp.id);
      expect(foe.isBoss).toBe(false);
      expect(trial.read().opponent).toMatchObject({phase:1,cleared:false,hp:stamp.maxHp});
      const fire=(damage:number)=>{
        spawnSkillProjectile(s,{spellId:"spell.icicle",origin:{...foe.position,y:.72},
          direction:vec3(1,0,0),speed:13,damage,element:"ice",radius:.16,lifetime:1,explosion:null});
        return trial.step(vec3(1,0,0),false);
      };
      // 实际蜜酒令首发伤害翻倍，先压入变招阶段。
      expect(fire(stamp.maxHp*.27).some(e=>e.type==="projectile-hit"&&e.critical)).toBe(true);
      trial.step(vec3(1,0,0),false);
      expect(trial.read().opponent?.phase).toBe(2);
      expect(fire(stamp.maxHp).filter(e=>e.type==="enemy-died")).toHaveLength(1);
      expect(trial.read().opponent?.cleared).toBe(true);
      expect(trial.read().kills).toBe(1);
      expect(trial.read().projectiles).toBe(0);
      expect(trial.read().fields).toBe(0);
      expect(s.run.bossDefeated).toBe(false);
      expect(s.run.phase).toBe("playing");
      expect(s.pickups).toHaveLength(0);
      expect(expedition(s)).toBeUndefined();
      const after=trial.read();
      for(let i=0;i<90;i++)trial.step(vec3(1,0,0),true,1,0,"E");
      expect(trial.read()).toEqual(after);
      expect(s.enemies).toHaveLength(0);
    }
  });
  it("练习阵亡同样收拢弹道，不能算作本局战胜对手",()=>{
    const config=trialSetup({wand:PRACTICE_WAND,slots:["spell.icicle"]});
    const t=new SpellTrial("tide",config.wand,config.slots,[],"character.emberwright",13,true,{biome:"fungal",rank:1});
    for(let i=0;i<60*100 && t.state.player.alive;i++)t.step(vec3(-1,0,0),true);
    const read=t.read();
    expect(read.defeated).toBe(true);
    expect(read.opponent?.cleared).toBe(false);
    expect(read.projectiles).toBe(0);
    expect(read.fields).toBe(0);
    expect(t.state.surfaces.size).toBe(0);
    expect(t.state.enemies[0].alive).toBe(true);
  });
  it("战场罗盘在机关倒数和选箱时不会展开地图按钮，完整地图依旧可切换追踪",async()=>{
    const {target}=createRig({radius:2,runSeed:20261027}),{world,combat:s}=target;
    const old=hud.journey;
    const j=beginExpedition(s,world);
    try{
      for(const changing of [{hazard:.8},{choosing:true},{prompt:"第二步",hint:"第二步"}]){
        hud.journey={...readJourney(s,world)!,...changing};
        expect(await renderToString(createSSRApp(ExpeditionCompass))).not.toContain("data-stop=");
        const full=await renderToString(createSSRApp(ExpeditionCompass,{full:true}));
        expect(full.match(/data-stop=/g)).toHaveLength(j.camp.sites.length);
        expect(full).toContain("trail-charge");
      }
    }finally{hud.journey=old;}
  });
  it("踏盘与两格门侧从现有地表装饰入口留空，不伪造世界地点",()=>{
    const {target}=createRig({radius:2,runSeed:20261027});
    const {world,combat:s}=target;
    const j=beginExpedition(s,world),before=world.locations.all().length;
    reserveSites(world,j.camp);
    const span=world.grid.layout.chunkSize;
    for(const site of j.camp.sites){
      for(const p of [site,...(site.kind==="trial"?trialPlan(site):[])]){
        const k=world.chunkOf(p.x,p.z);
        const edge=markerClearance(world,j.camp.biome,span*k.chunkX,span*k.chunkZ,span);
        expect(edge?.(p.x,p.z)).toBe(true);
        if(site.kind==="gate"){
          expect(edge?.(p.x-1,p.z+1)).toBe(true);
          expect(edge?.(p.x+1,p.z+1)).toBe(true);
        }
      }
    }
    expect(world.locations.all()).toHaveLength(before);
    reserveSites(world);
  });
});
