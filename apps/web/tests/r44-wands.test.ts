import { GameApp as TestEngine } from "../src/game/GameApp";
import { countItem } from "@spellweft/progression-core";
import { nextTick } from "vue";
import { hud } from "../src/ui/hud";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createWandState } from "@spellweft/spell-core";
import { generateWandLoot, SPELLS, WANDS } from "@spellweft/game-data";
import { PLAYER_DEFAULTS } from "@spellweft/combat-core";
import { CHARACTERS, createInitialProfile, grantRunWands, normalizeProfile, wandById } from "../src/hub/data/content";
import { freezeWandBoot, runWandRewards, type WandRun } from "../src/hub/data/wandCollection";
import { settleAdventure } from "../src/hub/adapters/progressionAdapter";
import { createSpellWandProvider, type SpellWandSnapshot } from "../src/game/save/providers/spellWand";
import { runIdFor, type SaveTarget } from "../src/game/save/types";
import type { GameBootOptions } from "../src/game/GameApp";

const env = vi.hoisted(() => ({
  restored: undefined as WandRun | undefined,
  failProfile: false, deletes: 0, failCleanup: false,
  conflict: false, fresh: undefined as ReturnType<typeof createInitialProfile> | undefined,
  boot: undefined as GameBootOptions | undefined, runId: "run.439", phase: "playing", slots: ["spell.spark"],
}));
vi.mock("../src/game/GameApp", () => ({
  GameApp: class {
    constructor(_canvas: unknown, options: GameBootOptions) { env.boot = options; }
    getRegionInfo() { return { regionLabel: "森林", biomeId: "forest", locations: [] }; }
    getRunPhase() { return env.phase; }
    getRunSummary() {
      return {
        phase: env.phase, kills: 2, survivedSeconds: 22, level: 1, potionsLeft: 0,
        adventureRunId: env.restored?.runId ?? env.runId,
        startingWand: env.restored?.start,
        wandRewards: env.restored
          ? env.restored.pickups.map((entry) => ({ ...entry, slots: env.slots }))
          : [reward(env.runId, env.slots)],
      };
    }
    async getSaveRunId() { return "run.spellweft-20261027:owner:hub.local"; }
    async discardRunSave() { env.deletes++; return !env.failCleanup; }
    applyQuality() {}
    dispose() {}
  },
}));
vi.mock("../src/hub/state/navigation", () => ({ navigateTo() {} }));
vi.mock("../src/hub/state/hubAudio", () => ({ setHubVolume() {} }));
// 档案适配器和冒险索引使用相同的无磁盘前提，不能把真实 IndexedDB 缺失误当作空库。
vi.mock("../src/hub/adapters/adventureProbe", async importActual => {
  const probe = await importActual<typeof import("../src/hub/adapters/adventureProbe")>();
  const { MemorySaveStorage } = await import("@spellweft/save-core");
  const storage = new MemorySaveStorage();
  return {
    ...probe,
    probeAdventureSave: () => probe.probeAdventureSave({ storage }),
  };
});
vi.mock("../src/hub/adapters/saveAdapter", async importActual => ({
  ...await importActual<typeof import("../src/hub/adapters/saveAdapter")>(),
  createSaveAdapter: async () => ({
    runId: "hub.local", load: async () => env.fresh ?? null,
    save: async () => {
      if (env.conflict) {
        env.conflict = false;
        return { ok:false, code:"revision-conflict", message:"档案发生变化" };
      }
      return env.failProfile ? { ok:false, message:"quota-exceeded" } : { ok:true };
    },
  }),
}));
const store = await import("../src/hub/state/hubStore");

const profile = () => createInitialProfile("点灯人", null, "local");
const recipe = { seed: 183, locationId: "ruin-556", kind: "arcane_ruin", biome: "ruins", danger: 3 };
const loot = generateWandLoot(recipe);
const pickup = (runId: string) => ({ recipe, templateId: loot.id, runWandId: runId + ":" + loot.id });
const reward = (runId: string, slots = ["spell.spark"]) => ({ ...pickup(runId), slots });
function settle(base: ReturnType<typeof profile>, runId: string, outcome: "victory" | "gameover" | "abandoned") {
  return settleAdventure(base, {
    runId, outcome, survivedSeconds: 21, kills: 5, level: 2, characterId: base.selectedCharacterId,
    startedAt: 100, unusedPotions: 0,
  }).profile;
}

