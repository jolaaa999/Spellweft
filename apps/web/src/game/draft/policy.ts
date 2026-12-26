import type { CombatState, UpgradeDefinition, UpgradePolicy } from "@spellweft/combat-core";
import type { HudTraitView } from "../../ui/hud";
import { accepts, canRebound, catalogFor, isShot, type Evolution } from "./evolution";
import { gifts } from "./gifts";
import { drink, type Clocks } from "./effects";
import { availableShots, equipped, type Loadout } from "./availability";

export { equipped, evolutionBlock, wandBlock } from "./availability";

type Family = HudTraitView["family"] | "spell" | "stat";
const familyOf = (u: UpgradeDefinition): Family => gifts.get(u.id)?.face.family
  ?? (u.effect.kind === "grant-spell" ? "spell" : "stat");

/** 每回合优先安排三个不同方向；池内仍按权重和 run.rng 抽取。 */
const rounds: readonly (readonly Family[])[] = [
  ["evolution", "hero", "wand"],
  ["spell", "talent", "skill"],
  ["potion", "evolution", "spell"],
  ["wand", "skill", "stat"],
  ["talent", "spell", "evolution"],
  ["hero", "stat", "potion"],
  ["skill", "wand", "spell"],
  ["evolution", "talent", "hero"],
];

export function eligible(s: Loadout, u: UpgradeDefinition) {
  if (u.effect.kind !== "run-trait") return true;
  const g = gifts.get(u.id);
  if (!g || (g.requiresCritical && !s.critical)) return false;
  if (g.evolution) {
    const { spellId, branch } = g.evolution;
    const spell = s.weapon.catalog[spellId];
    if (!equipped(s, spellId) || !spell || spell.manaCost > s.weapon.wand.manaMax || !accepts(spell, branch)) return false;
    let level = 0;
    for (const id of s.run.takenUpgrades) if (gifts.get(id)?.evolution?.spellId === spellId) level++;
    return level < 2 && availableShots(s).some(shot => shot.id === spellId && accepts(shot, branch));
  }
  if (u.id === "gift.wand.rebound") {
    // 先天光束、留置术和护轨不安装杖箍，即使这一轮有其他法术把它改成普通飞弹。
    return availableShots(s).some(shot => canRebound(s.weapon.catalog[shot.id]) && canRebound(shot));
  }
  if (g.face.family === "wand" || u.id === "gift.potion.flare") return availableShots(s).some(isShot);
  return true;
}

function candidates(s: CombatState, remaining: readonly UpgradeDefinition[], picked: readonly UpgradeDefinition[]) {
  const n = s.run.takenUpgrades.length;
  const layout = rounds[n % rounds.length]!;
  const wanted = layout[picked.length];
  const seen = picked.map(familyOf);
  const options = remaining.filter(u => {
    if (seen.includes(familyOf(u))) return false;
    if (u.effect.kind !== "grant-spell") return true;
    const { spellId } = u.effect;
    const spell = s.weapon.catalog[spellId];
    return !!spell && !equipped(s, spellId) && !s.run.inventory.includes(spellId)
      && spell.manaCost <= s.weapon.wand.manaMax;
  });
  const group = options.filter(u => familyOf(u) === wanted);
  if (group.length) {
    if (wanted === "spell" && !availableShots(s).some(isShot)) {
      const immediate = group.filter(u => u.effect.kind === "grant-spell"
        && s.weapon.catalog[u.effect.spellId]?.kind === "projectile");
      if (immediate.length) return immediate;
    }
    return group;
  }
  // 某一类耗尽或没有可进化法术时，先保住其他已排定的类别。
  for (const key of ["spell", "talent", "hero", "evolution", "wand", "skill", "potion", "stat"] as const) {
    if (layout.includes(key)) continue;
    const available = options.filter(u => familyOf(u) === key);
    if (available.length) return available;
  }
  return options.length ? options : remaining;
}

export function restoreCatalog(s: Loadout) {
  const evolutions: Evolution[] = [];
  for (const id of s.run.takenUpgrades) {
    const evo = gifts.get(id)?.evolution;
    if (evo) evolutions.push(evo);
  }
  s.weapon.catalog = catalogFor(evolutions, s.run.takenUpgrades.includes("gift.wand.rebound"));
}

export function policy(clocks: Clocks, restored?:Pick<CombatState,"run">): UpgradePolicy {
  // 早期快照中的洗牌杖以初轮抽序筛过当次待选卡。只对恢复时已展示的这一次选择保留兼容。
  const pending=restored?.run.phase==="levelup" && Array.isArray(restored.run.offer)
    ? new Set(restored.run.offer.map(item=>item?.id)) : undefined;
  const taken=restored?.run.takenUpgrades.length;
  return {
    eligible(state,upgrade) {
      if (eligible(state,upgrade)) return true;
      const {weapon,run}=state;
      if (!weapon.wand.shuffle || run.phase!=="levelup" || run.takenUpgrades.length!==taken ||
          !pending?.has(upgrade.id) || upgrade.effect.kind!=="run-trait") return false;
      return eligible({run,critical:state.critical,weapon:{...weapon,state:{...weapon.state,deck:undefined}}},upgrade);
    },
    candidates,
    onTraitTaken(state, chosen) {
      clocks.set(chosen.id, { acquired: state.time, ready: state.time, count: 0 });
      const gift = gifts.get(chosen.id)!;
      if (gift.evolution || chosen.id === "gift.wand.rebound") restoreCatalog(state);
      if (gift.face.family === "potion") drink(state, chosen.id);
    },
  };
}
