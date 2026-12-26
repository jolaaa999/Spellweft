import type { AdventureRecord } from "../../data/content";

const dateFormat = new Intl.DateTimeFormat("zh-CN", {
  year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
});
export function date(value: number) {
  return Number.isFinite(new Date(value).getTime()) ? dateFormat.format(value) : "时间未记录";
}

export function outcome(record: AdventureRecord) {
  return record.outcome === "victory" ? "胜利" : record.outcome === "gameover" ? "阵亡" : "主动放弃";
}
