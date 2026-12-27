<template>
  <svg class="moon-seal" :class="{ lit, locked }" viewBox="0 0 80 80" aria-hidden="true">
    <defs>
      <linearGradient :id="metal" x2=".4" y2="1">
        <stop stop-color="#fff4c6" />
        <stop offset=".33" stop-color="#dda962" />
        <stop offset=".62" stop-color="#92603a" />
        <stop offset=".89" stop-color="#f9da92" />
        <stop offset="1" stop-color="#995f37" />
      </linearGradient>
      <radialGradient :id="pearl" cx=".3" cy=".18" r=".88">
        <stop stop-color="#fffde4" />
        <stop offset=".42" :stop-color="lit ? '#bcffe3' : '#ffe1a2'" />
        <stop offset=".86" :stop-color="lit ? '#4ea89b' : '#df9959'" />
        <stop offset="1" :stop-color="lit ? '#235569' : '#8a4c38'" />
      </radialGradient>
      <clipPath :id="disc"><circle cx="40" cy="40" r="17" /></clipPath>
    </defs>
    <circle cx="40" cy="42" r="29" fill="#03121f" />
    <path :fill="rim" d="M40 0l7 13 14-2 6 17 12 12-13 10-4 18-15-2-7 14-7-14-15 2-4-18L1 40l12-12 6-17 14 2Z" />
    <circle cx="40" cy="40" r="29" :stroke="rim" stroke-width="2.3" fill="#0e2936" />
    <circle cx="40" cy="40" r="24.6" stroke="#ecc885" stroke-dasharray="1 3.29" stroke-width="2.8" fill="#061729" />
    <circle cx="40" cy="40" r="21.4" :stroke="rim" fill="#224757" />
    <circle cx="40" cy="40" r="18" :fill="'url(#' + pearl + ')'" />
    <g :clip-path="'url(#' + disc + ')'">
      <path d="M22 42q4 11 13 6t17-1l4 12H20Z" fill="#533b60" opacity=".18" />
      <circle v-if="tier" :cx="76 - tier * 6" cy="40" r="17" fill="#102236" />
      <path v-if="tier > 3" d="M46 27l1.8 7.5L53 37l-5.2 1.5L46 46l-2-7.5-5-1.5 5-2.5Z" fill="#ffefd0" />
      <path v-else d="M30 25l1.4 5L36 32l-4.6 1.5L30 39l-1.4-5.5L24 32l4.6-2Z" fill="#ffffec" />
    </g>
    <g v-if="lit" fill="#9df3d0" stroke="#193c3f" stroke-width=".8">
      <path v-for="side in [1,-1]" :key="side" :transform="'translate(40 40) scale(' + side + ',1)'"
            d="M3 30Q20 20 25 11Q28 2 36 0Q34 13 25 17Q34 16 36 11Q33 25 18 25Q23 26 29 24Q23 34 3 30Z" />
    </g>
  </svg>
</template>

<script setup lang="ts">
import { useId } from "vue";

defineProps<{ tier: number; lit?: boolean; locked?: boolean }>();
const uid = "moon-" + useId();
const metal = uid + "-metal";
const pearl = uid + "-pearl";
const disc = uid + "-disc";
const rim = "url(#" + metal + ")";
</script>

<style scoped>
.moon-seal { display: block; aspect-ratio: 1; filter: drop-shadow(0 .18em .14em #020812af); }
.moon-seal.lit { filter: drop-shadow(0 0 .45em #6effd44d); }
.moon-seal.locked { filter: grayscale(.83); opacity: .6; }
</style>
