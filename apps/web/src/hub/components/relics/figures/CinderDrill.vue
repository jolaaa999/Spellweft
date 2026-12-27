<script setup lang="ts">
import type { Pigments } from "../pigments";
defineProps<{ p: Pigments }>();
</script>

<template>
  <g transform="rotate(36 90 90)" stroke="#291e31" stroke-width="2.4">
    <!-- 火山铁的切面夹着熔脉，几级钻齿共享同一锥心。 -->
    <path :fill="p.steel" d="M64 28V16L78 8H102L116 16V33L90 42Z" />
    <path :fill="p.gold" d="M63 20L76 13L79 28L72 32ZM117 20L104 13L101 28L108 32Z" />
    <path fill="#73333a" d="M83 8V22H97V8Z" />
    <path :fill="p.heart" d="M86 9L90 17L94 9Z" stroke="none"/>
    <path :fill="p.steel" d="M39 65L28 38L51 29L58 22L72 26L90 18L108 26L122 22L129 29L152 38L141 65L121 87H59Z" />
    <path :fill="p.brass" d="M38 46L30 40L56 29L71 37L61 47L51 42ZM142 46L150 40L124 29L109 37L119 47L129 42Z" />
    <path d="M40 37L54 31L61 35M123 31L129 33L142 38" stroke="#fff0b7" />
    <path :fill="p.crystal" d="M47 74L41 47L54 53L59 76H121L126 53L139 47L133 74L90 86Z" />
    <path :fill="p.steel" d="M47 67Q90 79 133 67L117 115L90 173L63 115Z" stroke-width="3.5"/>
    <path fill="#b84d30" stroke="none" d="M89 171L50 72L70 80L85 131L110 80L129 73Z" />
    <path d="M64 93L77 112L85 110L99 137L107 114L118 107" stroke="#ffc046" stroke-width="5.5"/>
    <path d="M81 98L96 110L112 100M73 119L89 144L98 141" stroke="#ff7322" stroke-width="3"/>
    <path d="M81 143Q95 145 108 132L90 174Z" :fill="p.steel"/>
    <path d="M81 144L90 171L88 144Z" fill="#ffb749" stroke="none"/>
    <g v-for="(k,i) in [1,.77,.525]" :key="i" :transform="'translate(90 ' + (69 + i * 27) + ') scale(' + k + ')'">
      <path d="M-48 5Q-5 13 47-9L41 14Q4 35-43 27Z" :fill="p.steel" />
      <path d="M-43 27Q-6 32 41 14L34 25Q-6 39-38 33Z" :fill="p.crystal"/>
      <path d="M-48 5Q-5 13 47-9L45-1Q8 15-46 13Z" fill="#a4b2b7" stroke="none" />
      <path d="M-44 6Q1 12 36-4M-39 27L-25 29" stroke="#ffeab8" stroke-width="2"/>
      <path d="M-14 16L-20 24M-3 14L-9 23M6 13L1 20" stroke="#202238" stroke-width="3"/>
    </g>
    <g v-for="flip in [-1,1]" :key="flip" :transform="'translate(90 0) scale(' + flip + ' 1)'">
      <path d="M-56 63L-59 45L-48 52L-33 72L-16 48L-6 70L-26 84L-47 75Z" :fill="p.gold"/>
      <path d="M-49 65L-50 55L-35 76L-44 72Z" fill="#732e31" stroke="#783931"/>
      <path d="M-49 79L-45 100L-35 83Z" :fill="p.brass"/>
      <path d="M-42 35Q-25 22-7 46" stroke="#ad4730" stroke-width="6"/>
      <path d="M-42 34L-30 31L-18 35" stroke="#ffb248" stroke-width="3"/>
      <use :href="p.pearl" transform="translate(-32 57) scale(.78)"/>
    </g>
    <path d="M90 20L117 41L113 65L90 89L67 65L63 41Z" :fill="p.brass"/>
    <path d="M91 29L109 45L106 63L90 80L74 62L71 43Z" :fill="p.heart" stroke="#733431" />
    <path d="M90 30L90 54L72 45L75 62L91 78L107 60L90 54L108 44Z" fill="#cd3e20" opacity=".75" stroke="none" />
    <path d="M90 43L99 55L90 70L81 55Z" fill="#fff6a6" stroke="#ffd049" stroke-width="2.7"/>
    <circle cx="90" cy="54" r="43" :fill="p.halo" stroke="none"/>
    <path d="M76 44L87 34M76 45L78 52" stroke="#fff7c6" stroke-width="3"/>
    <path d="M36 100L43 113M128 111L122 125M59 129L65 141" stroke="#ffa232" stroke-width="2.8" />
  </g>
</template>
