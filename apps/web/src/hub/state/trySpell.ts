import { shallowRef } from "vue";
import { SPELLS } from "@spellweft/game-data";
import type { WandDefinition } from "@spellweft/spell-core";
import { navigateTo } from "./navigation";

export interface TrialSession {
  /** 用普通副本，拖动和试射都不会修改出发页的未保存装配。 */
  slots?: (string | null)[];
  wand?: WandDefinition;
}

export const trialSession = shallowRef<TrialSession | null>(null);

export function trySpells(ids?: readonly (string | null)[], wand?: WandDefinition) {
  trialSession.value = {
    slots: ids?.slice(),
    wand: wand ? { ...wand, alwaysCast: wand.alwaysCast?.slice() } : undefined,
  };
}
export function closeTrial() { trialSession.value = null; }

let selection = "";
export function readSpell(id: string) {
  const spell = SPELLS[id];
  if (!spell) return;
  selection = id;
  navigateTo("/grimoire/" + (spell.kind === "projectile" ? "spells" : spell.kind === "trigger" ? "triggers" : "modifiers"));
}
export function studySpell(id: string) {
  if (!SPELLS[id]) return;
  selection = id;
  navigateTo("/workshop/research");
}
export function takeSpellSelection() {
  const value = selection;
  selection = "";
  return value;
}
