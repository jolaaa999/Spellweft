import type { CombatState } from "@spellweft/combat-core";
import { previewWandCycle, type ElementId, type PreviewProjectile, type SpellCatalog, type SpellDefinition } from "@spellweft/spell-core";
import { branchActive, canRebound, isShot, type Evolution } from "./evolution";
import { PLAY_SPELLS } from "./pacedSpells";

/** 冒险和试法庭只需同一份法杖与已选分支，不依赖账号、存档和材料。 */
export type Loadout = Pick<CombatState, "weapon"|"critical"> & { run: Pick<CombatState["run"], "takenUpgrades"> };

type AvailableShot = Extract<SpellDefinition, { kind: "projectile" | "trigger" }> & { loaded: boolean };
export function equipped(s: Loadout, id: string) {
  return s.weapon.build.slots.includes(id) || !!s.weapon.wand.alwaysCast?.includes(id);
}

interface Readout { catalog: SpellCatalog; key: string; shots: AvailableShot[] }
const plans = new WeakMap<Loadout, Readout>();

/** 依据真实法杖的展开结果筛选。有限次数看当前槽位，预览本身不会消耗次数、游标或 RNG。 */
export function availableShots(s: Loadout) {
  const { wand, build, catalog, state } = s.weapon;
  const cycleDeck=wand.shuffle ? state.deck : undefined;
  const key = JSON.stringify([wand,build.slots,state.uses,cycleDeck?.drawPile,cycleDeck?.rngSeed,cycleDeck?.slotCount]);
  const cached = plans.get(s);
  if (cached?.key === key && cached.catalog === catalog) return cached.shots;
  const shots: AvailableShot[] = [];
  const inspect = (list: PreviewProjectile[]) => {
    for (const shot of list) {
      if (state.uses?.some(u => u.spellId === shot.spellId && u.slot === shot.slotIndex && u.remaining <= 0)) continue;
      const spell = catalog[shot.spellId];
      if (isShot(spell)) shots.push({
        ...spell, weave: shot.weave, element: shot.element as ElementId,
        loaded: !!shot.trigger?.projectiles.length,
      });
      if (shot.trigger) inspect(shot.trigger.projectiles);
    }
  };
  for (const cast of previewWandCycle({ wand, build, catalog, refillBeforeCast: true, uses: state.uses, cycleDeck }).casts) {
    if (cast.manaCost <= wand.manaMax) inspect(cast.projectiles);
  }
  plans.set(s, { catalog, key, shots });
  return shots;
}

export function evolutionBlock(s: Loadout, evo: Evolution) {
  if (!equipped(s, evo.spellId)) return "未装配";
  const matches = availableShots(s).filter(shot => shot.id === evo.spellId);
  if (!matches.length) return "未能施放";
  if (!matches.some(shot => branchActive(shot, evo.branch))) return "修正器覆盖";
  return undefined;
}

export function wandBlock(s: Loadout, id: string) {
  const shots = availableShots(s);
  if (!shots.length) return "未能施放";
  if (id === "gift.wand.rebound" && !shots.some(shot =>
    canRebound(PLAY_SPELLS[shot.id]) && isShot(shot) && !!shot.weave?.bounces &&
    !["mine", "orbit", "beam"].includes(shot.weave.motion ?? ""))) return "无适用飞弹";
  return undefined;
}
