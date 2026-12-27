import { createSSRApp, nextTick, type Ref } from "vue";
import { renderToString } from "vue/server-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RELICS, type RelicKey } from "../src/game/relics/catalog";
import { createInitialProfile, type HubProfile } from "../src/hub/data/content";
import { campaignOf } from "../src/hub/growth/campaign";
import { changeRelic, forgeRelic, registerRelicRun, type RelicCard } from "../src/hub/relics/collection";
import RelicForge from "../src/hub/components/relics/RelicForge.vue";

const controls = vi.hoisted(() => ({
  hub: { closing: false, recordingReward: false },
  craft: vi.fn(), wear: vi.fn(), confirm: vi.fn(), navigate: vi.fn(),
}));
vi.mock("../src/hub/state/hubStore", () => ({
  hub: controls.hub, craftRelic: controls.craft, wearRelic: controls.wear,
}));
vi.mock("../src/hub/state/hubAudio", () => ({ playHubSound: vi.fn() }));
vi.mock("../src/hub/state/navigation", () => ({
  confirmAction: controls.confirm, navigateTo: controls.navigate,
}));

const fresh = () => createInitialProfile("小锻工", null, "local");
const render = (profile: HubProfile, initial?: RelicKey) =>
  renderToString(createSSRApp(RelicForge, { profile, initial }));

function veteran() {
  const profile = fresh();
  profile.stats = { totalKills: 7000, runs: 10, victories: 6, bestSurvival: 480 };
  profile.meta.resources.wallet = { ...profile.meta.resources.wallet, "mana-crystal": 220, "special-crystal": 37 };
  profile.bestiary = {
    "enemy.elite_mine": { journeys: 9, kills: 9 },
    "enemy.elite_ice": { journeys: 4, kills: 4 },
  };
  const campaign = campaignOf(profile);
  campaign.clears = [3, 1, 1, 1, 0, 0, 0];
  profile.campaign = campaign;
  return profile;
}
function done(change: ReturnType<typeof forgeRelic>) {
  if (!change.ok) throw new Error(change.message);
  return change.profile;
}

interface View {
  card: Ref<RelicCard>;
  failed: Ref<RelicKey | undefined>;
  busy: Ref<boolean>;
  actions: Ref<HTMLElement | undefined>;
  select(id: RelicKey): void;
  save(kind: "forge" | "wear", item: RelicCard): Promise<void>;
  ask(): void;
}

// 在真实 SSR 实例中读取 setup 的操作，余额与持有判断仍使用游戏的规则。
async function setup(profile: HubProfile, initial?: RelicKey) {
  const component = RelicForge as unknown as { setup(props: object, context: object): View };
  let view!: View;
  await renderToString(createSSRApp({ setup() {
    view = component.setup({ profile, initial }, { expose() {} });
    return () => null;
  } }));
  return view;
}

