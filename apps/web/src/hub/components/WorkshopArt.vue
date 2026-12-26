<template>
  <svg class="workshop-art" viewBox="0 0 1 1" aria-hidden="true" focusable="false">
    <!-- 外层适配横卡、徽记与方格。内层独立裁切，宽容器不会把邻格带进来。 -->
    <svg width="1" height="1" overflow="hidden" :viewBox="box">
      <image href="/assets/art/ui/atelier-atlas.png" :width="ATLAS_SIZE" :height="ATLAS_SIZE" />
    </svg>
  </svg>
</template>

<script setup lang="ts">
import { computed } from "vue";
import { ATLAS_SIZE, atelierBox, type AtelierItem } from "./atelier";

const props = defineProps<{ item: AtelierItem }>();
const box = computed(() => atelierBox(props.item));
</script>

<style scoped>
.workshop-art { display: block; flex: none; aspect-ratio: 1; pointer-events: none; }
</style>
