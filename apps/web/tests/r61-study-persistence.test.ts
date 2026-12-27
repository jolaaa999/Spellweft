import { afterAll, beforeAll, expect, it, vi } from "vitest";
import type { HubProfile } from "../src/hub/data/content";

const controls = vi.hoisted(() => ({
  delay: false,
  writes: [] as { profile: HubProfile; finish(value: { ok: boolean; message?: string }): void }[],
}));
vi.mock("../src/hub/state/navigation", () => ({ navigateTo() {} }));
vi.mock("../src/hub/state/hubAudio", () => ({ setHubVolume() {}, playHubSound() {} }));
vi.mock("../src/hub/adapters/adventureProbe", async original => {
  const module = await original<typeof import("../src/hub/adapters/adventureProbe")>();
  const { MemorySaveStorage } = await import("@spellweft/save-core");
  const storage = new MemorySaveStorage();
  return { ...module, probeAdventureSave: () => module.probeAdventureSave({ storage }) };
});
vi.mock("../src/hub/adapters/saveAdapter", async original => ({
  ...await original<typeof import("../src/hub/adapters/saveAdapter")>(),
  createSaveAdapter: async () => ({
    runId: "hub.local", load: async () => null,
    save: (profile: HubProfile) => controls.delay
      ? new Promise(resolve => controls.writes.push({ profile: JSON.parse(JSON.stringify(profile)), finish: resolve }))
      : Promise.resolve({ ok: true }),
  }),
}));

import { advanceDailies, dailyBoard, dayKey } from "../src/hub/daily";
import { createInitialProfile } from "../src/hub/data/content";
const store = await import("../src/hub/state/hubStore");
beforeAll(async () => {
  vi.stubGlobal("document", { documentElement: { style: { setProperty() {} } } });
  vi.stubGlobal("window", { setTimeout: () => 1, clearTimeout() {}, addEventListener() {}, removeEventListener() {} });
  store.hub.account.status = "offline";
  await store.loginWithNickname("月栖");
  controls.delay = true;
});
afterAll(() => vi.unstubAllGlobals());

it("研究立即写入而不等防抖，早期保存结果不能掩盖后续请求", async () => {
  const goal = "research.spell.heavy";
  expect(store.setResearchTarget(goal)).toBe(true);
  expect(controls.writes).toHaveLength(1);
  expect(controls.writes[0].profile.research.target).toBe(goal);
  expect(store.hub.save.state).toBe("saving");
  expect(store.setResearchTarget(null)).toBe(true);
  expect(controls.writes).toHaveLength(2);
  expect(controls.writes[1].profile.research.target).toBeUndefined();
  controls.writes[0].finish({ok:true});
  await Promise.resolve();
  expect(store.hub.save.state).toBe("saving");
  const study = store.researchProject("research.spell.spitter");
  expect(store.hub.profile!.meta.library.unlocked).not.toContain("spell.spitter");
  expect(controls.writes).toHaveLength(3);
  expect(controls.writes[2].profile.meta.library.unlocked).toContain("spell.spitter");
  expect(controls.writes[2].profile.meta.library.researchPoints).toBe(2);
  controls.writes[1].finish({ok:true});
  await Promise.resolve();
  expect(store.hub.save.state).toBe("saving");
  expect(store.hub.notice?.tone).not.toBe("success");
  controls.writes[2].finish({ok:true});
  expect(await study).toBe(true);
  await vi.waitFor(() => expect(store.hub.save.state).toBe("saved"));
  expect(store.hub.notice?.tone).toBe("success");
  expect(store.setResearchTarget(goal)).toBe(true);
  controls.writes[3].finish({ok:false,message:"空间不足"});
  await vi.waitFor(() => expect(store.hub.save.state).toBe("error"));
  expect(store.hub.notice?.tone).toBe("error");
  expect(store.hub.notice?.text).toContain("档案保存失败");
  expect(store.hub.profile!.research.target).toBeUndefined();
});