describe("六域遗物工坊", () => {
  beforeEach(() => {
    controls.hub.recordingReward = false;
    controls.craft.mockReset();
    controls.wear.mockReset();
    controls.confirm.mockReset();
    controls.navigate.mockReset();
  });
  afterEach(() => { vi.unstubAllGlobals(); });

  it("新档可浏览六件遗物，缺口与材料一致，锁定锻造不会调用消费", async () => {
    const p = fresh();
    const before = JSON.stringify(p);
    const html = await render(p);
    expect(html.match(/data-relic="/g)).toHaveLength(6);
    for (const item of RELICS) expect(html).toContain(item.name);
    expect(html.match(/<button[^>]*data-forge="forest"[^>]*>/)?.[0]).toMatch(/\sdisabled(?:[\s=>])/);
    expect(html).not.toContain("data-wear=");
    expect(html).toContain("击败枝灯鹿王");
    expect(html).toContain("还差 3 魔晶");
    expect(html).toContain("还差 1 特殊结晶");
    expect(html).toContain("出发准备");
    const ui = await setup(p);
    ui.ask();
    await ui.save("wear", ui.card.value);
    expect(controls.confirm).not.toHaveBeenCalled();
    expect(controls.craft).not.toHaveBeenCalled();
    expect(controls.wear).not.toHaveBeenCalled();
    expect(JSON.stringify(p)).toBe(before);
  });

  it("图鉴定位每件遗物，六图同屏的渐变、宝石、铭牌和舞台引用互不冲突", async () => {
    for (const item of RELICS) {
      const html = await render(veteran(), item.id);
      expect(html.match(new RegExp('data-figure="' + item.id + '"', 'g'))).toHaveLength(2);
      expect(html).toContain('data-forge="' + item.id + '"');
      expect(html).toContain(item.trigger);
      expect(html).toContain(item.lore);
      for (const text of item.steps) expect(html).toContain(text);
      const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map(m => m[1]);
      const refs = [...html.matchAll(/(?:url\(#|href="#)([\w-]+)/g)].map(m => m[1]);
      expect(new Set(ids).size).toBe(ids.length);
      expect(refs.length).toBeGreaterThan(20);
      const available = new Set(ids);
      expect(refs.every(id => available.has(id))).toBe(true);
      expect(html).not.toContain("href=\"http");
    }
  });

  it("默认选可锻造物，已佩戴优先，图鉴指定优先级最高。展示随行记录和满阶上限", async () => {
    const v = veteran();
    expect((await setup(v)).card.value.id).toBe("mine");
    let p = done(forgeRelic(v, "mine", 1));
    p = done(forgeRelic(p, "mine", 2));
    p = done(forgeRelic(p, "mine", 3));
    p = done(forgeRelic(p, "ice", 1));
    p = done(changeRelic(p, "ice"));
    p.relics = registerRelicRun(p, { id:"mine", rank:3, count:9 }, 88);
    expect((await setup(p)).card.value.id).toBe("ice");
    const html = await render(p, "mine");
    expect(html).toContain("三阶已铸成");
    expect(html).toContain("更换佩戴");
    expect(html).toContain("随行 1 局");
    expect(html).toContain("触发 9 次");
    expect(html).not.toContain("data-forge=");
    expect(await render(p)).toContain("卸下");
  });

  it("确认框保留物件和目标阶位，切换预览后拒绝陈旧回调，保存中避免重复提交", async () => {
    const p = veteran();
    const ui = await setup(p);
    ui.ask();
    const first = controls.confirm.mock.calls[0];
    expect(first[1]).toContain("9 魔晶");
    expect(first[1]).toContain("1 特殊结晶");
    expect(first[1]).toContain("熔心钻锥");
    expect(controls.craft).not.toHaveBeenCalled();
    ui.select("ice");
    ui.select("mine");
    first[3]();
    ui.select("ice");
    expect(controls.craft).not.toHaveBeenCalled();
    let finish!: (ok: boolean) => void;
    controls.craft.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    ui.ask();
    const confirm = controls.confirm.mock.calls[1][3];
    confirm();
    confirm();
    ui.ask();
    expect(ui.busy.value).toBe(true);
    expect(controls.confirm).toHaveBeenCalledTimes(2);
    expect(controls.craft).toHaveBeenCalledTimes(1);
    expect(controls.craft).toHaveBeenCalledWith("ice", 1);
    finish(true);
    await nextTick();
    expect(ui.busy.value).toBe(false);
    confirm();
    expect(controls.craft).toHaveBeenCalledTimes(1);
  });

  it("失败保留原物件与焦点，可按相同阶位重试。佩戴不改造原档", async () => {
    const p = done(forgeRelic(veteran(), "mine", 1));
    const before = JSON.stringify(p);
    const ui = await setup(p, "mine");
    expect(ui.card.value.goal?.rank).toBe(2);
    const focus = vi.fn();
    const body = {};
    vi.stubGlobal("document", { body, activeElement: body });
    ui.actions.value = { querySelector: (s: string) => s === "[data-forge]:enabled" ? { focus } : null } as unknown as HTMLElement;
    controls.craft.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    await ui.save("forge", ui.card.value);
    expect(ui.failed.value).toBe("mine");
    expect(focus).toHaveBeenCalledOnce();
    expect(ui.card.value.rank).toBe(1);
    await ui.save("forge", ui.card.value);
    expect(controls.craft.mock.calls).toEqual([["mine",2],["mine",2]]);
    expect(ui.failed.value).toBeUndefined();
    controls.wear.mockResolvedValueOnce(true).mockResolvedValueOnce(true);
    await ui.save("wear", ui.card.value);
    const wearing = await setup(done(changeRelic(p, "mine")));
    await wearing.save("wear", wearing.card.value);
    expect(controls.wear.mock.calls).toEqual([["mine"], [null]]);
    expect(JSON.stringify(p)).toBe(before);
  });

  it("其他永久操作正在保存时不打开确认、叠加材料消费或改变佩戴", async () => {
    const p = done(forgeRelic(veteran(), "mine", 1));
    controls.hub.recordingReward = true;
    const ui = await setup(p, "mine");
    ui.ask();
    await ui.save("wear", ui.card.value);
    expect(controls.craft).not.toHaveBeenCalled();
    expect(controls.confirm).not.toHaveBeenCalled();
    expect(controls.wear).not.toHaveBeenCalled();
  });
});
