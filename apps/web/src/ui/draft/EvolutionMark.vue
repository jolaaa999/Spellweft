<template>
  <span v-if="items?.length" class="evolution-mark" role="img"
        :aria-label="'法术进化 · ' + items.map(item => item.name).join('、')">
    进化<template v-if="items.length > 1">×{{ items.length }}</template>
  </span>
</template>

<script setup lang="ts">
import type { HudRunTrait } from "../hud";
defineProps<{ items?: readonly HudRunTrait[] }>();
</script>

<style scoped>
.evolution-mark {
  display: inline-block;
  margin-inline-start: .28em;
  padding: .02em .27em;
  border: 1px solid #ffd18178;
  border-radius: 5px 1px;
  background: linear-gradient(110deg, #422d44, #492d23);
  color: #ffdb91;
  font: 600 11px/1.23 var(--sans, sans-serif);
  white-space: nowrap;
  pointer-events: none;
}
</style>
