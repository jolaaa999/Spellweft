<template>
  <section class="gpanel" :class="{ flush, framed }">
    <template v-if="framed && !flush">
      <div class="gpanel-corner tl" />
      <div class="gpanel-corner tr" />
      <div class="gpanel-corner bl" />
      <div class="gpanel-corner br" />
    </template>
    <header v-if="title || $slots.header" class="gpanel-head">
      <div class="gpanel-title">
        <span v-if="sigil" class="gpanel-sigil"><HubIcon :name="sigil" :size="15" /></span>
        <h3 v-if="title">{{ title }}</h3>
        <span v-if="subtitle" class="gpanel-sub">{{ subtitle }}</span>
      </div>
      <div v-if="$slots.header" class="gpanel-extra"><slot name="header" /></div>
    </header>
    <div class="gpanel-body" :class="{ padded: !flush }"><slot /></div>
  </section>
</template>

<script setup lang="ts">
import HubIcon from "./HubIcon.vue";

withDefaults(
  defineProps<{ title?: string; subtitle?: string; sigil?: string; flush?: boolean; framed?: boolean }>(),
  { framed: true },
);
</script>
