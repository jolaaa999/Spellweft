/** 只消费结算时核验过的实战增量，不依赖局外计时或玩家的初始配置。 */
export interface DailyFacts {
  kills: number;
  damage: number;
  seconds: number;
  obtained: number;
  evolutions: number;
  criticals: number;
  casts: number;
  xp: number;
  seals: number;
  trials: number;
  opened: number;
  risks: number;
  victories: number;
}

export function dayKey(now = Date.now()): string {
  const d = new Date(now);
  const year = d.getFullYear();
  if (!Number.isInteger(year) || year < 0 || year > 9999) return "";
  return [String(year).padStart(4, "0"), String(d.getMonth() + 1).padStart(2, "0"),
    String(d.getDate()).padStart(2, "0")].join("-");
}

const CALENDAR_START = Date.parse("0000-01-01T00:00:00Z");

/** 日期来自本地日历。仅在这里把年月日换成序号，夏令时的 23/25 小时日仍各算一天。 */
export function ordinal(day: string) {
  return (Date.parse(day + "T00:00:00Z") - CALENDAR_START) / 86_400_000;
}

export function validDay(day: unknown): day is string {
  if (typeof day !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return false;
  const d = new Date(day + "T00:00:00Z");
  return Number.isFinite(d.valueOf()) && d.toISOString().slice(0, 10) === day;
}

export const SLOTS = [0, 1, 2] as const;
export type Slot = typeof SLOTS[number];
export type Triple = [number, number, number];
type Metric = "kills" | "damage" | "casts" | "xp" | "criticals" | "sites" | "seals";
export interface Task {
  id: Metric;
  name: string;
  description: string;
  target: number;
}

/** v1 的领取凭据以日期和槽位编码。轮换规则与三个槽位的奖励种类必须随存档版本一起迁移。 */
const FIELD: Task[] = [
  { id: "kills", name: "林间清道", description: "击败 24 名敌人", target: 24 },
  { id: "casts", name: "指尖火花", description: "使用法杖施法 75 次", target: 75 },
  { id: "damage", name: "初露锋芒", description: "造成 900 点伤害", target: 900 },
];
const STUDY: Task[] = [
  { id: "xp", name: "拾光入瓶", description: "吸收 420 点经验", target: 420 },
  { id: "sites", name: "遗迹访客", description: "踏盘或开箱共 2 次", target: 2 },
  { id: "criticals", name: "洞悉弱点", description: "打出 15 次暴击", target: 15 },
  { id: "seals", name: "寻猎手记", description: "取得 1 枚猎印", target: 1 },
];
const SPELL: Task[] = [
  { id: "kills", name: "守林人的邀约", description: "击败 150 名敌人", target: 150 },
  { id: "damage", name: "破阵的回声", description: "造成 5000 点伤害", target: 5000 },
  { id: "xp", name: "满天的萤火", description: "吸收 1200 点经验", target: 1200 },
  { id: "seals", name: "猎手的印记", description: "取得 2 枚猎印", target: 2 },
  { id: "sites", name: "失落的机关", description: "踏盘或开箱共 4 次", target: 4 },
  { id: "casts", name: "百转织式", description: "使用法杖施法 360 次", target: 360 },
];

export function tasksFor(day: string): [Task, Task, Task] {
  const n = ordinal(day);
  const first = FIELD[n % FIELD.length];
  const second = STUDY[n % STUDY.length];
  const choices = SPELL.filter(t => t.id !== first.id && t.id !== second.id);
  return [first, second, choices[(n + Math.floor(n / 12)) % choices.length]];
}

export function fractional(task: Task) {
  return task.id === "damage" || task.id === "xp";
}

export function contribution(task: Task, facts: DailyFacts) {
  const safe = (n: number) => Number.isFinite(n) && n > 0 && n <= Number.MAX_SAFE_INTEGER ? n : 0;
  if (task.id === "sites") return Math.floor(safe(facts.trials)) + Math.floor(safe(facts.opened));
  const n = safe(facts[task.id]);
  return fractional(task) ? n : Math.floor(n);
}
