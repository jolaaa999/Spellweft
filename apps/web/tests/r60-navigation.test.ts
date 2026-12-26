import { afterEach, describe, expect, it, vi } from "vitest";
import { createCombatState } from "@spellweft/combat-core";
import { makeWeapon } from "./support";
import { equipmentDisplay } from "../src/game/presentation/loadout";
import {
  characterSkillsPath, goBack, initNavigation, nav, navigateTo, normalizePath, parentOf, registerDepartureGuard,
} from "../src/hub/state/navigation";
import { resolvePage } from "../src/hub/state/routes";

function browserAt(initial: string) {
  const events = new EventTarget();
  const entries = ["#" + initial];
  const location = { hash: entries[0] };
  function change(hash: string) {
    location.hash = hash;
    events.dispatchEvent(new Event("popstate"));
    events.dispatchEvent(new Event("hashchange"));
  }
  const history = {
    pushState(_state: unknown, _title: string, hash: string) {
      entries.push(hash);
      location.hash = hash;
    },
    back() {
      if (entries.length > 1) entries.pop();
      change(entries[entries.length - 1]);
    },
  };
  vi.stubGlobal("window", Object.assign(events, { location, history }));
  const dispose = initNavigation();
  return { location, history, dispose, entries, change };
}

afterEach(() => {
  vi.unstubAllGlobals();
  nav.path = "/menu";
  nav.modal = null;
});

describe("大厅导航与装配视图", () => {
  it("内部跳转不会吞掉下一次真实浏览器返回，解除绑定后不再收到通知", () => {
    const page = browserAt("/menu");
    navigateTo("/workshop/research");
    expect(nav.path).toBe("/workshop/research");
    page.history.back();
    expect(nav.path).toBe("/menu");
    navigateTo("/journal/bestiary");
    goBack();
    expect(nav.path).toBe("/journal");
    page.dispose();
    page.change("#/profile");
    expect(nav.path).toBe("/journal");
  });

  it("拒绝离开后地址和草稿页一致，再次返回只确认一次，旧回调不可抢路由", () => {
    const page = browserAt("/menu");
    navigateTo("/adventure/prepare");
    const callbacks: (() => void)[] = [];
    const remove = registerDepartureGuard(next => { callbacks.push(next); });
    try {
      page.history.back();
      expect(page.location.hash).toBe("#/adventure/prepare");
      expect(callbacks).toHaveLength(1);
      page.history.back();
      expect(callbacks).toHaveLength(2);
      callbacks[0]();
      expect(nav.path).toBe("/adventure/prepare");
      callbacks[1]();
      callbacks[1]();
      expect(nav.path).toBe("/menu");
      expect(page.location.hash).toBe("#/menu");
      expect(page.entries).toEqual(["#/menu"]);
    } finally { remove(); page.dispose(); }
  });

  it("准备页转到设置前先保护草稿，进入游戏和已卸载页面不会弹出旧确认", () => {
    const page = browserAt("/adventure/prepare");
    let saved!: () => void;
    const remove = registerDepartureGuard(next => { saved = next; });
    navigateTo("/settings");
    expect(nav.path).toBe("/adventure/prepare");
    navigateTo("/game");
    expect(nav.path).toBe("/game");
    remove();
    saved();
    expect(nav.path).toBe("/game");
    page.dispose();
  });

  it("详情、角色技能与陌生链接的页面和返回目标统一", () => {
    expect(resolvePage("/workshop/research?sort=element")).toMatchObject({
      screen: "workshop", parent: "/workshop", mode: "research",
    });
    expect(parentOf(characterSkillsPath("character.frostbell"))).toBe("/characters");
    expect(normalizePath("/unknown")).toBe("/menu");
    expect(normalizePath("/workshop/../login")).toBe("/menu");
  });

  it("空闲帧不重建图标，原地换位、常驻和库存变化各自使旧投影失效", () => {
    const s = createCombatState({ weapon: makeWeapon(["spell.icicle", "spell.spark_bolt"]), arenaHalfSize: 32, spawn: null });
    const first = equipmentDisplay(s);
    expect(equipmentDisplay(s)).toBe(first);
    s.weapon.build.slots.splice(0, 2, "spell.spark_bolt", "spell.icicle");
    const next = equipmentDisplay(s);
    expect(next).not.toBe(first);
    expect(first.slots[0].spellId).toBe("spell.icicle");
    expect(next.slots[0].spellId).toBe("spell.spark_bolt");
    s.weapon.wand = { ...s.weapon.wand, alwaysCast: ["spell.icicle"] };
    const always = equipmentDisplay(s);
    expect(always.alwaysCastSlots[0].spellId).toBe("spell.icicle");
    expect(always.slots).toEqual(next.slots);
    s.run.inventory.push("spell.fireball");
    const inventory = equipmentDisplay(s);
    expect(inventory.inventory.at(-1)?.spellId).toBe("spell.fireball");
    expect(inventory).not.toBe(always);
    expect(equipmentDisplay(s)).toBe(inventory);
  });
});
