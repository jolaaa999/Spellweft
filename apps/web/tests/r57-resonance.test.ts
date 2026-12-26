import { describe, expect, it } from "vitest";
import { FreeCamera, NullEngine, Scene, Vector3 } from "@babylonjs/core";
import { applyUpgrade, equipWandFromStash, storeWand, createCombatState, drainEvents, grantXp, MAX_ACTIVE_PROJECTILES, MAX_SPELL_FIELDS,
  pauseRun, resumeRun, vec3, type CombatState, type InputCommand } from "@spellweft/combat-core";
import { attachAdventure, captureGifts, stepAdventure } from "../src/game/draft/adventure";
import { ADVENTURE_REWARDS, REWARD_BY_ID } from "../src/game/draft/gifts";
import { forecastLinks, paintResonance, resonanceView } from "../src/game/draft/resonance/score";
import { bindBeat, fired, savedRests } from "../src/game/draft/resonance/beat";
import { book } from "../src/game/draft/resonance/patterns";
import { wavePressure, localWaves, adventureSpawn } from "../src/game/draft/waves";
import { practicePlan } from "../src/game/draft/practice";
import { freezeCharacter } from "../src/game/characterSnapshot";
import { PRACTICE_WAND, SpellTrial, trialSetup } from "../src/hub/trial/trial";
import { bundles } from "../src/hub/trial/ensembles";
import { VfxManager } from "../src/vfx/VfxManager";
import type { LinkCue, LinkFrame } from "../src/game/draft/resonance/types";
import { adopt, createRig, FIXED_DT, makeWeapon } from "./support";

const fire:InputCommand={moveX:0,moveZ:0,dash:false,cast:{
  wantsToFire:true,aimDirection:vec3(1,0,0),targetId:null,mode:"manual",aimSource:"manual",
}};
const idle:InputCommand={...fire,cast:{...fire.cast!,wantsToFire:false}};
const origin=vec3();
const frost="character.frostbell";
const starter=["spell.icicle","spell.spark","spell.thorn"];
const loadout=["evolution.split.icicle","evolution.frost.icicle","wand.prism","hero.dash","talent.arc",
  "skill.twin","wand.echo","talent.harvest","skill.wake","hero.ward","hero.counter","talent.bloom"];
function pick(s:CombatState, id:string) {
  const reward=REWARD_BY_ID.get("gift."+id);
  if (!reward) throw Error(id);
  grantXp(s,s.run.xpToNext-s.run.xp);
  s.run.offer=[reward];
  const before=JSON.stringify([s.run,s.weapon.state,captureGifts(s)]);
  const known=resonanceView(s)?.links.map(l=>l.id)??[];
  const predicted=forecastLinks(s,reward).links?.map(l=>l.id)??[];
  expect(JSON.stringify([s.run,s.weapon.state,captureGifts(s)])).toBe(before);
  expect(applyUpgrade(s,reward.id),id).toEqual({ok:true});
  const actual=resonanceView(s)?.links.map(l=>l.id).filter(l=>!known.includes(l))??[];
  expect(predicted,id).toEqual(actual);
}
function start(hero=frost) {
  const s=createCombatState({weapon:makeWeapon(starter),playerPosition:vec3(),arenaHalfSize:36,
    run:{seed:7382,progressionEnabled:true},spawn:null,upgradePool:ADVENTURE_REWARDS});
  attachAdventure(s,[],hero);
  return s;
}
function has(s:CombatState,id:string) { return !!resonanceView(s)?.links.some(link=>link.id===id); }
function next(s:CombatState, key:string) { return s.projectiles.filter(x=>x.spellId==="weft."+key); }

