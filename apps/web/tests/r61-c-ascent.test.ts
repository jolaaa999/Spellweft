import { beforeEach, describe, expect, it, vi } from "vitest";
import { createSSRApp, isProxy, type Ref } from "vue";
import { renderToString } from "vue/server-renderer";
import { OATHS, SIGILS, TIERS, ordinary, type AscentChoice, type OathId } from "../src/game/expedition/ascent";
import { createInitialProfile, type HubProfile } from "../src/hub/data/content";
import { hub, requestStartAdventure } from "../src/hub/state/hubStore";
import AdventurePrepareView from "../src/hub/views/AdventurePrepareView.vue";
import MainMenuView from "../src/hub/views/MainMenuView.vue";
import AscentDialog from "../src/hub/components/ascent/AscentDialog.vue";
import { challengeGoal } from "../src/hub/components/ascent/atlas";

vi.mock("../src/hub/state/hubStore", async () => {
  const { characterById } = await import("../src/hub/data/content");
  const hub = { profile: null as HubProfile | null, session: { active: false }, save: { state: "idle" } };
  return {
    hub, listWandInstances: () => hub.profile!.wandCollection!.instances,
    selectedCharacter: () => characterById(hub.profile!.selectedCharacterId),
    probeRestorableRun: () => ({ state: "none", available: false, info: "尚未出发" }),
    needsAdventureIndex: () => false, saveWandLoadout: vi.fn(async () => ({ ok: true })),
    retryAdventureIndex: vi.fn(), selectWandInstance: vi.fn(), requestStartAdventure: vi.fn(),
  };
});

interface Sheet {
  tier: Ref<number>;
  draft: Ref<AscentChoice>;
  preview: Ref<{ id: string; owned: boolean } | undefined>;
  toggleDuo(): void;
  pickOath(id: OathId | null): void;
  pickSigil(id?: string): void;
  sigilKeys(event: KeyboardEvent): void;
  reset(): void;
  apply(): void;
  dismiss(): void;
}
interface Preparation {
  ascent: Ref<AscentChoice>;
  slots: Ref<(string | null)[]>;
  carry: Ref<number>;
  start(): Promise<void>;
}

// SSR 只取真实 setup 的交互状态。不需要虚拟浏览器、战斗循环或本地存储。
async function setupBindings<T>(component: unknown, props = {}, emit = vi.fn()) {
  let bindings!: T;
  const view = component as { setup(p: object, ctx: object): T };
  await renderToString(createSSRApp({ setup() {
    bindings = view.setup(props, { emit, expose() {} });
    return () => null;
  } }));
  return bindings;
}

