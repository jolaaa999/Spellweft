import type { CombatState } from "@spellweft/combat-core";
import { attachAdventure } from "../draft/adventure";
import { gifts } from "../draft/gifts";
import { validChoice, type AscentChoice } from "./ascent";

/** 星印使用与升级完全相同的时钟和排重记录，不占待选等级，不会在读档时重发。 */
export function startSigil(s: CombatState, caster: string, choice: AscentChoice) {
  if (!validChoice(choice) || s.tick !== 0 || s.run.takenUpgrades.length) throw Error("出发星印无效");
  const id = choice.sigil;
  if (!id) {
    attachAdventure(s, [], caster);
    return;
  }
  const item = gifts.get(id);
  if (!s.critical || !item || item.face.family === "potion" || item.evolution ||
      !s.upgradePool.some(u => u.id === id)) throw Error("该星印不能用于当前远征");
  s.run.takenUpgrades.push(id);
  attachAdventure(s, [{ id, count: 0, acquired: 0, ready: 0 }], caster);
}
