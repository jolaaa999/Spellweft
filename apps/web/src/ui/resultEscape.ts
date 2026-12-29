/** 终幕可用 Esc 跳过。按住产生的重复事件不得再跳过结算。 */
export function canReturnFromResult(
  event: Pick<KeyboardEvent, "key" | "repeat" | "isComposing" | "defaultPrevented" | "ctrlKey" | "altKey" | "metaKey" | "shiftKey">,
  ready: boolean,
): boolean {
  return ready && event.key === "Escape" && !event.repeat && !event.isComposing && !event.defaultPrevented &&
    !event.ctrlKey && !event.altKey && !event.metaKey && !event.shiftKey;
}