describe("局内共鸣 · 由装备、事件与模拟时钟驱动",()=>{
  it("升级预览与实际点亮一致，四级不能提前盛放，九级和十三级出现不同招式",()=>{
    const s=start();
    for (let i=0;i<loadout.length;i++){
      pick(s,loadout[i]);
      if(i===2) expect(resonanceView(s)?.tier).toBe(1);
      if(i===3) expect(resonanceView(s)?.tier).toBe(2);
      expect(has(s,"finale")).toBe(s.run.level>=9);
      expect(has(s,"floe")).toBe(s.run.level>=13);
    }
    expect(has(s,"overture")).toBe(true);
    expect(has(s,"afterimage")).toBe(true);
    expect(has(s,"chime")).toBe(true);
    expect(has(s,"phoenix")).toBe(false);
    expect(new Set(book.map(p=>p.id)).size).toBe(book.length);
  });
  it("被换下或最后一发已用尽的冰锥不再给双翼折返，重新装入后恢复",()=>{
    const s=start();
    pick(s,"wand.prism");pick(s,"evolution.split.icicle");
    expect(has(s,"mirror")).toBe(true);
    stepAdventure(s,fire,FIXED_DT);
    const wings=s.projectiles.filter(p=>p.spellId==="gift.wand.prism");
    expect(wings).toHaveLength(2);
    expect(wings[0].weave?.motion).toBe("return");
    expect(wings[0].weave).not.toBe(wings[1].weave);
    s.weapon.build.slots[0]="spell.fireball";
    expect(has(s,"mirror")).toBe(false);
    expect(has(s,"imprint")).toBe(false);
    expect(has(s,"sparks")).toBe(true);
    s.weapon.build.slots[0]="spell.icicle";
    expect(has(s,"imprint")).toBe(true);
    s.weapon.state.uses=[{slot:0,spellId:"spell.icicle",remaining:0}];
    expect(has(s,"mirror")).toBe(false);
    expect(has(s,"imprint")).toBe(false);
    expect(wings[0].weave?.motion).toBe("return");
  });
  it("三种职业的万象盛放使用真实弹体，第二拍追击形态各异，联动不递归出手",()=>{
    for(const [hero,skill,shape] of [["character.emberwright","sunfall","helix"],[frost,"floe","return"],
      ["character.stormcaller","ripple","lightning"]]){
      const s=start(hero);
      for(const id of loadout) pick(s,id);
      drainEvents(s);
      s.weapon.state.castCount=7;
      stepAdventure(s,fire,FIXED_DT);
      const burst=next(s,"finale."+(shape==="helix"?"fire":shape==="return"?"ice":"lightning"));
      expect(burst).toHaveLength(12);
      expect(burst.every(p=>!p.payload && (shape==="lightning"?p.weave?.chain===2:p.weave?.motion===shape))).toBe(true);
      expect(next(s,"overture")).toHaveLength(4);
      expect(drainEvents(s).filter(e=>e.type==="cast")).toHaveLength(1);
      expect(resonanceView(s)?.beat).toBe(0);
      for(let i=0;i<180&&s.weapon.state.castCount<10;i++) stepAdventure(s,fire,FIXED_DT);
      expect(s.weapon.state.castCount).toBe(10);
      expect(next(s,skill).length).toBeGreaterThan(0);
      expect(drainEvents(s).filter(e=>e.type==="cast")).toHaveLength(2);
    }
  });
  it("试法庭五种构筑全部可装入，有真实伤害和联动。关掉试演就收起，练习不会记入已选与存档",()=>{
    for(const kit of bundles) {
      const {wand,slots}=trialSetup({wand:PRACTICE_WAND,slots:kit.slots});
      const plan=practicePlan(wand,slots,kit.perks,kit.characterId);
      expect(plan.selected,kit.name).toEqual(kit.perks);
      const trial=new SpellTrial(kit.mode,wand,slots,kit.perks,kit.characterId,13);
      expect(trial.read().resonance?.tier,kit.name).toBe(3);
      const cues=new Set<string>();
      for(let i=0;i<480;i++){
        trial.step(vec3(1,0,0),true,0,0,i===20?"E":i===90?"Q":i===130?"dash":undefined);
        paintResonance(trial.state,{syncResonance(_frame,queue){for(const q of queue)cues.add(q.kind);}});
        if (trial.state.projectiles.length>MAX_ACTIVE_PROJECTILES || trial.state.fields.length>MAX_SPELL_FIELDS) throw Error(kit.name);
      }
      expect(cues.has("finale"),kit.name).toBe(true);
      if(kit.mode==="tide") expect(trial.read().kills,kit.name).toBeGreaterThan(0);
      expect(trial.read().damage,kit.name).toBeGreaterThan(0);
      expect(trial.state.run.takenUpgrades).toEqual([]);
      expect(trial.state.run.inventory).toEqual([]);
      expect(trial.state.run.progressionEnabled).toBe(false);
      expect(captureGifts(trial.state)).toBeUndefined();
      expect(new SpellTrial(kit.mode,wand,slots,[],kit.characterId).read().resonance).toBeUndefined();
    }
  });
  it("暂停、药效结束、保存和继续不会重放已触发的盛放，读档保留特定职业及第八拍",async()=>{
    const rig=createRig({slots:starter});
    const s=rig.target.combat;
    rig.target.readKit=()=>({potions:1,mods:{},character:freezeCharacter(frost)});
    s.upgradePool=ADVENTURE_REWARDS;
    s.spawn=adventureSpawn();
    attachAdventure(s,[],frost);
    for (const id of loadout) pick(s,id);
    pick(s,"potion.dew");
    s.weapon.state.castCount=7;
    drainEvents(s);
    pauseRun(s);
    for(let i=0;i<270;i++) stepAdventure(s,fire,FIXED_DT);
    expect(has(s,"dew")).toBe(true);
    expect(resonanceView(s)?.beat).toBe(7);
    resumeRun(s);
    expect((await rig.service.saveNow("manual")).ok).toBe(true);
    const restored=await rig.service.loadLatest();
    if (!restored.ok || !restored.restored) throw Error("未恢复");
    adopt(rig,restored.restored);
    const other=rig.target.combat;
    expect(has(other,"chime")).toBe(true);
    expect(resonanceView(other)?.beat).toBe(7);
    function resume(x:CombatState){
      drainEvents(x);
      stepAdventure(x,fire,FIXED_DT);
      const bursts=next(x,"finale.ice").length;
      for(let n=0;n<250;n++)stepAdventure(x,idle,FIXED_DT);
      expect(bursts).toBe(12);
      expect(has(x,"dew")).toBe(false);
      return {state:x.weapon.state,hp:x.player.hp,fields:x.fields,shots:x.projectiles,events:drainEvents(x),gifts:captureGifts(x)};
    }
    expect(resume(other)).toEqual(resume(s));
  });
  it("只在中后期加密有清场能力的构筑，守卫时间和喘息阶段保持独立",()=>{
    expect(wavePressure(42,500,3)).toBe(0);
    expect(wavePressure(75,100,2)).toBe(1);
    expect(wavePressure(88,500,3)).toBe(0);
    expect(wavePressure(124,50,3)).toBe(0);
    expect(wavePressure(124,500,1)).toBe(0);
    expect(wavePressure(124,500,3)).toBe(2);
    expect(wavePressure(140,500,3)).toBe(0);
    const base=localWaves("forest",0), full=localWaves("forest",2);
    expect(full.stages.find(t=>t.from===119)!.batch).toBeGreaterThan(base.stages.find(t=>t.from===119)!.batch);
    expect(full.stages.filter(t=>t.from>=140)).toEqual(base.stages.filter(t=>t.from>=140));
  });
  it("空修正不吞掉偶数拍，空拍跟着本杖交换，保存和续玩后下发盛放",async()=>{
    const rig=createRig({slots:["spell.icicle","spell.haste"]});
    const s=rig.target.combat;
    s.spawn=null;
    s.upgradePool=ADVENTURE_REWARDS;
    attachAdventure(s);
    for (const id of loadout) pick(s,id);
    const alt=makeWeapon(["spell.icicle","spell.spark"],"wand.gambler");
    const active=s.weapon.wand.id;
    expect(storeWand(s,{id:alt.wand.id,wand:alt.wand,state:alt.state,build:alt.build}).ok).toBe(true);
    let casts=0;
    for(let i=0;i<1200 && s.weapon.state.castCount<14;i++){
      stepAdventure(s,fire,FIXED_DT);
      casts+=drainEvents(s).filter(e=>e.type==="cast" && e.projectileCount>0).length;
    }
    expect(casts).toBe(7);
    expect(resonanceView(s)?.beat).toBe(7);
    expect(savedRests(s)).toEqual([{wandId:active,count:7}]);
    pauseRun(s);
    expect(equipWandFromStash(s,alt.wand.id).ok).toBe(true);
    expect(fired(s)).toBe(0);
    expect((await rig.service.saveNow("manual")).ok).toBe(true);
    const data=await rig.service.loadLatest();
    if(!data.ok || !data.restored)throw Error("换杖恢复失败");
    adopt(rig,data.restored);
    const restored=rig.target.combat;
    pauseRun(restored);
    expect(equipWandFromStash(restored,active).ok).toBe(true);
    expect(fired(restored)).toBe(7);
    expect(resonanceView(restored)?.beat).toBe(7);
    resumeRun(restored);
    for(let i=0;i<140 && fired(restored)<8;i++)stepAdventure(restored,fire,FIXED_DT);
    expect(next(restored,"finale.fire")).toHaveLength(12);
    expect(fired(restored)).toBe(8);
    expect(()=>bindBeat(restored,[{wandId:"wand.fake",count:1}])).toThrow();
    expect(()=>bindBeat(restored,[{wandId:active,count:4},{wandId:active,count:4}])).toThrow();
    expect(()=>bindBeat(restored,[{wandId:active,count:16}])).toThrow();
  });

  it("当前洗牌轮的元素决定翼弹，预览与扩容都不修改法杖种子",()=>{
    const colors=new Set<string>();
    for(let i=0;i<5;i++)for(let j=0;j<5;j++){
      if(i===j)continue;
      const s=start();
      const slots:(string|null)[]=Array(5).fill(null);
      slots[i]="spell.kiln_dye";slots[j]="spell.icicle";
      s.weapon=makeWeapon(slots,"wand.gambler");
      pick(s,"wand.prism");
      const definition=ADVENTURE_REWARDS.find(u=>u.effect.kind==="wand-capacity")!;
      const known=resonanceView(s)?.links.map(x=>x.id)??[];
      const before=JSON.stringify(s.weapon.state);
      const predicted=forecastLinks(s,definition).links?.map(l=>l.id)??[];
      expect(JSON.stringify(s.weapon.state)).toBe(before);
      grantXp(s,s.run.xpToNext-s.run.xp);
      s.run.offer=[definition];
      expect(applyUpgrade(s,definition.id).ok).toBe(true);
      expect(resonanceView(s)?.links.filter(k=>!known.includes(k.id)).map(k=>k.id)??[]).toEqual(predicted);
      for(let n=0;n<14;n++){
        s.time=Math.max(s.weapon.state.nextCastAt,s.weapon.state.rechargeUntil,s.time);
        s.weapon.state.mana=s.weapon.wand.manaMax;
        s.projectiles=[];drainEvents(s);
        stepAdventure(s,fire,FIXED_DT);
        const cast=drainEvents(s).find(e=>e.type==="cast");
        if(!cast || cast.type!=="cast" || !cast.projectileCount)continue;
        const wing=s.projectiles.find(p=>p.spellId==="gift.wand.prism")!;
        colors.add(cast.element!);
        expect(wing.weave?.motion==="return").toBe(cast.element==="ice");
        expect(!!wing.explosion).toBe(cast.element==="fire");
      }
    }
    expect([...colors].sort()).toEqual(["fire","ice"]);
  });

  it.each([false,true])("洗牌杖冷恢复不多洗一次，扩容状态 %s",async(expand)=>{
    const rig=createRig({slots:["spell.kiln_dye","spell.icicle"],wandId:"wand.gambler"});
    const s=rig.target.combat;
    s.upgradePool=ADVENTURE_REWARDS;
    attachAdventure(s);
    pick(s,"wand.prism");
    if(expand) {
      stepAdventure(s,fire,FIXED_DT);
      const card=ADVENTURE_REWARDS.find(u=>u.effect.kind==="wand-capacity")!;
      grantXp(s,s.run.xpToNext-s.run.xp);
      s.run.offer=[card];
      expect(applyUpgrade(s,card.id).ok).toBe(true);
    }
    drainEvents(s);
    const order=structuredClone(s.weapon.state.deck);
    const before=resonanceView(s)?.links;
    expect((await rig.service.saveNow("manual")).ok).toBe(true);
    const data=await rig.service.loadLatest();
    if(!data.ok || !data.restored)throw Error("骰子杖读档失败");
    adopt(rig,data.restored);
    const loaded=rig.target.combat;
    expect(loaded.weapon.state.deck).toEqual(order);
    expect(resonanceView(loaded)?.links).toEqual(before);
    const simulate=(state:CombatState)=>{
      drainEvents(state);
      const colors:string[]=[];
      for(let i=0;i<450;i++){
        stepAdventure(state,fire,FIXED_DT);
        for(const e of drainEvents(state))if(e.type==="cast"&&e.element)colors.push(e.element);
      }
      return {order:state.weapon.state,colors,now:resonanceView(state)?.links};
    };
    const original=simulate(s);
    expect(original.colors.length).toBeGreaterThan(2);
    expect(simulate(loaded)).toEqual(original);
  });

  it("五条基础共鸣点亮盛放，职业追击仍需一条。空杖不会显示出弹所需的月下千瓣",()=>{
    const wand=PRACTICE_WAND;
    const {slots}=trialSetup({wand,slots:["spell.icicle"]});
    const t=new SpellTrial("rank",wand,slots,["gift.wand.echo","gift.hero.dash","gift.talent.arc","gift.skill.twin"],frost,13);
    const score=resonanceView(t.state)!;
    expect(score.basic).toBe(5);
    expect(score.links.map(x=>x.id)).toContain("finale");
    expect(score.next.find(x=>x.id==="floe")?.missing).toContain("5 / 6");
    const s=start();pick(s,"potion.dew");pick(s,"hero.dash");
    expect(has(s,"dew")).toBe(true);
    s.weapon.build.slots.fill(null);
    expect(has(s,"dew")).toBe(false);
    s.weapon.build.slots[0]="spell.icicle";
    expect(has(s,"dew")).toBe(true);
  });

  it("同一绘制批次控制密集弹群、连锁和盛放。暂停和换场不残留",()=>{
    const engine=new NullEngine();
    const scene=new Scene(engine);
    new FreeCamera("eye",new Vector3(0,14,-11),scene).setTarget(Vector3.Zero());
    const vfx=new VfxManager(scene);
    const frame:LinkFrame={tier:3,at:origin,charge:.9,element:"ice",accent:"fire",yaw:0};
    const cues:LinkCue[]=Array.from({length:18},(_,i)=>({...frame,radius:4,kind:i%5===0?"finale":"well",seed:i}));
    try {
      for(const quality of [1,.3]){
        vfx.reset(); vfx.setQuality(quality);
        const shots=Array.from({length:220},(_,i)=>({
          id:i+1,spellId:"weft.finale.ice",element:"ice",owner:"player" as const,alive:true,homing:false,radius:.26,
          age:0,velocity:vec3(17,0,0),position:vec3(i%21,.72,Math.floor(i/21)),weave:{motion:"return" as const,pierce:3},
        }));
        for(let i=0;i<26;i++) {
          for(const p of shots){p.age+=FIXED_DT;p.position.x+=17*FIXED_DT;}
          vfx.syncProjectiles(shots);
          vfx.syncResonance(frame,i===6?cues:[]);
          vfx.update(FIXED_DT);
          expect(vfx.getStats().weave?.dropped).toBe(0);
        }
        const stats=vfx.getStats();
        expect(stats.pool).toMatchObject({liveMeshes:1,createdTextures:0,createdSystems:0});
        expect(stats.resonance).toMatchObject({tier:3,bursts:18,finales:4});
        expect(stats.resonance!.quads).toBeGreaterThan(0);
        expect(stats.resonance!.quads).toBeLessThanOrEqual(Math.floor(360*quality));
        vfx.setPaused(true);vfx.update(.2);
        expect(vfx.getStats().renderFrame).toBe(stats.renderFrame);
        vfx.setPaused(false);
        vfx.reset();
        expect(vfx.getStats().resonance).toEqual({tier:0,bursts:0,finales:0,quads:0});
      }
    } finally {vfx.dispose();engine.dispose();}
  });
});
