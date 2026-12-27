<template>
  <svg class="flask" :class="resource" viewBox="0 0 38 48" fill="none" aria-hidden="true" focusable="false">
    <defs>
      <clipPath :id="glass">
        <path d="M14 10h10v8l9 14q5 11-6 11H11Q0 43 5 32l9-14Z" />
      </clipPath>
    </defs>
    <path d="M13 9h12v9l9 14q5 12-7 12H11Q-1 44 4 32l9-14Z" fill="#081b23" stroke="#d7c393" />
    <g v-if="ratio > 0" :clip-path="'url(#' + glass + ')'">
      <g :transform="'translate(0 ' + (43 - ratio * 30) + ')'">
        <path d="M0 0q9-2 19 0t19 0v34H0Z" fill="currentColor" opacity=".65" />
        <path d="M0 0q9-2 19 0t19 0" stroke="currentColor" stroke-width="2" />
        <circle cx="16" cy="7" r="1.3" fill="#fff4d4" opacity=".6" />
        <circle cx="20" cy="4" r=".7" fill="#fff4d4" />
      </g>
    </g>
    <path d="M16 13v6L7 34M28 41H12" stroke="#fff9d6" opacity=".58" stroke-linecap="round" />
    <path d="M21 18h4m-2 5h5m-2 5h6m-4 5h6m-6 5h7" stroke="#f7dfb1" opacity=".83" />
    <path d="M13 3h12l-1 5H14Z" fill="#bc884c" stroke="#f4d799" />
    <path d="M11 8h16v3H11Z" fill="#143f40" stroke="#f5d9a5" />
  </svg>
</template>

<script setup lang="ts">
import { computed, useId } from "vue";

const props = defineProps<{ resource: string; have: number; need: number }>();
const glass = useId();
const ratio = computed(() => props.need ? Math.min(1, props.have / props.need) : 1);
</script>

<style scoped>
.flask { flex: none; width: 2.4em; color: var(--sea); }
.flask.ore { color: #ffba68; }
.flask.mana-crystal { color: #81cafa; }
.flask.special-crystal { color: #d5a1ff; }
</style>
