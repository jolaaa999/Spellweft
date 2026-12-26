/** Read on demand. v-show leaves disabled and off-page controls in the DOM. */
export function dialogActions(panel: HTMLElement): HTMLElement[] {
  return Array.from(panel.querySelectorAll<HTMLElement>("button:enabled, summary"))
    .filter(item => item.getClientRects().length > 0 && !item.closest("[inert]"));
}

/** Let the browser navigate inside the list, handling only wrap and lost focus. */
export function wrapDialogTab(event: KeyboardEvent, items: HTMLElement[]): void {
  if (event.key !== "Tab" || event.defaultPrevented || !items.length) return;
  const index = items.indexOf(document.activeElement as HTMLElement);
  const last = items.length - 1;
  if (index >= 0 && index !== (event.shiftKey ? 0 : last)) return;
  event.preventDefault();
  items[event.shiftKey ? last : 0].focus();
}
