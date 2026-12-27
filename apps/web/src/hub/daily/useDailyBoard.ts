import { computed, onMounted, onUnmounted, ref } from "vue";
import type { HubProfile } from "../data/content";
import { dailyBoard, dayKey } from "./index";

/** 按下一个本地午夜排程。唤醒、时区调整和系统校时也要重查，跨日时才重算盘面。 */
export function useDailyBoard(profile: () => HubProfile) {
  const epoch = ref(Date.now());
  let key = dayKey(epoch.value);
  let timer: number | undefined;
  function refresh() {
    window.clearTimeout(timer);
    const now = Date.now();
    const today = dayKey(now);
    if (today !== key) {
      key = today;
      epoch.value = now;
    }
    if (document.hidden) return;
    const next = new Date(now);
    next.setHours(24, 0, 0, 0);
    timer = window.setTimeout(refresh, Math.min(60_000, Math.max(1, next.valueOf() - now)));
  }
  onMounted(() => {
    refresh();
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("focus", refresh);
    window.addEventListener("pageshow", refresh);
  });
  onUnmounted(() => {
    window.clearTimeout(timer);
    document.removeEventListener("visibilitychange", refresh);
    window.removeEventListener("focus", refresh);
    window.removeEventListener("pageshow", refresh);
  });
  return computed(() => dailyBoard(profile(), epoch.value));
}
