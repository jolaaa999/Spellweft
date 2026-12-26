import { describe, expect, it, vi } from "vitest";

// 只测纯函数：把 hubStore 的重依赖（引擎/存档/路由）全部隔离，避免拉起 Babylon。
vi.mock("../src/game/GameApp.ts", () => ({ GameApp: class {} }));
vi.mock("../src/hub/state/saveService.ts", () => ({
  saveService: { deleteSave: vi.fn(), load: vi.fn(), save: vi.fn() },
}));

import { resolveResultRestartSlots } from "../src/hub/state/hubStore.ts";

describe("结算后开新局的开局法术槽（第 41 轮复审 P1）", () => {
  it("读档局 startingSlots 为空时，回落到默认开局槽而不是给没法术的法杖", () => {
    const slots = resolveResultRestartSlots([]);
    expect(slots.length).toBeGreaterThan(0);
    expect(slots.some((s) => typeof s === "string" && s.length > 0)).toBe(true);
  });

  it("undefined 也回落（防御性）", () => {
    expect(resolveResultRestartSlots(undefined).length).toBeGreaterThan(0);
  });

  it("本局已有开局槽时原样沿用，且是拷贝（不共享引用，避免被后续局改写）", () => {
    const current = ["spell.a", null, "spell.b"];
    const next = resolveResultRestartSlots(current);
    expect(next).toEqual(current);
    expect(next).not.toBe(current);
  });
});
