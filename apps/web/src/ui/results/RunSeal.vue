<script setup lang="ts">
import WeaverCameo from "../../hub/components/characters/WeaverCameo.vue";
import type { CharacterProfile } from "../../hub/data/content";

defineProps<{ hero?: CharacterProfile; badge: string; victory: boolean }>();
</script>

<template>
  <div class="badge" :class="{ victory, gameover: !victory, signed: hero }" aria-hidden="true">
    <svg class="orrery" viewBox="0 0 160 144" fill="none" stroke="currentColor" focusable="false">
      <circle cx="80" cy="72" r="65" opacity=".4" />
      <circle cx="80" cy="72" r="57" stroke-width="3" stroke-dasharray=".8 4.17" />
      <circle cx="80" cy="72" r="53" stroke-width="1.6" />
      <ellipse v-for="tilt in [-27,27]" :key="tilt" cx="80" cy="72" rx="84" ry="35"
               :transform="'rotate('+tilt+' 80 72)'" opacity=".55" />
      <g v-for="arm in [0,90,180,270]" :key="arm" :transform="'rotate('+arm+' 80 72)'">
        <path d="M80 1 85 9 80 17 75 9Z" fill="#163345" />
        <path d="M80 4 82 9 80 14 78 9Z" fill="currentColor" />
        <path d="M80 13Q70 6 56 10M80 13Q90 6 104 10" opacity=".83" />
      </g>
    </svg>
    <WeaverCameo v-if="hero" :character="hero" />
    <img class="badge-art" :src="badge" alt="" decoding="async" draggable="false" />
  </div>
</template>

<style scoped>
.badge {
  color:var(--accent);
  width:clamp(111px,17dvh,154px);
  flex:none;
  position:relative;
  display:grid;
  aspect-ratio:160/144;
  place-items:center;
  isolation:isolate;
  --line-gold:var(--accent);
}
.orrery { position:absolute; width:100%; inset:0; z-index:-1; }
.cameo { width:64%; box-shadow:0 0 0 1px #473832, 0 0 1.9em var(--weaver-glow); }
.badge-art {
  display:block;
  width:76%;
  aspect-ratio:1;
  object-fit:contain;
  filter:drop-shadow(0 2px 4px #000b);
}
.signed .badge-art { position:absolute; width:42%; bottom:0; right:1%; }
.gameover .cameo { filter:saturate(.55) contrast(.98); }
@media (prefers-reduced-motion:no-preference) {
  .badge-art { animation:stamp .4s var(--sw-ease); }
  @keyframes stamp { from { transform:scale(1.28) rotate(-15deg); opacity:.12; } }
}
@media (max-height:650px) { .badge { width:83px; } }
@media (max-width:600px) { .badge { width:min(24vw,96px); } }
</style>
