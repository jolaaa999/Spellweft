import { describe, expect, it } from "vitest";
import { RELICS, type RelicKey, type RelicRank } from "../src/game/relics/catalog";
import { copyChoice, validChoice, type EclipseTier, type VoyageFacts } from "../src/game/expedition/ascent";
import { createInitialProfile, normalizeProfile, type HubProfile } from "../src/hub/data/content";
import { settleAdventure, type AdventureResultInput } from "../src/hub/adapters/progressionAdapter";
import { activeRelic, canRestoreRelic, changeRelic, forgeRelic, ownedRelics, relicShelf } from "../src/hub/relics/collection";
import { campaignOf, choiceAllowed } from "../src/hub/growth/campaign";
import { readableVoyage, voyageReport } from "../src/hub/components/ascent/voyage";
import { eliteName } from "../src/game/expedition/elites";
import { areas } from "../src/game/expedition/layout";
import { resolvePage } from "../src/hub/state/routes";

const fresh = () => createInitialProfile("曙光", null, "local");
const roundTrip = (p: HubProfile): HubProfile => normalizeProfile(JSON.parse(JSON.stringify(p)));

function report(p: HubProfile,tier: EclipseTier, runId: string, duo=false): AdventureResultInput {
  return { characterId: p.selectedCharacterId, runId, startedAt:0, survivedSeconds:438, kills:950, level:20,
    outcome:"victory", unusedPotions:0,
    sightings: { "enemy.elite_forest":duo?2:1, "enemy.elite_mine":duo?2:1, "enemy.elite_ruins":1, "enemy.guardian":1 },
    voyage:{tier,oath:null,route:["forest","mine","ruins"],trials:2,opened:1,risks:0,seals:3,
      ...(duo && {dual:true,duets:2})} };
}

function cleared(highest: number) {
  let p=fresh();
  for (let tier=0;tier<=highest;tier++) p=settleAdventure(p,report(p,tier as EclipseTier,"run.base."+tier)).profile;
  p.meta.resources.wallet={"mana-crystal":180,"special-crystal":64,ore:8};
  return p;
}

function craft(p: HubProfile, id: RelicKey, rank: RelicRank) {
  const result=forgeRelic(p,id,rank);
  if (!result.ok) throw Error(result.message);
  return result.profile;
}

describe("永久遗物与真实图鉴",()=>{
  it("六域名称来自同一组敌人和地图。旧档无遗物，试法庭不生产战果",()=>{
    const p=fresh();
    expect(resolvePage("/workshop/relics")).toMatchObject({mode:"relics",screen:"workshop",parent:"/workshop"});
    expect(RELICS).toHaveLength(6);
    expect(new Set(RELICS.map(r=>r.id)).size).toBe(6);
    for(const r of RELICS){
      expect(r.guardian).toBe(eliteName(r.id));
      expect(r.biome).toBe(areas[r.id]);
      expect(r.steps).toHaveLength(3);
    }
    expect(activeRelic(p)).toBeUndefined();
    expect(relicShelf(p).every(r=>!r.ready&&!r.rank)).toBe(true);
    expect(forgeRelic(p,"forest",1).ok).toBe(false);
    expect(changeRelic(p,"forest").ok).toBe(false);
    expect(normalizeProfile(p)).toBe(p);
  });
  it("首胜后按击杀与持有材料开放，不自动消费，伪造、重复与越阶均拒绝",()=>{
    const p=cleared(0);
    const old=JSON.stringify(p);
    expect(relicShelf(p).filter(x=>x.ready).map(x=>x.id)).toEqual(["forest","mine","ruins"]);
    expect(forgeRelic(p,"ice",1).ok).toBe(false);
    expect(forgeRelic(p,"forest",2).ok).toBe(false);
    expect(forgeRelic(p,"__proto__" as RelicKey,1).ok).toBe(false);
    const next=craft(p,"forest",1);
    expect(JSON.stringify(p)).toBe(old);
    expect(forgeRelic(next,"forest",1).ok).toBe(false);
    expect(forgeRelic(next,"forest",2).ok).toBe(false);
    expect(next.meta.resources.wallet).toEqual({"mana-crystal":171,"special-crystal":63,ore:8});
    expect(next.meta.library).toBe(p.meta.library);
    expect(next.meta.resources.receipts).toBe(p.meta.resources.receipts);
    expect(activeRelic(next)).toBeUndefined();
    p.meta.resources.wallet["mana-crystal"]=8;
    expect(forgeRelic(p,"mine",1).ok).toBe(false);
    p.meta.resources.wallet["mana-crystal"]=NaN;
    expect(forgeRelic(p,"mine",1).ok).toBe(false);
  });
  it("升阶有两个独立要求。双猎上一域战果也记入图鉴，满阶后不重复收费",()=>{
    const p=cleared(0);
    p.bestiary!["enemy.elite_forest"].kills=9;
    expect(forgeRelic(craft(p,"forest",1),"forest",2).ok).toBe(false);
    const second=craft(craft(cleared(3),"mine",1),"mine",2);
    expect(forgeRelic(second,"mine",3).ok).toBe(false);
    let progress=second;
    for(let i=0;i<3;i++)progress=settleAdventure(progress,report(progress,3,"run.duo."+i,true)).profile;
    expect(progress.bestiary!["enemy.elite_mine"].kills).toBe(10);
    const paid=craft(progress,"mine",3);
    const top=roundTrip(paid);
    expect(relicShelf(top).find(r=>r.id==="mine")).toMatchObject({rank:3,kills:10,ready:false});
    expect(forgeRelic(top,"mine",3).ok).toBe(false);
    expect(top.meta.resources.wallet).toEqual({
      "mana-crystal":progress.meta.resources.wallet["mana-crystal"]-32,
      "special-crystal":progress.meta.resources.wallet["special-crystal"]-6,ore:8,
    });
  });

  it("佩戴快照不被升级或其他选择改写，卸下不丢已锻造物品，旧档仅还原有凭据的物品",()=>{
    const p=craft(craft(cleared(3),"mine",1),"forest",1);
    const wear=changeRelic(p,"forest");
    if(!wear.ok)throw Error();
    const frozen=activeRelic(wear.profile);
    const stronger=craft(wear.profile,"forest",2);
    expect(activeRelic(stronger)).toEqual({id:"forest",rank:2});
    const mine=changeRelic(stronger,"mine");
    if (!mine.ok) throw Error();
    expect(frozen).toEqual({id:"forest",rank:1});
    expect(canRestoreRelic(mine.profile,frozen)).toBe(true);
    expect(canRestoreRelic(mine.profile,{id:"forest",rank:3})).toBe(false);
    expect(canRestoreRelic(mine.profile,{id:"mine",rank:0})).toBe(false);
    const empty=changeRelic(mine.profile,null);
    if(!empty.ok) throw Error();
    expect(activeRelic(roundTrip(empty.profile))).toBeUndefined();
    expect(ownedRelics(empty.profile).ranks).toEqual({forest:2,mine:1});
    const bad=roundTrip(empty.profile);
    bad.relics={version:1,active:"ice",ranks:{ice:3,forest:6 as RelicRank}};
    expect(ownedRelics(bad).ranks).toEqual({});
    expect(activeRelic(bad)).toBeUndefined();
  });

  it.each(["gameover","victory","abandoned"] as const)("实战触发只记同一局一次（%s），档案截断后仍然防重",outcome=>{
    const p=craft(cleared(0),"forest",1);
    const input={...report(p,0,"run.unique."+outcome),outcome,
      relic:{id:"forest",rank:1,count:22} as const};
    const once=settleAdventure(p,input);
    expect(once.record.relic).toEqual(input.relic);
    expect(relicShelf(once.profile).find(r=>r.id==="forest")).toMatchObject({played:1,triggers:22});
    let later=roundTrip(once.profile);
    for(let i=0;i<51;i++)later=settleAdventure(later,{...report(later,0,"run.other."+i),outcome:"abandoned"}).profile;
    expect(later.history.some(r=>r.runId===input.runId)).toBe(false);
    expect(settleAdventure(later,input).profile).toBe(later);
    expect(relicShelf(later).find(r=>r.id==="forest")).toMatchObject({played:1,triggers:22});
    expect(()=>settleAdventure(p,{...input,relic:{...input.relic,count:10000}})).toThrow("遗物");
    expect(()=>settleAdventure(p,{...input,relic:{id:"ice",rank:3,count:1}})).toThrow("遗物");
    expect(p.relics?.usage).toBeUndefined();
  });
});

