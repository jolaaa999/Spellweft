import { NullEngine, Scene } from "@babylonjs/core";
import type { RestoredRuntime } from "../src/game/save";
import { LocationMarkers } from "../src/game/locationMarkers";
import { WorldBridge } from "../src/game/worldBridge";
import { describe, expect, it, vi } from "vitest";
import { detonatePlayerArea, terrainFootprint } from "@spellweft/combat-core";
import { altarOffer, nestClearHarvest, outcomeFor, type RuntimeLocation } from "@spellweft/world-runtime";
import { EMBERWRIGHT_TREE, createCharacterProgress } from "@spellweft/progression-core";
import { createSerialSaveChain } from "../src/game/save/autosave";
import { GameApp } from "../src/game/GameApp";
import { knownSpells } from "../src/game/draft/known";
import type { WandLoot } from "@spellweft/game-data";
import { ExplorationLedger } from "../src/game/explorationRuntime";
import { createSSRApp } from "vue";
import { renderToString } from "vue/server-renderer";
import Hud from "../src/ui/Hud.vue";
import { createHudState, hud, type HudWandOfferView } from "../src/ui/hud";
import { adopt, createRig, tick, type Rig } from "./support";

vi.mock("../src/audio/GameAudioService", () => ({ gameAudio: {} }));

interface GameActions {
  refreshObjectives(): void;
  syncNearestLocation(x: number, z: number): void;
  consumeTrackRequest(): void;
  castCharacterSkill(slot: "Q"): boolean;
  flushAutosaveNow(): void;
  interactWithLocation(): void;
  syncExplorationHud(): void;
  updatePendingNest(): void;
  resolveAltar(choice: "safe" | "risk"): void;
  takeWandOffer(): void;
  declineWandOffer(): void;
  describeWandOffer(): HudWandOfferView | null;
  wandOffer: { locationId: string; loot: WandLoot } | null;
  wandRun: { pickups: unknown[] };
}

// 保留真实世界目录、战斗、领取锁、存取和游戏交互，只跳过音频及 Babylon 的帧渲染。
function journey(rig: Rig = createRig(), snapshot?: Parameters<ExplorationLedger["restore"]>[0]) {
  const { world, combat, locationProgress: progress } = rig.target;
  const ledger = new ExplorationLedger(world.world, progress, world.locations, {
    toTile: (x, z) => {
      const { cellX, cellZ } = world.worldToCell(x, z);
      return { x: cellX, z: cellZ };
    },
  });
  if (snapshot) ledger.restore(snapshot, combat.enemies);
  rig.target.explore = ledger;
  Object.assign(hud, createHudState(), { phase: "playing" });
  const game: GameActions = Object.assign(Object.create(GameApp.prototype), {
    world, combat, explore: ledger, locationProgress: progress, saveTarget: rig.target,
    // 这里绕开浏览器构造器，仍提供与正式新档相同的出发法术清单。
    boot: { availableSpells: knownSpells() },
    wandMeta: new Map(), wandOffer: null, wandRun: { runId: rig.target.runId, pickups: [], library: knownSpells() },
    notify: vi.fn(), syncHud: vi.fn(),
  });
  game.refreshObjectives();
  const approach = (location: RuntimeLocation) => {
    const anchor = location.anchorWorld;
    world.ensureAround(anchor.x, anchor.z, 1);
    // 祭坛的中央底座本身可能就是实心格。只在玩家可站立且真实交互命中的地方操作。
    const from = [[0, 0], [1, 0], [0, 1], [-1, 0], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]
      .map(([dx, dz]) => ({ x: anchor.x + dx, z: anchor.z + dz }))
      .find(({ x, z }) => {
        const q = world.terrain.queryCircle(x, z, terrainFootprint(combat.player.radius));
        return !q.blocked && !q.touchesUnloaded && ledger.interactableAt(x, z)?.locationId === location.locationId;
      });
    if (!from) throw new Error("无可站立的调查点 " + location.locationId);
    const { x, z } = from;
    combat.player.position = { x, y: 0, z };
    ledger.enterRegion(x, z);
    progress.discover(location.locationId);
    game.syncExplorationHud();
    expect(ledger.interactableAt(x, z)?.locationId).toBe(location.locationId);
  };
  const location = (kind: RuntimeLocation["kind"], index = 0) => {
    const item = world.locations.all().filter(l => l.kind === kind)[index];
    if (!item) throw new Error("缺少测试地点 " + kind);
    return item;
  };
  const interact = () => game.interactWithLocation();
  const update = () => {
    game.updatePendingNest();
    game.syncExplorationHud();
  };
  const strike = (targets: readonly number[]) => {
    const kills = combat.run.kills;
    for (const id of targets) {
      const guard = combat.enemies.find(e => e.id === id);
      if (!guard?.alive) throw new Error("缺少存活的守卫 " + id);
      detonatePlayerArea(combat, guard.position, { radius: 0.1, damage: 50000, falloff: 0 }, "spell.fireball");
    }
    expect(combat.run.kills - kills).toBe(targets.length);
    tick(rig, 1);
    update();
  };
  return { game, rig, combat, progress, ledger, approach, interact, update, strike, location };
}

