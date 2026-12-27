import { describe, expect, it } from "vitest";
import { createSSRApp } from "vue";
import { renderToString } from "vue/server-renderer";
import {
  applyUpgrade, drainEvents, pauseRun, resumeRun, spawnSkillProjectile, updateSpawner, vec3,
  type CombatState, type InputCommand,
} from "@spellweft/combat-core";
import { adopt, createRig, FIXED_DT } from "./support";
import { ADVENTURE_REWARDS } from "../src/game/draft/gifts";
import { adventureSpawn } from "../src/game/draft/waves";
import { stepAdventure } from "../src/game/draft/adventure";
import { startSigil } from "../src/game/expedition/startSigil";
import { isExpeditionElite } from "../src/game/expedition/elites";
import { beforeJourneyStep, recordHunt, useSite, type JourneyPort } from "../src/game/expedition/runtime";
import { beginExpedition, captureExpedition, expedition, restoreExpedition, voyageFacts } from "../src/game/expedition/progress";
import { readJourney } from "../src/game/expedition/readout";
import { plausibleTime } from "../src/game/expedition/vigilTime";
import { currentVigil, guarding, vigilSite } from "../src/game/expedition/vigilJourney";
import { warningAt, WINDUP, ticksPerBeat } from "../src/game/expedition/vigil/state";
import { resumeVigil } from "../src/game/expedition/vigil";
import VigilMeter from "../src/ui/battleHud/VigilMeter.vue";

const idle: InputCommand = { moveX:0,moveZ:0,dash:false,cast:{
  mode:"manual",aimSource:"none",wantsToFire:false,targetId:null,aimDirection:null,
} };
const choice = {tier:6,dual:true,vigil:true,oath:"haste",sigil:"gift.wand.gilt"} as const;

function setup() {
  const rig=createRig({radius:2,runSeed:20261027,seedInput:"spellweft-20261027"});
  const s=rig.target.combat;
  s.spawn=adventureSpawn();
  s.upgradePool=ADVENTURE_REWARDS;
  s.critical={incoming:0,outgoing:0,peak:0};
  startSigil(s,"character.emberwright",choice);
  beginExpedition(s,rig.target.world,choice);
  const sightings: Record<string,number>={};
  rig.target.readKit=()=>({sightings,potions:0,mods:{}});
  const waves:number[]=[];
  const loot:unknown[]=[];
  const port:JourneyPort={
    get world(){return rig.target.world;},
    message(){},loot:items=>loot.push(items),
    ambush(n){waves.push(n);return n;},
    keepEnemies:()=>new Set<number>(),
    arrive(camp) {
      const {x,z}=camp.landing;
      rig.target.world.ensureAround(x,z,2);
      rig.target.combat.player.position=vec3(x,0,z);
      return true;
    },
  };
  return {rig,port,waves,loot,sightings};
}

function choose(s:CombatState) {
  for(let i=0;i<18&&s.run.phase==="levelup";i++) {
    if(!applyUpgrade(s,s.run.offer![0].id).ok) throw Error("选牌失败");
  }
  drainEvents(s);
}
function clock(s:CombatState,ticks:number) {
  s.time+=ticks*FIXED_DT;s.run.elapsed+=ticks*FIXED_DT;
  s.tick+=ticks;s.run.tick+=ticks;
}
function guard(s:CombatState,n:number,port:JourneyPort) {
  // 只隔离机关的固定步，其余怪物不动，不替换站点、判伤和应答。
  for(let i=0;i<n;i++){
    clock(s,1);
    beforeJourneyStep(s,FIXED_DT,port);
  }
}
function clearHunt(g:ReturnType<typeof setup>) {
  const s=g.rig.target.combat,j=expedition(s)!;
  // 加速寻踪，猎印必须来自实际精英被技能弹击败的事件。
  clock(s,14400);
  const site=vigilSite(j);
  s.player.position=vec3(site.x,0,site.z);
  expect(useSite(s,"use",g.port)).toBe(true);
  const enemies=s.enemies.filter(e=>e.alive&&isExpeditionElite(e.definitionId));
  expect(enemies).toHaveLength(j.camp.rank===1?1:2);
  for(const enemy of enemies) spawnSkillProjectile(s,{
    spellId:"spell.icicle",element:"ice",origin:{...enemy.position,y:.74},
    direction:vec3(1,0,0),speed:15,radius:.18,lifetime:1,damage:enemy.maxHp*4,explosion:null,
  });
  stepAdventure(s,idle,FIXED_DT);
  for(const evt of drainEvents(s)){
    if(evt.type!=="enemy-died")continue;
    g.sightings[evt.definitionId]=(g.sightings[evt.definitionId]??0)+1;
    recordHunt(s,evt,g.port);
  }
  choose(s);
  expect(j.secured).toBe(true);
  expect(guarding(j)).toBe(true);
  expect(g.loot).toHaveLength(j.camp.rank);
  return j;
}

