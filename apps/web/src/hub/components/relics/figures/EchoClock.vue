<script setup lang="ts">
import type { Pigments } from "../pigments";
defineProps<{ p: Pigments }>();
</script>

<template>
  <g stroke="#402432" stroke-width="2">
    <!-- 表耳和轨道有独立的金属厚边。 -->
    <circle cx="90" cy="20" r="12" :fill="p.brass" />
    <circle cx="90" cy="20" r="6.6" fill="#163341" />
    <path d="M81 16Q87 6 96 12" stroke="#fff4c1" />
    <path d="M38 84Q36 121 90 161Q144 121 142 84L130 85L90 133L50 85Z" :fill="p.brass"/>
    <path d="M41 89Q44 123 90 151Q136 123 139 89" stroke="#1b434a" stroke-width="6"/>
    <path d="M44 90Q47 120 90 147Q133 120 136 90" stroke="#f2cb76" stroke-width="1.8" stroke-dasharray="1 8"/>
    <g v-for="side in [-1,1]" :key="side" :transform="'translate(90 0) scale(' + side + ' 1)'">
      <path d="M-55 70L-77 58L-65 98L-49 111L-36 87Z" :fill="p.gold"/>
      <path d="M-59 75L-71 68L-62 93L-49 102L-43 84Z" fill="#246765"/>
      <path d="M-54 79L-60 75L-54 93L-47 97" stroke="#8ce2be" stroke-width="1.5"/>
    </g>
    <circle cx="90" cy="76" r="56.5" :fill="p.brass" />
    <circle cx="90" cy="73" r="55" :fill="p.gold" stroke="#7a4631"/>
    <circle cx="90" cy="73" r="48" :fill="p.steel" stroke-width="2.4"/>
    <circle cx="90" cy="73" r="44.5" fill="#174349" stroke="#eec177" stroke-width="1.4" />
    <circle cx="90" cy="73" r="41" stroke="#ca9b57" stroke-width="4" stroke-dasharray=".8 4.56"/>
    <g v-for="i in 12" :key="i" :transform="'rotate(' + 30*i + ' 90 73)'">
      <path d="M90 30L92 36L90 41L88 36Z" :fill="p.gold" stroke="none"/>
      <path v-if="i % 3 === 0" d="M90 31V21" stroke="#754531" stroke-width="3"/>
    </g>
    <path d="M41 69Q43 32 80 24M87 23L95 23M103 24L108 26" stroke="#fffdd2" stroke-width="2.2"/>
    <path d="M90 39L99 58L125 73L99 83L90 109L81 83L55 73L81 58Z" :fill="p.brass" stroke="#372930"/>
    <circle cx="90" cy="73" r="25.5" fill="#1f2c38" stroke="#dfa457"/>
    <circle cx="90" cy="73" r="21" stroke="#e2a54c" stroke-width="6.5" stroke-dasharray="4 5.425"/>
    <circle cx="90" cy="73" r="16" :fill="p.gold" stroke="#965431" />
    <path :fill="p.gold" d="M87 77L59 61L63 60L64 55L87 69L112 45L107 57L93 78Z" stroke="#462b30" stroke-width="1.5"/>
    <!-- 偏摆的杖芯压在钟盘前，正对悬垂的琥珀。 -->
    <g transform="rotate(-17 90 73)">
      <path d="M84 75L79 99L85 110L80 132H100L95 110L101 99L96 75Z" :fill="p.brass" />
      <path d="M90 94L86 100L90 125L94 100Z" fill="#205350" stroke="#99623b" />
      <path d="M90 114L113 140L105 154L90 173L75 154L67 140Z" :fill="p.gold" stroke-width="2.4" />
      <circle cx="90" cy="141" r="18" fill="#273441" />
      <circle cx="90" cy="141" r="14.5" :fill="p.heart" stroke="#ffce78" stroke-width="2.6"/>
      <path d="M91 126L100 140L90 156L80 140Z" fill="#ffc969" opacity=".46" stroke="none" />
      <path d="M85 130Q79 131 78 138" stroke="#fff6bd" stroke-width="3"/>
      <path d="M107 136L110 140L107 146M73 136L70 140L73 146" stroke="#fff0b0" stroke-width="1.4"/>
      <use :href="p.star" transform="translate(89 142) scale(.87)" stroke="none" />
    </g>
    <use :href="p.pearl" transform="translate(90 73) scale(1.35)"/>
    <path d="M76 23L90 14L104 23L90 38Z" :fill="p.brass"/>
    <path d="M90 19L98 24L90 32L82 24Z" fill="#62d7b6" stroke="#924c31" stroke-width="1.5"/>
    <use :href="p.pearl" transform="translate(36 73) scale(.95)"/>
    <use :href="p.pearl" transform="translate(144 73) scale(.95)"/>
    <use :href="p.star" transform="translate(52 34) scale(.8)" stroke="none"/>
  </g>
</template>
