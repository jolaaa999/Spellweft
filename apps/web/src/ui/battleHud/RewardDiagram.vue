<template>
  <svg class="etch" viewBox="0 0 576 256" preserveAspectRatio="xMidYMid slice" role="presentation"
       aria-hidden="true" focusable="false" xmlns="http://www.w3.org/2000/svg">
    <TraitPlate v-if="trait" :gift="trait" :reward="reward" />
    <g v-else>
      <defs>
        <radialGradient :id="uid+'-sky'" gradientUnits="userSpaceOnUse"
                        :cx="art.originX" :cy="art.originY" r="328">
          <stop :stop-color="c[2]" /><stop offset=".52" :stop-color="c[1]" /><stop offset="1" :stop-color="c[0]" />
        </radialGradient>
        <radialGradient :id="uid+'-star'">
          <stop stop-color="white" /><stop offset=".10" :stop-color="c[4]" /><stop offset=".27" :stop-color="c[3]" stop-opacity=".84" />
          <stop offset=".6" :stop-color="c[2]" stop-opacity=".64" /><stop offset="1" :stop-color="c[2]" stop-opacity="0" />
        </radialGradient>
        <linearGradient :id="uid+'-steel'" x1="0%" y1="100%" x2="62%" y2="0%">
          <stop :stop-color="c[0]" /><stop offset=".36" :stop-color="c[2]" />
          <stop offset=".57" :stop-color="c[4]" /><stop offset=".69" :stop-color="c[3]" /><stop offset="1" :stop-color="c[1]" />
        </linearGradient>
      </defs>
      <rect width="576" height="256" :fill="paint('sky')" />
      <path :d="art.stars" :fill="c[4]" opacity=".74" />
      <g fill="none" :stroke="c[3]">
        <path :d="art.rays" stroke-width=".85" opacity=".33" />
        <path :d="art.glow" stroke-width="14" opacity=".13" />
        <path :d="art.ticks" stroke-width="2.1" opacity=".86" />
        <path :d="art.runes" :fill="c[0]" stroke-width="1.7" />
        <g :transform="'translate('+art.originX+' '+art.originY+') rotate('+art.tilt+')'">
          <circle :r="art.radius0+25" stroke-width="1.1" opacity=".84" />
          <circle :r="art.radius0+28" stroke-width="4.4" stroke-dasharray="56 21 3 9" opacity=".58" />
          <circle :r="art.radius0+74" stroke-width="1.2" stroke-dasharray="1 7" />
          <circle :r="art.radius0+100" stroke-width="1" opacity=".51" />
          <ellipse rx="245" :ry="art.charge ? 67 : 45" stroke-width="5" :stroke="paint('steel')" opacity=".87" />
          <ellipse rx="241" :ry="art.charge ? 59 : 38" stroke-width="1.6" opacity=".8" />
          <ellipse rx="206" ry="52" transform="rotate(-34)" stroke-width="1.7" stroke-dasharray="111 16 3 12" />
          <circle r="138" :fill="paint('star')" stroke="none" />
          <g v-if="art.hinge">
            <ellipse rx="25" ry="88" stroke-width="10" :stroke="paint('steel')" />
            <ellipse rx="18" ry="79" stroke-width="2.5" :stroke="c[4]" />
          </g>
        </g>
        <path v-for="(path, i) of art.ribbons" :key="'r'+i" :d="path" :fill="paint('steel')" opacity=".67" />
        <path v-for="(path, i) of art.facets" :key="'f'+i" :d="path" :fill="paint('steel')" :stroke="c[4]" stroke-width="1.7" />
        <path :d="art.dust" :stroke="c[4]" stroke-linecap="round" stroke-width="3.1" opacity=".89" />
        <path :d="art.glow" :stroke="c[4]" stroke-width="1.15" opacity=".8" />
        <g v-for="(path, i) of art.trails" :key="'t'+i" stroke-linejoin="round" stroke-linecap="round">
          <path :d="path" :stroke="c[2]" stroke-width="24" opacity=".23" />
          <path :d="path" stroke-width="11" opacity=".63" />
          <path :d="path" :stroke="c[4]" stroke-width="3.8" />
          <path :d="path" stroke="white" stroke-width="1.9" />
        </g>
      </g>
      <g :transform="'translate('+art.originX+' '+art.originY+')'">
        <circle r="48" :fill="paint('star')" />
        <path d="M-6 -6 Q-1 -12 0 -63 Q1 -13 7 -6 Q20 0 79 0 Q15 1 6 6 Q0 26 0 52 Q-1 15 -6 7 Q-19 0 -72 0 Q-13 -1 -6 -6" fill="#ffffe6" />
      </g>
      <path :d="art.glints" fill="#fffde0" />
    </g>
  </svg>
</template>

<script setup lang="ts">
import { computed, useId } from "vue";
import { inscription } from "../../game/inscription";

import TraitPlate from "../draft/TraitPlate.vue";
import type { Gift } from "../draft/ink";

const props = defineProps<{ reward: string; trait?: Gift }>();
const uid = "seal-" + useId();
const art = computed(() => inscription(props.reward));
const c = computed(() => art.value.ink);
const paint = (id: string) => "url(#" + uid + "-" + id + ")";
</script>
