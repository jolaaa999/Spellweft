import { actionBarFor, ensureCharacterProgress } from "@spellweft/progression-core";
import { elementOf, type CharacterProfile, type HubProfile } from "../../data/content";

export function weaverTheme(character: CharacterProfile) {
  const tint = elementOf(character.element);
  return {
    "--weaver": tint.color,
    "--weaver-glow": tint.glow,
    "--weaver-shade": character.element === "lightning" ? "#5a3036"
      : character.element === "ice" ? "#15546d" : "#573481",
  };
}

export function weaverSigil(character: CharacterProfile): string {
  return character.element === "lightning" ? "bolt" : character.element === "ice" ? "snow" : "flame";
}

export function seconds(value: number): string {
  return String(Math.round(value * 1000) / 1000) + " 秒";
}

/** 技能页与出发准备只读取已点亮的强化，未花费的预览不会计入面板。 */
export function activeArts(profile: HubProfile, character: CharacterProfile) {
  const progress = ensureCharacterProgress(profile.meta.characters, character.tree);
  return actionBarFor(character.tree, progress);
}
