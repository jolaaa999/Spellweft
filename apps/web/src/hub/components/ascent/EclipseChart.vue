<template>
  <div class="eclipse-chart" role="group" aria-label="星蚀阶位，含锁定预览" @keydown="focusChoice($event, 'button', 'row')">
    <svg class="sky" viewBox="0 0 700 100" preserveAspectRatio="none" aria-hidden="true">
      <g fill="none" stroke="#e0c68c" stroke-width=".8">
        <path opacity=".33" d="M0 13Q209 129 462 48T700 8M0 88Q310-55 700 85" />
        <path opacity=".22" stroke-dasharray="2 4" d="M0 21Q210 140 464 53T700 14M0 84Q310-62 700 80" />
        <path opacity=".47" d="M76 21l35-8 27 17M263 75l43 11 51-31M473 11l29 14 50-13M578 78l55 11 39-16" />
        <polyline :points="path" stroke-width="1.9" stroke-dasharray="3 4" />
        <line v-for="index in lastTier" :key="index" :x1="index * 100 - 50" :x2="index * 100 + 50"
              :y1="heights[index-1]" :y2="heights[index]" stroke="#a5f3d4" stroke-width="2" :opacity="index <= open ? 1 : 0" />
      </g>
      <g fill="#f6d99e">
        <circle v-for="([x, y], index) in stars" :key="x" :cx="x" :cy="y" :r="index % 3 === 0 ? 1.9 : 1.1" />
        <path d="M111 6l1.5 6 5.5 1-5.5 1.5-1.5 6-1.5-6L104 13l5.5-1Z M306 78l1.5 6 5.5 2-5.5 1-1.5 6-1.5-6-6-1 6-2Z" />
      </g>
    </svg>
    <button v-for="item in TIERS" :key="item.tier" type="button" :data-tier="item.tier"
            :aria-label="item.name + '，' + status(item.tier)" :aria-pressed="modelValue === item.tier"
            :class="{ locked: item.tier > open, cleared: clears[item.tier] > 0 }"
            @click="inspect(item.tier)">
      <span class="orbit" :style="{ top: heights[item.tier] + '%' }">
        <MoonSeal :tier="item.tier" :lit="clears[item.tier] > 0" :locked="item.tier > open" />
        <HubIcon v-if="item.tier > open" name="lock" :size="16" />
        <HubIcon v-else-if="clears[item.tier]" name="check" :size="16" />
      </span>
      <span class="numeral">{{ item.tier ? item.name.replace("星蚀 ", "") : "普通" }}</span>
    </button>
  </div>
</template>

<script setup lang="ts">
import { TIERS, type EclipseTier } from "../../../game/expedition/ascent";
import { playHubSound } from "../../state/hubAudio";
import { focusChoice } from "../codex/choiceKeys";
import HubIcon from "../HubIcon.vue";
import MoonSeal from "./MoonSeal.vue";
import { lastTier } from "./atlas";

const props = defineProps<{ modelValue: EclipseTier; open: EclipseTier; clears: readonly number[] }>();
const emit = defineEmits<{ "update:modelValue": [tier: EclipseTier] }>();
const heights = [57, 40, 57, 44, 60, 38, 51];
const path = heights.map((y, i) => (i * 100 + 50) + "," + y).join(" ");
const stars = [[76,21],[138,30],[94,68],[211,18],[263,75],[277,28],[357,55],[400,15],[473,11],
  [502,25],[461,19],[552,12],[578,78],[633,89],[672,73],[32,76],[682,21],[161,78],[341,9]];
function status(tier: EclipseTier) {
  if (tier > props.open) return "尚未解锁，可预览";
  return props.clears[tier] ? "已通关" : "可挑战";
}
function inspect(tier: EclipseTier) {
  playHubSound("click");
  emit("update:modelValue", tier);
}
</script>

<style scoped>
.eclipse-chart {
  --sky-height: clamp(72px, 12.5vh, 112px);
  display: grid;
  grid-template-columns: repeat(7, minmax(0, 1fr));
  position: relative;
  background: radial-gradient(ellipse at 52% 43%, #1a5260a8, transparent 73%), linear-gradient(90deg, transparent, #0519249c, transparent);
}
.sky { position: absolute; top: 0; width: 100%; height: var(--sky-height); pointer-events: none; }
.eclipse-chart button {
  position: relative;
  height: var(--sky-height);
  margin: 0 0 1.85em;
  padding: 0;
  border: none;
  background: none;
  color: var(--gold-bright);
  cursor: pointer;
}
.orbit {
  display: block; position: absolute; left: 50%; transform: translate(-50%, -50%);
  width: min(77%, calc(var(--sky-height) * .67)); aspect-ratio: 1;
}
.moon-seal { width: 100%; }
.orbit .hub-icon {
  position: absolute; bottom: -1px; right: 0; width: 1.28em; height: 1.28em;
  padding: 1px; border: 1px solid; border-radius: 50%; background: #071525;
}
.numeral {
  position: absolute; inset: 100% 0 auto; margin: 0 5%; padding-bottom: .16em;
  font: 600 1.1em/1.35 var(--display); letter-spacing: .06em;
}
.eclipse-chart button.cleared { color: var(--jade); }
.eclipse-chart button.locked { color: var(--mist); }
.eclipse-chart button:hover .numeral { text-decoration: underline; text-underline-offset: .23em; }
.eclipse-chart button[aria-pressed=true] .orbit::before {
  content: ""; position: absolute; inset: -6%; border-radius: 50%; border: 1px solid var(--gold-bright);
  box-shadow: 0 0 1.2em #ffd79366, inset 0 0 1.3em #ffe5974d;
}
.eclipse-chart button[aria-pressed=true] .numeral {
  color: var(--gold-bright); background: linear-gradient(transparent, #f0c88622); border-bottom: 2px solid var(--gold);
}
.eclipse-chart button:focus-visible { outline: 2px solid var(--jade); outline-offset: -2px; }
@media (prefers-reduced-motion: no-preference) {
  .orbit { transition: transform .18s var(--sw-ease); }
  button:hover .orbit, button:focus-visible .orbit { transform: translate(-50%, -50%) scale(1.07); }
}
@media (max-width: 600px) {
  .eclipse-chart { --sky-height: clamp(58px, 13vw, 72px); }
  .orbit { width: min(90%, 48px); }
  .orbit .hub-icon { width: 15px; height: 15px; right: -2px; }
}
</style>
