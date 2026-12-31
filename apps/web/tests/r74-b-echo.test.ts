import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSSRApp, type Ref } from "vue";
import { renderToString } from "vue/server-renderer";
import { vec3 } from "@spellweft/combat-core";
import { CROUPIER_WAND } from "@spellweft/game-data";
import { gifts } from "../src/game/draft/gifts";
import { slotViews } from "../src/game/presentation/loadout";
import { settleAdventure } from "../src/hub/adapters/progressionAdapter";
import { createInitialProfile } from "../src/hub/data/content";
import { hub, retrySettlement, returnToHub, startNewRunFromResult } from "../src/hub/state/hubStore";
import { nav } from "../src/hub/state/navigation";
import { trialSession, closeTrial, trySpells } from "../src/hub/state/trySpell";
import { studyFromResult } from "../src/hub/trial/resultStudy";
import { trialSetup, SpellTrial } from "../src/hub/trial/trial";
import SpellCourt from "../src/hub/trial/SpellCourt.vue";
import { hud, type HudRunTrait, type HudStatsView } from "../src/ui/hud";
import ResultOverlay from "../src/ui/ResultOverlay.vue";

vi.mock("../src/hub/state/hubStore", async () => {
  const { reactive } = await import("vue");
  return {
    hub: reactive({session:{}, restore:{active:false}}),
    returnToHub: vi.fn(), retrySettlement: vi.fn(), startNewRunFromResult: vi.fn(),
  };
});

const weaver = "character.frostbell";
const spells = ["spell.icicle", null, "spell.spark", null];
const perks = ["gift.evolution.split.icicle", "gift.wand.prism", "gift.hero.dash", "gift.skill.twin", "gift.talent.arc"];
function gift(id: string, active=true): HudRunTrait {
  const { definition, face, forecast } = gifts.get(id)!;
  return { id, name: definition.name, description: definition.description, trait: face, forecast, active, status:"本局" };
}
function finalWand(): HudStatsView {
  return {
    level:24, kills:292, survivedSeconds:247, finalWand: slotViews(spells, 4),
    wand: {
      ...CROUPIER_WAND, id:"wand.drop.test", name:"林间拾起的法杖",
      manaMax:273, manaRegen:47, alwaysCast:[null, "spell.spark_bolt", null, null],
    },
  };
}
function traits() {
  return [...perks.map(id=>gift(id)), gift("gift.potion.flare"), gift("gift.wand.echo",false),
    gift("gift.evolution.split.fireball"), gift(perks[0])];
}

async function bindings<T>(view:unknown, props:object={}): Promise<T> {
  const component = view as { setup(props:object, context:object):T };
  let state!: T;
  await renderToString(createSSRApp({
    setup() {
      state = component.setup(props, {expose() {}});
      return () => null;
    },
  }));
  return state;
}

