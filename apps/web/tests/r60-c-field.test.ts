import { afterEach, describe, expect, it, vi } from "vitest";
import { createSSRApp } from "vue";
import { renderToString } from "vue/server-renderer";
import type { GuardReadout } from "../src/game/expedition/wards/types";
import type { TrialReadout } from "../src/hub/trial/trial";
import TrialArenaOverlay from "../src/hub/trial/TrialArenaOverlay.vue";
import EncounterBar from "../src/ui/battleHud/EncounterBar.vue";
import ExpeditionCompass from "../src/ui/battleHud/ExpeditionCompass.vue";
import NearbyMap from "../src/ui/battleHud/NearbyMap.vue";
import ResultLedger from "../src/ui/ResultLedger.vue";
import { dialogActions, wrapDialogTab } from "../src/ui/dialogFocus";
import { hud, type HudMapPoi, type HudTerrainMap } from "../src/ui/hud";

const guard: GuardReadout = {
  kind: "ice", biome: "ice", phase: "active", enemyId: 12,
  name: "冰晶护盾", hint: "击碎护盾", shield: 30, maxShield: 120,
  remaining: 1 / 60, duration: 2, healed: 0, boosted: false,
};
const opponent = {
  hp: 724, maxHp: 1650, name: "枝灯鹿王", phase: 2, signal: "正面冲撞",
  critical: true, cleared: false, seconds: 21.5,
};
function arena(overrides: Partial<TrialReadout>) {
  const stats: TrialReadout = {
    damage: 0, casts: 0, triggers: 0, mana: 24, hits: 0, hp: 25, maxHp: 100, elapsed: 0,
    manaCost: 0, projectiles: 0, fields: 0, reactions: 0, surface: null,
    kills: 0, defeated: false, cooldowns: { E: 0, Q: 0, dash: 0 },
    ...overrides,
  };
  return renderToString(createSSRApp(TrialArenaOverlay, {
    stats, text: [], mode: "tide", manaMax: 100, paused: false, ready: true, fault: false,
  }));
}

afterEach(() => { vi.unstubAllGlobals(); });

describe("试法和战场共用的读数", () => {
  it("剩余一个固定步仍不可用，显示 0.1s，零冷却恢复动作名", async () => {
    const html = await arena({ cooldowns: { E: 1 / 60, Q: 0, dash: .041 } });
    expect(html).not.toContain("0.0s");
    expect(html).toMatch(/data-trial-action="E"[^>]*disabled[^>]*>[^]*?0.1s/);
    expect(html).toMatch(/data-trial-action="dash"[^>]*disabled[^>]*>[^]*?0.1s/);
    expect(html.match(/<button[^>]*data-trial-action="Q"[^>]*>/)?.[0]).not.toContain("disabled");
    expect(html).toContain("绝技");
  });

  it("对练落败展示具体对手和剩余生命，群潮仍显示击败数", async () => {
    const defeat = await arena({ defeated: true, opponent });
    expect(defeat).toContain("对练落败");
    expect(defeat).toContain("枝灯鹿王 剩余生命 724 / 1650");
    expect(defeat).not.toContain("名幻影");
    expect(defeat).toContain("再次试演");
    expect(defeat).toContain("更换对手");
    expect(await arena({ defeated: true, kills: 5 })).toContain("本次试演击败 5 名幻影");
    const victory = await arena({ opponent: { ...opponent, cleared: true, hp: 0 } });
    expect(victory).toContain("击败枝灯鹿王");
    expect(victory).not.toContain("对练落败");
  });

  it("对练实际的招式预警和防御提示并列，护盾值不会写进生命条", async () => {
    const html = await arena({ opponent: { ...opponent, guard } });
    expect(html).toContain("暴击 · 正面冲撞");
    expect(html).toContain("击碎护盾");
    expect(html.match(/role="progressbar"/g)).toHaveLength(2);
    expect(html).toContain('aria-valuenow="724"');
    expect(html).toContain('aria-valuenow="30"');
    expect(html).toContain("scaleX(0.25)");
    expect(html).toContain("0.1s");
    const end = await arena({ defeated: true, opponent: { ...opponent, guard } });
    expect(end).not.toContain("enemy-guard");
  });

  it.each([
    ["windup", "蓄势"], ["active", "护盾"], ["broken", "破防"],
    ["faded", "护盾消散"], ["healed", "恢复 +15.2"],
  ] as const)("正式精英与守卫只显示当前的 %s 状态", async (phase, label) => {
    const previous = { boss: hud.boss, keeper: hud.keeper, enemyGuard: hud.enemyGuard };
    try {
      hud.enemyGuard = { ...guard, phase, hint: phase === "faded" ? "护盾消散" : guard.hint, healed: phase === "healed" ? 15.2 : 0 };
      hud.keeper = { id: guard.enemyId, name: opponent.name, hp: 52, maxHp: 120, signal: "起跳", tint: "#f30", charge: .5 };
      const render = () => renderToString(createSSRApp(EncounterBar));
      for (const boss of [null, { name: "遗迹守卫", phase: 1, hp: 150, maxHp: 240 }]) {
        hud.boss = boss;
        const html = await render();
        expect(html.match(/class="enemy-guard"/g)).toHaveLength(1);
        expect(html).toContain('data-guard-phase="' + phase + '"');
        expect(html).toContain(label);
        expect(html.match(/role="progressbar"/g)).toHaveLength(phase === "active" ? 2 : 1);
        expect(html.includes("0.1s")).toBe(phase === "active" || phase === "windup" || phase === "broken");
        if (!boss) expect(html).toContain("起跳");
      }
      hud.boss = null;
      hud.enemyGuard = { ...guard, enemyId: 99 };
      expect(await render()).not.toContain("enemy-guard");
    } finally { Object.assign(hud, previous); }
  });
});

