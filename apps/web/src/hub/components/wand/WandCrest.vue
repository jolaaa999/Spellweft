<template>
  <!-- Geometric inlay doubles as a readable silhouette even at the narrowest loadout width. -->
  <svg class="wand-crest" aria-hidden="true" viewBox="0 0 540 82" fill="none" :style="{ color: glow }">
    <defs>
      <linearGradient id="wand-brass" x2="0" y2="1">
        <stop stop-color="#ffefad"/><stop offset=".29" stop-color="#d3a968"/>
        <stop offset=".5" stop-color="#7e542d"/><stop offset=".86" stop-color="#c78b43"/><stop offset="1" stop-color="#69452d"/>
      </linearGradient>
      <linearGradient id="wand-hilt" x2="0" y2="1">
        <stop stop-color="#213754"/><stop offset=".35" stop-color="#637997"/><stop offset=".6" stop-color="#17273d"/><stop offset="1" stop-color="#080d1a"/>
      </linearGradient>
      <radialGradient id="wand-glow">
        <stop stop-color="currentColor" stop-opacity=".38"/><stop offset="1" stop-color="currentColor" stop-opacity="0"/>
      </radialGradient>
    </defs>
    <ellipse cx="272" cy="42" rx="252" ry="37" fill="url(#wand-glow)" opacity=".5"/>
    <g stroke="currentColor" opacity=".36">
      <path d="M8 41H531M428 8V74M408 21L448 61M408 61L448 21" stroke-width=".7"/>
      <circle cx="428" cy="41" r="32"/><circle cx="428" cy="41" r="37" stroke-dasharray="1 5"/>
    </g>
    <path d="M56 41L73 32L95 35L158 36L343 33L393 29L401 41L393 53L343 49L158 46L95 47L73 50Z"
          stroke="#cfa55f" fill="url(#wand-hilt)"/>
    <path d="M62 41L75 37L75 45ZM190 41L354 38L361 41L354 44Z" fill="currentColor"/>
    <path d="M81 34L88 35L88 47L81 48ZM157 34H167V48H157ZM171 34H175V48H171ZM340 32H346V50H340Z"
          fill="url(#wand-brass)" stroke="#cfa55f"/>
    <path v-for="i in 8" :key="i" :d="'M'+(83+i*8)+' 36l7 10'" stroke="#997646" stroke-width="2"/>
    <path d="M334 41L381 30L402 15L421 11L400 26L394 41L400 56L421 71L402 67L381 52Z"
          fill="url(#wand-brass)" stroke="#f6d291"/>
    <path d="M358 41L382 35L390 41L382 47Z" fill="#112136" stroke="#daa853"/>
    <path d="M372 41L382 38L386 41L382 44Z" fill="currentColor"/>
    <ellipse cx="429" cy="41" rx="76" ry="41" fill="url(#wand-glow)"/>
    <path d="M392 41L424 21L477 41L424 61Z" fill="currentColor" stroke="#fae7c1" stroke-width="1.7"/>
    <path d="M392 41L426 33L424 21ZM424 61L426 33L477 41Z" fill="#0b1830" opacity=".45"/>
    <path d="M392 41L426 33L477 41L426 45Z" fill="#efffff" opacity=".8"/>
    <path d="M424 21L426 33L424 61M392 41L426 45L477 41" stroke="#f3f9f9" opacity=".8"/>
    <path d="M442 17L456 23L488 41L456 59L442 65M84 29L68 28L41 41L68 54L84 53" stroke="#d1b36f"/>
    <path d="M486 41L495 37L504 41L495 45ZM38 41L32 38L26 41L32 44Z" fill="currentColor"/>
  </svg>
</template>

<script setup lang="ts">
defineProps<{ glow: string }>();
</script>

<style scoped>
.wand-crest { display: block; width: 100%; height: clamp(54px, 10vh, 95px); margin: 0 auto; }
@media (max-height: 780px) { .wand-crest { height: 59px; } }
</style>
