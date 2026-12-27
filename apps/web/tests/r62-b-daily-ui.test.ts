import { createSSRApp, type Ref } from "vue";
import { renderToString } from "vue/server-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createInitialProfile, type HubProfile } from "../src/hub/data/content";
import { advanceDailies, claimDailyReward, dailyBoard, dayKey, type DailyRow } from "../src/hub/daily";
import DailyBoard from "../src/hub/daily/DailyBoard.vue";
import DailyShortcut from "../src/hub/daily/DailyShortcut.vue";

const actions = vi.hoisted(() => ({ claim: vi.fn(), navigate: vi.fn() }));
vi.mock("../src/hub/state/hubStore", () => ({ claimDaily: actions.claim }));
vi.mock("../src/hub/state/navigation", () => ({ navigateTo: actions.navigate }));
vi.mock("../src/hub/state/hubAudio", () => ({ playHubSound: vi.fn() }));

const today = new Date(2027, 1, 2, 13).valueOf();
const yesterday = new Date(2027, 1, 1, 13).valueOf();
const fresh = () => createInitialProfile("回信", null, "local");
const complete = (date: number) => advanceDailies(fresh(), dayKey(date), {
  kills: 200, damage: 8500, seconds: 250, casts: 420, xp: 1500, criticals: 28, seals: 3,
  trials: 2, opened: 2, risks: 0, obtained: 0, evolutions: 0, victories: 0,
});
const page = (profile: HubProfile) => renderToString(createSSRApp(DailyBoard, { profile }));
const shortcut = (profile: HubProfile) => renderToString(createSSRApp(DailyShortcut, { profile }));

interface BoardControls {
  visible: Ref<DailyRow[]>;
  busy: Ref<string>;
  feedback: Ref<string>;
  failed: Ref<boolean>;
  take(row: DailyRow, event: MouseEvent): Promise<void>;
  toggleArchive(): void;
}

/** 与工坊手札相同，直接在组件的 setup 上验证操作，不需要测试专用的全局入口。 */
async function controls(profile: HubProfile) {
  const view = DailyBoard as unknown as { setup(props: object, context: object): BoardControls };
  let state!: BoardControls;
  await renderToString(createSSRApp({ setup() {
    state = view.setup({ profile }, { expose() {} });
    return () => null;
  } }));
  return state;
}

describe("每日委托 · 日志页和大厅入口", () => {
  beforeEach(() => {
    vi.spyOn(Date, "now").mockReturnValue(today);
    actions.claim.mockReset();
    actions.navigate.mockReset();
  });
  afterEach(() => { vi.restoreAllMocks(); });

  it("新档显示三幅插画、三个进度、实际法术和领取说明，浏览不改档", async () => {
    const p = fresh();
    p.research.target = "research.spell.heavy";
    const before = JSON.stringify(p);
    const html = await page(p);
    expect(html.match(/data-task=/g)).toHaveLength(3);
    expect(html.match(/<progress\b/g)).toHaveLength(3);
    expect(html.match(/class="daily-sigil"/g)).toHaveLength(3);
    expect(html).toContain("本地零点刷新");
    expect(html).toContain("主动放弃不计");
    expect(html).toContain("永久法术 · 目标路线");
    expect(html).toContain(dailyBoard(p).rows[2].reward.name);
    expect(html).toContain("矿石 × 3");
    expect(html).toContain("研究点 × 1");
    expect(await shortcut(p)).toContain("已完成 0 / 3");
    expect(JSON.stringify(p)).toBe(before);
    expect(actions.claim).not.toHaveBeenCalled();
  });

  it("已领保留实际法术名，入口只统计仍可领取的份数", async () => {
    const p = complete(today);
    const spell = dailyBoard(p).rows[2];
    expect(await shortcut(p)).toContain("3 份奖励可领取");
    const result = claimDailyReward(p, spell.day, spell.id);
    if (!result.ok) throw new Error(result.message);
    const html = await page(result.profile);
    expect(html).toContain("已领取");
    expect(html).toContain(spell.reward.name);
    expect(await shortcut(result.profile)).toContain("2 份奖励可领取");
  });

  it("新一天只列今天三条。切换往日补领时提交旧日期，保存中不能重入，失败可重试", async () => {
    const p = complete(yesterday);
    const html = await page(p);
    expect(html.match(/data-task=/g)).toHaveLength(3);
    expect(html).toContain("往日待领 · 3");
    const link = await shortcut(p);
    expect(link).toContain("已完成 0 / 3");
    expect(link).toContain("3 份奖励可领取");
    const ui = await controls(p);
    expect(ui.visible.value.every(row => row.day === dayKey(today))).toBe(true);
    ui.toggleArchive();
    const first = ui.visible.value[0];
    expect(first.day).toBe(dayKey(yesterday));
    const mouse = { detail: 1 } as MouseEvent;
    let finish!: (ok: boolean) => void;
    actions.claim.mockImplementationOnce(() => new Promise<boolean>(resolve => { finish = resolve; }));
    const saving = ui.take(first, mouse);
    expect(ui.busy.value).toBeTruthy();
    expect(ui.feedback.value).toBe("");
    await ui.take(first, mouse);
    expect(actions.claim).toHaveBeenCalledTimes(1);
    expect(actions.claim).toHaveBeenCalledWith(dayKey(yesterday), first.id);
    finish(false);
    await saving;
    expect(ui.busy.value).toBe("");
    expect(ui.failed.value).toBe(true);
    expect(ui.visible.value[0].ready).toBe(true);
    actions.claim.mockResolvedValueOnce(true);
    await ui.take(first, mouse);
    expect(actions.claim).toHaveBeenCalledTimes(2);
    expect(ui.feedback.value).toContain(first.reward.name);
  });

  it("大厅按钮到每日页，不自行领取或动用研究", async () => {
    const button = DailyShortcut as unknown as { setup(props: object, context: object): { open(): void } };
    await renderToString(createSSRApp({ setup() {
      button.setup({ profile: complete(today) }, { expose() {} }).open();
      return () => null;
    } }));
    expect(actions.navigate).toHaveBeenCalledWith("/journal/daily");
    expect(actions.claim).not.toHaveBeenCalled();
  });
});
