import type { DailyFacts } from "../daily/tasks";

export interface WandMark {
  id: string;
  templateId: string;
  name: string;
  damage: number;
  casts: number;
  hits: number;
  kills: number;
  bestRun: number;
}
export interface SpellMark {
  id: string;
  obtained: number;
  evolutions: number;
  casts: number;
  damage: number;
  hits: number;
  kills: number;
}
export interface HeroMark {
  id: string;
  seconds: number;
  damage: number;
  kills: number;
  runs: number;
  victories: number;
}
export interface BattleTotals {
  damage: number;
  casts: number;
  hits: number;
  criticals: number;
  xp: number;
  bestCombo: number;
  obtained: number;
  evolutions: number;
}
export interface BattleMarks extends BattleTotals {
  wands: Record<string, WandMark>;
  spells: Record<string, SpellMark>;
}
export interface BattleRecord extends BattleMarks {
  version: 1;
  partial: boolean;
  days: Record<string, DailyFacts>;
}
export interface Career extends BattleMarks {
  version: 1;
  seconds: number;
  partial: boolean;
  heroes: Record<string, HeroMark>;
}
