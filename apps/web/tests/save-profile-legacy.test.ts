import { describe, expect, it, vi } from "vitest";

import {
  legacyProfileRunIdFor,
  loadProfileWithFallback,
  profileRunIdFor,
} from "../src/hub/adapters/saveAdapter";
import type { HubProfile } from "../src/hub/data/content";

/**
 * P1-1（Reviewer F 复审）：账号名需要加哈希时，升级后旧档不能孤儿化。
 *
 * 新键 = `hub.<safe>.<hash8>`，legacy 键 = 改动前的 `hub.<safe>`。
 * 契约：新键优先；未命中回退 legacy；命中即迁到新键，写失败保留旧键。
 */

const profile = { nickname: "老玩家" } as unknown as HubProfile;

function makeStore() {
  const data = new Map<string, HubProfile>();
  return {
    data,
    load: (key: string) => async () => data.get(key) ?? null,
    put: (key: string, value: HubProfile) => void data.set(key, value),
  };
}

describe("legacy 键计算（只描述历史行为）", () => {
  it("含 @ 的账号：legacy 键是旧的 hub.ab.com，新键带哈希后缀", () => {
    expect(legacyProfileRunIdFor("ab@c.com")).toBe("hub.abc.com");
    expect(profileRunIdFor("ab@c.com")).toMatch(/^hub\.abc\.com\.[a-z0-9]+$/);
    expect(profileRunIdFor("ab@c.com")).not.toBe(legacyProfileRunIdFor("ab@c.com"));
  });

  it("恰好叫 local 的账号：legacy 键就是 hub.local（与新键不同）", () => {
    expect(legacyProfileRunIdFor("local")).toBe("hub.local");
    expect(profileRunIdFor("local")).not.toBe("hub.local");
  });

  it("不需要哈希的普通账号：新键与 legacy 键相同（不产生回退成本）", () => {
    expect(profileRunIdFor("player-1")).toBe(legacyProfileRunIdFor("player-1"));
  });
});

describe("loadProfileWithFallback", () => {
  it("新键命中 → 直接返回，不读 legacy、不写", async () => {
    const newStore = makeStore();
    const legacyStore = makeStore();
    newStore.put("hub.new", profile);
    legacyStore.put("hub.old", profile);
    const loadLegacy = vi.fn(legacyStore.load("hub.old"));
    const saveNew = vi.fn(async () => ({ ok: true }));

    const result = await loadProfileWithFallback({
      accountId: "ab@c.com",
      loadNew: newStore.load("hub.new"),
      loadLegacy,
      saveNew,
    });

    expect(result).toEqual({ profile, source: "new", migrated: false });
    expect(loadLegacy).not.toHaveBeenCalled();
    expect(saveNew).not.toHaveBeenCalled();
  });

  it("新键无档 + legacy 有档 → 读到旧档并迁移到新键（旧键保留）", async () => {
    const newStore = makeStore();
    const legacyStore = makeStore();
    legacyStore.put("hub.old", profile);
    const saveNew = vi.fn(async (candidate: HubProfile) => {
      newStore.put("hub.new", candidate);
      return { ok: true };
    });

    const result = await loadProfileWithFallback({
      accountId: "ab@c.com",
      loadNew: newStore.load("hub.new"),
      loadLegacy: legacyStore.load("hub.old"),
      saveNew,
    });

    expect(result.profile).toBe(profile);
    expect(result.source).toBe("legacy");
    expect(result.migrated).toBe(true);
    expect(newStore.data.get("hub.new")).toBe(profile);
    // 旧键不被删除：迁移失败/回滚时仍可读
    expect(legacyStore.data.get("hub.old")).toBe(profile);
  });

  it("两个键都有档 → 以新键为准，不覆盖、不删旧数据", async () => {
    const fresh = { nickname: "新档" } as unknown as HubProfile;
    const stale = { nickname: "旧档" } as unknown as HubProfile;
    const newStore = makeStore();
    const legacyStore = makeStore();
    newStore.put("hub.new", fresh);
    legacyStore.put("hub.old", stale);
    const saveNew = vi.fn(async () => ({ ok: true }));

    const result = await loadProfileWithFallback({
      accountId: "ab@c.com",
      loadNew: newStore.load("hub.new"),
      loadLegacy: legacyStore.load("hub.old"),
      saveNew,
    });

    expect(result.profile).toBe(fresh);
    expect(result.source).toBe("new");
    expect(result.migrated).toBe(false);
    expect(legacyStore.data.get("hub.old")).toBe(stale);
    expect(saveNew).not.toHaveBeenCalled();
  });

  it("迁移写失败 → 照样能读旧档，并如实报告 migrated=false、旧键完好", async () => {
    const legacyStore = makeStore();
    legacyStore.put("hub.old", profile);

    const result = await loadProfileWithFallback({
      accountId: "ab@c.com",
      loadNew: async () => null,
      loadLegacy: legacyStore.load("hub.old"),
      saveNew: async () => ({ ok: false }),
    });

    expect(result.profile).toBe(profile);
    expect(result.source).toBe("legacy");
    expect(result.migrated).toBe(false);
    expect(legacyStore.data.get("hub.old")).toBe(profile);
  });

  it("两个键都没有档 → none（让上层建新档）", async () => {
    const result = await loadProfileWithFallback({
      accountId: null,
      loadNew: async () => null,
      loadLegacy: async () => null,
      saveNew: async () => ({ ok: true }),
    });
    expect(result).toEqual({ profile: null, source: "none", migrated: false });
  });
});
