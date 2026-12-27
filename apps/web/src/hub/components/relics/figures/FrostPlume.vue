<script setup lang="ts">
import type { Pigments } from "../pigments";
defineProps<{ p: Pigments }>();
</script>

<template>
  <g stroke="#162d50" stroke-width="2.2">
    <!-- 斜向羽轴贯穿整枚冰羽，沿背面保留一条厚蓝色切边。 -->
    <path d="M42 139Q19 103 37 73L42 87L47 58L61 69L64 43L74 51L84 33Q119 14 156 9
      Q160 44 145 63L125 67L143 71L120 93L101 95L112 103L85 122L71 120L67 130Z" :fill="p.steel" stroke-width="4" />
    <path d="M43 134L30 103L37 78L44 100L48 61L62 78L66 48L76 62L86 34Q119 15 154 10L144 50L121 58L133 61
      L115 79L103 82L111 88L82 110L68 110L54 127Z" :fill="p.crystal"/>
    <path d="M44 133L54 116Q104 42 153 11L145 58L122 66L140 72L118 90L93 93L108 102L84 119L66 118L62 129Z"
          fill="#6dceeb" stroke="#3764a3" stroke-width="1.6" />
    <g stroke="none">
      <path d="M83 72L98 33L145 14L119 32L104 55L105 36Z" fill="#f8fdf8" />
      <path d="M116 38L149 15L138 37L121 43L135 45L100 60Z" fill="#fffefa" />
      <path d="M68 58L69 88L60 75L60 108L78 83Z" fill="#dcffff" />
      <path d="M49 69L46 103L57 115L53 96L54 81Z" fill="#e2ffff" />
      <path d="M37 87L33 103L44 123L44 107Z" fill="#a6ecff" />
      <path d="M53 117L70 98L96 94L85 100L102 103L81 115Z" fill="#c8f9ff" />
      <path d="M80 84L99 62L135 52L106 68L120 65L103 79Z" fill="#e0ffff" />
      <path d="M46 123L63 119L61 111L85 109L94 96L72 99L88 85L108 86L127 72L108 75L135 59L96 72Z" fill="#384c95" opacity=".85"/>
      <path d="M81 86L86 54L78 64L76 84L67 76L71 95L58 86L59 105L47 100L48 119Z" fill="#1e6c9b" opacity=".64"/>
    </g>
    <path d="M34 143Q73 61 153 12Q87 65 50 146Z" :fill="p.gold" stroke="#7c5740"/>
    <path d="M61 107L90 97M72 95L95 84M89 73L100 54M111 51L133 44M100 62L129 55"
          stroke="#fffbd9" stroke-width="1.7"/>
    <path d="M97 82L117 80L109 87L94 88ZM72 102L89 103L80 109L62 112Z" fill="#243f73" stroke-width="1" />
    <!-- 镶蓝晶的双翼扣和垂坠小冰凌。 -->
    <path d="M23 154L33 116L41 121L47 105L59 128L69 139L55 145L55 151L26 161Z" :fill="p.brass" stroke="#513537"/>
    <path d="M28 157L26 142L45 125L54 141Z" :fill="p.steel"/>
    <path d="M17 166L24 142L35 140L40 153Z" :fill="p.crystal" stroke="#285076"/>
    <path d="M18 166L31 147L27 142Z" fill="#fff5dc" stroke="none"/>
    <path d="M36 118L18 128L43 133L51 147L72 142L84 130L60 127L53 95Z" :fill="p.gold" stroke="#533238" />
    <path d="M52 107L50 125L71 133L55 138L31 126Z" fill="#204369" stroke="#96754d"/>
    <use :href="p.pearl" transform="translate(49 126) scale(1.62)" />
    <path d="M68 141Q72 145 70 150" stroke="#e6be6e" />
    <path d="M70 147L75 155L70 169L65 155Z" :fill="p.heart" stroke="#ecd78c" stroke-width="1.3"/>
    <path d="M126 115L137 103L133 124L124 130Z" :fill="p.crystal" stroke-width="1.4"/>
    <path d="M42 38L49 50L37 47Z" fill="#badff5" stroke-width="1.5"/>
    <use :href="p.star" transform="translate(83 41) scale(1.2)" stroke="none"/>
    <use :href="p.star" transform="translate(120 76) scale(.64)" stroke="none"/>
  </g>
</template>
