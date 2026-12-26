<template>
  <button
    :type="type"
    class="gbtn"
    :class="[variant, { compact, 'is-disabled': disabled || loading }]"
    :disabled="disabled || loading"
    :aria-busy="loading || undefined"
    @mouseenter="hover"
    @click="onClick"
  >
    <span v-if="loading" class="gbtn-spinner" aria-hidden="true" />
    <HubIcon v-else-if="icon" :name="icon" :size="iconSize" class="gbtn-icon" />
    <span class="gbtn-text">
      <span class="gbtn-label">{{ label }}</span>
      <span v-if="sub" class="gbtn-sub">{{ sub }}</span>
    </span>
    <slot />
  </button>
</template>

<script setup lang="ts">
import HubIcon from "./HubIcon.vue";
import { playHubSound } from "../state/hubAudio";

const props = withDefaults(
  defineProps<{
    type?: "button" | "submit";
    label: string;
    sub?: string;
    icon?: string;
    iconSize?: number;
    variant?: "primary" | "default" | "ghost" | "danger" | "gold";
    disabled?: boolean;
    loading?: boolean;
    compact?: boolean;
    sound?: boolean;
  }>(),
  { type: "button", variant: "default", iconSize: 18, sound: true },
);

const emit = defineEmits<{ click: [] }>();

function hover(): void {
  if (!props.sound || props.loading || props.disabled) return;
  playHubSound("hover");
}

function onClick(): void {
  if (props.disabled || props.loading) return;
  if (props.sound) playHubSound("click");
  emit("click");
}
</script>