describe("出发准备与星蚀选择", () => {
  beforeEach(() => {
    hub.profile = createInitialProfile("星旅人", null, "local");
    vi.clearAllMocks();
  });

  it("新档以普通远征出发，所有锁定阶位可检查，誓约从第一局可选", async () => {
    const profile = hub.profile!;
    const page = await renderToString(createSSRApp(AdventurePrepareView));
    expect(page).toContain("星蚀与誓约");
    expect(page).toContain("普通远征");
    expect(page).toContain("进入遗迹");
    expect(challengeGoal(profile)).toBeUndefined();
    const html = await renderToString(createSSRApp(AscentDialog, { profile, choice: ordinary() }));
    expect(html).toMatch(/<dialog[^>]*aria-modal="true"[^>]*aria-labelledby="ascent-heading"/);
    expect(html.match(/ data-tier="/g)).toHaveLength(TIERS.length);
    expect(html.match(/ data-oath="/g)).toHaveLength(OATHS.length + 1);
    expect(html.match(/ data-sigil="/g)).toHaveLength(SIGILS.length + 1);
    for (const tier of TIERS.slice(1)) {
      const button = html.match(new RegExp('<button[^>]*data-tier="' + tier.tier + '"[^>]*>'))?.[0];
      expect(button).toContain(tier.name + "，尚未解锁，可预览");
      expect(button).not.toContain("disabled");
    }
    for (const oath of OATHS) expect(html).toContain(oath.detail);
    const draft = await setupBindings<Sheet>(AscentDialog, { profile, choice: ordinary() });
    draft.pickOath("haste");
    expect(draft.draft.value).toEqual({ tier: 0, oath: "haste" });
    const prep = await setupBindings<Preparation>(AdventurePrepareView);
    await prep.start();
    expect(requestStartAdventure).toHaveBeenCalledOnce();
    expect(vi.mocked(requestStartAdventure).mock.calls[0][0]).not.toHaveProperty("ascent");
  });

  it("旧胜场开放一阶，预览锁定星印保留原携带，取消或检查锁定阶位不提交", async () => {
    const profile = hub.profile!;
    profile.stats.victories = 3;
    expect(challengeGoal(profile)).toMatchObject({ title: "挑战 星蚀 I", progress: 0 });
    const choice: AscentChoice = { tier: 1, oath: "risk", sigil: SIGILS[0].id };
    const original = JSON.stringify(profile);
    const emit = vi.fn();
    const sheet = await setupBindings<Sheet>(AscentDialog, { profile, choice }, emit);
    sheet.pickSigil(SIGILS[6].id);
    expect(sheet.preview.value).toMatchObject({ id: SIGILS[6].id, owned: false });
    expect(sheet.draft.value).toEqual(choice);
    sheet.tier.value = 6;
    sheet.apply();
    expect(emit).not.toHaveBeenCalled();
    sheet.reset();
    expect(sheet.draft.value).toEqual(ordinary());
    sheet.dismiss();
    expect(emit.mock.calls).toEqual([["close"]]);
    expect(choice).toEqual({ tier: 1, oath: "risk", sigil: SIGILS[0].id });
    expect(JSON.stringify(profile)).toBe(original);
  });

  it("通关后的大厅把下一阶和实际入口放在当前目标首位", async () => {
    hub.profile!.stats.victories = 1;
    const page = await setupBindings<{
      objectives: Ref<{ title: string; link: string }[]>;
      entries: Ref<{ id: string; path: string; sub: string }[]>;
    }>(MainMenuView);
    expect(page.objectives.value[0]).toMatchObject({ title: "挑战 星蚀 I", link: "/adventure/prepare" });
    expect(page.entries.value[0]).toMatchObject({ id: "adventure", path: "/adventure/prepare", sub: "挑战 星蚀 I" });
    expect(page.objectives.value.length).toBeLessThanOrEqual(3);
  });

  it("星印上下键移动到同列，不修改携带或越过选择弹层", async () => {
    const sheet = await setupBindings<Sheet>(AscentDialog, { profile: hub.profile, choice: ordinary() });
    const buttons = Array.from({ length: 8 }, () => ({ focus: vi.fn(), scrollIntoView: vi.fn() }));
    const grid = { querySelectorAll: () => buttons };
    const preventDefault = vi.fn();
    sheet.sigilKeys({ key: "ArrowDown", currentTarget: grid, target: buttons[1], preventDefault } as unknown as KeyboardEvent);
    expect(buttons[5].focus).toHaveBeenCalledOnce();
    sheet.sigilKeys({ key: "ArrowUp", currentTarget: grid, target: buttons[5], preventDefault } as unknown as KeyboardEvent);
    expect(buttons[1].focus).toHaveBeenCalledOnce();
    expect(preventDefault).toHaveBeenCalledTimes(2);
    expect(sheet.draft.value).toEqual(ordinary());
  });

  it("星印可单独带入普通局，阶位与誓约使用独立快照，不覆盖装配和药剂", async () => {
    const profile = hub.profile!;
    profile.stats.victories = 1;
    const emit = vi.fn();
    const sheet = await setupBindings<Sheet>(AscentDialog, { profile, choice: ordinary() }, emit);
    sheet.pickSigil(SIGILS[0].id);
    sheet.apply();
    const carried = { tier: 0, oath: null, sigil: SIGILS[0].id };
    expect(emit.mock.calls).toEqual([["confirm", carried], ["close"]]);
    const prep = await setupBindings<Preparation>(AdventurePrepareView);
    prep.carry.value = 1;
    const slots = [...prep.slots.value];
    prep.ascent.value = sheet.draft.value;
    await prep.start();
    const start = vi.mocked(requestStartAdventure);
    expect(start.mock.calls[0][0]).toMatchObject({ ascent: carried, potions: 1, slots });
    expect(isProxy(start.mock.calls[0][0].ascent)).toBe(false);
    prep.ascent.value.tier = 1;
    prep.ascent.value.oath = "runes";
    await prep.start();
    expect(start.mock.calls[0][0].ascent).toEqual(carried);
    expect(start.mock.calls[1][0]).toMatchObject({ ascent: { ...carried, tier: 1, oath: "runes" }, slots, potions: 1 });
  });

  it("双猎不能在预览中勾选，升阶和降阶与誓约独立，确认才改变出发快照",async()=>{
    const profile=hub.profile!;
    const lock=await setupBindings<Sheet>(AscentDialog,{profile,choice:ordinary()});
    lock.tier.value=3;
    lock.toggleDuo();
    expect(lock.draft.value.dual).toBeUndefined();
    profile.stats.victories=3;
    profile.campaign={version:1,highest:2,clears:[1,1,1,0,0,0,0],bestSeconds:[500,600,700,0,0,0,0],
      oaths:{runes:1,risk:0,haste:0},heroes:{}};
    const emit=vi.fn();
    const sheet=await setupBindings<Sheet>(AscentDialog,{profile,choice:ordinary()},emit);
    sheet.tier.value=2;
    sheet.toggleDuo();
    expect(sheet.draft.value.dual).toBeUndefined();
    sheet.tier.value=3;
    sheet.pickOath("runes");
    sheet.pickSigil(SIGILS[0].id);
    sheet.toggleDuo();
    expect(sheet.draft.value).toMatchObject({tier:3,dual:true,oath:"runes",sigil:SIGILS[0].id});
    expect(emit).not.toHaveBeenCalled();
    sheet.apply();
    expect(emit.mock.calls[0][1].dual).toBe(true);
    sheet.tier.value=2;
    expect(sheet.draft.value.dual).toBeUndefined();
    sheet.tier.value=3;
    expect(sheet.draft.value.dual).toBeUndefined();
    sheet.toggleDuo();sheet.reset();
    expect(sheet.draft.value).toEqual(ordinary());
    expect(emit.mock.calls[0][1].dual).toBe(true);
  });
});
