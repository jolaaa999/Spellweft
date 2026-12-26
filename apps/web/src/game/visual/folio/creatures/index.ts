import type { Animate, Tool } from "../sculpt";
import { eliteBiome } from "../../../expedition/elites";
import { sculptElite } from "../../../expedition/elites/models";
import { archer } from "./archer";
import { brute } from "./brute";
import { chaser } from "./chaser";
import { hexer } from "./hexer";
import { mage } from "./mage";
import { queen } from "./queen";
import { slime } from "./slime";

/** Dispatch by content ID. The two den sentinels share combat archetypes with other creatures. */
export function craftCreature(t: Tool, enemyId: string): Animate {
  const biome = eliteBiome(enemyId);
  if (biome) return sculptElite(t, biome);
  const key = enemyId.endsWith(".elite") ? enemyId.slice(0, -6) : enemyId;
  switch (key) {
    case "enemy.archer": return archer(t);
    case "enemy.chaser": return chaser(t);
    case "enemy.hexer": return hexer(t);
    case "enemy.mage": return mage(t);
    case "enemy.crystal_brute": return brute(t);
    case "enemy.fungal_queen": return queen(t);
    case "enemy.slime":
    default: return slime(t);
  }
}
