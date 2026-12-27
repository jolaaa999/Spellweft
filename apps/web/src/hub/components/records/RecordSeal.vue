<template>
  <span class="record-seal" :class="{ lit: level > 0, complete: level === 4 }" aria-hidden="true">
    <svg viewBox="0 0 100 100" fill="none" stroke="currentColor">
      <path d="M50 3 62 12 77 12 82 26 94 35 90 50 94 65 82 74 77 88 62 88 50 97 38 88 23 88 18 74 6 65 10 50 6 35 18 26 23 12 38 12Z"
            fill="#0d2733" stroke-width="1.5" />
      <circle cx="50" cy="50" r="36" fill="currentColor" fill-opacity=".08" />
      <circle cx="50" cy="50" r="31.5" opacity=".55" stroke-dasharray="1 3.12" stroke-width="2.5" />
      <g v-for="n in 4" :key="n" :transform="'rotate(' + (n - 1) * 90 + ' 50 50)'">
        <path d="M50 5 55 13 50 21 45 13Z" :fill="n <= level ? 'currentColor' : '#0d2733'" />
        <path d="M24 19 34 18 28 24ZM76 19 66 18 72 24Z" fill="currentColor" stroke="none" opacity=".75" />
      </g>
    </svg>
    <HubIcon :name="icon" />
  </span>
</template>

<script setup lang="ts">
import HubIcon from "../HubIcon.vue";
defineProps<{ icon: string; level: number }>();
</script>

<style scoped>
.record-seal {
  display: grid; place-items: center; position: relative; width: 4em; flex: none; aspect-ratio: 1;
  color: #97b5bd;
}
.record-seal > svg { width: 100%; height: auto; }
.record-seal.lit { color: var(--jade); }
.record-seal.complete { color: var(--gold-bright); filter: drop-shadow(0 0 .34em #ffd48541); }
.record-seal .hub-icon { position: absolute; width: 43%; }
</style>
