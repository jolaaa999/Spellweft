import { beforeEach, describe, expect, it, vi } from "vitest";
import { createSSRApp, reactive, type Ref } from "vue";
import { renderToString } from "vue/server-renderer";
import { CHARACTERS, createInitialProfile, questsFor, type QuestView } from "../src/hub/data/content";
import { hallContinuation, regionSample } from "../src/hub/components/hallSummary";
import { continueFromSave, hub, requestAbandon, resumeCurrentGame } from "../src/hub/state/hubStore";
import HallJournal from "../src/hub/components/hall/HallJournal.vue";
import MainMenuView from "../src/hub/views/MainMenuView.vue";

vi.mock("../src/hub/state/hubStore", async () => {
  const { characterById } = await import("../src/hub/data/content");
  const state = {
    phase: "menu", profile: { selectedCharacterId: "" }, save: { state: "idle" },
    session: {}, restorable: {}, restore: { active: false },
  };
  return {
    hub: state,
    probeRestorableRun: () => state.restorable,
    selectedCharacter: () => characterById(state.profile.selectedCharacterId),
    continueFromSave: vi.fn(() => ({ ok: true })), resumeCurrentGame: vi.fn(), requestAbandon: vi.fn(),
    selectCharacter: vi.fn(), retryAdventureIndex: vi.fn(), toPlayerFacingRestoreError: vi.fn(),
  };
});
vi.mock("../src/hub/state/hubAudio", () => ({ playHubSound: vi.fn() }));
vi.mock("../src/hub/components/RestoreOverlay.vue", () => ({ default: { render: () => null } }));

type Entry = { id: string; path: string; disabled: boolean };
type Menu = {
  entries: Ref<Entry[]>;
  shortcuts: Ref<{ path: string }[]>;
  activate(entry: Entry): void;
};
const renderMenu = () => renderToString(createSSRApp(MainMenuView));

// Vue 的 SSR 编译会调整静态和动态 class 的排序。把文案与同一个按钮的属性一起核对。
function entriesWith(html: string, token: string) {
  return Array.from(html.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/g))
    .filter(([,attrs])=>{
      const classes=attrs.match(/\bclass="([^"]*)"/)?.[1].split(/\s+/) ?? [];
      return classes.includes("menu-entry") && classes.includes(token);
    }).map(([,attrs,body])=>({attrs,body}));
}

/** 只用服务端渲染执行真实 setup。点击回调留在大厅层，不能启动游戏或访问存档。 */
async function bindings<T>(component: unknown, props = {}) {
  let result!: T;
  const view = component as { setup(p: object, ctx: object): T };
  await renderToString(createSSRApp({ setup() {
    result = view.setup(props, { emit: vi.fn(), expose() {} });
    return () => null;
  } }));
  return result;
}

beforeEach(() => {
  vi.clearAllMocks();
  hub.profile = createInitialProfile("旧城旅人", null, "local");
  Object.assign(hub.session, { active: false, finalized: false, summary: null, restoreError: "" });
  hub.restorable = { state: "none", available: false, info: "", detail: "", revision: null, runId: null };
});

