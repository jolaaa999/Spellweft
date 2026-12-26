<script setup lang="ts">
defineProps<{
  icon: "hp" | "mp" | "xp" | "timer" | "target" | "wand" | "danger" | "kills" | "compass" | "map" | "lock" | "star" | "north";
}>();
</script>

<template>
  <!-- 同一套 24 格图符，细边用前景色，宝石本身单独分面。所有数字由组件实时渲染。 -->
  <svg class="rune" viewBox="0 0 24 24" fill="none" stroke="currentColor"
       stroke-linecap="round" stroke-linejoin="round" stroke-width="1.55" aria-hidden="true">
    <g v-if="icon === 'hp'">
      <path fill="#8c1b36" d="M12 21 2 11 3 6 7 3l5 3 5-3 4 3 1 5Z"/>
      <path fill="#ff6976" stroke="none" d="m7 4 5 3v12l-5-9H3l1-4Z"/>
      <path fill="#ed3550" stroke="none" d="m12 7 5-3 3 3 1 3h-5l-4 9Z"/>
      <path stroke="#ffe3bd" d="m5 8 2-2 2 1"/>
      <path stroke-width=".8" opacity=".9" d="M3 10h4l5 9 4-9h5M7 10l5-3 4 3"/>
    </g>
    <g v-else-if="icon === 'mp'">
      <path fill="#1766b2" d="M12 1 4 12l1 6 7 4 7-4 1-6Z"/>
      <path fill="#5bdeff" stroke="none" d="M12 3v11l-6 3-1-5Z"/>
      <path fill="#c4f6ff" stroke="none" d="m7 17 5-3 5 3-5 4Z"/>
      <path stroke-width="1" d="m5 12 7-9 7 9-7 2Zm7 2v7"/>
      <path stroke="white" d="m7 12 3-4"/>
    </g>
    <g v-else-if="icon === 'xp' || icon === 'star'">
      <path d="M12 1 15 9 23 12 15 15 12 23 9 15 1 12 9 9Z" fill="#bd8e46"/>
      <path d="M12 2 12 12 3 12 9 10Zm0 10h9l-6 2-3 7Z" fill="#fff3b9" stroke="none"/>
      <path d="m4 4 2.5 2.5m11 11L20 20M4 20l2.5-2.5m11-11L20 4"/>
    </g>
    <g v-else-if="icon === 'timer'">
      <path d="M5 2h14M5 22h14M7 3c0 8 4 6 4 9s-4 1-4 9M17 3c0 8-4 6-4 9s4 1 4 9"/>
      <path fill="currentColor" stroke="none" d="M8 6h8l-4 5Zm1 13 3-3 3 3Z"/>
    </g>
    <g v-else-if="icon === 'kills'">
      <path d="m17 16-5-5M8 16 3 21m13-5 5 5M4 13l7 7m9-7-7 7"/>
      <path d="m6 15 13-13h3v3L9 18m0-9L2 5V2h3l6 6"/>
    </g>
    <g v-else-if="icon === 'danger'">
      <path d="m5 17 7 5 7-5V8l-7-5-7 5ZM5 12 1 4l5 3m13 5 4-8-5 3"/>
      <path d="m8 11 3 2m5-2-3 2m-2 4 1-2 1 2"/>
    </g>
    <g v-else-if="icon === 'target'">
      <circle cx="12" cy="12" r="8"/>
      <circle cx="12" cy="12" r="2"/>
      <path d="M12 1v5m0 12v5M1 12h5m12 0h5"/>
    </g>
    <g v-else-if="icon === 'wand'">
      <path d="m12 9 3 3L4 22l-2-2ZM10 6l5-1 4 4-1 5m-3-9 6-3 1 1-3 6m-8-4L9 2m10 11 3 2"/>
      <path d="M12 9 7 7m8 5 2 5M4 11h4m-2-2v4"/>
    </g>
    <g v-else-if="icon === 'map'">
      <path d="m2 5 6-2 8 3 6-2v15l-6 2-8-3-6 2Zm6-2v15m8 3V6"/>
      <path stroke-width="1" d="m4 13 2-1m4 0 3 1m5-2 2-2"/>
    </g>
    <g v-else-if="icon === 'north'">
      <path fill="#efffe9" d="m12 1 9 20-9-4-9 4Z"/>
      <path fill="#33857f" stroke="none" d="M12 3v13l7 3Z"/>
    </g>
    <g v-else-if="icon === 'lock'">
      <path d="M7 11V8a5 5 0 1 1 10 0v3M5 11h14v10H5zM12 15v3"/>
    </g>
    <g v-else>
      <circle cx="12" cy="12" r="8.5" stroke-width="1"/>
      <path d="m12 1 2.6 8.4L23 12l-8.4 2.6L12 23l-2.6-8.4L1 12l8.4-2.6Z" stroke-width="1.2"/>
      <path d="M12 4v8H4l6-1.8Zm0 8h8l-6 2-2 6Z" fill="currentColor" stroke="none"/>
    </g>
  </svg>
</template>

<style scoped>
.rune { width: 1em; height: 1em; flex: none; vertical-align: middle; }
</style>