describe("双猎守印守关",()=>{
  it("结算时不能用同一段时长同时寻踪和答印，保留真实的部分战果",()=>{
    expect(plausibleTime(54,9,3,3,3,3,4)).toBe(false);
    expect(plausibleTime(255,9,3,3,3,3,4)).toBe(false);
    expect(plausibleTime(255,9,3)).toBe(true);
    expect(plausibleTime(254,9,3)).toBe(false);
    expect(plausibleTime(30,0,0,0,0,0,10)).toBe(true);
    expect(plausibleTime(448,9,3,3,3,2,1630)).toBe(true);
  });
  it("三站各有三拍，刚夺印、差一帧都不能越门，三印九拍不会提前胜利",()=>{
    const g=setup(),s=g.rig.target.combat;
    for(const rank of [1,2,3] as const){
      const j=clearHunt(g),site=vigilSite(j),gate=j.camp.sites.find(t=>t.kind==="gate")!;
      expect(j.vigilSealAt).toBe(s.run.elapsed);
      const tooEarly = captureExpedition(s)!;
      tooEarly.vigil = {version:1,beats:3,answers:["evaded","evaded","evaded"],flash:0,charge:0,
        station:[rank,site.biome,site.x,site.z].join("/")};
      expect(()=>restoreExpedition(s,tooEarly,g.port.world,g.sightings)).toThrow();
      tooEarly.vigilSealAt = j.since + 1;
      expect(()=>restoreExpedition(s,tooEarly,g.port.world,g.sightings)).toThrow();
      const door=()=>{
        s.player.position=vec3(gate.x,0,gate.z);
        expect(useSite(s,"use",g.port)).toBe(true);
      };
      expect(readJourney(s,g.port.world)).toMatchObject({mode:"vigil",title:"星冕阵地",targetId:j.camp.sites.find(t=>t.kind==="hunt")!.id});
      door();
      expect(expedition(s)).toBe(j);
      expect(j.summoned).toBe(false);
      s.player.position=vec3(site.x,0,site.z);
      const optional = j.camp.sites.find(t=>t.kind==="cache")!;
      j.tracker=optional.id;
      expect(readJourney(s,g.port.world)).toMatchObject({targetId:optional.id,tracker:optional.id});
      s.player.invulnerableTimer=60;
      guard(s,ticksPerBeat(rank)*3-1,g.port);
      expect(j.vigil?.beats).toBe(2);
      expect(voyageFacts(s)?.vigilBeats).toBe(rank*3-1);
      door();
      expect(expedition(s)).toBe(j);
      expect(j.summoned).toBe(false);
      s.player.position=vec3(site.x,0,site.z);
      guard(s,1,g.port);
      expect(guarding(j)).toBe(false);
      expect(j.tracker).toBe(optional.id);
      expect(g.waves.length).toBe(rank*3);
      expect(voyageFacts(s)).toMatchObject({seals:rank,vigil:true,vigilBeats:rank*3,duets:rank-1});
      expect(g.loot.length).toBe(rank);
      expect(s.boss.spawned).toBe(false);
      expect(s.run.phase).toBe("playing");
      if (rank < 3) {
        const gates = j.camp.sites.filter(t=>t.destination);
        expect(gates.length).toBe(2);
        s.player.position=vec3(gates[0].x,0,gates[0].z);
        j.tracker=null;
        const chart={ [gates[0].destination!]:1 };
        const suggested=readJourney(s,g.port.world,chart)!;
        expect(suggested.targetId).toBe(gates[1].id);
        expect(suggested.entries.filter(t=>t.state==="ready"&&t.kind==="gate").map(t=>t.star))
          .toEqual(["lit","unlit"]);
        expect(suggested.hint).toContain("尚未点亮");
        j.tracker=gates[0].id;
        expect(readJourney(s,g.port.world,chart)?.targetId).toBe(gates[0].id);
        expect(readJourney(s,g.port.world,chart)?.hint).toContain("星图已亮");
        expect(readJourney(s,g.port.world)?.entries.every(t=>!t.star)).toBe(true);
      }
      door();
      if(rank!==3) {
        const next = captureExpedition(s)!;
        expect(next.vigil?.beats).toBe(0);
        expect(next.stops!.at(-1)?.vigilBeats).toBe(3);
        const fake=structuredClone(next);
        fake.stops![0].departedAt=fake.stops![0].vigilSealAt;
        expect(()=>restoreExpedition(s,fake,g.port.world,g.sightings)).toThrow();
        fake.stops![0].departedAt=next.stops![0].departedAt;
        delete fake.stops![0].vigilBeats;
        expect(()=>restoreExpedition(s,fake,g.port.world,g.sightings)).toThrow();
        expect(()=>restoreExpedition(s,next,g.port.world,g.sightings)).not.toThrow();
      }
    }
    expect(expedition(s)!.summoned).toBe(true);
    updateSpawner(s,FIXED_DT);
    expect(s.enemies.filter(e=>e.alive&&e.isBoss).map(e=>e.definitionId)).toEqual(["enemy.guardian"]);
    expect(s.run.phase).toBe("playing");
    expect(s.run.bossDefeated).toBe(false);
  },20000);
  it("中断在最后一个预警步，存档、重载、重启宽限与 HUD 不会重放增援或越过伤害",async()=>{
    const g=setup(),s=g.rig.target.combat,j=clearHunt(g);
    guard(s,warningAt(1)+WINDUP-1,g.port);
    expect(j.vigil?.pulse?.left).toBe(1);
    expect(g.waves.length).toBe(1);
    const snapshot=captureExpedition(s);
    const html=await renderToString(createSSRApp(VigilMeter,{frame:currentVigil(j,s)!}));
    expect(html).toContain('data-omen="true"');
    expect(html).toContain('role="progressbar"');
    pauseRun(s);
    expect(currentVigil(j,s)?.omens.length).toBeGreaterThan(0);
    resumeRun(s);
    drainEvents(s);
    expect((await g.rig.service.saveNow("manual")).ok).toBe(true);
    const save=await g.rig.service.loadLatest();
    if(!save.ok||!save.restored)throw Error("恢复失败 "+save.message);
    adopt(g.rig,save.restored);
    const copy=g.rig.target.combat,k=expedition(copy)!;
    expect(captureExpedition(copy)).toEqual(snapshot);
    resumeVigil(k.vigil);
    guard(copy,59,g.port);
    expect(k.vigil?.pulse?.left).toBe(1);
    guard(copy,1,g.port);
    expect(k.vigil?.pulse?.left).toBe(0);
    expect(g.waves).toHaveLength(1);
    copy.player.alive=false;
    expect(currentVigil(k,copy)).toBeUndefined();
  },25000);
});
