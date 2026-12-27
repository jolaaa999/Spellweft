import { describe, expect, it, vi } from "vitest";
import { createSSRApp, type Ref } from "vue";
import { renderToString } from "vue/server-renderer";
import {
  ALL_SIGILS, MAX_TIER, SIGILS, VIGIL_SIGILS, ordinary,
  type AscentChoice, type EclipseTier, type VigilGoal, type VoyageResult,
} from "../src/game/expedition/ascent";
import { CHARACTERS, createInitialProfile, type HubProfile } from "../src/hub/data/content";
import { campaignOf } from "../src/hub/growth/campaign";
import { choiceLabel } from "../src/hub/components/ascent/atlas";
import { vigilAtlas } from "../src/hub/components/ascent/vigilAtlas";
import { readableVoyage, voyageReport } from "../src/hub/components/ascent/voyage";
import AscentDialog from "../src/hub/components/ascent/AscentDialog.vue";
import AscentHonours from "../src/hub/components/ascent/AscentHonours.vue";
import VigilAtlas from "../src/hub/components/ascent/VigilAtlas.vue";

const [first, six, three] = VIGIL_SIGILS;
const hard: AscentChoice = { tier: MAX_TIER, oath: "haste" };

function profileWith(wins: 0 | 1 | 2 | 3, passed = true) {
  const profile = createInitialProfile("冕星", null, "local");
  const sixth = wins + Number(passed);
  profile.stats.victories = 6 + sixth;
  const book = profile.campaign = campaignOf(profile);
  book.clears = [1,1,1,1,1,1,sixth];
  book.highest = sixth ? 6 : 5;
  if (wins) {
    book.vigil = {
      wins, bestSeconds: 440,
      regions: {
        forest: wins === 3 ? 2 : 1, ruins: wins === 3 ? 2 : 1, abyss: wins === 3 ? 2 : 1,
        ...(wins >= 2 && { mine: 1, fungal: 1, ice: 1 }),
      },
      heroes: {},
    };
    for (const {id} of CHARACTERS.slice(0, wins)) {
      book.vigil.heroes[id] = 1;
      book.heroes[id] = [0,0,0,0,0,0,1];
    }
  }
  return profile;
}

interface Sheet {
  tier: Ref<EclipseTier>;
  draft: Ref<AscentChoice>;
  mapOpen: Ref<boolean>;
  previewGoal: Ref<{ vigilGoal: VigilGoal; owned: boolean; count: number; target: number } | undefined>;
  toggleDuo(): void;
  toggleVigil(): void;
  toggleMap(): Promise<void>;
  wearFromMap(id: string): Promise<void>;
  reset(): void;
  dismiss(): void;
  apply(): void;
  pickSigil(id: string): void;
  sigilKeys(e: KeyboardEvent): void;
}

async function select(profile: HubProfile, choice: AscentChoice = hard, emit = vi.fn()): Promise<Sheet> {
  let sheet!: Sheet;
  const source = AscentDialog as unknown as { setup(p: object, ctx: object): Sheet };
  await renderToString(createSSRApp({ setup() {
    sheet = source.setup({ profile, choice }, { emit, expose() {} });
    return () => null;
  } }));
  return sheet;
}

const render = (profile: HubProfile, choice: AscentChoice = hard) =>
  renderToString(createSSRApp(AscentDialog, { profile, choice }));

