import { describe, expect, it, vi } from "vitest";
import { createSSRApp } from "vue";
import { renderToString } from "vue/server-renderer";
import {
  applyUpgrade, drainEvents, pauseRun, resumeRun, spawnSkillProjectile, updateSpawner, vec3,
  type CombatEvent, type CombatState, type EnemyState, type InputCommand,
} from "@spellweft/combat-core";
import { adopt, createRig, FIXED_DT } from "./support";
import { ADVENTURE_REWARDS } from "../src/game/draft/gifts";
import { adventureSpawn } from "../src/game/draft/waves";
import { stepAdventure } from "../src/game/draft/adventure";
import { startSigil } from "../src/game/expedition/startSigil";
import { validChoice, type AscentChoice } from "../src/game/expedition/ascent";
import { eliteId, eliteTip, isExpeditionElite } from "../src/game/expedition/elites";
import { echoEnemyId } from "../src/game/expedition/duet";
import { beforeJourneyStep, recordHunt, useSite, type JourneyPort } from "../src/game/expedition/runtime";
import { beginExpedition, captureExpedition, expedition, restoreExpedition, seals, voyageFacts } from "../src/game/expedition/progress";
import { readJourney, routePois } from "../src/game/expedition/readout";
import { walkingMap } from "../src/game/expedition/layout";
import { hud } from "../src/ui/hud";
import DuetStrip from "../src/ui/battleHud/DuetStrip.vue";

const dual: AscentChoice = { tier: 3, oath: "risk", dual: true };
const idle: InputCommand = { moveX: 0, moveZ: 0, dash: false, cast: {
  mode: "manual", aimSource: "none", wantsToFire: false, targetId: null, aimDirection: null,
} };
type Death = Extract<CombatEvent, { type: "enemy-died" }>;
const isDeath = (e: CombatEvent): e is Death => e.type === "enemy-died";

function choose(s: CombatState) {
  for (let i = 0; i < 20 && s.run.phase === "levelup"; i++) {
    if (!applyUpgrade(s, s.run.offer![0].id).ok) throw Error("选择升级失败");
  }
}

/** 用直接瞄准的真实技能弹击杀。飞行、命中、扣血和死亡事件都由战斗入口生成。 */
function volley(s: CombatState, ...actors: EnemyState[]) {
  choose(s);
  for (const enemy of actors) {
    spawnSkillProjectile(s, {
      spellId: "spell.icicle", element: "ice", origin: { ...enemy.position, y: .74 },
      direction: vec3(1, 0, 0), speed: 15, damage: enemy.maxHp * 4, radius: .16,
      lifetime: 1, explosion: null,
    });
  }
  stepAdventure(s, idle, FIXED_DT);
  return s.events.filter(isDeath);
}

