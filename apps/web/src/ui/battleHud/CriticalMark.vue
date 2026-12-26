<template>
  <svg viewBox="0 0 32 32" aria-hidden="true" focusable="false" stroke-linejoin="round">
    <!-- Double fangs echo the windup ring. The two chevrons point into the wound. -->
    <g v-if="incoming">
      <path d="M1 2 12 6 16 3 20 6 31 2 27 19 16 31 5 19Z" fill="#a41332" stroke="#3b0b20" stroke-width="2"/>
      <path d="M3 4 11 8 10 20ZM29 4 21 8 22 20Z" fill="#ffe099"/>
      <path d="M4 5 7 18 16 28 25 18 28 5 29 17 16 31 3 17Z" fill="#ff5363"/>
      <path d="m12 10 4 4 4-4m-8 6 4 4 4-4" fill="none" stroke="#fff2d7" stroke-width="2.4"/>
    </g>
    <g v-else>
      <path d="m21 1-1 10 10-3-6 7 7 3-12 2-9 11 2-10-10 3 6-8-7-3 12-2Z"
            fill="#df7c14" stroke="#462026" stroke-width="2"/>
      <path d="m21 1-4 14-16-2 12-2Zm10 17-12 2-9 11 6-15Z" fill="#ffd452"/>
      <path d="m20 5-2 9 8 3-11 1-4 9 2-10-8-3 10-1Z" fill="#fff9cf"/>
      <path d="m6 8 3 2m14 13 3 2m-2-13 5-4M4 24l5-4" stroke="#ffdf7e" stroke-width="1.7"/>
    </g>
  </svg>
</template>

<script setup lang="ts">
defineProps<{ incoming?: boolean }>();
</script>
