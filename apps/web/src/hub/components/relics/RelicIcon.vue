<script setup lang="ts">
import { computed, useId } from "vue";
import type { RelicKey } from "../../../game/relics/catalog";
import { enamel, ink } from "./pigments";
import AntlerLamp from "./figures/AntlerLamp.vue";
import CinderDrill from "./figures/CinderDrill.vue";
import MothVial from "./figures/MothVial.vue";
import FrostPlume from "./figures/FrostPlume.vue";
import EchoClock from "./figures/EchoClock.vue";
import TideShell from "./figures/TideShell.vue";

const props = defineProps<{ id: RelicKey; rank?: number }>();
const uid = "keepsake-" + useId();
const p = ink(uid);
const colors = computed(() => enamel[props.id]);
const figures = { forest: AntlerLamp, mine: CinderDrill, fungal: MothVial,
  ice: FrostPlume, ruins: EchoClock, abyss: TideShell };
</script>

<template>
  <svg class="relic-icon" viewBox="0 0 180 180" fill="none" aria-hidden="true" focusable="false"
       stroke-linecap="round" stroke-linejoin="round" :data-figure="id">
    <defs>
      <linearGradient :id="uid + '-gold'" x2=".24" y2="1">
        <stop stop-color="#fff8bf" />
        <stop offset=".2" stop-color="#e19f4f" />
        <stop offset=".35" stop-color="#ffdc81" />
        <stop offset=".43" stop-color="#fff2b7" />
        <stop offset=".65" stop-color="#c4813a" />
        <stop offset=".84" stop-color="#8f4728" />
        <stop offset="1" stop-color="#f6c26b" />
      </linearGradient>
      <linearGradient :id="uid + '-brass'" x2="1" y2=".15">
        <stop stop-color="#80432f" />
        <stop offset=".14" stop-color="#c9894e" />
        <stop offset=".29" stop-color="#ffdf8c" />
        <stop offset=".38" stop-color="#fff7bd" />
        <stop offset=".63" stop-color="#ba6d34" />
        <stop offset=".87" stop-color="#633138" />
        <stop offset="1" stop-color="#e9a650" />
      </linearGradient>
      <linearGradient :id="uid + '-steel'" x2=".91" y2=".24">
        <stop stop-color="#456276" />
        <stop offset=".19" stop-color="#32465c" />
        <stop offset=".33" stop-color="#8ba2aa" />
        <stop offset=".39" stop-color="#566174" />
        <stop offset=".63" stop-color="#24324c" />
        <stop offset=".92" stop-color="#111326" />
        <stop offset="1" stop-color="#594354" />
      </linearGradient>
      <linearGradient :id="uid + '-crystal'" x1=".15" x2=".83" y2="1">
        <stop :stop-color="colors[0]" />
        <stop offset=".28" :stop-color="colors[1]" />
        <stop offset=".63" :stop-color="colors[2]" />
        <stop offset="1" :stop-color="colors[3]" />
      </linearGradient>
      <radialGradient :id="uid + '-heart'" cx=".4" cy=".4" r=".65" fx=".42" fy=".31">
        <stop stop-color="#fffef0" />
        <stop offset=".22" :stop-color="colors[0]" />
        <stop offset=".52" :stop-color="colors[1]" />
        <stop offset=".79" :stop-color="colors[2]" />
        <stop offset="1" :stop-color="colors[3]" />
      </radialGradient>
      <radialGradient :id="uid + '-halo'">
        <stop :stop-color="colors[0]" stop-opacity=".76" />
        <stop offset=".45" :stop-color="colors[1]" stop-opacity=".48" />
        <stop offset="1" :stop-color="colors[2]" stop-opacity="0" />
      </radialGradient>
      <g :id="uid + '-pearl'" stroke="#522c29">
        <circle r="7.5" :fill="p.gold" stroke-width="1.4" />
        <circle r="5.15" :fill="p.heart" stroke-width="1" />
        <ellipse cx="-1.6" cy="-2.2" rx="2.2" ry="1" transform="rotate(-35)" fill="white" stroke="none" />
      </g>
      <path :id="uid + '-star'" d="M0-12Q1-1 8 0Q1 1 0 12Q-1 1-8 0Q-1-1 0-12Z" fill="#fffbe0" />
    </defs>
    <component :is="figures[id]" :p="p" />
    <g v-if="rank" :opacity="rank > 1 ? 1 : .87">
      <use :href="p.star" transform="translate(139 23) scale(.87)" />
      <use v-if="rank > 1" :href="p.star" transform="translate(34 125) scale(1.13)" />
      <use v-if="rank > 2" :href="p.star" transform="translate(150 112) scale(.78)" />
    </g>
  </svg>
</template>

<style scoped>
.relic-icon { display: block; flex: none; aspect-ratio: 1; pointer-events: none; }
</style>
