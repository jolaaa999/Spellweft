<template>
  <svg class="bloom-seal" viewBox="0 0 48 48" fill="none" stroke-linejoin="round"
       aria-hidden="true" focusable="false">
    <!-- From a closed bud to three layers of enamel, all cut from the same silhouette. -->
    <path d="M24 45Q18 39 12 38Q5 35 2 24L11 26L6 12Q18 16 24 25Q30 16 42 12L37 26L46 24Q43 35 36 38Q30 39 24 45Z"
          fill="#102332" stroke="#503019" stroke-width="3" />
    <path v-if="tier >= 3" d="M24 39Q8 39 2 24Q16 24 24 39ZM24 39Q40 39 46 24Q32 24 24 39Z"
          fill="currentColor" fill-opacity=".68" stroke="#ffe7a8" stroke-width="1.7" />
    <path d="M24 39Q11 34 6 12Q24 17 24 39ZM24 39Q37 34 42 12Q24 17 24 39Z"
          fill="currentColor" :fill-opacity="tier >= 2 ? .88 : .13" stroke="#efc176" stroke-width="1.7" />
    <path d="M24 39L11 18M24 39L37 18" stroke="#4a2948" stroke-opacity=".55" stroke-width="1.8" />
    <path d="M24 2Q43 24 24 40Q5 24 24 2Z" stroke="#31202b" stroke-width="3.6" fill="#172138" />
    <path d="M24 2Q43 24 24 40Q5 24 24 2Z" stroke="#ffe59f" stroke-width="1.8"
          fill="currentColor" :fill-opacity="tier ? .92 : .12" />
    <path v-if="tier" d="M24 7L30 20L24 36L18 20Z" fill="#251b54" fill-opacity=".61" />
    <path v-if="tier" d="M24 9Q24 19 31 20Q24 21 24 32Q24 21 17 20Q24 19 24 9Z" fill="#ffffdc" />
    <path d="M17 39L24 35L31 39L24 46Z" fill="#c08840" stroke="#ffd993" stroke-width="1.6" />
    <path v-if="tier >= 3" d="M11 1L12 6L16 7L12 8L11 12L10 8L6 7L10 6ZM37 1L38 6L42 7L38 8L37 12L36 8L32 7L36 6Z"
          fill="#fff6c3" />
  </svg>
</template>

<script setup lang="ts">
import type { LinkTier } from "../../game/draft/resonance/types";

defineProps<{ tier: LinkTier }>();
</script>

<style scoped>
.bloom-seal { flex: none; width: 1.7em; height: 1.7em; filter: drop-shadow(0 1px 2px #090718b8); }
</style>
