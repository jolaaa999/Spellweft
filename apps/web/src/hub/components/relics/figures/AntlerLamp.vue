<script setup lang="ts">
import type { Pigments } from "../pigments";
defineProps<{ p: Pigments }>();
</script>

<template>
  <g stroke="#46252b" stroke-width="2">
    <circle cx="90" cy="37" r="14" :fill="p.brass" />
    <circle cx="90" cy="37" r="8.7" fill="#183639" stroke="#6d4232" />
    <path d="M79 31q5-11 16-6" stroke="#fffcc0" stroke-width="1.8" />
    <g v-for="flip in [1,-1]" :key="flip" :transform="'translate(90 0) scale(' + flip + ' 1)'">
      <!-- 鹿角从灯座起生，三支分叉套进镀金套环。 -->
      <path :fill="p.gold" d="M-7 128Q-43 126-58 96Q-80 80-79 50C-75 64-70 71-64 74Q-67 51-58 31
        Q-60 68-46 82Q-49 67-41 54Q-43 83-30 94Q-42 93-52 87Q-43 112-3 113Z" />
      <path fill="#8b4833" stroke="none" d="M-67 79Q-74 71-78 60Q-71 87-57 93L-51 99Q-41 118-13 123L-10 116
        Q-51 112-55 83L-37 91Q-58 81-62 52Q-62 77-57 82Z" />
      <path d="M-56 52Q-54 72-41 84M-74 67L-66 79M-52 98Q-41 113-20 116" stroke="#fff1a7" stroke-width="1.8" />
      <path :fill="p.crystal" d="M-58 54C-54 34-67 30-52 12Q-49 23-43 29Q-36 40-58 54Z" />
      <path d="M-58 55Q-47 40-52 19" stroke="#e9ffb6" stroke-width="1.6" />
      <path :fill="p.crystal" d="M-53 107C-57 97-64 94-82 98Q-73 116-53 107ZM-49 108Q-56 114-55 128Q-37 121-43 109Z" />
      <path d="M-48 107Q-59 108-73 101M-46 110L-52 122" stroke="#c5f684" stroke-width="1.3" />
      <path d="M-60 60L-55 58L-52 64L-61 67Z" :fill="p.brass" stroke-width="1.3" />
      <path :fill="p.gold" d="M-35 88L-29 59L-41 65L-18 41L0 41L0 60L-23 60Z" />
    </g>
    <path :fill="p.brass" d="M90 30L105 43L126 57L90 65L54 57L77 42Z" />
    <path :fill="p.gold" d="M90 29L103 46L90 57L77 46Z"/>
    <path d="M91 34L95 43L89 49L85 44Z" fill="#178676" stroke-width="1.4" />
    <path d="M64 55Q90 49 116 55L125 89L113 121L90 135L67 121L55 89Z" fill="#145550" stroke-width="3" />
    <path d="M65 58L90 55L115 58L120 90L110 119L90 129L70 119L60 90Z" :fill="p.heart" stroke="#7b622d" />
    <path fill="#17634f" fill-opacity=".55" stroke="none" d="M63 60L85 59L71 98L90 126L69 120L57 88ZM114 63L109 107L90 127L109 121L121 89Z" />
    <path d="M68 64L62 88L71 81L77 63ZM95 64L108 79L105 64Z" fill="#fffec4" opacity=".68" stroke="none" />
    <ellipse cx="90" cy="87" rx="51" ry="54" :fill="p.halo" stroke="none" />
    <path fill="#fffbd1" stroke="#bce465" d="M90 109Q68 101 80 82L82 88Q91 78 89 67Q103 79 100 96L106 87Q108 105 90 109Z" />
    <path fill="#ffc750" stroke="none" d="M90 104Q79 97 91 85Q88 93 96 94Q100 99 90 104Z" />
    <g v-for="side in [-1,1]" :key="side" :transform="'translate(90 0) scale(' + side + ' 1)'">
      <path d="M-30 56L-33 92L-44 70L-38 105L-18 121L-12 118L-25 94L-21 67L-1 55L-28 49Z" :fill="p.gold"/>
      <path d="M-34 95L-44 80L-36 104L-25 112M-23 67L-22 57L-9 56" stroke="#fff2a6" stroke-width="1.7" />
      <path d="M-29 110C-3 106-19 125 0 111L0 139L-27 128Q-46 122-48 115Z" :fill="p.crystal"/>
      <path d="M-40 117Q-22 117-16 128" stroke="#d7ef8a" />
    </g>
    <path d="M51 125L74 128L90 111L106 128L129 125L111 138L99 143L90 162L81 143L69 138Z" :fill="p.gold"/>
    <path d="M90 116L103 132L90 158L77 132Z" :fill="p.brass"/>
    <use :href="p.pearl" transform="translate(90 133) scale(1.27)" />
    <use :href="p.star" transform="translate(103 82) scale(.55)" stroke="none"/>
    <use :href="p.star" transform="translate(39 46) scale(.6)" stroke="none"/>
  </g>
</template>
