<template>
  <span class="wand-art" aria-hidden="true" :style="{ backgroundPosition: position }"></span>
</template>

<script setup lang="ts">
import { computed } from "vue";

const props = defineProps<{ id?: string; archetype?: string }>();
const cells = new Map<string, number>([
  ["wand.apprentice", 0], ["wand.sandbox", 1], ["wand.gambler", 2], ["wand.chantry", 3], ["wand.croupier", 4],
  ["高频速射", 5], ["rapid", 5], ["连锁触发", 6], ["chain", 6], ["爆破挖掘", 7], ["demolition", 7], ["trial.court", 8],
]);
const position = computed(() => {
  const cell = cells.get(props.id ?? "") ?? cells.get(props.archetype ?? "") ?? 0;
  return (cell % 3) * 50 + "% " + Math.floor(cell / 3) * 50 + "%";
});
</script>

<style scoped>
.wand-art {
  display: inline-block; flex: none; width: 3em; aspect-ratio: 1; pointer-events: none;
  background: url("/assets/skill-range/wands.png") no-repeat; background-size: 300% 300%;
}
</style>