describe("双猎与旧版通关凭据",()=>{
  it("开关独立于星印与誓约，从 III 开放。明细必须匹配实际猎印数和真实击杀下界",()=>{
    const p=cleared(2);
    const v:VoyageFacts={...report(p,3,"run.check",true).voyage!,oath:"risk",sigil:"gift.hero.dash"};
    expect(copyChoice(v)).toEqual({tier:3,dual:true,oath:"risk",sigil:"gift.hero.dash"});
    expect(choiceAllowed(p,v)).toBe(true);
    expect(choiceAllowed(cleared(1),v)).toBe(false);
    for(const tier of [0,1,2])expect(validChoice({...v,tier})).toBe(false);
    for(const dual of [null,1,false,"true"])expect(validChoice({...v,dual})).toBe(false);
    const input=report(p,3,"run.test",true);
    for(const duets of [0,1,3,NaN,undefined]){
      expect(()=>settleAdventure(p,{...input,voyage:{...v,duets}})).toThrow();
    }
    expect(()=>settleAdventure(p,{...input,kills:5})).toThrow();
    expect(()=>settleAdventure(p,{...input,voyage:{...v,dual:undefined}})).toThrow();
    const failed=settleAdventure(p,{...input,outcome:"gameover",voyage:{...v,seals:2,duets:1}});
    expect(failed.record.voyage?.duets).toBe(1);
    expect(failed.profile.campaign).toEqual(p.campaign);
  });
  it("普通与双猎各取一份材料，研究曲线相同，最佳与胜场不重复进位",()=>{
    const base=cleared(2);
    const first=report(base,3,"run.double",true);
    const one=settleAdventure(base,first);
    const plain=settleAdventure(base,report(base,3,"run.plain"));
    expect(one.researchPoints).toBe(plain.researchPoints);
    expect(one.record.granted).toEqual(plain.record.granted);
    expect(settleAdventure(one.profile,first).profile).toBe(one.profile);
    const next=settleAdventure(roundTrip(one.profile),{...report(one.profile,3,"run.slower",true),survivedSeconds:490});
    const fast=settleAdventure(roundTrip(next.profile),{...report(next.profile,3,"run.fast"),survivedSeconds:228});
    const marks=campaignOf(fast.profile);
    expect(marks.clears[3]).toBe(3);
    expect(marks.dual?.clears[3]).toBe(2);
    expect(marks.dual?.bestSeconds[3]).toBe(438);
    expect(marks.bestSeconds[3]).toBe(228);
    expect(voyageReport(one.record.voyage!,true,438).notes).toContain("双猎 2/2");
    expect(readableVoyage({...one.record.voyage!,duets:1})).toBeUndefined();
    expect(readableVoyage(plain.record.voyage!)).toBeDefined();
  });
});
