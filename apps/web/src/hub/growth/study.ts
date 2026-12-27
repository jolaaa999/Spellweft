import { OATHS, TIERS, type StudyEntry, type VoyageFacts } from "../../game/expedition/ascent";

/** 战斗贡献、目标和终战分开计分，三域以后的清场不会无限产生局外收益。 */
export const HUNT_MILESTONES = [12, 90, 350, 950] as const;
const EXPLORATION_GOAL = 3;
const GUARDIAN_POINTS = 2;

export const STUDY_GUIDE: readonly { label: string; detail: string }[] = [
  { label: "清群", detail: "击败 " + HUNT_MILESTONES.join("、") + " 名敌人时各得 1 点，最多 4 点。" },
  { label: "猎印", detail: "每枚猎印 1 点。踏盘与宝箱合计完成 " + EXPLORATION_GOAL + " 处，另得 1 点。" },
  { label: "终战", detail: "击败守卫得 " + GUARDIAN_POINTS + " 点。星蚀难度额外 1～3 点，完成誓约再得 1 点。" },
  { label: "带回", detail: "阵亡保留研究点。放弃只记实战，不发研究点或推进每日委托。试法庭可免费试用全部法术。" },
];

export function studyEntries(
  kills: number, outcome: "victory" | "gameover" | "abandoned",
  facts: VoyageFacts | undefined, met: boolean,
): StudyEntry[] {
  if (outcome === "abandoned") return [];
  const rows: StudyEntry[] = [];
  const add = (label: string, points: number) => { if (points > 0) rows.push({ label, points }); };
  const counts = Number.isSafeInteger(kills) && kills >= 0 ? kills : 0;
  add("击败敌群", HUNT_MILESTONES.filter(n => counts >= n).length);
  if (facts) {
    add("取得猎印", facts.seals);
    if (facts.trials + facts.opened >= EXPLORATION_GOAL) add("探索机关", 1);
  }
  if (outcome === "victory") {
    add("击败守卫", GUARDIAN_POINTS);
    if (facts) {
      const chapter = TIERS[facts.tier];
      add(chapter.name, chapter.bonus);
      const oath = OATHS.find(o => o.id === facts.oath);
      if (met && oath) add(oath.name, oath.bonus);
    }
  }
  return rows;
}

export function studyTotal(rows: readonly StudyEntry[]): number {
  return rows.reduce((total, row) => total + row.points, 0);
}
