<template>
  <span class="cameo" :class="character.element" :style="weaverTheme(character)" aria-hidden="true">
    <img :src="character.portrait" alt="" draggable="false" />
  </span>
</template>

<script setup lang="ts">
import type { CharacterProfile } from "../../data/content";
import { weaverTheme } from "./weaverTheme";
defineProps<{ character: CharacterProfile }>();
</script>

<style scoped>
.cameo {
  --face-x: 57%;
  --face-y: 34%;
  position: relative;
  display: inline-block;
  flex: none;
  overflow: hidden;
  aspect-ratio: 1;
  background: radial-gradient(circle at 50% 26%, var(--weaver-glow), var(--weaver-shade) 85%);
  border-radius: 50%;
  box-shadow: 0 0 0 1px var(--line-gold);
}
.cameo.ice { --face-x: 55%; --face-y: 26%; }
.cameo.lightning { --face-y: 25%; }
.cameo img {
  position: absolute;
  width: 190%;
  height: auto;
  max-width: none;
  left: 50%; top: 50%;
  transform: translate(calc(-1 * var(--face-x)), calc(-1 * var(--face-y)));
  pointer-events: none;
}
.cameo::after { content: ""; position: absolute; inset: 0; border-radius: inherit; box-shadow: inset 0 0 7px #101024a8; }
</style>
