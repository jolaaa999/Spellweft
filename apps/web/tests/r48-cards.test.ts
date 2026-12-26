import { expect, it } from "vitest";
import { SPELLS, WEAVE_SPELLS } from "@spellweft/game-data";
import { spellGlyph } from "../src/game/spellGlyph";
import { spellIconUrl } from "../src/game/spellIcons";
import { createInitialProfile, matchesSpell, projectForSpell, spellView } from "../src/hub/data/content";
import { completeResearch } from "../src/hub/adapters/progressionAdapter";

const mediumTerms = { water: "水", oil: "油", venom: "毒液", resin: "树脂" } as const;

it("林地炼金每张卡可按实际介质检索，研究入口、图鉴与战斗图标逐一对应", () => {
  const art = new Set<string>();
  for (const spell of WEAVE_SPELLS) {
    if (!("weave" in spell && spell.weave?.medium)) continue;
    const card = spellView(spell.id)!;
    expect(matchesSpell(card, mediumTerms[spell.weave.medium]), card.id).toBe(true);
    expect(projectForSpell(card.id)).toMatchObject({ spellId: card.id, description: card.summary });
    const icon = spellGlyph(spell.id);
    expect(icon).toMatch(/^data:image\/svg\+xml,/);
    expect(spellIconUrl(card.id, card.kind)).toBe(icon);
    art.add(icon!);
  }
  expect(art.size).toBe(24);
});

it.each(["spring_vial", "oil_flask", "venom_pod", "resin_pearl", "water_coat", "oil_coat", "venom_coat", "resin_coat"])(
  "新档可直接研究 %s，扣一次费用，重新读取永久库仍解锁", key => {
    const id = "spell." + key;
    const start = createInitialProfile("琥珀", null, "local");
    const project = projectForSpell(id)!;
    expect(project.tier).toBe(1);
    expect(project.requires).toEqual([]);
    expect(start.meta.library.unlocked).not.toContain(id);
    const result = completeResearch(start, project.id);
    expect(result.ok).toBe(true);
    const saved = JSON.parse(JSON.stringify(result.profile!)) as typeof start;
    expect(saved.meta.library.unlocked.filter(unlocked => unlocked === id)).toHaveLength(1);
    expect(saved.meta.library.researchPoints).toBe(start.meta.library.researchPoints - 1);
    expect(saved.meta.resources.wallet.ore).toBe(start.meta.resources.wallet.ore - 3);
    expect(saved.meta.resources.wallet["mana-crystal"]).toBe(start.meta.resources.wallet["mana-crystal"] - 1);
    expect(completeResearch(saved, project.id).ok).toBe(false);
    expect(SPELLS[id].name).toBe(project.name);
  },
);
