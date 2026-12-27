<template>
  <svg class="daily-sigil" viewBox="0 0 112 108" aria-hidden="true" focusable="false"
       stroke-linejoin="round" stroke-linecap="round">
    <defs>
      <linearGradient :id="metal" x2=".2" y2="1">
        <stop stop-color="#fff7c8" /><stop offset=".35" stop-color="#e3a850" />
        <stop offset=".6" stop-color="#97613b" /><stop offset=".85" stop-color="#f2c177" />
        <stop offset="1" stop-color="#8f4f2b" />
      </linearGradient>
      <linearGradient :id="glass" x2=".35" y2="1">
        <stop stop-color="#efffe8" /><stop offset=".35" stop-color="#73e9c6" />
        <stop offset=".65" stop-color="#2f939a" /><stop offset="1" stop-color="#1d435c" />
      </linearGradient>
      <radialGradient :id="light">
        <stop :stop-color="slot === 2 ? '#ffe395' : '#85f7d9'" stop-opacity=".36" />
        <stop offset="1" stop-color="#2f7b78" stop-opacity="0" />
      </radialGradient>
    </defs>
    <circle cx="56" cy="52" r="52" :fill="'url(#' + light + ')'" />
    <g fill="none" stroke="#e7c48a" opacity=".5">
      <circle cx="56" cy="53" r="41" stroke-dasharray="1 5.44" stroke-width="2" />
      <path d="M13 56Q28 7 59 7M49 98q38 2 51-46M7 67Q41 91 105 34" />
    </g>
    <g v-if="slot === 0">
      <!-- 绿晶和原矿从铜扣皮囊里探出。 -->
      <path d="M21 29l16 5 12 25-15-3Z" fill="#4bafb0" stroke="#90eddb" />
      <path d="M22 30l11 9 9 17-8-1Z" fill="#c2ffe0" />
      <path d="M39 31L56 10l12 23-8 32-16-2Z" :fill="jade" stroke="#a7f5d1" stroke-width="1.5" />
      <path d="M56 11l-5 24 5 28-12-2-5-30Zm0 0 12 22-17 2Z" fill="#daffe9" opacity=".73" />
      <path d="M51 35l17-2-10 29Z" fill="#186280" opacity=".68" />
      <path d="M62 53l9-17 16-5-2 17-12 14Z" :fill="gold" stroke="#ffe6a4" />
      <path d="M72 37l15-6-8 13-12 5Z" fill="#fff1b7" />
      <path d="M27 45q29 11 58 0l-8 14q14 15 6 25-11 10-31 9-24 0-30-12-4-9 12-22Z"
            fill="#683c30" stroke="#472e29" stroke-width="3" />
      <path d="M28 46q24 10 57-1l-7 11-18 3-18-1Z" fill="#d79150" />
      <path d="M34 60q-15 19-1 26l14 3-8-9 5-17Z" fill="#ae6043" />
      <path d="M74 61q14 19-2 25l-10 3 7-12-4-15Z" fill="#8e4934" />
      <path d="M27 45q30 12 58 0M32 58q25 8 47 0M26 75q4 13 29 14" fill="none" :stroke="gold" stroke-width="3" />
      <path d="M54 55l11 11-10 15-11-15Z" :fill="gold" stroke="#4c302a" />
      <path d="M54 60l6 7-5 8-6-8Z" :fill="jade" />
    </g>
    <g v-else-if="slot === 1">
      <!-- 斑羽笔、靛青墨水与瓶口的金箍。 -->
      <path d="M47 70q1-30 17-48Q79 6 101 9q-2 16-12 25l-10 4 7 1-12 11-12 3 7 2Z"
            :fill="jade" stroke="#c1f4ce" stroke-width="1.5" />
      <path d="M49 64q23-33 51-54-5 19-22 24l10-2-12 8-9 2 6 2Z" fill="#247785" />
      <path d="M57 52l5-18m3 8 4-17m4 9 13-7m-24 20 11-3M80 26l4-10" stroke="#abefc9" fill="none" />
      <path d="M42 79Q59 38 94 14" fill="none" :stroke="gold" stroke-width="2.8" />
      <path d="M27 57l2 7-10 9 3 14q20 10 42 0l3-14-10-10 2-7Z" fill="#223260" stroke="#baecd5" stroke-width="1.7" />
      <path d="M21 74q22 5 44 0l-3 11q-17 9-39 1Z" fill="#6a68ad" />
      <path d="M31 67l-6 7 4 10 4-3-3-7 4-6Z" fill="#c7daff" />
      <path d="M54 68l7 6-3 10-6 3 2-11-4-8Z" fill="#393c78" />
      <path d="M24 54q15-5 36 0v8q-20 5-36-1Z" :fill="gold" stroke="#421f29" stroke-width="1.6" />
      <ellipse cx="42" cy="54" rx="17" ry="3.8" fill="#251b36" stroke="#ffde94" stroke-width="1.4" />
      <path d="M47 55l5-8 4 3-4 5Z" :fill="gold" />
      <path d="M43 66l2 8 7 3-7 2-2 7-3-7-7-2 7-3Z" fill="#fcda86" />
    </g>
    <g v-else>
      <!-- 翻开的羊皮纸和从书脊浮起的星芒。 -->
      <path d="M11 52l11-6 35 15 32-15 12 6-9 36q-22-2-36 7-15-9-36-7Z"
            fill="#823b3a" stroke="#e0b76b" stroke-width="2.7" />
      <path d="M14 52q26-4 42 6 19-12 42-6l-8 31q-15-1-34 8-17-10-34-8Z" :fill="gold" />
      <path d="M20 40q18 1 36 18v29q-12-11-30-12Z" fill="#ffe7ad" />
      <path d="M92 40Q71 43 56 58v29q13-10 30-12Z" fill="#e9ba79" />
      <path d="M56 58q13-10 31-13l-5 27q-15 2-26 15Z" fill="#fff0ba" />
      <path d="M27 52q12 2 22 11M29 59q11 2 19 10M31 65q9 2 12 6M64 64q9-9 17-9M65 70q8-8 14-8"
            fill="none" stroke="#bd824b" stroke-width="1.7" />
      <path d="M72 69l9-3-3 26-4-5-5 6Z" fill="#28817b" stroke="#185559" />
      <path d="M56 6l5 16 14-4-7 12 15 5-16 4 3 12-11-7-4 13-4-14-13 5 6-12-13-5 14-3-5-12 11 6Z"
            :fill="gold" stroke="#ffe0a2" stroke-width="1.5" />
      <path d="M56 16l5 12 12 5-12 3-6 12-3-13-12-4 12-3Z" fill="#fff9d3" />
      <path d="M56 23l5 10-6 6-4-8Z" :fill="jade" />
    </g>
    <path d="M20 15l1.8 5.2L27 22l-5.2 1.8L20 29l-1.8-5.2L13 22l5.2-1.8Z
             M97 60l1.6 5.4L104 67l-5.4 1.6L97 74l-1.6-5.4L90 67l5.4-1.6Z" fill="#fff1b4" />
  </svg>
</template>

<script setup lang="ts">
import { useId } from "vue";
import type { Slot } from "./tasks";

defineProps<{ slot: Slot }>();
const id = "commission-" + useId();
const metal = id + "-metal";
const glass = id + "-glass";
const light = id + "-light";
const gold = "url(#" + metal + ")";
const jade = "url(#" + glass + ")";
</script>

<style scoped>
.daily-sigil { display: block; width: 100%; filter: drop-shadow(0 .22em .17em #02101b9e); }
</style>