afterEach(() => {
  closeTrial();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("结算试演只读副本", () => {
  it("拾取杖保留洗牌、常驻空位和最终属性，试射不能反写正式战果或下一次还原", () => {
    const stats = finalWand(), acquired = traits();
    const before = JSON.stringify({stats, acquired});
    const study = studyFromResult(stats, weaver, acquired).study!;
    expect(study.origin).toEqual({level:24, characterId:weaver, traits:perks});
    expect(study.spotlight?.name).toBeTruthy();
    expect(study.wand).toEqual(stats.wand);
    expect(study.wand.alwaysCast).not.toBe(stats.wand!.alwaysCast);
    trySpells(study.slots, study.wand, study.origin);
    const session = trialSession.value!;
    study.origin.traits.pop();
    study.wand.alwaysCast![1] = null;
    study.slots[0] = null;
    expect(session.origin?.traits).toEqual(perks);
    const {mode, wand, slots, assisted} = trialSetup(session);
    expect(assisted).toBe(false);
    expect(wand).toEqual(stats.wand);
    expect(slots).toEqual(spells);
    const trial = new SpellTrial(mode, wand, slots, session.origin!.traits, weaver, session.origin!.level, true);
    expect(trial.studyLevel).toBe(24);
    expect(trial.state.run.progressionEnabled).toBe(false);
    expect(trial.step(vec3(1,0,0),true).some(event => event.type === "cast")).toBe(true);
    trial.state.weapon.wand.alwaysCast![1] = null;
    trial.state.weapon.build.slots[0] = null;
    expect(trialSetup(session)).toMatchObject({slots:spells, wand:stats.wand});
    expect(JSON.stringify({stats, acquired})).toBe(before);
  });

  it("记录不全、角色未知或无法施法时不补一张假牌", () => {
    const stats = finalWand();
    const choose = (partial: Partial<HudStatsView>) => studyFromResult({...stats, ...partial}, weaver, traits());
    expect(studyFromResult(stats,"character.unknown",traits()).study).toBeUndefined();
    expect(choose({wand:undefined}).study).toBeUndefined();
    expect(choose({finalWand:slotViews(["spell.unknown"],4)}).study).toBeUndefined();
    expect(choose({wand:{...stats.wand!, alwaysCast:["spell.unknown"]}}).study).toBeUndefined();
    expect(choose({finalWand:slotViews([],4), wand:{...stats.wand!, alwaysCast:[]}}).reason).toContain("大厅");
  });

  it("对照、清空、换角色及降阶后，能还原最初的装备、加持与高等级", async () => {
    const session = studyFromResult(finalWand(),weaver,traits()).study!;
    const before = JSON.stringify(session);
    const props = {session, quality:"low" as const, characterId:"character.emberwright"};
    const html = await renderToString(createSSRApp(SpellCourt, props));
    expect(html).toContain('data-origin-level="24"');
    expect(html).toContain("24 级 · 本局");
    expect(html).toContain("还原本局");
    expect(html).toContain("关闭加持");
    const court = await bindings<{
      setupTrial(): SpellTrial; atOrigin: Ref<boolean>; active: Ref<string[]>;
      caster: Ref<string>; studyLevel: Ref<number>; compare():void; empty():void; restoreStart():void;
    }>(SpellCourt, props);
    expect(court.atOrigin.value).toBe(true);
    expect(court.setupTrial().caster).toBe(weaver);
    court.compare();
    expect(court.active.value).toEqual([]);
    court.empty();
    court.caster.value = "character.stormcaller";
    court.studyLevel.value = 3;
    expect(court.atOrigin.value).toBe(false);
    court.restoreStart();
    const reset = court.setupTrial();
    expect(reset.caster).toBe(weaver);
    expect(reset.studyLevel).toBe(24);
    expect(reset.state.weapon.build.slots).toEqual(spells);
    expect(court.active.value).toEqual(perks);
    expect(court.atOrigin.value).toBe(true);
    expect(JSON.stringify(session)).toBe(before);
  });
});

const renderResult = () => renderToString(createSSRApp(ResultOverlay));
const controls = () => bindings<{practice(): Promise<void>}>(ResultOverlay);

describe("战果到试法庭的单向交接", () => {
  const oldHud = {
    phase:hud.phase, entering:hud.entering, finale:hud.finale, stats:hud.stats,
    traits:hud.traits, wandName:hud.wandName,
  };
  const oldNav = {path:nav.path, modal:nav.modal};
  const runId = "run.spell-court";
  function prepare(outcome: "victory" | "gameover") {
    const stats = finalWand();
    const result = settleAdventure(createInitialProfile("试演", null, "local"), {
      runId, outcome, characterId:weaver, startedAt:Date.now()-247000,
      kills:stats.kills, level:stats.level, survivedSeconds:stats.survivedSeconds, unusedPotions:0,
    });
    hub.profile = result.profile;
    Object.assign(hub.session, {
      active:true, finalized:true, suspended:false, characterId:weaver,
      runId:"slot.legacy", summary:{adventureRunId:runId},
    });
    hub.lastSettlement = {
      outcome, kills:stats.kills, survivedSeconds:stats.survivedSeconds,
      grants:result.receipt!.granted, lost:result.receipt!.lost,
      researchPoints:result.researchPoints, accountLevelGained:result.accountLevelGained,
      characterLevelGained:result.characterLevelGained,
    };
    Object.assign(hud, { phase:outcome, entering:false, finale:undefined, stats, traits:traits(), wandName:stats.wand!.name });
  }
  beforeEach(() => {
    vi.stubGlobal("document", {querySelector:()=>null});
    vi.stubGlobal("window", {clearTimeout:vi.fn()});
    Object.assign(hub,{closing:false, closeError:"", phase:"game", gameVisible:true});
    Object.assign(nav,{path:"/game", modal:null});
    prepare("gameover");
    vi.mocked(returnToHub).mockImplementation(() => {
      hub.session.active=false;
      hub.session.summary=null;
      hub.gameVisible=false;
      hub.lastSettlement=null;
      hub.phase="menu";
      nav.path="/menu";
    });
  });
  afterEach(() => { Object.assign(hud,oldHud); Object.assign(nav,oldNav); });

  it.each(["victory","gameover"] as const)("已入账的 %s 仅离场一次，等待清理后才打开，退出即丢弃", async outcome => {
    prepare(outcome);
    const before = JSON.stringify(hub.profile);
    const html = await renderResult();
    expect(html.match(/<button\b/g)).toHaveLength(3);
    expect(html).toContain("带入试法庭");
    expect(html).toContain("常驻");
    expect(html).toContain("重置次数");
    const result = await controls();
    const entering = result.practice();
    const repeated = result.practice();
    expect(returnToHub).toHaveBeenCalledOnce();
    expect(trialSession.value).toBeNull();
    await Promise.all([entering, repeated]);
    expect(trialSession.value).toMatchObject({
      slots:spells, wand:finalWand().wand, origin:{characterId:weaver, level:24, traits:perks},
    });
    expect(retrySettlement).not.toHaveBeenCalled();
    expect(startNewRunFromResult).not.toHaveBeenCalled();
    closeTrial();
    expect(trialSession.value).toBeNull();
    expect(JSON.stringify(hub.profile)).toBe(before);
  });

  it("保存中、失败、错局或胜负不一致时都不能带入", async () => {
    const result = await controls();
    for (const invalidate of [
      () => { hub.session.finalized=false; },
      () => { hub.closing=true; },
      () => { hub.closeError="材料核算失败"; },
      () => { hub.session.summary=null; },
      () => { hud.phase="victory"; hub.lastSettlement!.outcome="victory"; },
    ]) {
      hub.closing=false; hub.closeError="";
      prepare("gameover");
      invalidate();
      const html = await renderResult();
      expect(html).not.toContain("带入试法庭");
      expect(html).toContain("返回遗迹大厅");
      if (hub.closeError) expect(html).toContain("重试保存本局");
      await result.practice();
    }
    expect(returnToHub).not.toHaveBeenCalled();
    expect(trialSession.value).toBeNull();
  });

  it("大厅拒绝离场时允许再试，已切换页面时不抢占当前页面", async () => {
    hub.session.summary=null;
    hub.session.runId=runId;
    const result = await controls();
    vi.mocked(returnToHub).mockImplementationOnce(() => {});
    await result.practice();
    expect(trialSession.value).toBeNull();
    const entering = result.practice();
    nav.path="/characters";
    await entering;
    expect(returnToHub).toHaveBeenCalledTimes(2);
    expect(trialSession.value).toBeNull();
  });
});