describe("R73 · 大厅行动优先级", () => {
  it("新档默认出发，继续不可点。主菜单和舞台保留八个快捷去向且无同路径重复", async () => {
    const menu = await bindings<Menu>(MainMenuView);
    expect(menu.entries.value[0].id).toBe("adventure");
    const locked = menu.entries.value.find(e => e.id === "continue")!;
    expect(locked.disabled).toBe(true);
    menu.activate(locked);
    expect(continueFromSave).not.toHaveBeenCalled();
    const paths = [...menu.entries.value, ...menu.shortcuts.value].map(e => e.path).filter(Boolean);
    expect(new Set(paths).size).toBe(paths.length);
    expect(paths).toEqual(expect.arrayContaining([
      "/characters", "/characters/" + hub.profile!.selectedCharacterId + "/skills", "/talents",
      "/workshop", "/grimoire", "/journal", "/workshop/storage", "/workshop/research",
    ]));
    const html = await renderMenu();
    const blocked=entriesWith(html,"is-locked");
    expect(blocked).toHaveLength(1);
    expect(blocked[0].body).toContain(">继续冒险<");
    expect(blocked[0].attrs).toMatch(/\sdisabled(?:\s|$)/);
    expect(blocked[0].attrs).toContain('aria-disabled="true"');
    expect(entriesWith(html,"is-primary")[0].body).toContain(">开始冒险<");
    expect(html).toContain("暂无进行中的冒险");
    expect(html).not.toContain("放弃挂起的冒险");
  });

  it("本页会话优先于磁盘，主入口只解冻挂起局，保留该局织者、摘要和独立的放弃确认", async () => {
    const hero = CHARACTERS[1];
    Object.assign(hub.session, { active: true, suspended: true, characterId: hero.id, potions: 2,
      summary: { survivedSeconds: 69, kills: 115 } });
    Object.assign(hub.restorable, { state: "valid", available: true, tick: 120 });
    const menu = await bindings<Menu>(MainMenuView);
    expect(menu.entries.value[0]).toMatchObject({ id: "continue", disabled: false });
    menu.activate(menu.entries.value[0]);
    expect(resumeCurrentGame).toHaveBeenCalledOnce();
    expect(continueFromSave).not.toHaveBeenCalled();
    expect(requestAbandon).not.toHaveBeenCalled();
    const html = await renderMenu();
    expect(html.match(/>继续冒险</g)).toHaveLength(1);
    const preferred=entriesWith(html,"is-primary");
    expect(preferred).toHaveLength(1);
    expect(preferred[0].body).toContain(">继续冒险<");
    expect(preferred[0].attrs).toContain('aria-describedby="hall-save-details"');
    expect(html).toContain("挂起的冒险 · 01:09");
    expect(html).toContain(hero.name + "的冒险已挂起");
    expect(html).toContain("击杀 <b>115</b>");
    expect(html).toContain('aria-haspopup="dialog"');
    expect(html).toContain("放弃挂起的冒险");
    expect(html).not.toContain("data-resume-tick");
  });

  it("刷新档保留零 Tick 和真实读档路径，已结算的活动会话不能借旧索引继续", async () => {
    Object.assign(hub.restorable, { state: "valid", available: true, tick: 0 });
    const menu = await bindings<Menu>(MainMenuView);
    expect(menu.entries.value[0].id).toBe("continue");
    menu.activate(menu.entries.value[0]);
    expect(continueFromSave).toHaveBeenCalledOnce();
    expect(resumeCurrentGame).not.toHaveBeenCalled();
    const preferred=entriesWith(await renderMenu(),"is-primary");
    expect(preferred).toHaveLength(1);
    expect(preferred[0].body).toContain(">继续冒险<");
    expect(preferred[0].attrs).toContain('data-resume-tick="0"');
    expect(hallContinuation({ active: true, finalized: true }, hub.restorable)).toBe("none");
    Object.assign(hub.session, { active: true, finalized: true });
    expect(await renderMenu()).toContain("暂无进行中的冒险");
  });

  it("读档失败保留可重试入口，不把出发或继续突出为默认选项", async () => {
    Object.assign(hub.restorable, { state: "read-error", detail: "暂时读不到冒险记录" });
    const html = await renderMenu();
    expect(html).toContain("暂时读不到冒险记录");
    expect(html).toContain("重新读取冒险");
    expect(entriesWith(html,"is-primary")).toHaveLength(0);
    for (const state of ["corrupt", "read-error", "restoring", "version-incompatible"] as const) {
      expect(hallContinuation(hub.session, { state, available: true })).toBe("none");
    }
  });
});

describe("R73 · 行旅手札", () => {
  it("翻页可首尾循环，更新任务时按目标本身跟随，已完成的目标不再占用当前页", async () => {
    const profile = hub.profile!;
    const props = reactive({ profile, objectives: questsFor(profile).slice(0,3) });
    const page = await bindings<{ objective: Ref<QuestView>; turn(direction: number): void }>(HallJournal, props);
    expect(page.objective.value.id).toBe("quest.talent");
    page.turn(-1);
    expect(page.objective.value.link).toBe("/adventure/prepare");
    page.turn(1);
    page.turn(1);
    expect(page.objective.value.link).toBe("/workshop/research");
    props.objectives.shift();
    expect(page.objective.value.id).toBe("quest.research");
    props.objectives.shift();
    expect(page.objective.value.id).toBe("quest.adventure");
    expect(regionSample("ice")).not.toBe(regionSample("forest"));
    expect(regionSample("../../private")).not.toContain("..");
  });
});
