import { PLAY_SPELLS as SPELLS } from "../../../game/draft/pacedSpells";
import { previewWandCycle, type SpellCatalog, type WandDefinition, type WandPreview } from "@spellweft/spell-core";
import type { PermanentBonuses } from "../../adapters/progressionAdapter";

export type Slots = (string | null)[];

/** A card already on the wand swaps places, including when the destination is empty. */
export function placeCard(slots: readonly (string | null)[], target: number, spellId: string | null): Slots {
  const next = [...slots];
  if (!Number.isInteger(target) || target < 0 || target >= slots.length) return next;
  const source = spellId === null ? -1 : slots.indexOf(spellId);
  if (source >= 0) next[source] = slots[target];
  next[target] = spellId;
  return next;
}

/** Match GameApp.createRun's permanent bonuses. Never mutate the template or an equipped run. */
export function openingWand(template: WandDefinition, bonuses: PermanentBonuses): WandDefinition {
  return {
    ...template,
    manaMax: template.manaMax + Math.max(0, Math.floor(bonuses.maxMana)),
    manaRegen: template.manaRegen + Math.max(0, bonuses.manaRegen),
  };
}

export function previewLoadout(wand: WandDefinition, slots: readonly (string | null)[], catalog: SpellCatalog = SPELLS): WandPreview {
  return previewWandCycle({ wand, build: { wandId: wand.id, slots: [...slots] }, catalog });
}

/** Empty or ineffective loadouts may still be saved for later editing. */
export function departureIssue(preview: WandPreview): string {
  if (preview.casts.some((cast) => cast.projectiles.length > 0)) return "";
  const reason = preview.warnings.find((warning) => !warning.startsWith("洗牌法杖"));
  if (reason?.startsWith("法力不足")) return "首发法力不足，请换用消耗更低的法术";
  return "请先装入能发射投射物的法术";
}

export function usesLabel(maxUses?: number): string {
  if (maxUses === undefined) return "不限次数";
  if (maxUses === 0) return "0 次，抽到即弃";
  return maxUses + " 次";
}

/** 普通方向键选择槽位，Shift 只在来源非空时搬动法术。边界不循环，避免首尾互换。 */
export function slotTarget(slots: Slots, from: number, key: string, moving: boolean): number | undefined {
  if (from < 0 || from >= slots.length || (moving && !slots[from])) return;
  switch (key) {
    case "ArrowLeft": return Math.max(0, from - 1);
    case "ArrowRight": return Math.min(slots.length - 1, from + 1);
    case "Home": return 0;
    case "End": return slots.length - 1;
    default: return;
  }
}