describe("永久法杖收藏", () => {
  it("大厅角色基础生命与法力来自实际开局定义", () => {
    expect(CHARACTERS[0].base.health).toBe(PLAYER_DEFAULTS.maxHp);
    expect(CHARACTERS[0].base.mana).toBe(WANDS["wand.apprentice"].manaMax);
  });

  it("旧档按原模板和胜场补齐，已有选中项不丢，重复迁移不复制", () => {
    const old = profile();
    delete old.wandCollection;
    delete old.selectedWandInstanceId;
    old.selectedWandId = "wand.chantry";
    old.stats.victories = 3;
    const fixed = normalizeProfile(old);
    expect(fixed.wandCollection!.instances).toHaveLength(4);
    expect(fixed.wandCollection!.instances.find((item) => item.instanceId === fixed.selectedWandInstanceId)?.templateId)
      .toBe("wand.chantry");
    expect(normalizeProfile(fixed)).toBe(fixed);
    const persisted = JSON.parse(JSON.stringify(fixed));
    expect(normalizeProfile(persisted)).toBe(persisted);
  });

  it("无结算凭据、阵亡和放弃均不能带出", () => {
    const base = profile();
    for (const current of [base, settle(base, "run.1", "gameover"), settle(base, "run.1", "abandoned")]) {
      expect(grantRunWands(current, "run.1", [reward("run.1")])).toBe(current);
    }
  });

  it("只认本局来源，原位保留已研究法术，重复领取不二次入库或追加材料", () => {
    const won = settle(profile(), "run.1", "victory");
    const item = reward("run.1", ["spell.fireball", "spell.spark", "spell.spark", "spell.icicle"]);
    const after = grantRunWands(won, "run.1", [item, item, reward("run.other")]);
    expect(after.meta.resources).toBe(won.meta.resources);
    expect(after.wandCollection!.grantedRunWandIds).toEqual([item.runWandId]);
    const drops = after.wandCollection!.instances.filter((instance) => instance.source === "loot");
    expect(drops).toHaveLength(1);
    expect(drops[0].slots).toHaveLength(loot.wand.capacity);
    expect(drops[0].slots.slice(0, 4)).toEqual([null, "spell.spark", null, "spell.icicle"]);
    expect(grantRunWands(after, "run.1", [reward("run.1", ["spell.icicle"])])).toBe(after);
    const read = normalizeProfile(JSON.parse(JSON.stringify(after)));
    expect(wandById(loot.id, read)).toEqual(loot.wand);
    expect(wandById(loot.id, profile()).id).toBe("wand.apprentice");
    expect(WANDS[loot.id]).toBeUndefined();
    expect(read.wandCollection!.instances.find((instance) => instance.source === "loot")).toEqual(drops[0]);
  });

  it("同地点跨局按模板与有序槽位去重，每个拾取身份均有领取记录", () => {
    let current = profile();
    for (const id of ["run.1", "run.2", "run.3"]) {
      const spells = ["spell.spark", "spell.icicle"];
      current = grantRunWands(settle(current, id, "victory"), id, [
        reward(id, id === "run.3" ? spells.reverse() : spells),
      ]);
    }
    const collection = current.wandCollection!;
    expect(collection.instances.filter((item) => item.templateId === loot.id)).toHaveLength(2);
    expect(collection.grantedRunWandIds).toHaveLength(3);
    expect(collection.unlockedTemplates.filter((id) => id === loot.id)).toHaveLength(1);
  });

  it("冒险存档保留领取身份，换到手上后仍取该杖实际配置，不把带入原杖认作奖励", async () => {
    const runId = "run.439";
    const entry = pickup(runId);
    const run: WandRun = { runId, pickups: [entry] };
    const wand = { ...loot.wand, id: entry.runWandId };
    const slots = [...loot.slots];
    slots[0] = "spell.icicle";
    const weapon = { catalog: SPELLS, wand, build: { wandId: wand.id, slots }, state: createWandState(wand) };
    const other = { wand: loot.wand, build: { slots: ["spell.spark"] } };
    const target = { combat: { weapon }, wandRun: run, scratch: {} } as unknown as SaveTarget;
    const provider = createSpellWandProvider(target);
    const snapshot = await provider.capture({} as never) as SpellWandSnapshot;
    run.pickups.length = 0;
    provider.restore?.({ version: 1, data: snapshot } as never, { warnings: [] } as never);
    expect(target.scratch.wandRun!.runId).toBe(runId);
    expect(runWandRewards(target.scratch.wandRun!, [other, target.scratch.weapon!]))
      .toEqual([{ ...entry, slots }]);
    expect(runWandRewards({ ...target.scratch.wandRun!, start: freezeWandBoot(
      profile().wandCollection!.instances[0], WANDS["wand.apprentice"],
    ) }, [other])).toEqual([]);
  });
});

