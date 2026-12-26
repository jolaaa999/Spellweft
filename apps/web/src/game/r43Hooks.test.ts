import { describe, expect, it, vi } from "vitest";
import { createCombatState } from "@spellweft/combat-core";
import { SPAWN_CONFIG } from "@spellweft/game-data";
import { clearSpawnHooks, registerSpawnHook, runSpawnHooks, spawnHooks } from "./r43Hooks";

/**
 * 外部刷怪扩展点的契约测试。
 *
 * 重点不是"钩子能跑"，而是两条硬约束：
 * 1. 没人注册时 runSpawnHooks 必须什么都不做（未接线时零行为变化）；
 * 2. 某个钩子炸了不能把整局带走，也不能每帧刷屏。
 */
function makeContext() {
  const state = createCombatState({
    weapon: null,
    arenaHalfSize: 50,
    playerPosition: { x: 0, y: 0, z: 0 },
    run: { durationSeconds: 300, seed: 1, progressionEnabled: false },
    spawn: SPAWN_CONFIG,
  } as never);
  return { state, elapsed: 0, biomeId: "forest" as string | null };
}

describe("r43Hooks", () => {
  it("没有注册任何钩子时是纯空转（不调用、不报错、不改变上下文）", () => {
    clearSpawnHooks();
    const ctx = makeContext();
    const snapshot = JSON.stringify({ elapsed: ctx.elapsed, biomeId: ctx.biomeId });
    expect(() => runSpawnHooks(ctx)).not.toThrow();
    expect(spawnHooks.length).toBe(0);
    expect(JSON.stringify({ elapsed: ctx.elapsed, biomeId: ctx.biomeId })).toBe(snapshot);
  });

  it("注册后每次调用都会拿到 state/elapsed/biomeId", () => {
    clearSpawnHooks();
    const seen: string[] = [];
    registerSpawnHook({ id: "t", update: (ctx) => { seen.push(String(ctx.biomeId) + "@" + String(ctx.elapsed)); } });
    runSpawnHooks(makeContext());
    expect(seen).toEqual(["forest@0"]);
    clearSpawnHooks();
  });

  it("同 id 重复注册只保留一个（集成时重复 import 不会刷两份）", () => {
    clearSpawnHooks();
    const hook = { id: "dup", update: () => {} };
    registerSpawnHook(hook);
    registerSpawnHook(hook);
    expect(spawnHooks.length).toBe(1);
    clearSpawnHooks();
  });

  it("单个钩子抛异常只告警一次，其它钩子照常执行", () => {
    clearSpawnHooks();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    let healthy = 0;
    registerSpawnHook({ id: "boom", update: () => { throw new Error("boom"); } });
    registerSpawnHook({ id: "ok", update: () => { healthy += 1; } });
    expect(() => runSpawnHooks(makeContext())).not.toThrow();
    expect(() => runSpawnHooks(makeContext())).not.toThrow();
    expect(healthy).toBe(2);
    // 两帧都炸，但只告警一次
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
    clearSpawnHooks();
  });
});
