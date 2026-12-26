import { describe, expect, it, vi } from "vitest";
import { GameApp } from "../src/game/GameApp";
import type { HudPreview } from "../src/ui/hud";
import { previewLoadout } from "../src/hub/components/wand/loadout";
import { PRACTICE_WAND } from "../src/hub/trial/trial";
import { manaLabel, triggerLabel, weaveNotes } from "../src/game/spellReadout";

vi.mock("../src/audio/GameAudioService", () => ({ gameAudio: {} }));

function shot(...ids: string[]) {
  return previewLoadout(PRACTICE_WAND, ids.map(id => "spell." + id)).casts[0].projectiles[0];
}

describe("装配台和暂停页使用同一份施法解释", () => {
  it("保持原来命中类的语义，区分双股引线、余烬匣和命中弹", () => {
    const fuse = shot("fuse_braid", "bolt", "icicle");
    expect(fuse.trigger?.projectiles).toHaveLength(2);
    expect(triggerLabel(fuse.trigger!.conditions)).toBe("0.35 秒后或命中敌人或地形时");
    expect(weaveNotes(fuse.weave)).toContain("加速");
    const mine = shot("last_coal", "icicle");
    expect(triggerLabel(mine.trigger!.conditions)).toBe("载体消散时");
    expect(weaveNotes(mine.weave)).toEqual(["留置", "落点留下燃烧区域"]);
    expect(triggerLabel(shot("trigger", "spark").trigger!.conditions)).toBe("命中敌人或地形时");
  });

  it("只改常驻槽时立即刷新常驻投射物与法力，切洗牌时刷新提示", () => {
    const slots = [null, "spell.spark", "spell.icicle", null, null];
    const wand = { ...PRACTICE_WAND, capacity: slots.length, alwaysCast: [] as (string | null)[] };
    const app = Object.assign(Object.create(GameApp.prototype), {
      combat: { weapon: { wand, build: { wandId: wand.id, slots } } },
    }) as { describePreview(): HudPreview };
    const base = app.describePreview();
    expect(base.manaPerCycle).toBe(15);
    wand.alwaysCast.push("spell.spark_bolt");
    const fresh = previewLoadout(wand, slots);
    const loaded = app.describePreview();
    expect(loaded.casts[0].projectiles.map(x => x.spellId)).toEqual(["spell.spark_bolt", "spell.spark"]);
    expect(loaded.manaPerCycle).toBe(fresh.manaPerCycle);
    expect(loaded.manaPerCycle).toBe(base.manaPerCycle);
    expect(loaded.casts[0].bill[0]).toMatchObject({ slotIndex: -1, slotLabel: "常驻 1", manaCost: 0 });
    wand.alwaysCast[0] = "spell.quiet_well";
    const refund = app.describePreview();
    expect(refund.casts[0].bill[0]).toMatchObject({ slotIndex: -1, manaCost: -12 });
    expect(refund.manaPerCycle).toBe(previewLoadout(wand, slots).manaPerCycle);
    expect(refund.manaPerCycle).toBeLessThan(base.manaPerCycle);
    wand.alwaysCast[0] = null;
    expect(app.describePreview().manaPerCycle).toBe(base.manaPerCycle);
    wand.shuffle = true;
    expect(app.describePreview().warnings.join("")).toContain("洗牌");
  });

  it("区分回蓝与消耗，穿透 / 反射 / 连锁显示实际次数", () => {
    expect(weaveNotes(shot("flash_wick", "spark").weave)).toContain("额外穿透 2 个目标");
    expect(weaveNotes(shot("arc_bridge", "spark", "icicle").weave)).toContain("连锁 2 跳");
    expect(weaveNotes(shot("hidden_fold", "spark").weave)).toEqual(["反弹 2 次", "落点留下引力聚怪区域"]);
    expect(weaveNotes(undefined)).toEqual([]);
    expect(manaLabel(-8)).toBe("回蓝 8");
    expect(manaLabel(12)).toBe("12 法力");
  });
});
