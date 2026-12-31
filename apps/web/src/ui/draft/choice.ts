import type { LinkHint } from "../../game/draft/resonance/types";
import type { HudOfferView, HudSlotView } from "../hud";

/** 卡面摘要和详情共用本局投影。不能按另一张牌能否点亮来决定本张牌的缺口。 */
export function rewardPath(offer: HudOfferView) {
  const active = offer.links ?? [];
  const pending = offer.future?.missing ? offer.future : undefined;
  const rows: { link: LinkHint; pending: boolean }[] =
    active.map(link => ({ link, pending: false }));
  if (pending) rows.push({ link: pending, pending: true });
  return {
    active,
    pending,
    // 兼容只有旧式文字提示的来源，不从显示文本倒推配方。
    hint: pending ? undefined : offer.hint,
    rows,
  };
}

export function previewRows(path: ReturnType<typeof rewardPath>, page: number, size: 1 | 2) {
  const count = Math.ceil(path.rows.length / size);
  const current = Math.max(0, Math.min(page, count - 1));
  return { count, current, rows: path.rows.slice(current * size, (current + 1) * size) };
}

type Cell = Pick<HudSlotView, "index" | "name" | "spellId">;

/** 当前槽位来自装备视图。只有战斗侧明确给出目标，才显示新法术的落点。 */
export function wandTargets(offer: HudOfferView | undefined, slots: readonly Cell[], always: readonly Cell[]) {
  const evolution = offer?.trait?.family === "evolution" ? offer.trait.spellId : undefined;
  const slot = offer?.spellSlot;
  const target = slot != null && slot >= 0
    ? slots.find(item => item.index === slot && item.spellId === null)?.index
    : undefined;
  const equipped = (item: Cell) => !!evolution && item.spellId === evolution;
  const labels = slots.filter(equipped).map(item => "第 " + (item.index + 1) + " 槽");
  for (const item of always) if (equipped(item)) labels.push("常驻 " + (item.index + 1));
  const caption = slot === -1 ? "收入背包" : target !== undefined ? "装入第 " + (target + 1) + " 槽"
    : labels.length ? "进化 · " + (labels.length === 1 ? labels[0] : labels.length + " 处")
    : "已装 " + slots.filter(item => item.spellId).length + " / " + slots.length;
  return { target, equipped, caption, modified: slot === -1 || target !== undefined || labels.length > 0 };
}
