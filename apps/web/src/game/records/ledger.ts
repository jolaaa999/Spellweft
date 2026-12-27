import { bindCombatObserver, type CombatObserver, type CombatState, type WandInstance } from "@spellweft/combat-core";
import type { WandRun } from "../../hub/data/wandCollection";
import { dayKey, validDay, type DailyFacts } from "../../hub/daily/tasks";
import {
  blankSpell, blankWand, cleanMarks, validMarkId,
  type BattleRecord, type SpellMark, type WandMark,
} from "../../hub/records";
import { gifts } from "../draft/gifts";
import { PLAY_SPELLS } from "../draft/pacedSpells";
import { expedition, seals } from "../expedition/progress";

export const COMBO_WINDOW = 1.25;
interface Credit { wand: string; spell: string }
type Sources = [number, Credit][];
export interface LedgerSnapshot {
  book: BattleRecord;
  flights: Sources;
  burns: Sources;
  streak: number;
  lastKill: number | null;
}

function emptyDay(): DailyFacts {
  return { kills: 0, damage: 0, seconds: 0, obtained: 0, evolutions: 0, criticals: 0, casts: 0,
    xp: 0, seals: 0, trials: 0, opened: 0, risks: 0, victories: 0 };
}

function number(n: number) {
  return Number.isFinite(n) && n >= 0 && n <= Number.MAX_SAFE_INTEGER;
}

function readBook(raw: BattleRecord, state: CombatState) {
  if (!raw || raw.version !== 1 || !raw.days || typeof raw.partial !== "boolean" ||
      !raw.wands || !raw.spells || Object.keys(raw.days).length > 64 ||
      Object.keys(raw.wands).length > 256 || Object.keys(raw.spells).length > Object.keys(PLAY_SPELLS).length) {
    throw Error("本局战绩格式无效");
  }
  const book: BattleRecord = { version: 1, ...cleanMarks(raw), partial: raw.partial, days: {} };
  const sum = emptyDay();
  const keys = Object.keys(sum) as (keyof DailyFacts)[];
  for (const [date, segment] of Object.entries(raw.days)) {
    if (!validDay(date) || !segment) throw Error("委托日期无效");
    const facts = book.days[date] = emptyDay();
    for (const key of keys) {
      const value = segment[key];
      if (!number(value) || (key !== "seconds" && key !== "damage" && key !== "xp" && !Number.isInteger(value))) {
        throw Error("本局委托计数无效");
      }
      facts[key] = value;
      sum[key] += value;
    }
  }
  for (const key of ["damage", "casts", "criticals", "obtained", "evolutions", "xp"] as const) {
    if (Math.abs(book[key] - sum[key]) > 1e-6 * Math.max(1, book[key])) throw Error("本局战绩与每日明细不符");
  }
  const journey = expedition(state);
  if (sum.kills > state.run.kills || sum.seconds > state.run.elapsed + 0.001 ||
      sum.seals > (journey ? seals(journey) : 0) || sum.opened > (journey?.opened ?? 0) ||
      sum.risks > (journey?.risks ?? 0) || sum.trials > (journey?.trials ?? 0) ||
      sum.victories > Number(state.run.phase === "victory") ||
      book.bestCombo > state.run.kills || book.criticals > book.hits ||
      book.evolutions > state.run.takenUpgrades.length ||
      Object.keys(book.spells).some(k => !Object.hasOwn(PLAY_SPELLS, k))) throw Error("本局战绩超过冒险记录");
  return book;
}

/** 每颗投射物只保留发射时的来源。余火不依赖母弹仍在场，换杖和续玩均不能转移伤害。 */
class Ledger implements CombatObserver {
  readonly book: BattleRecord;
  private flights = new Map<number, Credit>();
  private burns = new Map<number, Credit>();
  streak = 0;
  lastKill: number | null = null;
  private boundary = 0;
  private checkedAt = -1;
  private day?: DailyFacts;
  private elapsed: number;
  private previous = { seals: 0, trials: 0, risks: 0, opened: 0, victories: 0 };
  private cleaned = 0;

