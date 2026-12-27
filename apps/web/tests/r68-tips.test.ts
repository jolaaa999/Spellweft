import { afterEach, expect, it, vi } from "vitest";
import { TipTracker } from "../src/ui/tips";

afterEach(() => vi.unstubAllGlobals());

it("换设备继续有猎印的冒险，基础提示不遮挡战场，仍能查看装配说明", () => {
  const setItem = vi.fn();
  vi.stubGlobal("window", {localStorage:{getItem:()=>null, setItem}});
  const tips = new TipTracker();
  for (const id of ["control","move","dash","auto-attack","xp","levelup"] as const) {
    expect(tips.take(id,true)).toBeNull();
  }
  expect(tips.seenCount()).toBe(0);
  expect(setItem).not.toHaveBeenCalled();
  expect(tips.isMuted()).toBe(false);
  expect(tips.take("pause-edit",true)?.id).toBe("pause-edit");
  expect(tips.take("reorder",true)?.id).toBe("reorder");
  expect(tips.take("wand-switch",true)?.id).toBe("wand-switch");
  expect(tips.take("control")?.id).toBe("control");
  expect(tips.take("control")).toBeNull();
  tips.mute();
  expect(tips.take("move")).toBeNull();
});
