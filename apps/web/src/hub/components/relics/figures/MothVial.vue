<script setup lang="ts">
import type { Pigments } from "../pigments";
defineProps<{ p: Pigments }>();
</script>

<template>
  <g stroke="#3b1c3d" stroke-width="2.1">
    <g v-for="side in [-1,1]" :key="side" :transform="'translate(90 0) scale(' + side + ' 1)'">
      <!-- 下翼与弯尾，深紫色眼斑藏在上翼后方。 -->
      <path :fill="p.crystal" d="M-10 90C-29 73-72 83-70 112Q-70 128-52 125C-33 121-36 151-54 158
        Q-17 157-23 121L-6 109Z" />
      <path fill="#543465" d="M-26 90Q-57 80-66 105Q-68 122-51 119Q-20 116-37 147Q-19 139-28 113L-14 101Z"/>
      <path fill="#89cfde" stroke="#f6cb85" stroke-width="1.6" d="M-43 112Q-56 121-61 106Q-55 93-41 99L-30 106Z" />
      <circle cx="-50" cy="106" r="5.3" fill="#55204e" stroke="#403455"/>
      <circle cx="-53" cy="104" r="2.2" fill="#fffda5" stroke="none"/>
      <path d="M-33 120C-28 128-28 143-43 151" stroke="#ffd891" />
      <!-- 透明上翼以金线分区，翼梢回卷。 -->
      <path :fill="p.brass" d="M-9 86Q-35 45-74 25Q-82 21-80 47L-83 56L-73 68L-73 78L-61 84L-57 93L-16 107Z" />
      <path :fill="p.crystal" d="M-10 89Q-39 48-75 31L-75 52L-77 56L-69 67L-69 76L-57 80L-54 89L-16 103Z" />
      <path fill="#532659" stroke="none" d="M-67 46Q-28 65-17 94Q-42 68-66 71L-60 64L-71 55Z" />
      <path fill="#fbaecf" stroke="none" d="M-62 51L-31 75L-61 63L-58 58Z" />
      <path d="M-76 44Q-54 49-20 90Q-53 61-64 66M-20 90Q-48 75-62 79M-25 93L-46 87"
            stroke="#ffd592" stroke-width="1.4" />
      <path fill="#ffdb88" stroke="none" d="M-73 36Q-51 49-46 56Q-70 53-73 36Z" />
      <path fill="#42284c" stroke="none" d="M-63 42Q-15 67-2 105L-8 96Q-41 87-63 42Z" opacity=".26" />
      <circle v-for="i in 3" :key="i" :cx="-75+i*8" :cy="61+i*7" r="2.3" fill="#ffeabd" stroke="none" />
      <path d="M-7 58Q-9 18-36 22L-31 17Q-12 11-4 53Z" :fill="p.gold" stroke-width="1.7"/>
      <path d="M-35 18L-40 26L-28 25L-25 20Z" :fill="p.heart" stroke-width="1.6"/>
    </g>
    <path d="M77 53L77 76Q48 109 69 133Q90 150 111 133Q132 109 103 76L103 53Z" :fill="p.brass" />
    <path d="M80 57L80 78C43 123 88 156 111 126Q127 101 100 78L100 57Z" :fill="p.heart" stroke="#702c5e" />
    <path d="M67 102Q82 112 92 103Q105 95 115 101Q123 123 97 134Q69 138 67 102Z" fill="#813497" opacity=".8" stroke="none"/>
    <path d="M66 101Q80 111 93 103Q105 96 115 101" stroke="#ffd2ef" stroke-width="2.3"/>
    <path d="M68 98Q75 83 81 84Q81 93 73 98Z" fill="#fff2fa" stroke="none" />
    <path d="M79 70H101L105 80L90 88L75 80Z" :fill="p.gold"/>
    <path d="M69 58Q52 38 69 27Q59 51 90 46Q121 51 111 27Q128 38 111 58L110 70H70Z" :fill="p.brass"/>
    <path d="M73 54L90 60L107 54L104 65H76Z" fill="#64385f" />
    <path d="M90 20L106 36L90 65L74 36Z" :fill="p.gold"/>
    <path d="M90 26L101 37L90 55L79 37Z" :fill="p.crystal" stroke="#684162"/>
    <path fill="#fffde6" stroke="none" d="M90 27V53L98 38Z" opacity=".65"/>
    <use :href="p.pearl" transform="translate(90 70)"/>
    <path d="M60 116Q78 139 90 127Q102 139 120 116Q116 139 100 143L90 165L80 143Q64 139 60 116Z" :fill="p.gold" />
    <path d="M90 134L98 143L90 158L82 143Z" :fill="p.crystal" stroke-width="1.6" />
    <g :fill="p.heart" stroke="#ffd0e5" stroke-width="1.4">
      <circle cx="90" cy="108" r="8.1" />
      <circle cx="105" cy="113" r="4.5" />
      <circle cx="79" cy="119" r="5.5" />
    </g>
    <use :href="p.star" transform="translate(98 93) scale(.68)" stroke="none" />
    <use :href="p.star" transform="translate(51 57) scale(.55)" stroke="none" />
  </g>
</template>