function game(choice: AscentChoice = dual, seed = 20261027) {
  const rig = createRig({ radius: 2, runSeed: seed, seedInput: "spellweft-" + seed });
  const { combat, world } = rig.target;
  combat.spawn = adventureSpawn();
  combat.upgradePool = ADVENTURE_REWARDS;
  combat.critical = { incoming: 0, outgoing: 0, peak: 0 };
  startSigil(combat, "character.emberwright", choice);
  beginExpedition(combat, world, choice);
  const loot: Parameters<JourneyPort["loot"]>[0][] = [];
  const messages: string[] = [];
  const notes: Record<string, number> = {};
  rig.target.readKit = () => ({ sightings: notes, mods: {}, potions: 0 });
  const port: JourneyPort = {
    get world() { return rig.target.world; },
    message: text => messages.push(text), loot: entries => loot.push(entries), ambush: n => n,
    keepEnemies: () => new Set<number>(),
    arrive(camp) {
      const { x, z } = camp.landing;
      rig.target.world.ensureAround(x, z, 2);
      rig.target.combat.player.position = vec3(x, 0, z);
      return true;
    },
  };
  function approach(kind: "hunt" | "gate", path = 0) {
    const s = rig.target.combat;
    choose(s);
    const j = expedition(s)!;
    const site = j.camp.sites.filter(site => site.kind === kind)[path]!;
    if (kind === "hunt") {
      // 仅省去清群等待。使用真实远征时钟、站点、生成与领取路径。
      s.time += 240; s.run.elapsed += 240; s.tick += 14400; s.run.tick += 14400;
    }
    s.player.position = vec3(site.x, 0, site.z);
    expect(useSite(s, "use", port)).toBe(true);
  }
  function drain() {
    const s = rig.target.combat;
    const receipts: boolean[] = [];
    for (const event of drainEvents(s).filter(isDeath)) {
      notes[event.definitionId] = (notes[event.definitionId] ?? 0) + 1;
      receipts.push(recordHunt(s, event, port));
    }
    return receipts;
  }
  function first(path = 0) {
    approach("hunt");
    const j = expedition(combat)!;
    const hunter = combat.enemies.find(e => e.id === j.eliteId)!;
    expect(combat.enemies.filter(e => isExpeditionElite(e.definitionId))).toHaveLength(1);
    expect(echoEnemyId(combat)).toBeUndefined();
    volley(combat, hunter);
    expect(drain()).toEqual([true]);
    expect(loot[0]).toEqual([{ id: "ore", count: 3 }, { id: "mana-crystal", count: 2 }, { id: "special-crystal", count: 1 }]);
    approach("gate", path);
  }
  function pair() {
    const s = rig.target.combat;
    const j = expedition(s)!;
    const main = s.enemies.find(e => e.id === j.eliteId)!;
    const echo = s.enemies.find(e => e.id === echoEnemyId(s))!;
    expect(main.isBoss || echo.isBoss || s.boss.spawned).toBe(false);
    expect(main.definitionId).toBe(eliteId(j.route.at(-1)!));
    expect(echo.definitionId).toBe(eliteId(j.route.at(-2)!));
    expect(echo.id).toBe(main.id + 1);
    expect(echo.name).toContain("残影");
    expect(echo.color).not.toBe(main.color);
    expect(echo.maxHp).toBe(Math.round(main.maxHp * .4));
    expect(echo.attacks.length).toBeGreaterThanOrEqual(4);
    return { main, echo };
  }
  async function restore() {
    const saved = await rig.service.saveNow("manual");
    if (!saved.ok) throw Error("双猎快照保存失败");
    const result = await rig.service.loadLatest();
    if (!result.ok || !result.restored) throw Error("双猎快照恢复失败");
    adopt(rig, result.restored);
    return rig.target.combat;
  }
  return { rig, s: combat, port, first, pair, approach, notes, messages, drain, loot, restore };
}

