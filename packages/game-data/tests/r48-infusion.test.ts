import { describe, expect, it } from "vitest";
import {
  createWandState, evaluateCast, previewWandCycle, SPELL_MEDIA,
  type ElementId, type SpellMedium,
} from "@spellweft/spell-core";
import { APPRENTICE_WAND, generateWandLoot, SPELLS, UPGRADE_POOL, WEAVE_SPELLS } from "../src";

const infusions = WEAVE_SPELLS.filter(s => "weave" in s && s.weave?.medium);
const recipes: [SpellMedium, string, string, string, string, ElementId][] = [
  ["water", "spring_vial", "water_coat", "tide_lock", "spark", "lightning"],
  ["oil", "oil_flask", "oil_coat", "lamp_fuse", "ember_skein", "fire"],
  ["venom", "venom_pod", "venom_coat", "viper_seal", "kiln_pin", "fire"],
  ["resin", "resin_pearl", "resin_coat", "amber_case", "icicle", "ice"],
];

function run(keys: string[]) {
  const wand = APPRENTICE_WAND;
  const slots = Array.from({ length: wand.capacity }, (_, i) => keys[i] ? "spell." + keys[i] : null);
  const params = { build: { wandId: wand.id, slots }, catalog: SPELLS, wand };
  const cast = evaluateCast({ ...params, time: 0, state: createWandState(wand) });
  expect(cast.ok, keys.join(" ")).toBe(true);
  const preview = previewWandCycle(params);
  expect(preview.warnings).toEqual([]);
  expect(cast.plan.manaCost).toBe(keys.reduce((sum, key) => sum + SPELLS["spell." + key].manaCost, 0));
  expect(preview.casts[0].manaCost).toBe(cast.plan.manaCost);
  return { shot: cast.plan.projectiles[0], view: preview.casts[0].projectiles[0] };
}

describe("林地炼金法术", () => {
  it("每种介质有四枚弹体、一枚独立触发器和一枚修正，全部进入已有奖励池", () => {
    expect(infusions).toHaveLength(24);
    for (const medium of SPELL_MEDIA) {
      const cards = infusions.filter(s => "weave" in s && s.weave?.medium === medium);
      expect(cards.map(s => s.kind).sort())
        .toEqual(["modifier", "projectile", "projectile", "projectile", "projectile", "trigger"]);
      for (const card of cards) {
        const grants = UPGRADE_POOL.filter(u => u.effect.kind === "grant-spell" && u.effect.spellId === card.id);
        expect(grants).toHaveLength(1);
        expect(grants[0].weight).toBeGreaterThan(0);
        expect(grants[0].description).toContain(card.description);
      }
    }
  });

  it.each(recipes)("%s 可先铺地、附着在原弹上，或在消散后释放未染色的催化弹", (medium, basic, coat, relay, catalyst, element) => {
    const plain = run([basic]).shot;
    expect(plain.weave).toEqual({ medium });
    expect(["arcane", "poison"]).toContain(plain.element);
    const single = run([coat, catalyst]);
    expect(single.shot.element).toBe(element);
    expect(single.shot.weave?.medium).toBe(medium);
    expect(single.view.weave).toEqual(single.shot.weave);
    const { shot, view } = run([relay, catalyst]);
    expect(shot.element).toBe("arcane");
    expect(shot.weave?.medium).toBe(medium);
    expect(shot.onHit?.conditions).toEqual([{ kind: "expire", atSeconds: shot.lifetime }]);
    expect(shot.onHit?.projectiles).toHaveLength(1);
    const child = shot.onHit!.projectiles[0];
    expect(child.element).toBe(element);
    expect(child.weave?.medium).toBeUndefined();
    expect(view.trigger!.projectiles[0].weave).toEqual(child.weave);
  });

  it("六种同发催化各有现成卡，元素与介质在预览、施放一致", () => {
    for (const [key, medium, element] of [
      ["cloud_nail", "water", "lightning"], ["mist_kettle", "water", "fire"],
      ["frost_lily", "water", "ice"], ["wick_wheel", "oil", "fire"],
      ["serpent_torch", "venom", "fire"], ["pine_glass", "resin", "ice"],
    ]) {
      const { shot, view } = run([key]);
      expect(shot).toMatchObject({ element, weave: { medium } });
      expect(view).toMatchObject({ element, weave: { medium } });
    }
  });

  it("四种浸染覆盖全库弹体和触发器，只替换介质，计费和载荷各自独立", () => {
    for (const spell of Object.values(SPELLS)) {
      if (spell.kind !== "projectile" && spell.kind !== "trigger") continue;
      const keys = [spell.id.slice(6)];
      if (spell.kind === "trigger") keys.push(...Array<string>(spell.payloadDraws).fill("spark"));
      const plain = run(keys).shot;
      for (const [medium, , coat] of recipes) {
        const { shot, view } = run([coat, ...keys]);
        expect(shot, spell.id).toEqual({
          ...plain, weave: { ...plain.weave, medium }, appliedModifiers: ["spell." + coat],
        });
        expect(view.weave).toEqual(shot.weave);
        expect(view.modifiers.map(m => m.slotIndex)).toEqual([0]);
      }
    }
  });

  it("多层染色只修改本层，换介质不会抹掉原有场和运动模型", () => {
    const { shot } = run(["venom_coat", "tide_lock", "oil_coat", "water_coat", "pitch_bloom"]);
    expect(shot.weave?.medium).toBe("venom");
    expect(shot.onHit?.projectiles[0].weave).toEqual({ motion: "mine", field: "venom", medium: "water" });
  });

  it("三类战利品都能抽到可用的炼金装配，保持同种子稳定且首轮可完整支付", () => {
    const seen = new Set<string>();
    const media = new Set<SpellMedium>();
    for (let seed = 0; seed < 180; seed++) {
      const source = { seed, locationId: "alchemy." + seed, danger: seed % 4, kind: ["ore_vein", "hidden_vault", "elite_nest"][seed % 3] };
      const loot = generateWandLoot(source);
      const equipped = loot.slots.flatMap(key => key && infusions.some(s => s.id === key) ? [SPELLS[key]] : []);
      if (!equipped.length) continue;
      expect(loot).toEqual(generateWandLoot(source));
      seen.add(loot.archetype);
      for (const card of equipped) if ("weave" in card && card.weave?.medium) media.add(card.weave.medium);
      const wand = loot.wand;
      const cycle = previewWandCycle({ build: { wandId: wand.id, slots: loot.slots }, wand, catalog: SPELLS });
      expect(cycle.casts.at(-1)?.endsCycle).toBe(true);
      expect(cycle.manaPerCycle).toBeLessThanOrEqual(wand.manaMax);
      for (const cast of cycle.casts) {
        expect(cast.projectiles.length).toBeGreaterThan(0);
        expect(cast.modifiers.some(m => m.wasted)).toBe(false);
        for (const shot of cast.projectiles) if (shot.trigger) {
          expect(shot.trigger.projectiles.length).toBeGreaterThan(0);
          expect(shot.trigger.wastedModifiers).toEqual([]);
        }
      }
    }
    expect(seen).toEqual(new Set(["rapid", "chain", "demolition"]));
    expect(media).toEqual(new Set(SPELL_MEDIA));
  });
});
