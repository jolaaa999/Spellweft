import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSSRApp } from "vue";
import { renderToString } from "vue/server-renderer";
import { type VoyageResult } from "../src/game/expedition/ascent";
import { CHARACTERS } from "../src/hub/data/content";
import { hub, type SettlementView } from "../src/hub/state/hubStore";
import { hud } from "../src/ui/hud";
import ResultOverlay from "../src/ui/ResultOverlay.vue";

vi.mock("../src/hub/state/hubStore", () => ({
  hub: {
    session: { finalized: true, characterId: "" }, closing: false, closeError: "", lastSettlement: null,
    profile: { selectedCharacterId: "character.frostbell" },
  },
}));

const empty = { "mana-crystal": 0, "special-crystal": 0, ore: 0 };
const voyage: VoyageResult = {
  tier: 6, oath: "runes", oathMet: true, firstClear: false, newBest: false,
  sigil: "gift.wand.gilt", dual: true, duets: 2, vigil: true, vigilBeats: 9,
  seals: 3, trials: 3, opened: 3, risks: 1, honours: ["first"],
  route: ["forest", "ruins", "fungal"],
  study: [{ label: "猎印回执", points: 3 }, { label: "额外记录", points: 11 }],
};
function receipt(): SettlementView {
  return {
    outcome: "victory", kills: 2316, survivedSeconds: 508,
    grants: { "mana-crystal": 74, "special-crystal": 19, ore: 65 }, lost: { ...empty },
    researchPoints: 14, accountLevelGained: 1, characterLevelGained: 0,
    battle: { damage: 205503.1, bestCombo: 858, evolutions: 6, casts: 1450, criticals: 9278,
      hits: 19500, xp: 150000, obtained: 0 },
    relic: { id: "abyss", rank: 1, count: 87 }, forgeReady: ["月蛾孢囊"],
    readyDailies: 2, newWandNames: ["荧石短杖"], voyage: structuredClone(voyage),
  };
}
const saved = {
  phase:hud.phase, stats:hud.stats, elapsedSeconds:hud.elapsedSeconds, critical:hud.critical,
  wandName:hud.wandName, wandStash:hud.wandStash, journey:hud.journey,
};
const render = () => renderToString(createSSRApp(ResultOverlay));
const plain = (html: string) => html.replace(/<[^>]+>/g, "").replace(/\s+/g, "");

beforeEach(() => {
  hub.session.characterId = "character.emberwright";
  hub.session.finalized = true;
  hub.lastSettlement = receipt();
  hub.closing = false;
  hub.closeError = "";
  hud.phase = "victory";
  hud.journey = undefined;
  hud.elapsedSeconds = 508;
  hud.critical = { chance: .28, multiplier: 2, enemyChance: .04, enemyMultiplier: 1.6,
    outgoing: 9278, incoming: 6, peak: 59.9, labels: [] };
  hud.wandName = "学徒法杖";
  hud.wandStash = [{id:"wand.apprentice", name:"学徒法杖", equipped:true, rarity:"common", archetype:"rapid", slots:"1/2", mana:"20/20"}];
  hud.stats = { kills: 2316, level: 24, survivedSeconds: 300, finalWand: [
    { index:0, spellId:"spell.spark_bolt", name:"火花弹", kind:"projectile", manaCost:7 },
    { index:1, spellId:null, name:"", kind:"empty", manaCost:0 },
  ] };
});
afterEach(() => { Object.assign(hud, saved); });

describe("终章战果", () => {
  it.each(CHARACTERS)("只显示实际出战的 $name 和原始战斗时钟", async hero => {
    hub.session.characterId = hero.id;
    const html = await render();
    expect(html).toContain('data-weaver="' + hero.id + '"');
    expect(html).toContain(hero.portrait);
    expect(html).toContain(hero.name);
    expect(html.match(/8:28/g)).toHaveLength(2);
    expect(html).not.toContain("5:00");
    for (const other of CHARACTERS.filter(row=>row.id!==hero.id)) expect(html).not.toContain(other.portrait);
    expect(html.match(/<button\b/g)).toHaveLength(2);
    expect(html).toContain('aria-modal="true"');
    expect(html).toContain('aria-label="击败最终Boss"');
  });

  it("九拍双猎、永久奖励、最终配杖、暴击和连杀分别取真实来源", async () => {
    const before = JSON.stringify(hub.lastSettlement);
    const html = await render(), text = plain(html);
    for (const needle of ["星冕守印9/9","双猎2/2","获得星印「落日花冠」","低语森林›残响遗迹›菌潮秘境",
      "猎印3/3","踏盘3","宝箱3","冒险开箱1","魔晶+74","矿石+65","结晶+19","研究点+14",
      "猎印回执+3","额外记录+11","造成暴击9278次","受到暴击6次","有效伤害205,503",
      "最高连杀858","夜潮星螺触发87次","学徒法杖","火花弹","空槽位","2份奖励待领取","月蛾孢囊","荧石短杖"]) {
      expect(text,needle).toContain(needle);
    }
    expect(html).not.toContain('data-loss=');
    expect(html).not.toContain("下一局提示");
    expect(JSON.stringify(hub.lastSettlement)).toBe(before);
  });

  it("阵亡保留真实损耗与部分守印，不能把已获上一拍写成首通", async () => {
    hud.phase = "gameover";
    hub.lastSettlement = {
      ...receipt(), outcome:"gameover", grants:{...empty,ore:3}, lost:{...empty,ore:4,"special-crystal":1},
      voyage:{...voyage,vigilBeats:7,honours:undefined,oathMet:false}, newWandNames:undefined,
    };
    const html = await render(), text = plain(html);
    expect(text).toContain("生命归零");
    expect(text).toContain("星冕守印7/9");
    expect(text).toContain("离阵");
    expect(text).toContain("矿石+3");
    expect(text).toContain("矿石遗失-4");
    expect(text).toContain("结晶遗失-1");
    expect(text).not.toContain("获得星印");
    expect(text).not.toContain("新入藏");
    expect(text).toContain("重新挑战");
    expect(html).toContain('aria-label="阵亡"');
  });

  it("旧档缺少行程或角色时保留徽章和结算，不伪造人物", async () => {
    hub.session.characterId = "character.legacy";
    hub.lastSettlement = { ...receipt(), voyage:undefined };
    const html = await render();
    expect(html).not.toContain("data-weaver");
    expect(html).not.toContain("voyage-ribbon");
    expect(html).not.toContain("研究点明细");
    expect(html).toContain("badge-art");
    expect(plain(html)).toContain("研究点+14");
  });

  it("入账中锁住两枚动作，失败后只能重试保存，正文无新增焦点站", async () => {
    hub.session.finalized = false;
    hub.lastSettlement = null;
    hub.closing = true;
    const pending = await render();
    expect(pending.match(/<button[^>]*\bdisabled\b/g)).toHaveLength(2);
    expect(pending).toContain("正在保存本局成果");
    hub.closing = false;
    hub.closeError = "未能写入档案";
    const failed = await render();
    expect(failed).toContain('role="alert"');
    expect(failed).toContain("未能写入档案");
    expect(failed).toContain("重试保存本局");
    expect(failed.match(/<button[^>]*\bdisabled\b/g)).toHaveLength(1);
    expect(failed.slice(failed.indexOf('class="result-body"'),failed.indexOf('class="footer"'))).not.toContain("<button");
    expect(failed).not.toContain("永久收益");
  });
});
