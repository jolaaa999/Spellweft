import { expect, it } from "vitest";
import { SaveManager } from "@spellweft/save-core";
import { AdventureSaveService } from "../src/game/save/service";
import { runIdFor } from "../src/game/save/types";
import { SAVE_VERSIONS } from "../src/game/save/version";
import { probeAdventureSave } from "../src/hub/adapters/adventureProbe";
import { createInitialProfile } from "../src/hub/data/content";
import { profileRunIdFor } from "../src/hub/adapters/saveAdapter";
import { createRig, tick, type Rig } from "./support";

/** 一个真实索引和一份区块库，覆盖单档、追加账号、原槽归属、同种子、拒绝跨档与结算清理。 */
it("同一浏览器的单机与账号能使用同一张地图，原有冒险只能让确认过的用户接管", async () => {
  const seed = "spellweft-20261027";
  const first = createRig({ seedInput: seed });
  const { saveStorage, chunkStorage } = first;
  const user = "visitor.a";
  const local = profileRunIdFor(null), second = profileRunIdFor(user);
  const legacy = runIdFor(seed);
  const register = async (account: string | null, adopted: string[] = []) => {
    const mode = account ? "cloud" : "local";
    const profile = { ...createInitialProfile("织者", account, mode), adoptedAdventureSlots: adopted };
    const manager = new SaveManager({ storage: saveStorage, versions: SAVE_VERSIONS, gate: first.gate });
    manager.registerProvider({ id: "hub.profile", version: 1, required: true,
      capture: () => profile, validate: () => ({ ok: true }), restore() {} });
    const saved = await manager.saveNow({ runId: profileRunIdFor(account), reason: "manual" });
    expect(saved.ok).toBe(true);
    return profile;
  };
  const serviceFor = (rig: Rig, profileKey: string, legacySlot?: string) => {
    Object.assign(rig.target, { profileKey, legacySlot, runId: runIdFor(seed, profileKey, legacySlot) });
    return new AdventureSaveService({ saveStorage, chunkStorage, gate: rig.gate, target: rig.target });
  };
  const probe = (profileKey: string, adoptedSlots: string[] = []) =>
    probeAdventureSave({ storage: saveStorage, profileKey, adoptedSlots });

  tick(first, 17);
  expect((await first.service.saveNow()).ok).toBe(true);
  await register(null);
  expect((await probe(local)).runId).toBe(legacy);
  const previous = serviceFor(first, local, legacy);
  expect((await previous.loadRun(legacy)).tick).toBe(17);
  const claimed = await register(null, [legacy]);
  await register(user);
  expect((await probe(local)).available).toBe(false);
  expect((await probe(second)).available).toBe(false);
  expect((await probe(local, claimed.adoptedAdventureSlots)).runId).toBe(legacy);

  const other = createRig({ seedInput: seed });
  const cloud = serviceFor(other, second);
  tick(other, 34);
  expect((await cloud.saveNow()).ok).toBe(true);
  const cloudSlot = other.target.runId;
  expect((await probe(second)).occupiedRunIds).toEqual([cloudSlot]);
  expect((await probe(local, [legacy])).occupiedRunIds).toEqual([legacy]);
  expect((await previous.loadRun(cloudSlot)).ok).toBe(false);
  expect((await cloud.loadRun(legacy)).ok).toBe(false);
  await expect(previous.deleteSave(cloudSlot)).rejects.toThrow();
  await expect(cloud.deleteSave(legacy)).rejects.toThrow();
  expect((await previous.loadRun(legacy)).tick).toBe(17);
  expect((await cloud.loadRun(cloudSlot)).tick).toBe(34);
  const before = await saveStorage.readPointer(cloudSlot);
  first.target.runId = cloudSlot;
  expect((await previous.saveNow()).ok).toBe(false);
  expect(await saveStorage.readPointer(cloudSlot)).toEqual(before);
  first.target.runId = legacy;
  await previous.deleteSave(legacy);
  const solo = serviceFor(first, local);
  expect(first.target.runId).not.toBe(cloudSlot);
  expect((await solo.saveNow()).ok).toBe(true);
  expect((await probe(local, [legacy])).runId).toBe(first.target.runId);
  expect((await probe(second)).runId).toBe(cloudSlot);
  expect((await cloud.loadRun(cloudSlot)).tick).toBe(34);
  await Promise.all([first.service.close(), previous.close(), other.service.close(), cloud.close(), solo.close()]);
}, 60_000);
