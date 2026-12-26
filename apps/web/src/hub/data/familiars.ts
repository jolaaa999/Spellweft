import { SPELLS } from "@spellweft/game-data";
import type { HubProfile } from "./content";

export type FamiliarId = "dew" | "ember" | "gale" | "astral";

interface Familiar {
  name: string;
  species: string;
  lore: string;
  tint: string;
  accent: string;
  shadow: string;
  goal: string;
  gates: readonly [number, number, number];
  count: (profile: HubProfile) => number;
}

/** 永久数据只读投影，初遇/相伴/共鸣不另写一套经验、货币或解锁记录。 */
export const FAMILIARS: Record<FamiliarId, Familiar> = {
  dew: {
    name: "露团", species: "水滴猫", lore: "睡在睡莲里的小向导，最擅长捡回沿途的微光。",
    tint: "#8df5df", accent: "#3ccebd", shadow: "#135370",
    goal: "完成冒险", gates: [0, 3, 8], count: (p) => p.stats.runs,
  },
  ember: {
    name: "烬尾", species: "赤焰狐", lore: "篝火熄灭时，它会用尾巴护住最后一颗火种。",
    tint: "#ffca8d", accent: "#f47b45", shadow: "#902347",
    goal: "累计击杀", gates: [10, 60, 180], count: (p) => p.stats.totalKills,
  },
  gale: {
    name: "青翎", species: "风羽雀", lore: "它把读过的咒文编成歌，唱到哪儿，风就跟到哪儿。",
    tint: "#a1edff", accent: "#52b6f0", shadow: "#35448f",
    goal: "永久法术", gates: [4, 7, 12],
    count: (p) => new Set(p.meta.library.unlocked.filter((id) => Object.hasOwn(SPELLS, id))).size,
  },
  astral: {
    name: "星珑", species: "星辉龙", lore: "从守护者的星冠中破壳，把夜空折成护身的鳞。",
    tint: "#e2c1ff", accent: "#ac79ea", shadow: "#57349c",
    goal: "击败守护者", gates: [1, 3, 6], count: (p) => p.stats.victories,
  },
};
export const FAMILIAR_IDS = Object.keys(FAMILIARS) as FamiliarId[];

export function familiarProgress(profile: HubProfile, id: FamiliarId) {
  const species = FAMILIARS[id];
  const raw = species.count(profile);
  const count = Number.isFinite(raw) ? Math.max(0, Math.floor(raw)) : 0;
  const level = species.gates.filter((goal) => count >= goal).length;
  return { count, level, next: species.gates[level] ?? null };
}

function isFamiliarId(id: string | undefined): id is FamiliarId {
  return typeof id === "string" && Object.hasOwn(FAMILIARS, id);
}

export function isFamiliarUnlocked(profile: HubProfile, id: string): boolean {
  return isFamiliarId(id) && familiarProgress(profile, id).level > 0;
}

/** 界面可预览未解锁的第一阶效果；实际进局只走 activeFamiliar。 */
export function familiarEffect(id: FamiliarId, level: number) {
  const i = Math.min(3, Math.max(1, level)) - 1;
  const percent = [3, 5, 8][i];
  const radius = [0.4, 0.7, 1][i];
  const effect = {
    dew: "拾取半径 +" + radius,
    ember: "造成伤害 +" + percent + "%",
    gale: "移动速度 +" + percent + "%",
    astral: "受到伤害 −" + percent + "%",
  }[id];
  return {
    effect,
    pickupRadiusBonus: id === "dew" ? radius : 0,
    damageMultiplier: id === "ember" ? 1 + percent / 100 : 1,
    moveSpeedMultiplier: id === "gale" ? 1 + percent / 100 : 1,
    damageTakenMultiplier: id === "astral" ? 1 - percent / 100 : 1,
  };
}

export function activeFamiliar(profile: HubProfile) {
  const id = profile.selectedFamiliarId;
  if (!isFamiliarId(id)) return null;
  const { level } = familiarProgress(profile, id);
  if (!level) return null;
  return { id, name: FAMILIARS[id].name, level, ...familiarEffect(id, level) };
}
