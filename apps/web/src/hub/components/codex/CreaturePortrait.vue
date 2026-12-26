<template>
  <span class="portrait" :class="{ veiled: !entry.known }" aria-hidden="true">
    <ElitePortrait v-if="biome" class="portrait-ink" :biome="biome" />
    <span v-else class="portrait-ink" :style="enemyPortraitStyle(entry.id)" />
  </span>
</template>

<script setup lang="ts">
import { computed } from "vue";
import { eliteBiome } from "../../../game/expedition/elites";
import ElitePortrait from "../../../game/expedition/elites/ElitePortrait.vue";
import { enemyPortraitStyle } from "../../../game/visual/assets/woodlandActors";
import type { CreaturePage } from "../../data/codex";

const props = defineProps<{ entry: CreaturePage }>();
const biome = computed(() => eliteBiome(props.entry.id));
</script>

<style scoped>
.portrait, .portrait-ink { display: block; aspect-ratio: 1; }
.portrait { filter: drop-shadow(0 .25em .3em #030910b8); }
.portrait-ink { width: 100%; }
.veiled { filter: brightness(0) drop-shadow(0 0 .06em #c8e3ed) drop-shadow(0 0 .56em #85cfcc42); opacity: .8; }
</style>
