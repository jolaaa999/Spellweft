import { describe, expect, it } from "vitest";
import { createExplorationProvider } from "../src/game/save/providers/exploration.ts";

/**
 * 探索账本存档兼容性（World Exploration 0.3）。
 *
 * 本轮给快照加了 tracked / choices 两个字段，版本从 1 升到 2。
 * 这里钉住两件事：
 * 1. 旧档（v1）必须仍然能通过校验并被接管，不能因为升级判成损坏；
 * 2. 明显不对的内容必须被拒绝，校验不能形同虚设。
 *
 * provider 的 validate/restore 不碰 target，所以这里只给一个占位对象。
 */
function provider() {
  return createExplorationProvider({} as never);
}

const v1 = {
  exploration: {
    version: 1,
    harvest: { ore: 3, "mana-crystal": 0, "special-crystal": 0 },
    visitedRegions: ["region-0"],
    events: {},
  },
};

const v2 = {
  exploration: {
    ...v1.exploration,
    version: 2,
    tracked: "obj.loc.ore_vein.region-0.0",
    choices: { "loc.hidden_vault.region-1.0": "risk" },
  },
};

describe("探索账本存档兼容", () => {
  it("旧档 v1 仍然通过校验（升级后不会把老存档判成损坏）", () => {
    expect(provider().validate!(v1)).toEqual({ ok: true });
  });

  it("新档 v2 通过校验（带追踪与祭坛选择）", () => {
    expect(provider().validate!(v2)).toEqual({ ok: true });
  });

  it("版本不认识或结构缺失时明确拒绝", () => {
    expect(provider().validate!(null).ok).toBe(false);
    expect(provider().validate!({}).ok).toBe(false);
    expect(provider().validate!({ exploration: { version: 3 } }).ok).toBe(false);
  });

  it("restore 能把 v1 与 v2 都落到 scratch（v2 保留追踪与选择）", () => {
    const target = { scratch: {} } as { scratch: Record<string, unknown> };
    const p = createExplorationProvider(target as never);
    p.restore!({ data: v2, meta: {} } as never, {} as never);
    expect(target.scratch.exploration).toMatchObject({ version: 2, tracked: v2.exploration.tracked });

    const target2 = { scratch: {} } as { scratch: Record<string, unknown> };
    const p2 = createExplorationProvider(target2 as never);
    p2.restore!({ data: v1, meta: {} } as never, {} as never);
    expect(target2.scratch.exploration).toMatchObject({ version: 1 });
  });
});