  constructor(private state: CombatState, private run: WandRun, private now: () => number,
              saved?: LedgerSnapshot) {
    this.elapsed = state.run.elapsed;
    this.book = saved ? readBook(saved.book, state) :
      { version: 1, ...cleanMarks(), partial: this.elapsed > 0 || state.run.kills > 0, days: {} };
    if (saved) {
      const restore = (pairs: Sources, limit: number) => {
        if (!Array.isArray(pairs) || pairs.length > 8192) throw Error("战绩来源队列损坏");
        const map = new Map<number, Credit>();
        for (const [id, c] of pairs) {
          if (!Number.isSafeInteger(id) || id <= 0 || id >= limit || map.has(id) ||
              !c || !validMarkId(c.wand) || !this.book.wands[c.wand] ||
              !validMarkId(c.spell) || !Object.hasOwn(PLAY_SPELLS, c.spell)) throw Error("战绩来源不合法");
          map.set(id, { wand: c.wand, spell: c.spell });
        }
        return map;
      };
      this.flights = restore(saved.flights, state.nextProjectileId);
      this.burns = restore(saved.burns, state.nextEnemyId);
      if (!Number.isSafeInteger(saved.streak) || saved.streak < 0 || saved.streak > this.book.bestCombo ||
          (saved.lastKill !== null && (!number(saved.lastKill) || saved.lastKill > state.time))) {
        throw Error("连杀记录损坏");
      }
      this.streak = saved.streak;
      this.lastKill = saved.lastKill;
      this.prune();
    }
    this.milestones(false);
  }

  private today() {
    const now = this.now();
    // 一次命中可能同时记到武器、法术和委托，日历换算仅在跨日或系统时间回退时进行。
    if (!this.day || now >= this.boundary || now < this.checkedAt) {
      const date = dayKey(now);
      const d = new Date(now);
      this.boundary = Math.min(now + 60_000, new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime());
      const days = this.book.days;
      const keys = Object.keys(days).sort();
      // 单局持续数十个不同自然日时保持账本有界，不给回拨日期重复开任务。
      const key = keys.length && (date < keys[keys.length - 1] || keys.length >= 64)
        ? keys[keys.length - 1] : date;
      this.day = days[key] ??= emptyDay();
    }
    this.checkedAt = now;
    return this.day;
  }

  private wand(): WandMark {
    const wand = this.state.weapon.wand;
    const drop = this.run.pickups.find(d => d.runWandId === wand.id);
    const starter = this.run.start?.templateId === wand.id ? this.run.start.wandInstanceId : undefined;
    const id = starter && validMarkId(starter) ? starter : wand.id;
    return this.book.wands[id] ??= blankWand(id, drop?.templateId ?? wand.id, wand.name);
  }
  private spell(id: string): SpellMark {
    return this.book.spells[id] ??= blankSpell(id);
  }

