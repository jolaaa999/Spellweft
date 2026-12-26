import { describe, expect, it } from "vitest";
import { SPELLS } from "@spellweft/game-data";
import { vec3 } from "@spellweft/combat-core";
import { createInitialProfile, STARTING_WAND } from "../src/hub/data/content";
import { patterns, readPattern } from "../src/hub/data/codex";
import { previewLoadout } from "../src/hub/components/wand/loadout";
import { addDamageLabel, placeDamageLabels, type FloatingText } from "../src/hub/trial/damageLabels";
import { demoSlots, SpellTrial, TRIAL_PATTERNS, trialSetup } from "../src/hub/trial/trial";

const right = vec3(1, 0, 0);
describe("试法庭的真实战斗路径", () => {
  it("组合手记的进阶演示与试法庭使用相同的卡、法杖、阵型和扣费，不截断七槽组合", () => {
    const profile = createInitialProfile("闻星", null, "local");
    const saved = structuredClone(profile);
    const advanced = patterns.filter(p => p.practice);
    expect(advanced).toHaveLength(11);
    expect(new Set(advanced.map(p => p.title)).size).toBe(11);
    for (const entry of advanced) {
      const pattern = TRIAL_PATTERNS.find(p => p.name === entry.title)!;
      const { wand, preview } = readPattern(profile, entry);
      const setup = trialSetup({ slots: entry.ids, wand });
      expect(setup.mode).toBe(pattern.mode);
      expect(setup.preset).toBe(entry.title);
      expect(setup.slots.filter(Boolean)).toEqual(pattern.slots);
      const trial = new SpellTrial(setup.mode, setup.wand, setup.slots);
      trial.step(right, true);
      expect(trial.read().manaCost).toBe(preview.casts[0].manaCost);
      expect(preview.casts.flatMap(c => c.manaBill.map(e => e.spellId))).toEqual(entry.ids);
    }
    expect(profile).toEqual(saved);
  });

  it("全部法术可从图鉴独立试射，有实弹或瞬发光束，消耗与第一次预览一致", () => {
    for (const id of Object.keys(SPELLS)) {
      const { wand, slots, mode } = trialSetup({ slots: [id] });
      const trial = new SpellTrial(mode, wand, slots);
      const preview = previewLoadout(wand, slots).casts[0];
      expect(preview?.projectiles.length, id).toBeGreaterThan(0);
      expect(preview?.manaBill.some(item => item.spellId === id), id).toBe(true);
      const events = trial.step(right, true);
      expect(events.find(e => e.type === "cast")?.manaCost, id).toBeCloseTo(preview.manaCost);
      expect(events.some(e => e.type === "weave-beam") || trial.state.projectiles.length > 0, id).toBe(true);
      expect(trial.state.run.progressionEnabled, id).toBe(false);
      expect(trial.state.spawn).toBeNull();
    }
  });

  it.each(TRIAL_PATTERNS)("$name 连续 300 步可见伤害、无掉落、无升级、非终局", ({ slots, mode }) => {
    const setup = trialSetup({ slots });
    const r = new SpellTrial(mode, setup.wand, setup.slots);
    for (let i = 0; i < 300; i++) r.step(right, true);
    expect(r.state.pickups).toEqual([]);
    expect(r.state.run.phase).toEqual("playing");
    expect(r.state.run.level).toBe(1);
    expect(r.read().damage).toBeGreaterThan(0);
    if (slots.some(id => SPELLS[id].kind === "trigger")) expect(r.read().triggers).toBeGreaterThan(0);
  });

  it("出发页的真实装配按原槽位和法杖预览，不自动补卡也不改档", () => {
    const profile = createInitialProfile("闻风", null, "local");
    const slots = profile.wandCollection!.instances[0].slots;
    const fingerprint = JSON.stringify(profile);
    const setup = trialSetup({ slots, wand: STARTING_WAND });
    const r = new SpellTrial("rank", setup.wand, setup.slots);
    expect(setup.assisted).toBe(false);
    expect(setup.slots).toEqual(slots);
    expect(r.state.weapon.wand).not.toBe(STARTING_WAND);
    r.state.weapon.build.slots[1] = "spell.fuse_braid";
    for (let i = 0; i < 210; i++) r.step(right, true);
    expect(JSON.stringify(profile)).toBe(fingerprint);
    expect(demoSlots("missing")).toEqual([]);
  });

  it("可重置的岩壁用真实微单元，开凿后可以击中岩后目标", () => {
    const { wand, slots } = trialSetup({ slots: ["spell.glass_chisel"] });
    const trial = new SpellTrial("wall", wand, slots);
    expect(trial.terrain.solidityAt(0.5, 0.5)).toBe("solid");
    trial.step(right, true);
    expect(trial.terrain.solidityAt(0.5, 0.5)).toBe("empty");
    for (let i = 0; i < 120; i++) trial.step(right, true);
    expect(trial.read().damage).toBeGreaterThan(0);
    expect(new SpellTrial("wall", wand, slots).terrain.solidityAt(0.5, 0.5)).toBe("solid");
  });
});

it("持续场只走总伤，飘字合并快速击中，同一敌人只留一个数字", () => {
  const labels: FloatingText[] = [];
  const e = { type: "projectile-hit", source: "direct", damage: 1.4, enemyId: 1, projectileId: 4,
    position: right, element: "arcane", spellId: "spell.bolt" } as const;
  addDamageLabel(labels, { ...e, source: "field" }, 40, 50);
  expect(labels).toEqual([]);
  addDamageLabel(labels, e, 40, 50);
  addDamageLabel(labels, { ...e, source: "explosion" }, 40, 50);
  expect(labels.map(x => x.damage)).toEqual([2.8]);
  labels[0].age = .4;
  addDamageLabel(labels, e, 40, 50);
  expect(labels.map(x => x.damage)).toEqual([1.4]);
  for (let i = 2; i <= 17; i++) addDamageLabel(labels, { ...e, enemyId: i }, 100, 50);
  expect(labels).toHaveLength(8);
  expect(labels[0]).toMatchObject({ key: 10, x: 96 });
});

it("相邻目标飘字不拼成一个大数，极近、贴角和窄屏时仍避开计数和法力栏", () => {
  for (const [w,h] of [[900,450], [295,240], [520,310]]) {
    for (const [x, y] of [[47,50], [4,2], [96,90]]) {
      const original: FloatingText[] = [36,53,2,10,1,105,280,101].map((damage,i) => ({
        age: .02 * i, damage, key: i, x: x + i / 4, y: y + i / 4, colour: "#fff",
      }));
      const out = placeDamageLabels(original, w, h);
      expect(out.map(t => t.damage)).toEqual(original.map(t => t.damage));
      expect(original[0].x).toBe(x);
      for (const [i, label] of out.entries()) {
        expect(label.x).toBeGreaterThan(14);
        expect(label.x).toBeLessThan(w - 14);
        expect(label.y).toBeGreaterThanOrEqual(48);
        expect(label.y).toBeLessThanOrEqual(h - 67);
        for (const other of out.slice(0, i)) {
          expect(Math.abs(other.x - label.x) >= 35 || Math.abs(other.y - label.y) >= 24).toBe(true);
        }
      }
    }
  }
});
