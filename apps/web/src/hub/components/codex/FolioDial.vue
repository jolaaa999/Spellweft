<template>
  <svg class="folio-dial" viewBox="0 0 320 320" fill="none" stroke="currentColor" aria-hidden="true" focusable="false">
    <circle cx="160" cy="160" r="151" stroke-width=".65" opacity=".5" />
    <circle cx="160" cy="160" r="140" stroke-dasharray=".9 5.21" stroke-width="5" opacity=".65" />
    <circle cx="160" cy="160" r="131" stroke-width="1.2" />
    <circle cx="160" cy="160" r="119" stroke-width=".65" opacity=".65" />
    <g v-for="i in 12" :key="i" :transform="'rotate(' + i * 30 + ' 160 160)'">
      <path d="M160 13v13m-4-12 4-4 4 4-4 4Z" />
      <path d="M135 32q25 19 50 0L160 58Z" stroke-width=".7" opacity=".55" />
      <path v-if="i % 3 === 0" d="M160 1l4 11-4 12-4-12Zm0 26 3 6-3 14-3-14Z" fill="currentColor" stroke="none" />
    </g>
    <path d="m160 41 103 178H57Zm0 238L57 101h206ZM41 160 160 41l119 119-119 119Z" opacity=".36" />
    <ellipse v-for="n in 3" :key="n" cx="160" cy="160" rx="120" ry="46"
             :transform="'rotate(' + n * 60 + ' 160 160)'" opacity=".24" />
  </svg>
</template>

<style scoped>
.folio-dial { display: block; pointer-events: none; aspect-ratio: 1; }
</style>
