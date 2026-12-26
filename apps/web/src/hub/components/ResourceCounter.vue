<template>
  <span class="resource-counter" :title="description">
    <span v-if="!label && description" class="hub-sr-only">{{ description }}</span>
    <span class="resource-icon" :class="'resource-' + icon"><HubIcon :name="icon" :size="15" /></span>
    <span class="resource-value">{{ formatted }}</span>
    <span v-if="label" class="resource-label">{{ label }}</span>
  </span>
</template>

<script setup lang="ts">
import { computed } from "vue";
import HubIcon from "./HubIcon.vue";

const props = withDefaults(
  defineProps<{ value: number; icon: string; label?: string; description?: string }>(),
  { label: "" },
);

const formatted = computed(() => Number.isFinite(props.value) ? props.value.toLocaleString("zh-CN") : "—");
</script>