describe("双猎 · 只在两名猎物都死亡时封印", () => {
  it.each([false, true])("先击杀残影=%s，另一边仍活动且首杀不发奖，血条与追踪指向幸存者", echoFirst => {
    const g = game();
    g.first();
    g.approach("hunt");
    const { main, echo } = g.pair();
    const { s, port, loot } = g;
    const first = echoFirst ? echo : main, second = echoFirst ? main : echo;
    const j = expedition(s)!;
    expect(voyageFacts(s)).toMatchObject({ dual: true, duets: 0, seals: 1 });
    const event = volley(s, first).find(t => t.enemyId === first.id)!;
    expect(g.drain()).toEqual([false]);
    expect(seals(j)).toBe(1);
    expect(loot).toHaveLength(1);
    expect(recordHunt(s, event, port)).toBe(false);
    expect(echoEnemyId(s)).toBe(echoFirst ? undefined : echo.id);
    const ui = readJourney(s, port.world)!;
    expect(ui.mode).toBe("duel");
    expect(ui.title).toBe(second.name);
    expect(ui.duelPair?.find(e => e.beaten)?.id).toBe(first.id);
    expect(ui.duelPair?.find(e => e.focus)?.id).toBe(second.id);
    expect(ui.hint).toBe(eliteTip(echoFirst ? j.camp.biome : j.route[0]));
    const pin = routePois(s, port.world).find(p => p.kind === "exp_hunt");
    expect(pin).toMatchObject({ worldX: second.position.x, worldZ: second.position.z, label: second.name });
    g.approach("gate");
    expect(expedition(s)).toBe(j);
    expect(j.summoned).toBe(false);
    const final = volley(s, second).find(t => t.enemyId === second.id)!;
    expect(g.drain()).toEqual([true]);
    expect(recordHunt(s, final, port)).toBe(false);
    expect(j.huntIds[1]).toBe(main.id);
    expect(voyageFacts(s)).toMatchObject({ dual: true, duets: 1, seals: 2 });
    expect(loot).toHaveLength(2);
    expect(loot[1]).toEqual([{ id: "ore", count: 6 }, { id: "mana-crystal", count: 6 }, { id: "special-crystal", count: 4 }]);
    expect(readJourney(s, port.world)?.duelPair).toBeUndefined();
    expect(s.boss.spawned).toBe(false);
    expect(() => restoreExpedition(s, captureExpedition(s), port.world, g.notes)).not.toThrow();
  }, 20_000);

  it.each([false, true])("同一步双杀，反序消费=%s，三站共五次精英击杀、三枚猎印，实际击败守卫才胜利", reverse => {
    const g = game({ tier: 6, oath: null, dual: true }, reverse ? 20276865 : 20261027);
    const { s, port, loot } = g;
    g.first(Number(reverse));
    for (let rank = 2; rank <= 3; rank++) {
      g.approach("hunt");
      const { main, echo } = g.pair();
      const j = expedition(s)!;
      const walk = walkingMap(port.world, s.player.position);
      expect(walk.cost(main.position.x, main.position.z)).toBeGreaterThan(0);
      expect(walk.cost(echo.position.x, echo.position.z)).toBeGreaterThan(0);
      const deaths = volley(s, main, echo);
      expect(deaths).toHaveLength(2);
      if (reverse) deaths.reverse();
      expect(deaths.map(e => recordHunt(s, e, port))).toEqual([false, true]);
      expect(g.drain()).toEqual([false, false]);
      expect(loot).toHaveLength(rank);
      expect(j.huntIds.at(-1)).toBe(main.id);
      expect(voyageFacts(s)).toMatchObject({ seals: rank, duets: rank - 1 });
      expect(j.summoned || s.run.bossDefeated || s.boss.spawned).toBe(false);
      const old = captureExpedition(s)!;
      expect(() => restoreExpedition(s, old, port.world, g.notes)).not.toThrow();
      g.approach("gate");
    }
    const j = expedition(s)!;
    expect(j.summoned).toBe(true);
    expect(j.route.map(region => g.notes[eliteId(region)])).toEqual([2,2,1]);
    expect(loot[2]).toEqual([{ id: "ore", count: 9 }, { id: "mana-crystal", count: 7 }, { id: "special-crystal", count: 5 }]);
    expect(s.run.phase).toBe("playing");
    updateSpawner(s, FIXED_DT);
    const boss = s.enemies.find(e => e.isBoss)!;
    expect(boss.definitionId).toBe("enemy.guardian");
    volley(s, boss);
    expect(s.run.phase).toBe("victory");
    expect(s.events.filter(e=>e.type==="victory")).toHaveLength(1);
  }, 30_000);

  it("星蚀 II 及以下不可强开，未选双猎的星蚀 VI 仍只出生一个本体",()=>{
    for (const tier of [0,1,2]) expect(validChoice({tier,oath:null,dual:true})).toBe(false);
    expect(validChoice({tier:3,oath:null,dual:false})).toBe(false);
    const g=game({tier:6,oath:null});
    g.first(); g.approach("hunt");
    expect(g.s.enemies.filter(e=>e.alive && isExpeditionElite(e.definitionId))).toHaveLength(1);
    expect(captureExpedition(g.s)).not.toHaveProperty("pairs");
    expect(voyageFacts(g.s)).not.toHaveProperty("duets");
    expect(()=>restoreExpedition(g.s,{...captureExpedition(g.s)!,pairs:[]},g.port.world,g.notes)).toThrow();
  },20_000);

  it("站位不足不生成半组，解围后同一猎场可以重试",()=>{
    const g=game();
    g.first();
    const id=g.s.nextEnemyId;
    const blocked=vi.spyOn(g.port.world,"isTileStandable").mockReturnValue(false);
    try { g.approach("hunt"); } finally { blocked.mockRestore(); }
    expect(g.s.nextEnemyId).toBe(id);
    expect(expedition(g.s)?.eliteId).toBeNull();
    expect(g.messages.at(-1)).toContain("先清出空位");
    g.approach("hunt");
    g.pair();
  },20_000);
});