async function reload(rig: Rig) {
  const save = await rig.service.saveNow("quit");
  if (!save.ok) throw new Error("存档失败 " + JSON.stringify(save));
  const load = await rig.service.loadLatest();
  if (!load.ok || !load.restored) throw new Error("读档失败 " + JSON.stringify(load));
  adopt(rig, load.restored);
  return journey(rig, load.restored.exploration);
}

function mapDone(id: string) {
  return hud.map.pois.find(p => p.id === id)?.done;
}

describe("探险守卫与世界掉落", () => {
  it("切换瞄准方式后立即保存或继续，双向切换都不会回到旧模式", async () => {
    const { game, rig, combat } = journey();
    const input = { clearFiring: vi.fn() };
    const app = Object.assign(game, { controlMode: "auto", input }) as unknown as GameApp;
    const cursor = structuredClone(combat.weapon.state);
    for (const mode of ["manual", "auto"] as const) {
      app.setControlMode(mode);
      expect(app.getControlMode()).toBe(mode);
      expect((await rig.service.saveNow("quit")).ok).toBe(true);
      const report = await rig.service.loadLatest();
      if (!report.ok || !report.restored) throw new Error("读取模式失败");
      expect(report.restored.controlMode).toBe(mode);
      expect(combat.weapon.state).toEqual(cursor);
    }
    expect(input.clearFiring).toHaveBeenCalledTimes(2);
  });

  it("最近地点采用地图短名，未发现的地点不能用标记类型泄露", () => {
    const { game, progress, rig } = journey();
    const ruins = rig.target.world.locations.byKind("arcane_ruin");
    const pair = ruins.filter(l => ruins.some(o => o !== l && o.regionId === l.regionId)).slice(0, 2);
    const location = pair[1];
    Object.assign(game, { markers: { nearest: () => ({ location, distance: 2.2, label: "奥术遗迹" }) } });
    game.syncExplorationHud();
    game.syncNearestLocation(0, 0);
    expect(hud.nearestLocation).toBe("-");
    for (const ruin of pair) progress.discover(ruin.locationId);
    game.syncExplorationHud();
    game.syncNearestLocation(0, 0);
    const site = hud.map.pois.find(p => p.id === location.locationId)!;
    expect(hud.nearestLocation).toBe(site.label.split(" · ")[0] + " · 2m");
    expect(hud.nearestLocation).toMatch(/^魔法遗迹 [①②]/);
  });

  it("地图追踪同区遗迹时通知与任务共用名称和序号", () => {
    const { game, progress, rig } = journey();
    const ruins = rig.target.world.locations.byKind("arcane_ruin");
    const pair = ruins.filter(l => ruins.some(o => o !== l && o.regionId === l.regionId)).slice(0, 2);
    expect(pair).toHaveLength(2);
    for (const ruin of pair) progress.discover(ruin.locationId);
    game.syncExplorationHud();
    for (const ruin of pair) {
      const poi = hud.map.pois.find(p => p.id === ruin.locationId)!;
      expect(poi.label).toMatch(/[①②]/);
      hud.map.trackRequest = ruin.locationId;
      game.consumeTrackRequest();
      expect(hud.tracked?.title).toBe("调查" + poi.label);
      expect(hud.toast).toBe("开始追踪：" + hud.tracked?.title);
    }
  });

  it("每队守卫足量生成在玩家走得通的格子里，没有挤上墙、玩家或其他守卫", () => {
    let checked = 0;
    const { game, rig, ledger, approach, interact, combat } = journey();
    const world = rig.target.world;
    for (const site of world.locations.all()) {
      if (site.kind !== "elite_nest" && site.kind !== "hidden_vault") continue;
      approach(site);
      const n = combat.enemies.length;
      interact();
      if (site.kind === "hidden_vault") game.resolveAltar("risk");
      const guards = combat.enemies.slice(n);
      const count = site.kind === "elite_nest" ? outcomeFor(site).encounters : altarOffer(site).riskEnemies;
      expect(guards, site.locationId).toHaveLength(count);
      expect(ledger.hasEncounter(site.locationId)).toBe(true);
      const player = combat.player;
      // 只从玩家当前格向外遍历，隔着未开凿岩墙的空洞不能计入连通区域。
      const start = world.worldToCell(player.position.x, player.position.z);
      const reachable = new Set<string>();
      const queue = [[start.cellX, start.cellZ]];
      for (let i = 0; i < queue.length; i++) {
        const [x, z] = queue[i], key = x + "," + z;
        if (reachable.has(key) || Math.max(Math.abs(x - start.cellX), Math.abs(z - start.cellZ)) > 12) continue;
        if (!world.isTileStandable(x, z, terrainFootprint(player.radius))) continue;
        reachable.add(key);
        queue.push([x + 1, z], [x - 1, z], [x, z + 1], [x, z - 1]);
      }
      for (const guard of guards) {
        const { x, z } = guard.position;
        const tile = world.worldToCell(x, z);
        expect(world.terrain.queryCircle(x, z, terrainFootprint(guard.radius))).toMatchObject({
          blocked: false, touchesUnloaded: false,
        });
        expect(reachable.has(tile.cellX + "," + tile.cellZ)).toBe(true);
        for (const actor of [player, ...combat.enemies]) {
          if (actor !== guard && (actor === player || ("alive" in actor && actor.alive))) {
            const dist = Math.hypot(actor.position.x - x, actor.position.z - z);
            expect(dist).toBeGreaterThan(actor.radius + guard.radius);
          }
        }
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(0);
  });

  it("宝库空间不够时不缩减守卫数量也不发奖，场地恢复后可以原地重试", () => {
    const { game, rig, ledger, location, approach, interact, combat, progress } = journey();
    const vault = location("hidden_vault");
    approach(vault);
    const world = rig.target.world;
    const available = vi.spyOn(world, "isTileStandable").mockReturnValue(false);
    interact();
    game.resolveAltar("risk");
    expect(combat.enemies).toHaveLength(0);
    expect(ledger.hasEncounter(vault.locationId)).toBe(false);
    expect(progress.hasClaimed(vault.locationId, "altar.safe")).toBe(false);
    expect(progress.hasClaimed(vault.locationId, "altar.risk")).toBe(false);
    expect(progress.isCleared(vault.locationId)).toBe(false);
    expect(game.wandOffer).toBeNull();
    expect(hud.toast).toContain("凿开通道");
    available.mockRestore();
    interact();
    expect(ledger.hasEncounter(vault.locationId)).toBe(true);
    expect(combat.enemies).toHaveLength(altarOffer(vault).riskEnemies);
  });

  it.each(["safe", "risk"] as const)("展开地图时不能代选被遮住的 %s 祭坛，收起后仍可操作", choice => {
    const { game, location, approach, interact, ledger, combat } = journey();
    const vault = location("hidden_vault");
    approach(vault);
    interact();
    expect(hud.altarPrompt).not.toBeNull();
    hud.map.open = true;
    game.resolveAltar(choice);
    expect(ledger.choiceOf(vault.locationId)).toBeNull();
    expect(combat.enemies).toHaveLength(0);
    expect(game.wandOffer).toBeNull();
    expect(hud.altarPrompt).not.toBeNull();
    hud.map.open = false;
    game.resolveAltar(choice);
    expect(ledger.choiceOf(vault.locationId)).toBe(choice);
  });

  it("展开地图时禁止调查、拾取、放弃，收起后不丢失掉落", () => {
    const { game, location, approach, interact, progress } = journey();
    const ruin = location("arcane_ruin");
    approach(ruin);
    hud.map.open = true;
    interact();
    expect(progress.isCleared(ruin.locationId)).toBe(false);
    expect(game.wandOffer).toBeNull();
    hud.map.open = false;
    interact();
    const offer = game.wandOffer;
    expect(offer).not.toBeNull();
    hud.map.open = true;
    interact();
    game.takeWandOffer();
    game.declineWandOffer();
    expect(game.wandOffer).toBe(offer);
    expect(game.wandRun.pickups).toHaveLength(0);
    expect(progress.hasClaimed(ruin.locationId, "loot.wand")).toBe(false);
    hud.map.open = false;
    interact();
    expect(game.wandRun.pickups).toHaveLength(1);
  });

  it("唤醒后地图、任务和提示都保持作战中，不能提前拾取或重复召唤", () => {
    const { game, progress, combat, approach, interact, location } = journey();
    const nest = location("elite_nest");
    const id = nest.locationId;
    approach(nest);
    const count = hud.regionStats.done;
    expect(hud.interactPrompt).toContain("G 清剿");
    interact();
    expect(combat.enemies.length).toBeGreaterThan(1);
    const ids = combat.enemies.map(e => e.id);
    expect(progress.hasClaimed(id, "nest.wake")).toBe(true);
    expect(mapDone(id)).toBe(false);
    expect(hud.regionStats.done).toBe(count);
    expect(hud.objectives.find(o => o.id === "obj." + id)?.state).toBe("open");
    expect(hud.interactPrompt).toContain("击败守卫");
    expect(hud.interactPrompt).not.toContain("G ");
    expect(game.wandOffer).toBeNull();
    interact();
    expect(combat.enemies.map(e => e.id)).toEqual(ids);
    expect(progress.hasClaimed(id, "loot.wand")).toBe(false);
    expect(game.wandRun.pickups).toHaveLength(0);
  });

  it("法杖比较说明实际来源、卡片和快慢收益，不泄露世界或法术 ID", async () => {
    const { game, approach, interact, location, combat } = journey();
    const ruin = location("arcane_ruin");
    approach(ruin);
    interact();
    const drop = game.wandOffer!.loot;
    const allowed = knownSpells();
    for (const id of [...drop.slots, ...(drop.wand.alwaysCast ?? [])]) {
      if (id) expect(allowed).toContain(id);
    }
    Object.assign(drop.wand, { castDelay: .25, rechargeTime: .35, alwaysCast: ["spell.spark_bolt"] });
    Object.assign(combat.weapon.wand, { castDelay: .15, rechargeTime: .45 });
    const panel = game.describeWandOffer()!;
    expect(panel.source).toBe(hud.map.pois.find(p => p.id === ruin.locationId)?.label);
    expect(panel.stats.find(s => s.label === "施法延迟")).toMatchObject({ delta: .1, benefit: "down" });
    expect(panel.stats.find(s => s.label === "充能时间")).toMatchObject({ delta: -.1, benefit: "up" });
    expect(panel.stats.find(s => s.label === "常驻法术")?.value).toBe("火花弹");
    expect(panel.spells.length).toBeGreaterThan(0);
    hud.wandOffer = panel;
    const html = await renderToString(createSSRApp(Hud));
    const card = html.match(/<section[^>]*class="wand-offer"[^>]*>([\s\S]*?)<\/section>/)?.[1] ?? "";
    expect(card).toContain("充能时间");
    const deltaClasses = (value: string) => {
      const tag = card.split(">" + value + "</span>").at(0)?.split("<span ").at(-1);
      return tag?.match(/class="([^"]+)"/)?.[1].split(/\s+/);
    };
    expect(deltaClasses("-0.1")).toEqual(expect.arrayContaining(["delta", "up"]));
    expect(deltaClasses("+0.1")).toEqual(expect.arrayContaining(["delta", "down"]));
    expect(card).toContain('class="wand-art"');
    expect(card).toContain("暂不拾取");
    expect(card.replace(/<[^>]*>/g, "")).not.toMatch(/seed|loc\.|spell\.|Always Cast|arcane_ruin/);
  });

  it("调查后暂不拿杖，原地、重载都能重看相同掉落且不重复计费或发奖", async () => {
    const first = journey();
    const ruin = first.location("arcane_ruin");
    const id = ruin.locationId;
    first.approach(ruin);
    first.interact();
    const offer = first.game.wandOffer;
    expect(offer?.locationId).toBe(id);
    const earned = { ...first.ledger.harvestTotals };
    first.game.declineWandOffer();
    expect(hud.interactPrompt).toContain("G 查看法杖");
    first.interact();
    expect(first.game.wandOffer?.loot.id).toBe(offer!.loot.id);
    const next = await reload(first.rig);
    next.approach(ruin);
    expect(next.game.wandOffer).toBeNull();
    next.interact();
    expect(next.game.wandOffer?.loot.id).toBe(offer!.loot.id);
    expect(next.game.wandOffer?.loot.slots).toEqual(offer!.loot.slots);
    expect(next.game.wandOffer?.loot.wand.alwaysCast).toEqual(offer!.loot.wand.alwaysCast);
    next.interact();
    expect(next.progress.hasClaimed(id, "loot.wand")).toBe(true);
    expect(next.game.wandRun.pickups).toHaveLength(1);
    expect(hud.interactPrompt).toBe("");
    next.interact();
    expect(next.game.wandOffer).toBeNull();
    expect(next.ledger.harvestTotals).toEqual(earned);
    expect(next.game.wandRun.pickups).toHaveLength(1);
  });

  it("同时拉起两处巢穴，先后清空都给材料且保留首张法杖卡片", () => {
    const { game, approach, interact, combat, location, progress, ledger, strike, update } = journey();
    const a = location("elite_nest"), b = location("elite_nest", 1);
    approach(a);
    interact();
    const first = combat.enemies.map(e => e.id);
    if (game.wandOffer) game.declineWandOffer();
    approach(b);
    interact();
    const second = combat.enemies.filter(e => !first.includes(e.id)).map(e => e.id);
    expect(second.length).toBeGreaterThan(1);
    strike(first);
    expect(progress.isCleared(a.locationId)).toBe(true);
    expect(progress.isCleared(b.locationId)).toBe(false);
    expect(game.wandOffer?.locationId).toBe(a.locationId);
    strike(second);
    for (const site of [a, b]) {
      expect(progress.hasClaimed(site.locationId, "nest.clear")).toBe(true);
      expect(mapDone(site.locationId)).toBe(true);
    }
    expect(game.wandOffer?.locationId).toBe(a.locationId);
    const totals = { "mana-crystal": 0, "special-crystal": 0, ore: 0 };
    for (const item of [...nestClearHarvest(a), ...nestClearHarvest(b)]) totals[item.id] += item.count;
    update();
    expect(ledger.harvestTotals).toEqual(totals);
    interact();
    interact();
    expect(game.wandOffer?.locationId).toBe(b.locationId);
    interact();
    expect(game.wandRun.pickups).toHaveLength(2);
    expect(ledger.harvestTotals).toEqual(totals);
  });

  it.each(["elite_nest", "hidden_vault"] as const)("部分击杀后续局只需清空剩余守卫 %s", async kind => {
    const first = journey();
    const site = first.location(kind);
    const id = site.locationId;
    first.approach(site);
    first.interact();
    if (kind === "hidden_vault") first.game.resolveAltar("risk");
    const ids = first.combat.enemies.map(e => e.id);
    expect(ids.length).toBeGreaterThan(1);
    first.strike(ids.slice(0, 1));
    expect(first.progress.isCleared(id)).toBe(false);
    const next = await reload(first.rig);
    next.approach(site);
    expect(next.combat.enemies.filter(e => ids.includes(e.id)).map(e => e.id)).toEqual(ids.slice(1));
    expect(hud.interactPrompt).toContain("击败守卫");
    const before = next.combat.enemies.length;
    next.interact();
    expect(next.combat.enemies).toHaveLength(before);
    expect(next.game.wandOffer).toBeNull();
    expect(hud.altarPrompt).toBeNull();
    next.strike(ids.slice(1));
    expect(next.progress.hasClaimed(id, kind === "hidden_vault" ? "altar.risk" : "nest.clear")).toBe(true);
    expect(next.game.wandOffer?.locationId).toBe(id);
    expect(mapDone(id)).toBe(true);
    const grants = kind === "hidden_vault" ? altarOffer(site).risk : nestClearHarvest(site);
    next.update();
    for (const grant of grants) expect(next.ledger.harvestTotals[grant.id]).toBe(grant.count);
  });

  it.each(["elite_nest", "hidden_vault"] as const)("旧档 %s 无守卫见证不白送，明确提示再次挑战", kind => {
    const { game, combat, approach, interact, location, progress, ledger, strike } = journey();
    const site = location(kind);
    const id = site.locationId;
    if (kind === "hidden_vault") ledger.recordChoice(id, "risk");
    else {
      progress.claimReward(id, "nest.wake");
      progress.claimReward(id, "loot.wand");
    }
    approach(site);
    expect(hud.interactPrompt).toContain("G 重新挑战");
    interact();
    const ids = combat.enemies.map(e => e.id);
    expect(ids.length).toBeGreaterThan(1);
    expect(game.wandOffer).toBeNull();
    expect(progress.isCleared(id)).toBe(false);
    interact();
    expect(combat.enemies).toHaveLength(ids.length);
    strike(ids);
    expect(progress.isCleared(id)).toBe(true);
    if (kind === "elite_nest") expect(game.wandOffer).toBeNull();
    else expect(game.wandOffer?.locationId).toBe(id);
  });

  it("最后一个守卫掉落的经验触发升级，选牌前保存不会要求再次挑战", async () => {
    const { rig, game, combat, progress, location, approach, interact, strike } = journey();
    const nest = location("elite_nest");
    approach(nest);
    interact();
    const ids = combat.enemies.map(e => e.id);
    strike(ids.slice(0, -1));
    const last = combat.enemies.find(e => e.id === ids.at(-1))!;
    combat.player.position = { ...last.position };
    combat.run.xp = combat.run.xpToNext - 1;
    strike([last.id]);
    expect(combat.run.phase).toBe("levelup");
    expect(progress.hasClaimed(nest.locationId, "nest.clear")).toBe(true);
    expect(game.wandRun.pickups).toHaveLength(0);
    const next = await reload(rig);
    expect(next.progress.isCleared(nest.locationId)).toBe(true);
    next.approach(nest);
    expect(hud.interactPrompt).toContain("查看法杖");
  });

  it("Q 清场后立即切后台，未到下一帧也只发一次奖励", async () => {
    const { rig, game, combat, location, approach, interact, ledger, update } = journey();
    const nest = location("elite_nest");
    approach(nest);
    interact();
    const guards = combat.enemies.length;
    expect(guards).toBeGreaterThan(1);
    // 精英不会被一级大招从满血直接秒杀，构造最后一击窗口，仍走真实技能与击杀流程。
    for (const enemy of combat.enemies) enemy.hp = Math.min(enemy.hp, 6);
    const saveChain = createSerialSaveChain();
    Object.assign(game, {
      skillTree: EMBERWRIGHT_TREE, skillProgress: createCharacterProgress(EMBERWRIGHT_TREE, 1),
      saveService: rig.service, saveChain, effects: { spawnShockwave() {}, spawnBurst() {} },
    });
    expect(game.castCharacterSkill("Q")).toBe(true);
    expect(combat.run.kills).toBe(guards);
    game.flushAutosaveNow();
    await saveChain.run(async () => undefined);
    const load = await rig.service.loadLatest();
    if (!load.ok || !load.restored) throw new Error("即时自动存档失败");
    const saved = load.restored;
    expect(saved.locationProgress.isCleared(nest.locationId)).toBe(true);
    expect(saved.locationProgress.hasClaimed(nest.locationId, "nest.clear")).toBe(true);
    expect(saved.locationProgress.hasClaimed(nest.locationId, "loot.wand")).toBe(false);
    expect(JSON.stringify(load.warnings)).not.toContain("守卫归属无法核实");
    tick(rig, 1);
    update();
    for (const grant of nestClearHarvest(nest)) {
      expect(ledger.harvestTotals[grant.id]).toBe(grant.count);
      expect(saved.exploration?.harvest[grant.id]).toBe(grant.count);
    }
  });

  it("旧宝库的开启凭据足以禁止再发奖励和刷怪", () => {
    const { ledger, progress, location, approach, interact, combat } = journey();
    const vault = location("hidden_vault");
    progress.claimReward(vault.locationId, "vault.open");
    ledger.recordChoice(vault.locationId, "risk");
    approach(vault);
    interact();
    expect(combat.enemies).toHaveLength(0);
    expect(hud.altarPrompt).toBeNull();
    expect(hud.interactPrompt).toBe("");
  });

  it.each(["paused", "levelup", "gameover", "victory"] as const)("阶段 %s 不能通过隐藏祭坛发奖", phase => {
    const { game, approach, interact, combat, progress, location } = journey();
    const vault = location("hidden_vault");
    approach(vault);
    interact();
    expect(hud.altarPrompt?.locationId).toBe(vault.locationId);
    combat.run.phase = phase;
    game.resolveAltar("safe");
    expect(progress.hasClaimed(vault.locationId, "altar.safe")).toBe(false);
    expect(game.wandOffer).toBeNull();
  });

  it("稳妥宝库领杖后不再提示，缺旧选择记录也不重新开祭坛", () => {
    const { game, location, progress, approach, interact, combat, ledger } = journey();
    const vault = location("hidden_vault");
    approach(vault);
    interact();
    expect(hud.altarPrompt?.locationId).toBe(vault.locationId);
    expect(hud.interactPrompt).toBe("");
    game.resolveAltar("safe");
    expect(progress.hasClaimed(vault.locationId, "altar.safe")).toBe(true);
    expect(game.wandOffer?.locationId).toBe(vault.locationId);
    interact();
    expect(hud.interactPrompt).toBe("");
    vi.spyOn(ledger, "choiceOf").mockReturnValue(null);
    vi.spyOn(ledger, "altarAt").mockReturnValue({ location: vault });
    interact();
    expect(hud.altarPrompt).toBeNull();
    expect(combat.enemies).toHaveLength(0);
  });
});

// 生命周期测试用 NullEngine 运行原始换局、接管和地形视图构造，不依赖浏览器。
function mountSession() {
  const route = journey();
  const engine = new NullEngine();
  const scene = new Scene(engine);
  const other = createRig({ seedInput: "spellweft-20268946" }).target;
  const worldBridge = new WorldBridge(route.rig.target.world);
  const reset = { reset() { /* 无屏幕 */ } };
  const app = Object.assign(route.game, {
    runIndex: 0, boot: {}, chunkStores: new Map(), scratchStore: null, scene, worldBridge,
    terrainView: { dispose() {} }, markers: { setWorld() {} }, audio: { restartRun() {} },
    telegraphs: { ...reset, update() {} }, bossView: reset, perf: reset, effects: reset,
    audioBinding: reset, views: reset, surfaceView: reset,
    createWorld: () => other.world, createRun: () => other.combat,
  }) as unknown as {
    startNewRun(): void;
    adoptRestored(data: RestoredRuntime): void;
    explore: ExplorationLedger;
  };
  return { ...route, app, worldBridge, scene, dispose: () => { scene.dispose(); engine.dispose(); } };
}

describe("同实例的世界与存档切换", () => {
  it("新局连续两次保存都使用本局采集和本局选择", async () => {
    const { ledger, app, rig, dispose, location } = mountSession();
    try {
      ledger.grantHarvestDirect([{ id: "ore", count: 103 }]);
      ledger.recordChoice(location("hidden_vault").locationId, "safe");
      const oldId = rig.target.runId;
      app.startNewRun();
      expect(rig.target.runId).not.toBe(oldId);
      for (const count of [5, 3]) {
        app.explore.grantHarvestDirect([{ id: "ore", count }]);
        expect((await rig.service.saveNow("manual")).ok).toBe(true);
        const report = await rig.service.loadRun(rig.target.runId);
        if (!report.ok || !report.restored) throw new Error("新局冷读失败");
        expect(report.restored.exploration?.harvest.ore).toBe(count === 5 ? 5 : 8);
        expect(report.restored.exploration?.choices).toEqual({});
      }
    } finally { dispose(); }
  });


  it("换成新战斗实例再接管双地点存档，两个地标都正确显示守卫", async () => {
    const { rig, app, game, interact, location, approach, dispose, scene } = mountSession();
    try {
      const nest = location("elite_nest"), vault = location("hidden_vault");
      for (const site of [nest, vault]) {
        approach(site);
        interact();
      }
      game.resolveAltar("risk");
      const ids = [nest.locationId, vault.locationId];
      expect(app.explore.activeEncounters.map(e => e.locationId)).toEqual(ids);
      const saved = await rig.service.saveNow("manual");
      if (!saved.ok) throw new Error("存档失败 " + JSON.stringify(saved));
      const original = rig.target.runId;
      app.startNewRun();
      expect(rig.target.combat.enemies).toHaveLength(0);
      const next = await rig.service.loadRun(original);
      if (!next.ok || !next.restored) throw new Error("读取原存档失败");
      app.adoptRestored(next.restored);
      expect(app.explore.activeEncounters.map(e => e.locationId)).toEqual(ids);
      const { world, locationProgress: progress, combat } = rig.target;
      const markers = new LocationMarkers(scene, world);
      try {
        for (const site of [nest, vault]) world.ensureChunk(site.chunk.chunkX, site.chunk.chunkZ);
        markers.sync({
          progress, player: combat.player.position, bossDefeated: false,
          inEncounter: id => app.explore.hasEncounter(id),
        });
        for (const id of ids) expect(scene.getMeshByName("loc.seal." + id)?.visibility).toBeCloseTo(.76);
      } finally { markers.dispose(); }
    } finally { dispose(); }
  });

  it("接管存档后的地形反馈真正读取新世界且只消费一次", async () => {
    const { app, worldBridge, rig, dispose } = mountSession();
    try {
      const prior = rig.target.world;
      expect((await rig.service.saveNow("quit")).ok).toBe(true);
      const report = await rig.service.loadLatest();
      if (!report.ok || !report.restored) throw new Error("地形冷读失败");
      app.adoptRestored(report.restored);
      const { world, combat } = rig.target;
      expect(world).not.toBe(prior);
      prior.grid.drainEvents();
      world.grid.drainEvents();
      const { x, z } = combat.player.position;
      const { cellX, cellZ } = world.worldToCell(x, z);
      let removed = false;
      for (let i = -12; i <= 12 && !removed; ++i) {
        for (let j = -12; j <= 12 && !removed; ++j) {
          if (world.grid.getCellStatus(cellX + i, cellZ + j) === "solid") {
            removed = world.grid.damageCell(cellX + i, cellZ + j, 9999).removed;
          }
        }
      }
      expect(removed).toBe(true);
      expect(worldBridge.pump(combat).removedCells).toBe(1);
      expect(worldBridge.pump(combat).removedCells).toBe(0);
      expect(world.grid.drainEvents()).toHaveLength(0);
    } finally { dispose(); }
  });
});