  cast(items: Parameters<CombatObserver["cast"]>[0]) {
    this.book.casts++;
    this.today().casts++;
    this.wand().casts++;
    for (const item of items) {
      if (Object.hasOwn(PLAY_SPELLS, item.spellId)) this.spell(item.spellId).casts++;
    }
  }
  launch(id: number, spell: string, parent?: number) {
    const wand = parent === undefined ? this.wand().id : this.flights.get(parent)?.wand;
    if (wand && Object.hasOwn(PLAY_SPELLS, spell)) this.flights.set(id, { wand, spell });
  }
  burn(id: number, source: number) {
    const credit = this.flights.get(source);
    if (credit) this.burns.set(id, credit);
    else this.burns.delete(id);
  }
  damage(enemy: number, hp: number, amount: number, source?: number, critical = false) {
    const actual = Math.min(hp, amount);
    if (!(actual > 0) || !Number.isFinite(actual)) return;
    const day = this.today();
    this.book.damage += actual;
    // 燃烧按模拟步连续扣血，只记伤害和真实击杀，不把帧数计作命中。
    if (source !== undefined) this.book.hits++;
    day.damage += actual;
    if (critical) { this.book.criticals++; day.criticals++; }
    const c = source === undefined ? this.burns.get(enemy) : this.flights.get(source);
    if (!c) return; // 主动技能、伙伴、地图反击不归到手中法杖。
    const wand = this.book.wands[c.wand], spell = this.spell(c.spell);
    wand.damage += actual;
    spell.damage += actual;
    if (source !== undefined) { wand.hits++; spell.hits++; }
    if (actual === hp) { wand.kills++; spell.kills++; }
  }
  defeat() {
    this.today().kills++;
    const t = this.state.time;
    this.streak = this.lastKill !== null && t - this.lastKill < COMBO_WINDOW ? this.streak + 1 : 1;
    this.lastKill = t;
    this.book.bestCombo = Math.max(this.streak, this.book.bestCombo);
  }
  experience(amount: number) {
    if (!number(amount)) return;
    this.book.xp += amount;
    this.today().xp += amount;
  }
  private acquire(id: string) {
    if (!Object.hasOwn(PLAY_SPELLS, id)) return;
    this.spell(id).obtained++;
    this.book.obtained++;
    this.today().obtained++;
  }
  pickupWand(item: WandInstance) {
    for (const id of [...item.build.slots, ...(item.wand.alwaysCast ?? [])]) if (id) this.acquire(id);
  }
  upgrade(chosen: Parameters<CombatObserver["upgrade"]>[0]) {
    if (chosen.effect.kind === "grant-spell") this.acquire(chosen.effect.spellId);
    const evolution = gifts.get(chosen.id)?.evolution;
    if (evolution) {
      this.spell(evolution.spellId).evolutions++;
      this.book.evolutions++;
      this.today().evolutions++;
    }
  }

  private milestones(log = true) {
    const j = expedition(this.state);
    const prior = this.previous;
    const update = (k: keyof typeof prior, current: number) => {
      if (current <= prior[k]) return;
      if (log) this.today()[k] += current - prior[k];
      prior[k] = current;
    };
    if (j) {
      update("seals", seals(j));
      update("trials", j.trials);
      update("opened", j.opened);
      update("risks", j.risks);
    }
    update("victories", Number(this.state.run.phase === "victory"));
  }

  private prune() {
    const s = this.state;
    const active = new Set<number>();
    for (const p of s.projectiles) if (p.alive && p.owner === "player") active.add(p.id);
    for (const f of s.fields) active.add(f.id);
    for (const cell of s.surfaces.values()) active.add(cell.id);
    for (const t of s.pendingTriggers) active.add(t.sourceProjectileId);
    for (const key of this.flights.keys()) if (!active.has(key)) this.flights.delete(key);
    const burning = new Set<number>();
    for (const e of s.enemies) if (e.alive && e.status?.burnSeconds) burning.add(e.id);
    for (const key of this.burns.keys()) if (!burning.has(key)) this.burns.delete(key);
    this.cleaned = s.tick;
  }
  sync() {
    const seconds = this.state.run.elapsed;
    if (seconds > this.elapsed) this.today().seconds += seconds - this.elapsed;
    this.elapsed = seconds;
    this.milestones();
    if (this.state.tick - this.cleaned >= 120) this.prune();
  }

  snapshot(): LedgerSnapshot {
    this.sync();
    this.prune();
    return structuredClone({ book: this.book, flights: [...this.flights], burns: [...this.burns],
      streak: this.streak, lastKill: this.lastKill });
  }
}

const ledgers = new WeakMap<CombatState, Ledger>();
export function startLedger(s: CombatState, run: WandRun, saved?: LedgerSnapshot, now: () => number = Date.now) {
  if (!s.run.progressionEnabled || ledgers.has(s)) return;
  const ledger = new Ledger(s, run, now, saved);
  ledgers.set(s, ledger);
  bindCombatObserver(s, ledger);
}
export function recordStep(s: CombatState) { ledgers.get(s)?.sync(); }
export function recordLoot(s: CombatState, item: WandInstance) { ledgers.get(s)?.pickupWand(item); }
export function captureLedger(s: CombatState) { return ledgers.get(s)?.snapshot(); }
export function battleRecord(s: CombatState) {
  const ledger = ledgers.get(s);
  ledger?.sync();
  return ledger && structuredClone(ledger.book);
}
export function liveCombo(s: CombatState): Readonly<Pick<Ledger, "streak" | "lastKill">> | undefined {
  return ledgers.get(s);
}
