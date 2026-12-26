import { nextTick } from "vue";

/** 箭头只移动焦点，确认仍交给原生按钮，避免浏览时误改出战织者或消费点数。 */
export function focusChoice(event: KeyboardEvent, selector: string, axis: "row" | "column" | "both" = "both") {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.defaultPrevented) return;
  const group = event.currentTarget as HTMLElement;
  const buttons = Array.from(group.querySelectorAll<HTMLButtonElement>(selector)).filter(button => !button.disabled);
  const index = buttons.indexOf(event.target as HTMLButtonElement);
  if (index < 0) return;
  const { key } = event;
  let next = index;
  if (key === "Home") next = 0;
  else if (key === "End") next = buttons.length - 1;
  else if ((axis !== "row" && key === "ArrowUp") || (axis !== "column" && key === "ArrowLeft")) next--;
  else if ((axis !== "row" && key === "ArrowDown") || (axis !== "column" && key === "ArrowRight")) next++;
  else return;
  event.preventDefault();
  const button = buttons[(next + buttons.length) % buttons.length];
  button.focus({ preventScroll: true });
  button.scrollIntoView({ block: "nearest", inline: "nearest" });
}

/** 并排页面只复位详情的滚动位置，窄屏叠放时让键盘焦点随内容跳转。 */
export async function revealChapter(panel: HTMLElement | undefined) {
  if (!panel) return;
  await nextTick();
  panel.scrollTop = 0;
  if (window.matchMedia("(max-width: 760px)").matches) {
    panel.focus({ preventScroll: true });
    panel.scrollIntoView({ block: "start" });
  }
}