describe("大厅装配与进入冒险", () => {
  beforeEach(() => {
    vi.stubGlobal("document", { documentElement: { style: { setProperty() {} } } });
    vi.stubGlobal("window", { setTimeout: () => 1, clearTimeout() {}, addEventListener() {}, removeEventListener() {} });
    env.restored = undefined;
    env.failProfile = env.failCleanup = env.conflict = false;
    env.fresh = undefined;
    env.deletes = 0;
    store.detachGame();
    store.hub.session.active = false;
    store.hub.session.finalized = false;
    store.hub.profile = profile();
    env.phase = "playing";
    hud.phase = "playing";
  });

  it("记录真实到访的群系，未知区域和加载期间不改写足迹", async () => {
    const item = store.listWandInstances()[0];
    hud.regionLabel = "森林";
    hud.biomeLabel = "forest";
    store.requestStartAdventure({
      wandInstanceId: item.instanceId, characterId: "character.emberwright",
      wandId: item.templateId, slots: item.slots, potions: 0,
    });
    store.attachGame({} as HTMLCanvasElement, TestEngine);
    await nextTick();
    const visited = () => store.hub.profile!.exploration;
    expect(visited()["biome:forest"].count).toBe(1);
    expect(visited()["biome:mine"]).toBeUndefined();
    hud.entering = true;
    hud.regionLabel = "深暮矿脉 7";
    hud.biomeLabel = "mine";
    await nextTick();
    expect(visited()["biome:mine"]).toBeUndefined();
    hud.entering = false;
    await nextTick();
    expect(visited()["biome:mine"].count).toBe(1);
    expect(store.hub.profile!.lastRegion?.label).toBe("深暮矿脉 7");
    hud.biomeLabel = "-";
    hud.regionLabel = "未知区域";
    await nextTick();
    expect(visited()["biome:-"]).toBeUndefined();
    expect(visited()["biome:ice"]).toBeUndefined();
    expect(store.hub.profile!.lastRegion?.biomeId).toBe("mine");
  });

  it("视口再次挂载接回原画布，保持引擎与药剂数量", () => {
    const item = store.listWandInstances()[0];
    let boots = 0;
    const Engine = class extends TestEngine {
      constructor(private readonly target: HTMLCanvasElement, options: GameBootOptions) {
        super(target, options);
        boots++;
      }
      override getRenderingCanvas() { return this.target; }
    };
    const first = { className: "" };
    const doc = { createElement: vi.fn(() => first) };
    const host = () => ({ ownerDocument: doc, replaceChildren: vi.fn() });
    const a = host(), b = host();
    const count = () => countItem(store.hub.profile!.meta.stash, "item.heal-potion");
    const prior = count();
    store.requestStartAdventure({
      characterId: "character.emberwright", wandInstanceId: item.instanceId,
      wandId: item.templateId, slots: item.slots, potions: 1,
    });
    store.mountGameSurface(a as unknown as HTMLElement, Engine);
    store.mountGameSurface(b as unknown as HTMLElement, Engine);
    expect(doc.createElement).toHaveBeenCalledTimes(1);
    expect(b.replaceChildren.mock.calls[0]?.[0]).toBe(first);
    expect(first.className).toBe("game-canvas");
    expect(boots).toBe(1);
    expect(count()).toBe(prior - 1);
  });

  it("未加载或构造引擎失败时不扣药，实际进场只扣一次", () => {
    const item = store.listWandInstances()[0];
    const count = () => countItem(store.hub.profile!.meta.stash, "item.heal-potion");
    const start = count();
    const canvas = {} as HTMLCanvasElement;
    store.requestStartAdventure({
      wandInstanceId: item.instanceId, characterId: "character.emberwright",
      wandId: item.templateId, slots: item.slots, potions: 1,
    });
    expect(count()).toBe(start);
    const Broken = class { constructor() { throw new Error("failed boot"); } } as unknown as typeof TestEngine;
    expect(() => store.attachGame(canvas, Broken)).toThrow("failed boot");
    expect(count()).toBe(start);
    store.attachGame(canvas, TestEngine);
    store.attachGame(canvas, TestEngine);
    expect(env.boot?.carryPotions).toBe(1);
    expect(count()).toBe(start - 1);
  });

  it("首局存档并刷新后，另开冒险避开当前槽和其他尚未结算的槽", () => {
    const prior = store.hub.restorable;
    try {
      store.hub.restorable = {
        ...store.emptyRestorable("valid"), available: true, runId: runIdFor("spellweft-20261027"),
        occupiedRunIds: [runIdFor("spellweft-20268946")],
      };
      const item = store.listWandInstances()[0];
      store.requestStartAdventure({
        wandInstanceId: item.instanceId, characterId: "character.emberwright",
        wandId: item.templateId, slots: item.slots, potions: 0,
      });
      store.attachGame({} as HTMLCanvasElement, TestEngine);
      expect(env.boot?.worldIndex).toBe(2);
    } finally {
      store.hub.restorable = prior;
    }
  });

  it("禁止未知实例、错误容量、未研究与重复卡，空槽允许保留", async () => {
    await store.loginWithNickname("点灯人");
    const item = store.listWandInstances()[0];
    const save = store.saveWandLoadout;
    expect(await save("missing", [])).toEqual({ ok: false, reason: "unknown-instance" });
    expect(await save(item.instanceId, [])).toEqual({ ok: false, reason: "bad-length" });
    expect(await save(item.instanceId, ["spell.fireball", null, null, null, null]))
      .toEqual({ ok: false, reason: "spell-not-owned" });
    expect(await save(item.instanceId, ["spell.spark", null, "spell.spark", null, null]))
      .toEqual({ ok: false, reason: "duplicate-spell" });
    expect(store.wandInstanceById(item.instanceId)).toEqual(item);
    expect(await save(item.instanceId, new Array(5).fill(null))).toEqual({ ok: true });
    expect(store.wandInstanceById(item.instanceId)?.slots).toEqual(new Array(5).fill(null));
  });

  it("HUD 终态驱动正式结算，读回原 runId 后不能换一份装配重复领取", async () => {
    await store.loginWithNickname("点灯人");
    async function finish(slots: string[], phase: "gameover" | "victory", id: string) {
      env.runId = id;
      env.slots = slots;
      env.phase = "playing";
      hud.phase = "playing";
      await nextTick();
      const item = store.listWandInstances()[0];
      store.requestStartAdventure({
        wandInstanceId: item.instanceId, characterId: "character.emberwright",
        wandId: item.templateId, slots: item.slots, potions: 0,
      });
      store.attachGame({} as HTMLCanvasElement, TestEngine);
      env.phase = phase;
      hud.phase = phase;
      await nextTick();
      await vi.waitFor(() => expect(store.hub.session.finalized).toBe(true));
      const names = store.hub.lastSettlement?.newWandNames;
      store.returnToHub();
      return names;
    }
    const looted = () => store.listWandInstances().filter((item) => item.source === "loot");
    expect(await finish(["spell.spark"], "gameover", "run.lost")).toEqual([]);
    expect(looted()).toHaveLength(0);
    expect(await finish(["spell.spark"], "victory", "run.real")).toEqual([WANDS["wand.gambler"].name, loot.name]);
    expect(looted()).toHaveLength(1);
    expect(looted()[0].slots[0]).toBe("spell.spark");
    const wallet = { ...store.hub.profile!.meta.resources.wallet };
    store.hub.profile = normalizeProfile(JSON.parse(JSON.stringify(store.hub.profile)));
    expect(await finish(["spell.icicle"], "victory", "run.real")).toEqual([]);
    expect(looted()).toHaveLength(1);
    expect(looted()[0].slots[0]).toBe("spell.spark");
    expect(store.hub.profile!.meta.resources.wallet).toEqual(wallet);
    expect(store.hub.profile!.history.map((row) => row.runId)).toEqual(["run.real", "run.lost"]);
  });

  it.each(["same", "replay", "another"] as const)("结算冲突时只接受同档案并按原凭据重算一次，场景 %s", async mode => {
    await store.loginWithNickname("点灯人");
    const item = store.listWandInstances()[0];
    env.runId = "run.revision-" + mode;
    store.requestStartAdventure({ wandInstanceId: item.instanceId, characterId:"character.emberwright",
      wandId:item.templateId, slots:item.slots, potions:0 });
    store.attachGame({} as HTMLCanvasElement,TestEngine);
    const fresh:ReturnType<typeof createInitialProfile>=JSON.parse(JSON.stringify(store.hub.profile));
    fresh.meta.library.researchPoints = 131;
    if (mode==="another") fresh.createdAt++;
    env.fresh = mode==="replay" ? settle(fresh,env.runId,"gameover") : fresh;
    env.conflict = true;
    env.phase="gameover";
    hud.phase="gameover";
    if (mode==="another") {
      await vi.waitFor(()=>expect(store.hub.closeError).toContain("档案发生变化"));
      expect(env.deletes).toBe(0);
      expect(store.hub.session.finalized).toBe(false);
      expect(store.hub.profile!.meta.library.researchPoints).not.toBe(131);
    } else {
      await vi.waitFor(()=>expect(store.hub.session.finalized).toBe(true));
      expect(store.hub.profile!.meta.library.researchPoints).toBe(131);
      expect(store.hub.profile!.history.filter(r=>r.runId===env.runId)).toHaveLength(1);
      expect(store.hub.profile!.stats.runs).toBe(1);
      expect(env.deletes).toBe(1);
      store.returnToHub();
    }
  });

  it("终局写入失败保留存档，重试后只入账一次，删档失败也不能再继续", async () => {
    await store.loginWithNickname("点灯人");
    const item = store.listWandInstances()[0];
    env.runId = "run.unsaved-victory";
    store.requestStartAdventure({ wandInstanceId: item.instanceId, characterId: "character.emberwright",
      wandId: item.templateId, slots: item.slots, potions: 0 });
    store.attachGame({} as HTMLCanvasElement, TestEngine);
    env.failProfile = true;
    env.phase = "victory";
    hud.phase = "victory";
    await vi.waitFor(() => expect(store.hub.closeError).toContain("重试"));
    expect(env.deletes).toBe(0);
    expect(store.hub.session.finalized).toBe(false);
    expect(store.hub.profile!.meta.resources.receipts[env.runId]).toBeUndefined();
    store.returnToHub();
    expect(store.hub.session.active).toBe(true);
    env.failProfile = false;
    env.failCleanup = true;
    await Promise.all([store.retrySettlement(), store.retrySettlement()]);
    expect(store.hub.session.finalized).toBe(true);
    expect(store.hub.profile!.meta.resources.receipts[env.runId]?.outcome).toBe("extracted");
    expect(store.hub.profile!.closedAdventureSlots).toContain("run.spellweft-20261027:owner:hub.local");
    expect(store.hub.profile!.history.filter(row => row.runId === env.runId)).toHaveLength(1);
    expect(env.deletes).toBe(1);
    store.returnToHub();
  });

  it("冒险存档恢复按原会话带出，再次挑战生成新 id 并复用出发配置", async () => {
    await store.loginWithNickname("点灯人");
    const item = store.listWandInstances()[1];
    item.slots = ["spell.icicle", null, "spell.spark"];
    const start = freezeWandBoot(item, wandById(item.templateId));
    const runId = "run.roundtrip";
    const run: WandRun = { runId, start, pickups: [pickup(runId)] };
    const wand = { ...loot.wand, id: run.pickups[0].runWandId };
    const weapon = { catalog: SPELLS, wand, build: { wandId: wand.id, slots: loot.slots }, state: createWandState(wand) };
    const target = { combat: { weapon }, wandRun: run, scratch: {} } as unknown as SaveTarget;
    const provider = createSpellWandProvider(target);
    const snapshot = JSON.parse(JSON.stringify(await provider.capture({} as never)));
    provider.restore?.({ version: 1, data: snapshot } as never, { warnings: [] } as never);
    env.restored = target.scratch.wandRun;
    env.slots = ["spell.spark"];
    store.hub.restorableChecked = false;
    expect(store.continueFromSave().ok).toBe(true);
    store.attachGame({} as HTMLCanvasElement, TestEngine);
    hud.menuBusy = true;
    hud.menuBusy = false;
    await vi.waitFor(() => expect(store.hub.restore.active).toBe(false));
    expect(store.hub.session.runId).toBe(runId);
    expect(store.hub.session.startingSlots).toEqual(start.slots);
    env.phase = "victory";
    hud.phase = "victory";
    await nextTick();
    await vi.waitFor(() => expect(store.hub.session.finalized).toBe(true));
    expect(store.hub.profile!.wandCollection?.grantedRunWandIds).toEqual([run.pickups[0].runWandId]);
    expect(store.hub.profile!.meta.resources.receipts[runId].outcome).toBe("extracted");
    env.restored = undefined;
    env.phase = "playing";
    hud.phase = "playing";
    await store.startNewRunFromResult();
    store.attachGame({} as HTMLCanvasElement, TestEngine);
    expect(env.boot?.adventureRunId).not.toBe(runId);
    expect(env.boot?.startingWand).toEqual(start);
    expect(env.boot?.startingSlots).toEqual(start.slots);
  });

  it("将真实选择深拷贝到 GameApp，出发后改动草稿和永久配置不会污染这一局", async () => {
    await store.loginWithNickname("点灯人");
    const item = store.listWandInstances()[1];
    store.selectWandInstance(item.instanceId);
    const slots = ["spell.icicle", null, "spell.spark"];
    expect(await store.saveWandLoadout(item.instanceId, slots)).toEqual({ ok: true });
    store.requestStartAdventure({
      wandInstanceId: item.instanceId, characterId: "character.emberwright",
      wandId: item.templateId, slots, potions: 0,
    });
    slots[0] = null;
    await store.saveWandLoadout(item.instanceId, ["spell.spark", null, null]);
    store.attachGame({} as HTMLCanvasElement, TestEngine);
    const boot = env.boot!.startingWand!;
    expect(boot.wandInstanceId).toBe(item.instanceId);
    expect(boot.slots).toEqual(["spell.icicle", null, "spell.spark"]);
    expect(boot.alwaysCast).toEqual(["spell.spark_bolt"]);
    expect(boot.capacity).toBe(3);
    expect(boot.definition).toEqual(WANDS[item.templateId]);
    expect(Object.isFrozen(boot.definition.alwaysCast)).toBe(true);
    expect(Object.isFrozen(boot.slots)).toBe(true);
    expect(store.wandInstanceById(item.instanceId)?.slots).toEqual(["spell.spark", null, null]);
  });
});
