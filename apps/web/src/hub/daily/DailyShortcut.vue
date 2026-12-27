<template>
  <button type="button" class="daily-shortcut" :class="{ waiting: board.ready }"
          :title="summary" :aria-label="summary" @click="open">
    <WorkshopArt item="sealed-scroll" />
    <strong>每日委托</strong>
    <span aria-hidden="true">{{ board.ready ? count + ' 可领' : board.completed + ' / 3' }}</span>
    <HubIcon name="chevron" :size="15" />
  </button>
</template>

<script setup lang="ts">
import { computed } from "vue";
import WorkshopArt from "../components/WorkshopArt.vue";
import HubIcon from "../components/HubIcon.vue";
import type { HubProfile } from "../data/content";
import { playHubSound } from "../state/hubAudio";
import { navigateTo } from "../state/navigation";
import { useDailyBoard } from "./useDailyBoard";

const props = defineProps<{ profile: HubProfile }>();
const board = useDailyBoard(() => props.profile);
const count = computed(() => board.value.ready > 99 ? "99+" : board.value.ready);
const summary = computed(() => "每日委托，已完成 " + board.value.completed + " / 3" +
  (board.value.ready ? "，" + board.value.ready + " 份奖励可领取" : ""));

function open() {
  playHubSound("click");
  navigateTo("/journal/daily");
}
</script>

<style scoped>
.daily-shortcut {
  display: flex;
  flex: none;
  align-items: center;
  gap: 7px;
  min-width: 0;
  width: 100%;
  height: 45px;
  padding: 3px 10px 3px 6px;
  border: 1px solid var(--line);
  background: radial-gradient(ellipse at 0 100%, #39736565, transparent 68%),
    linear-gradient(108deg, #173943ed, #0a1f2bef);
  color: var(--text);
  cursor: pointer;
  white-space: nowrap;
  container-type: inline-size;
}
.workshop-art { width: 36px; filter: drop-shadow(0 2px 3px #03131e9c); }
strong { color: var(--gold-bright); font: 600 1.16em/1.2 var(--display); letter-spacing: .04em; }
span { margin-inline-start: auto; color: var(--success); font-size: 1.02em; }
.hub-icon { flex: none; color: var(--gold); }
.waiting { border-color: var(--line-gold); background-color: #5a4729; }
.waiting span { padding: .13em .55em; background: #f0cb88; color: #1f302b; font-weight: 700; }
.daily-shortcut:is(:hover, :focus-visible) { border-color: var(--gold); box-shadow: inset 0 0 15px #ecd8961e; }
@container (max-width: 192px) {
  .hub-icon { display: none; }
  .workshop-art { width: 30px; }
  strong { font-size: 1.04em; letter-spacing: 0; }
  span { font-size: .94em; }
}
@container (max-width: 157px) {
  .workshop-art { display: none; }
}
@media (prefers-reduced-motion: no-preference) {
  .workshop-art { transition: transform .22s ease-out; }
  .daily-shortcut:hover .workshop-art { transform: rotate(-6deg) scale(1.08); }
}
</style>