describe("双猎 · 冻结、续玩与验真", () => {
  it.each([false, true])("首杀后保存，残影先倒下=%s，幸存一方保持原状态，再次读档不重领", async echoFirst => {
    const g = game();
    g.first(); g.approach("hunt");
    const { main, echo } = g.pair();
    const first = echoFirst ? echo : main, survivor = echoFirst ? main : echo;
    const hit = volley(g.s, first).find(e=>e.enemyId===first.id)!;
    g.drain();
    choose(g.s);
    beforeJourneyStep(g.s, FIXED_DT, g.port);
    const clock = [...survivor.ai.cooldowns];
    const health = survivor.hp;
    const copy = await g.restore();
    expect(copy).not.toBe(g.s);
    expect(echoEnemyId(copy)).toBe(echoFirst ? undefined : echo.id);
    expect(readJourney(copy, g.port.world)?.duelPair?.find(m=>m.focus)?.id).toBe(survivor.id);
    expect(recordHunt(copy, hit, g.port)).toBe(false);
    expect(g.loot).toHaveLength(1);
    const foe = copy.enemies.find(e => e.id === survivor.id)!;
    expect(foe.hp).toBe(health);
    expect(foe.ai.cooldowns).toEqual(clock);
    const last = volley(copy, foe).find(e => e.enemyId === foe.id)!;
    expect(g.drain()).toEqual([true]);
    expect(g.loot).toHaveLength(2);
    expect(voyageFacts(copy)?.duets).toBe(1);
    const after = await g.restore();
    expect(recordHunt(after, last, g.port)).toBe(false);
    expect(g.loot).toHaveLength(2);
    expect(voyageFacts(after)).toMatchObject({ seals: 2, duets: 1 });
    expect(g.notes[echo.definitionId]).toBe(2);
  }, 30_000);

  it.each(["queued","half","complete"] as const)("同帧击破的事件队列在 %s 时存读，尚未消费的事件只推进一次", async state=>{
    const g = game();
    g.first(); g.approach("hunt");
    const { main, echo } = g.pair();
    const deaths = volley(g.s, main, echo);
    expect(deaths).toHaveLength(2);
    if (state !== "queued") expect(recordHunt(g.s,deaths[0],g.port)).toBe(false);
    if (state === "complete") expect(recordHunt(g.s,deaths[1],g.port)).toBe(true);
    const queued = captureExpedition(g.s)!;
    // 两次还在事件队列中的死亡均可核验，不要求它们先进入图鉴。
    expect(() => restoreExpedition(g.s,queued,g.port.world)).not.toThrow();
    const copy = await g.restore();
    expect(copy.events.filter(isDeath)).toHaveLength(2);
    expect(g.drain()).toEqual(state === "complete" ? [false,false] : [false,true]);
    expect(g.loot).toHaveLength(2);
    expect(g.notes).toMatchObject({[main.definitionId]:1,[echo.definitionId]:2});
    expect(() => restoreExpedition(copy,captureExpedition(copy),g.port.world,g.notes)).not.toThrow();
    expect(voyageFacts(copy)?.duets).toBe(1);
  },30_000);

  it("半场缺失、伪造残影和普通怪冒名均不能消除剩余猎物",()=>{
    const g = game();
    g.first(); g.approach("hunt");
    const { main,echo } = g.pair();
    const {s,port,notes} = g;
    const saved = captureExpedition(s)!;
    const reject = (change: (v: typeof saved)=>void) => {
      const data = structuredClone(saved);
      change(data);
      expect(()=>restoreExpedition(s,data,port.world,notes)).toThrow();
    };
    reject(v=>{ delete v.pairs; });
    reject(v=>{ delete v.ascent!.dual; });
    reject(v=>{ v.pairs![0].echo = main.id; });
    reject(v=>{ v.pairs![0].primary++; });
    reject(v=>{ v.pairs![0].echoDown = true; });
    reject(v=>{ v.pairs![0].startKills++; });
    reject(v=>{ v.pairs!.push(v.pairs![0]); });
    expect(()=>restoreExpedition(s,saved,port.world,{...notes,[echo.definitionId]:2})).toThrow();
    const fake: Death = { type:"enemy-died",definitionId:echo.definitionId,enemyId:echo.id,
      position:{...echo.position},xp:echo.xp };
    s.run.kills++;
    expect(recordHunt(s,fake,port)).toBe(false);
    s.events.push(fake);
    expect(()=>restoreExpedition(s,saved,port.world,notes)).toThrow();
    drainEvents(s);
    s.enemies = s.enemies.filter(e=>e.id!==echo.id);
    expect(recordHunt(s,fake,port)).toBe(false); // 只移除活体，没有真实死亡
    expect(()=>restoreExpedition(s,saved,port.world,notes)).toThrow();
    s.enemies.push(echo);
    echo.definitionId = "enemy.slime";
    expect(()=>restoreExpedition(s,saved,port.world,notes)).toThrow();
    echo.definitionId = fake.definitionId;
    expect(()=>restoreExpedition(s,saved,port.world,notes)).not.toThrow();
    const hit = volley(s,echo).find(e=>e.enemyId===echo.id)!;
    expect(recordHunt(s,{...hit,definitionId:main.definitionId},port)).toBe(false);
    s.events.push({...hit});
    expect(()=>restoreExpedition(s,saved,port.world,notes)).toThrow();
    s.events.pop();
    expect(g.drain()).toEqual([false]);
    expect(g.loot).toHaveLength(1);
    const first = captureExpedition(s)!;
    expect(()=>restoreExpedition(s,first,port.world)).toThrow();
    expect(()=>restoreExpedition(s,first,port.world,{...notes,[echo.definitionId]:1})).toThrow();
    expect(()=>restoreExpedition(s,first,port.world,notes)).not.toThrow();
    first.pairs![0].echoDown=false;
    expect(()=>restoreExpedition(s,first,port.world,notes)).toThrow();
  },20_000);

  it("暂停时冷却不动，已承诺的前摇完整保留，另一方推迟起手；两条血量、护盾和警示均可读",async()=>{
    const g = game();
    g.first(); g.approach("hunt");
    const { s } = g;
    const { main,echo } = g.pair();
    beforeJourneyStep(s,FIXED_DT,g.port);
    s.time += 3; s.run.elapsed += 3;
    beforeJourneyStep(s,FIXED_DT,g.port);
    s.time += .8; s.run.elapsed += .8;
    main.windupDuration=1;
    main.windupTimer=.5;
    main.critical=true;
    main.ai.attackSpecId=main.attacks[0].id;
    echo.ai.cooldowns.fill(0);
    pauseRun(s);
    beforeJourneyStep(s,FIXED_DT,g.port);
    expect(echo.ai.cooldowns.every(n=>n===0)).toBe(true);
    resumeRun(s);
    beforeJourneyStep(s,FIXED_DT,g.port);
    expect(echo.ai.cooldowns.every(n=>n>0)).toBe(true);
    expect(main.windupTimer).toBe(.5);
    const previous=hud.journey;
    try {
      hud.journey=readJourney(s,g.port.world);
      const html=await renderToString(createSSRApp(DuetStrip));
      expect(html).toContain("双猎");
      expect(html).toContain(main.name);
      expect(html).toContain(echo.name);
      expect(html).toContain("暴击");
      expect(html.match(/data-duet="/g)).toHaveLength(2);
      expect(html.match(/data-guard-phase="active"/g)).toHaveLength(2);
      expect(html.match(/role="progressbar"/g)).toHaveLength(4);
      hud.journey=undefined;
      expect(await renderToString(createSSRApp(DuetStrip))).not.toContain("duet-strip");
    } finally { hud.journey=previous; }
  },20_000);
});