describe("星冕远征选择与星图", () => {
  it("仅开放星蚀 VI 还不能守印。首通后低阶仍禁用，逐光只为守印延长", async () => {
    const before = profileWith(0, false);
    const locked = await render(before);
    expect(locked.match(/<button[^>]*data-vigil-choice[^>]*>/)?.[0]).toContain("disabled");
    expect(locked).toContain("通关星蚀 VI 后开放");
    expect(locked.match(/ data-sigil="/g)).toHaveLength(SIGILS.length + 1);
    expect(locked).not.toContain("data-vigil-map");
    const sheet = await select(before);
    sheet.toggleVigil();
    expect(sheet.draft.value).toEqual(hard);
    const ready = profileWith(0);
    const classic = await render(ready, ordinary());
    expect(classic.match(/<button[^>]*data-vigil-choice[^>]*>/)?.[0]).toContain("disabled");
    expect(classic.match(/ data-sigil="/g)).toHaveLength(ALL_SIGILS.length + 1);
    expect(classic).toContain("6 分 30 秒");
    const active = await render(ready, { ...hard, vigil: true });
    const control = active.match(/<button[^>]*data-vigil-choice[^>]*>/)?.[0];
    expect(control).not.toContain("disabled");
    expect(control).toContain('aria-pressed="true"');
    expect(active).toContain("7 分 30 秒");
    expect(active).not.toContain("6 分 30 秒");
  });

  it("切换阶位只撤销不适用的开关，取消、重置与确认不会改写入参", async () => {
    const profile = profileWith(1);
    const emit = vi.fn();
    const choice: AscentChoice = { ...hard, sigil: first.id };
    const source = JSON.stringify({ profile, choice });
    const sheet = await select(profile, choice, emit);
    sheet.toggleDuo();
    sheet.toggleVigil();
    expect(sheet.draft.value).toEqual({ ...choice, dual: true, vigil: true });
    expect(choiceLabel(sheet.draft.value)).toContain("星冕远征");
    sheet.tier.value = 5;
    sheet.toggleVigil();
    expect(sheet.draft.value).toEqual({ ...choice, tier: 5, dual: true });
    sheet.tier.value = 6;
    expect(sheet.draft.value).not.toHaveProperty("vigil");
    sheet.toggleVigil();
    sheet.dismiss();
    expect(emit.mock.calls).toEqual([["close"]]);
    const confirm = vi.fn();
    const edit = await select(profile, { ...choice, vigil: true }, confirm);
    edit.apply();
    edit.reset();
    expect(confirm.mock.calls).toEqual([["confirm", { ...choice, vigil: true }], ["close"]]);
    expect(edit.draft.value).toEqual(ordinary());
    expect(JSON.stringify({ profile, choice })).toEqual(source);
  });

  it("未达成的星图奖励只能预览，已经获得的星印可以回到普通局使用", async () => {
    const profile = profileWith(1);
    const sheet = await select(profile, ordinary());
    await sheet.toggleMap();
    expect(sheet.mapOpen.value).toBe(true);
    await sheet.wearFromMap(six.id);
    expect(sheet.mapOpen.value).toBe(true);
    expect(sheet.draft.value).toEqual(ordinary());
    await sheet.wearFromMap(first.id);
    expect(sheet.mapOpen.value).toBe(false);
    expect(sheet.draft.value).toEqual({ ...ordinary(), sigil: first.id });
    sheet.pickSigil(six.id);
    expect(sheet.previewGoal.value).toMatchObject({ vigilGoal: "regions", count: 3, target: 6, owned: false });
    expect(choiceLabel(sheet.draft.value)).toBe("普通远征 · 落日花冠");
    const html = await renderToString(createSSRApp(VigilAtlas, { campaign: campaignOf(profile), picking: true }));
    expect(html.match(/ data-vigil-wear="/g)).toHaveLength(1);
    expect(html).toContain('data-vigil-wear="' + first.id + '"');
    for (const badge of VIGIL_SIGILS) expect(html).toContain(badge.detail);
    const unlocked = await select(profileWith(3), ordinary());
    for (const badge of [six, three]) {
      unlocked.pickSigil(badge.id);
      expect(unlocked.draft.value).toEqual({ ...ordinary(), sigil: badge.id });
    }
  });

  it("星图显示真实的六域与三位织者，不依赖最近历史，也不把普通胜场推算成星冕", async () => {
    const profile = profileWith(2);
    expect(profile.history).toHaveLength(0);
    expect(vigilAtlas(campaignOf(profile)).prizes.map(item => item.owned)).toEqual([true,true,false]);
    const html = await renderToString(createSSRApp(AscentHonours, { profile }));
    expect(html).toContain("2 胜 · 最快 07:20");
    expect(html.match(/ data-vigil-region="/g)).toHaveLength(6);
    expect(html.match(/ data-vigil-hero="/g)).toHaveLength(3);
    expect(html.match(/ data-vigil-goal="/g)).toHaveLength(3);
    expect(html).not.toContain("data-vigil-wear");
    const old = profileWith(0);
    const atlas = vigilAtlas(campaignOf(old));
    expect(atlas.lit).toBe(0);
    expect(atlas.woven).toBe(0);
    expect(atlas.prizes.some(item => item.owned)).toBe(false);
  });

  it("十一格星印的末行只含三枚，上下键沿同列循环且不改变携带", async () => {
    const sheet = await select(profileWith(3), ordinary());
    const buttons = Array.from({ length: 11 }, () => ({ focus: vi.fn(), scrollIntoView: vi.fn() }));
    const grid = { querySelectorAll: () => buttons };
    for (const [from, key, to] of [[4,"ArrowDown",8], [8,"ArrowDown",0], [2,"ArrowUp",10], [7,"ArrowDown",3]] as const) {
      const preventDefault = vi.fn();
      sheet.sigilKeys({ key, target: buttons[from], currentTarget: grid, preventDefault } as unknown as KeyboardEvent);
      expect(buttons[to].focus).toHaveBeenCalledOnce();
      expect(preventDefault).toHaveBeenCalledOnce();
    }
    expect(sheet.draft.value).toEqual(ordinary());
  });
});

describe("星冕回顾", () => {
  const complete: VoyageResult = {
    tier: 6, dual: true, duets: 2, vigil: true, vigilBeats: 9, oath: "haste", sigil: first.id,
    route: ["mine", "fungal", "ice"], seals: 3, trials: 1, opened: 1, risks: 0,
    firstClear: false, newBest: false, oathMet: false, study: [], honours: ["heroes", "regions"],
  };
  it("按实际回执展示每枚首次奖励，不用最高阶的首通星印代替", () => {
    expect(readableVoyage(complete)).toBe(complete);
    const record = voyageReport(complete, true, 452);
    expect(record.notes).toContain("携带 · 落日花冠");
    expect(record.notes).toContain("星冕守印 9/9");
    expect(record.notes).toContain("双猎 2/2");
    expect(record.rewards).toContain(six.name);
    expect(record.rewards).toContain(three.name);
    expect(record.rewards).not.toContain(SIGILS[6].name);
    expect(record.missed).toBe("逐光超时");
  });
  it("阵亡记录显示已守拍数，不把未完的挑战计为解锁", () => {
    const partial: VoyageResult = { ...complete, honours: undefined, vigilBeats: 7 };
    expect(readableVoyage(partial)).toBe(partial);
    const lost = voyageReport(partial, false, 398);
    expect(lost.notes).toContain("星冕守印 7/9");
    expect(lost.rewards).toBe("");
    expect(voyageReport(complete, false, 452).rewards).toBe("");
    expect(readableVoyage({ ...complete, vigilBeats: 10 })).toBeUndefined();
    expect(readableVoyage({ ...complete, vigilBeats: 8 })).toBeUndefined();
    expect(readableVoyage({ ...complete, honours: ["regions", "regions"] })).toBeUndefined();
    expect(readableVoyage({ ...complete, vigil: undefined })).toBeUndefined();
  });
});
