<template>
  <svg class="crown-dial" viewBox="-66 -60 132 120" aria-hidden="true" focusable="false">
    <defs>
      <linearGradient :id="metal" x1="0" y1="0" x2=".4" y2="1">
        <stop stop-color="#fff1c2" /><stop offset=".39" stop-color="#f3c27c" />
        <stop offset=".73" stop-color="#a2643b" /><stop offset="1" stop-color="#ffe2a0" />
      </linearGradient>
      <radialGradient :id="stone" cx=".28" cy=".23" r=".8">
        <stop stop-color="#fff3cb" /><stop offset=".18" stop-color="#bafbe7" />
        <stop offset=".63" stop-color="#49a9a8" /><stop offset="1" stop-color="#1d526a" />
      </radialGradient>
    </defs>
    <g fill="none" stroke-linecap="round">
      <circle r="50" stroke="#e4bd7e" opacity=".55" />
      <circle r="45" stroke="#d4b580" stroke-dasharray=".45 3.48" stroke-width="2" />
      <ellipse rx="63" ry="19" transform="rotate(-35)" stroke="#88dcca" stroke-opacity=".58" />
      <ellipse rx="63" ry="19" transform="rotate(35)" stroke="#f1bb77" stroke-opacity=".58" />
      <path v-for="arm in [-1,1]" :key="arm" :transform="'scale(' + arm + ',1)'"
            d="M0-56 4-48 1-43M12-41Q27-32 32-20M13 42Q23 30 32 28M0 56 4 48 1 43"
            stroke="#fff2b3" stroke-width="1.2" />
      <path d="M0-34 4-22 24-12 29 5 20 23 0 34 -20 23 -29 5 -24-12 -4-22Z"
            fill="#081d31" :stroke="rim" stroke-width="1.4" />
      <circle r="25.5" :stroke="rim" stroke-width="2.4" fill="#153044" />
      <circle r="22" :fill="'url(#'+stone+')'" />
      <path d="M-17-12Q-11-2-6-6L0-17 6-6Q11-2 17-12L12 11Q0 16-12 11Z"
            stroke="#704026" stroke-width="2.2" :fill="rim" stroke-linejoin="round"/>
      <path d="M-12 9Q0 13 12 9M-14 5Q0 9 14 5" stroke="#815136" stroke-width="1.3"/>
      <path d="M0-10 5-3 0 5 -5-3Z" fill="#214962" stroke="#fff4c3" />
      <path d="M0-8 3-3 0 1 -3-3Z" fill="#b1ffdc" />
      <g v-for="(site,i) in realms" :key="site.id" :transform="'translate('+positions[i]+')'"
         :class="{ alight: site.wins }" :style="{ color: site.wins ? site.color : '#869b9d' }">
        <circle r="9.6" fill="#0a202f" :stroke="site.wins ? rim : '#4c676e'" stroke-width="1.45"/>
        <circle v-if="site.wins" r="8" fill="currentColor" fill-opacity=".25" />
        <path :d="runes[site.id]" stroke="currentColor" stroke-width="1.65" stroke-linejoin="round" />
        <path v-if="site.wins" d="M6-12 7-8 11-7 7-6 6-2 5-6 1-7 5-8Z" fill="#fff9de" />
      </g>
    </g>
  </svg>
</template>

<script setup lang="ts">
import { useId } from "vue";
import type { ExpeditionBiome } from "../../../game/expedition/types";

defineProps<{ realms: readonly { id: ExpeditionBiome; wins: number; color: string }[] }>();
const id = useId();
const metal = "crown-gold-" + id, stone = "crown-stone-" + id;
const rim = "url(#" + metal + ")";
const positions = ["-38,-32", "-50,0", "-38,32", "38,-32", "50,0", "38,32"];
const runes: Record<ExpeditionBiome,string> = {
  forest: "M-4 5Q-7-4 5-6 7 5-4 5L2-2",
  mine: "M-6-1-2-5H3L6-1 0 6ZM-6-1H6M-2-1 0 5 2-1",
  fungal: "M-6 0Q-5-6 0-6T6 0ZM-1 0-2 5H2L1 0M-3-3H-2",
  ice: "M0-6V6M-5-3 5 3M5-3-5 3M-2-5 0-3 2-5M-2 5 0 3 2 5",
  ruins: "M-5 5V-1A5 5 0 0 1 5-1V5M-2 5V0Q0-4 2 0V5M-6 1H-2M2 1H6",
  abyss: "M-6 2Q2-10 6 0C6 6-3 7-3 2S5-2 2 1L0 2",
};
</script>

<style scoped>
.crown-dial { display: block; width: 100%; filter: drop-shadow(0 .22em .18em #02121ed9); }
.alight { filter: drop-shadow(0 0 2px currentColor); }
</style>
