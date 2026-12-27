import { describe, expect, it } from "vitest";
import { settleAdventure, type AdventureResultInput } from "../src/hub/adapters/progressionAdapter";
import { createInitialProfile, normalizeProfile, type HubProfile } from "../src/hub/data/content";
import { campaignOf, choiceAllowed, hasSigil } from "../src/hub/growth/campaign";
import { TIERS, VIGIL_SIGILS, copyChoice, oathFulfilled, oathProgress, validChoice, type VoyageFacts } from "../src/game/expedition/ascent";
import { requiredVigilSeconds } from "../src/game/expedition/vigil/types";
import { startSigil } from "../src/game/expedition/startSigil";
import { captureGifts } from "../src/game/draft/adventure";
import { ADVENTURE_REWARDS, gifts } from "../src/game/draft/gifts";
import { canOffer, createCombatState } from "@spellweft/combat-core";
import { makeWeapon } from "./support";

const fires = "character.emberwright";
const ice = "character.frostbell";
const storm = "character.stormcaller";
const first: VoyageFacts = {
  tier: 6, oath: "haste", vigil: true, vigilBeats: 9, trials: 2, risks: 1, opened: 2, seals: 3,
  route: ["forest", "abyss", "mine"],
};
const second: VoyageFacts = { ...first, route: ["ruins", "ice", "fungal"], dual: true, duets: 2 };
function award(runId: string, voyage: VoyageFacts, characterId = fires): AdventureResultInput {
  return { runId, voyage, characterId, outcome: "victory", survivedSeconds: 447, kills: 1762, level: 24,
    startedAt: 10, unusedPotions: 0, harvested: [{ itemId: "item.ore", count: 41 }] };
}
function climb(stages = TIERS.length) {
  let profile = createInitialProfile("测试", null, "local");
  for (const {tier} of TIERS.slice(0, stages)) {
    const voyage: VoyageFacts = { ...first, tier };
    delete voyage.vigil;
    delete voyage.vigilBeats;
    profile = settleAdventure(profile, award("unlock-"+tier, voyage)).profile;
  }
  return profile;
}
const owns = (p: HubProfile) => VIGIL_SIGILS.map(s => hasSigil(p, s.id));
const reload = (p: HubProfile) => normalizeProfile(JSON.parse(JSON.stringify(p)));

describe("星冕资格、存档与战果", () => {
  it("刚获得六阶资格仍不能守印，通关六阶才可开启，只有额外 54 秒的挑战采用 7:30 誓约", () => {
    const before = climb(6);
    expect(choiceAllowed(before, {tier:6,oath:null})).toBe(true);
    expect(choiceAllowed(before, first)).toBe(false);
    expect(() => settleAdventure(before, award("too-soon", first))).toThrow();
    const ready = climb();
    expect(choiceAllowed(ready, first)).toBe(true);
    expect(validChoice({ ...first, vigil:false })).toBe(false);
    expect(validChoice({ ...first, tier:5 })).toBe(false);
    expect(copyChoice(second)).toEqual({ tier:6, dual:true, vigil:true, oath:"haste" });
    expect([0, 1, 3, 5, 6, 8, 9].map(requiredVigilSeconds)).toEqual([0, 5, 15, 27, 33, 47, 54]);
    expect(oathProgress(first, 390)).toContain("1:00");
    expect(oathFulfilled(first,450)).toBe(true);
    expect(oathFulfilled(first,450.01)).toBe(false);
    expect(oathFulfilled({...first,vigil:undefined,vigilBeats:undefined},390.01)).toBe(false);
    expect(owns(ready)).toEqual([false,false,false]);
  });
  it("第一局、覆遍六域、三名角色分别点亮星印，重复回执和重进不多给", () => {
    let p = climb();
    const stages = [[first,fires,"first"], [second,ice,"regions"], [first,storm,"heroes"]] as const;
    for (const [i,[voyage,who,goal]] of stages.entries()) {
      const run = award("vigil-"+i,voyage,who);
      run.survivedSeconds -= i;
      const prev = JSON.stringify(p);
      const result = settleAdventure(p,run);
      expect(JSON.stringify(p)).toBe(prev);
      expect(result.record.voyage).toMatchObject({vigil:true,vigilBeats:9,honours:[goal],oathMet:true});
      const actual = result.profile;
      const duplicate = settleAdventure(actual,run);
      expect(duplicate.profile).toBe(actual);
      expect(duplicate.researchPoints).toBe(0);
      p = reload(duplicate.profile);
      expect(owns(p)).toEqual([true,i>=1,i>=2]);
      expect(campaignOf(p).vigil).toMatchObject({wins:i+1,bestSeconds:447-i,heroes:{[who]:1}});
      expect(settleAdventure(p,run).profile).toBe(p);
    }
    p.history = [];
    p = reload(p);
    expect(campaignOf(p).vigil?.regions).toEqual({forest:2,mine:2,abyss:2,ruins:1,ice:1,fungal:1});
    expect(owns(p)).toEqual([true,true,true]);
    const again = settleAdventure(p,award("vigil-repeat",second,storm));
    expect(again.record.voyage?.honours).toBeUndefined();
    expect(campaignOf(again.profile).vigil?.heroes[storm]).toBe(2);
    expect(campaignOf(again.profile).dual?.clears[6]).toBe(2);
    for (const {id,name} of VIGIL_SIGILS) {
      const plan = {tier:0,oath:null,sigil:id} as const;
      expect(choiceAllowed(p,plan)).toBe(true);
      const s=createCombatState({weapon:makeWeapon(["spell.spark"]),arenaHalfSize:18,
        spawn:null,upgradePool:ADVENTURE_REWARDS,critical:true,run:{progressionEnabled:true}});
      startSigil(s,fires,plan);
      expect(gifts.get(id)?.definition.name).toBe(name);
      expect(captureGifts(s)).toEqual([{id,acquired:0,ready:0,count:0}]);
      expect(canOffer(s,gifts.get(id)!.definition)).toBe(false);
    }
  });
  it("失败或放弃只记录实际拍数，缺拍、伪造角色与提前结算不得点亮星冕", () => {
    const p=climb();
    for (const outcome of ["gameover","abandoned"] as const) {
      const result=settleAdventure(p,{...award("lost-"+outcome,{...first,vigilBeats:7}),outcome});
      expect(campaignOf(result.profile).vigil).toBeUndefined();
      expect(result.record.voyage?.vigilBeats).toBe(7);
      expect(result.record.voyage?.honours).toBeUndefined();
    }
    for (const delta of [{vigilBeats:undefined},{vigilBeats:8},{vigilBeats:9.1},{vigil:undefined},{tier:5 as const}])
      expect(()=>settleAdventure(p,award("fake",{...first,...delta}))).toThrow();
    expect(()=>settleAdventure(p,{...award("short",first),survivedSeconds:43})).toThrow();
    expect(()=>settleAdventure(p,award("stranger",first,"character.unlisted"))).toThrow();
    const after=settleAdventure(p,award("ok",first)).profile;
    after.campaign!.vigil!.regions.ice=1;
    expect(owns(after)).toEqual([false,false,false]);
    expect(campaignOf(after).highest).toBe(6);
  });
});