it("地图自动指路和本人点击追踪分开，手动追踪有明确符号和取消动作", async () => {
  const old = { map: hud.map, journey: hud.journey };
  const terrain: HudTerrainMap = { x: 0, z: 0, yaw: 0, layer: { left: 0, top: 0, rows: ["."] } };
  const gate: HudMapPoi = {
    id: "east", kind: "exp_gate", label: "中继门", known: true, done: false, distance: 56,
    gx: 0, gz: 0, fx: .2, fz: .9, regionId: "forest", worldX: 56, worldZ: 0,
  };
  try {
    hud.map = { ...hud.map, pois: [gate], trackedId: null };
    hud.journey = {
      rank: 1, seals: 1, required: 3, mode: "travel", count: 4, goal: 4, foe: "", title: gate.label,
      hint: "", prompt: "", choosing: false, tracker: null, targetId: gate.id, angle: 90, metres: 56,
      path: [], trials: 0, opened: 0, risks: 0, itinerary: ["低语森林"],
      entries: [{ id: gate.id, label: gate.label, kind: "gate", state: "ready", info: "仅此一程" }],
    };
    const dial = () => renderToString(createSSRApp(NearbyMap, { terrain }));
    const list = () => renderToString(createSSRApp(ExpeditionCompass, { full: true }));
    const suggested = await dial();
    expect(suggested).toContain('class="bearing"');
    expect(suggested).toContain('aria-label="追踪中继门');
    expect(suggested).toContain('aria-pressed="false"');
    expect(await list()).not.toContain('class="pinned"');
    hud.journey.tracker = gate.id;
    hud.map.trackedId = "obj." + gate.id;
    const tracked = await dial();
    expect(tracked).toContain('aria-label="取消追踪中继门');
    expect(tracked).toContain('aria-pressed="true"');
    const itinerary = await list();
    expect(itinerary).toContain("追踪中");
    expect(itinerary).toContain('class="pinned"');
    expect(itinerary).toContain('aria-pressed="true"');
  } finally { Object.assign(hud, old); }
});

it("可见控件间正反向回环，焦点丢失后进入第一个按钮，内部继续原生导航", () => {
  const button = (visible = true, inert = false) => ({
    getClientRects: () => visible ? [{}] : [], closest: () => inert ? {} : null, focus: vi.fn(),
  });
  const [hidden, blocked, first, last] = [button(false), button(true, true), button(), button()];
  const panel = { querySelectorAll: () => [hidden, blocked, first, last] } as unknown as HTMLElement;
  const actions = dialogActions(panel);
  expect(actions).toEqual([first, last]);
  const trigger = (activeElement: unknown, shiftKey = false) => {
    vi.stubGlobal("document", { activeElement });
    const preventDefault = vi.fn();
    wrapDialogTab({ key: "Tab", shiftKey, preventDefault } as unknown as KeyboardEvent, actions);
    return preventDefault;
  };
  expect(trigger(first)).not.toHaveBeenCalled();
  expect(trigger(last)).toHaveBeenCalledOnce();
  expect(trigger(null)).toHaveBeenCalledOnce();
  expect(first.focus).toHaveBeenCalledTimes(2);
  expect(trigger(first, true)).toHaveBeenCalledOnce();
  expect(last.focus).toHaveBeenCalledOnce();
});

it("战果账页直接使用结算数量，已保留与遗失材料可同时出现", async () => {
  const html = await renderToString(createSSRApp(ResultLedger, {
    slots: [{ index: 0, spellId: "spell.icicle", name: "冰锥", kind: "projectile", manaCost: 8 }],
    wandName: "学徒法杖", victory: false,
    settlement: {
      outcome: "gameover", grants: { ore: 3, "mana-crystal": 0, "special-crystal": 0 },
      lost: { ore: 4, "mana-crystal": 0, "special-crystal": 1 }, researchPoints: 5,
      accountLevelGained: 0, characterLevelGained: 0, kills: 9, survivedSeconds: 100,
    },
  }));
  expect(html).toContain("冰锥");
  expect(html).toContain("矿石遗失");
  expect(html).toContain("结晶遗失");
  expect(html).toContain("+3");
  expect(html).toContain("-4");
  expect(html).toContain("-1");
  expect(html).not.toContain("新入藏");
});