it("写盘失败不公开研究、装配或核销状态；领取中的双击只触发一次存档，失败可重试", async () => {
  const p = createInitialProfile("月栖", null, "local");
  const day = dayKey();
  store.hub.profile = advanceDailies(p, day, {
    kills:350, damage:1e5, xp:1400, criticals:40, casts:900, seals:3,
    victories:1, opened:3, trials:3, risks:2, evolutions:1, obtained:2, seconds:600,
  });
  const row = dailyBoard(store.hub.profile).rows[2];
  expect(row.ready).toBe(true);
  const original = JSON.stringify(store.hub.profile);
  const wand = store.hub.profile.wandCollection!.instances[0];
  const before = controls.writes.length;
  const failed = store.researchProject("research.spell.spitter");
  expect(store.hub.recordingReward).toBe(true);
  expect(JSON.stringify(store.hub.profile)).toBe(original);
  controls.writes.at(-1)!.finish({ok:false, message:"空间不足"});
  expect(await failed).toBe(false);
  const equipment = store.saveWandLoadout(wand.instanceId, wand.slots.slice().reverse());
  controls.writes.at(-1)!.finish({ok:false, message:"空间不足"});
  expect((await equipment).ok).toBe(false);
  const claim = store.claimDaily(day,row.id);
  expect(await store.claimDaily(day,row.id)).toBe(false);
  expect(await store.researchProject("research.spell.spitter")).toBe(false);
  expect(controls.writes.length - before).toBe(3);
  controls.writes.at(-1)!.finish({ok:false, message:"空间不足"});
  expect(await claim).toBe(false);
  expect(JSON.stringify(store.hub.profile)).toBe(original);
  const retry = store.claimDaily(day,row.id);
  controls.writes.at(-1)!.finish({ok:true});
  expect(await retry).toBe(true);
  expect(store.hub.profile.meta.library.unlocked).toContain(row.reward.spellId);
  expect(dailyBoard(store.hub.profile).rows[2].claimed).toBe(true);
  expect(await store.claimDaily(day,row.id)).toBe(false);
  expect(controls.writes.length - before).toBe(4);
});

it("遗物铸造、换装和每日领取共享写入保护，失败不扣费或改变佩戴", async () => {
  const p = createInitialProfile("月栖", null, "local");
  p.stats.totalKills = 20;
  p.bestiary = {"enemy.elite_forest": {journeys:1,kills:1}};
  p.meta.resources.wallet = { ore:11, "mana-crystal":12, "special-crystal":2 };
  store.hub.profile = p;
  const writes = controls.writes.length;
  const old=JSON.stringify(p);
  const failed = store.craftRelic("forest",1);
  expect(await store.craftRelic("forest",1)).toBe(false);
  expect(await store.wearRelic("forest")).toBe(false);
  expect(controls.writes.length).toBe(writes+1);
  const first=controls.writes.at(-1)!;
  expect(first.profile.relics?.ranks.forest).toBe(1);
  expect(first.profile.meta.resources.wallet).toEqual({ore:11,"mana-crystal":3,"special-crystal":1});
  expect(JSON.stringify(store.hub.profile)).toBe(old);
  first.finish({ok:false,message:"空间不足"});
  expect(await failed).toBe(false);
  expect(JSON.stringify(store.hub.profile)).toBe(old);
  const retry=store.craftRelic("forest",1);
  controls.writes.at(-1)!.finish({ok:true});
  expect(await retry).toBe(true);
  expect(await store.craftRelic("forest",1)).toBe(false);
  const rejected=store.wearRelic("forest");
  controls.writes.at(-1)!.finish({ok:false,message:"空间不足"});
  expect(await rejected).toBe(false);
  expect(store.hub.profile.relics?.active).toBeUndefined();
  const wear=store.wearRelic("forest");
  controls.writes.at(-1)!.finish({ok:true});
  expect(await wear).toBe(true);
  expect(store.hub.profile.relics?.active).toBe("forest");
  expect(store.hub.profile.meta.resources.wallet).toEqual(first.profile.meta.resources.wallet);
  expect(controls.writes.length).toBe(writes+4);
});
