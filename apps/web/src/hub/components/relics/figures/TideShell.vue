<script setup lang="ts">
import type { Pigments } from "../pigments";
defineProps<{ p: Pigments }>();
</script>

<template>
  <g stroke="#211842" stroke-width="2.4">
    <path d="M24 123L9 93L23 98Q20 76 35 56L27 40L51 44L63 39L70 14L88 34L107 35L125 18L128 45L142 55L166 51L157 78L161 93Q143 126 100 138Z"
          :fill="p.brass" />
    <path d="M28 114Q9 82 46 49Q76 23 115 41C143 51 168 80 147 112L111 140L78 144L52 128Z" :fill="p.crystal"/>
    <!-- 沿收拢的螺旋排列弧肋与蓝紫色的釉壳。 -->
    <path d="M32 113Q16 77 53 50Q88 22 129 56C164 89 140 133 100 127Q67 121 75 91Q82 69 103 83Q119 93 103 104"
          fill="#5748ac" stroke="#151e4c" stroke-width="8"/>
    <path d="M32 113Q16 77 53 50Q88 22 129 56C164 89 140 133 100 127Q67 121 75 91Q82 69 103 83Q119 93 103 104"
          :stroke="p.gold" stroke-width="4.2"/>
    <path d="M62 44Q103 24 134 65Q117 54 110 80Q82 76 75 95Q73 77 87 70Q92 58 62 44Z"
          :fill="p.crystal" stroke="none" />
    <path d="M75 114Q58 68 47 64Q64 43 81 42Q63 71 83 76M86 41Q103 63 100 76M125 56Q108 60 109 81
      M140 78Q118 75 111 86M140 100Q129 87 112 91M121 123Q125 107 108 101M97 123Q111 119 106 104"
          stroke="#1e245b" stroke-width="3" />
    <path d="M51 56Q69 57 72 80M76 42Q72 56 78 68M94 43Q105 56 105 69M123 54Q111 56 108 70M136 71Q120 68 114 79"
          stroke="#cdbaf5" stroke-width="2.5" />
    <path d="M124 64Q114 73 112 82M137 84Q126 81 118 86M134 102Q126 93 115 96M117 121Q119 109 109 106"
          stroke="#9685f2" stroke-width="2.1"/>
    <path fill="#fff2dc" stroke="none" d="M37 65Q41 52 60 46Q56 52 50 55Q44 56 37 65ZM86 37Q114 38 123 48Q103 42 86 37Z" />
    <!-- 贝唇翻起，珠光从内侧沿弯曲轮廓反射。 -->
    <path d="M22 112Q44 65 78 70Q66 101 86 121Q126 156 161 106Q140 155 92 154L63 149L47 164L41 144L16 144Z"
          :fill="p.brass" />
    <path d="M23 124Q39 85 73 75Q61 98 80 121Q92 135 119 139L97 147L64 143L48 154L44 137L22 140Z" fill="#84eee7" stroke="#604258"/>
    <path d="M31 131C35 108 51 94 65 89Q61 120 90 137L57 133L48 143L47 130Z" :fill="p.steel" stroke="#476f86"/>
    <path d="M36 126Q40 112 54 105M77 135Q91 141 100 140M92 149Q120 150 138 136" stroke="#fff6c7" />
    <ellipse cx="61" cy="111" rx="33" ry="32" :fill="p.halo" stroke="none"/>
    <circle cx="59" cy="113" r="15" :fill="p.heart" stroke="#c4faff"/>
    <ellipse cx="54" cy="108" rx="6.2" ry="3.9" transform="rotate(-40 54 108)" fill="white" stroke="none"/>
    <circle cx="96" cy="98" r="29" :fill="p.halo" stroke="none"/>
    <path d="M91 76L100 89L116 92L104 103L104 118L91 111L79 118L80 102L68 92L83 89Z" :fill="p.gold" stroke="#624041" />
    <path d="M91 82L92 99L76 94L88 93ZM92 99L105 95L100 102L101 111Z" fill="#fff4aa" stroke="none"/>
    <use :href="p.pearl" transform="translate(92 99) scale(.82)"/>
    <path d="M41 141Q103 183 152 117" stroke="#eec26e" stroke-width="3.6" stroke-dasharray=".2 5" />
    <path d="M81 158L87 165L80 175L75 164Z" fill="#70e6da" stroke="#e9c380" stroke-width="1.6"/>
    <use :href="p.pearl" transform="translate(155 107)"/>
    <use :href="p.star" transform="translate(114 51) scale(.83)" stroke="none" />
    <use :href="p.star" transform="translate(47 106) scale(.73)" stroke="none" />
  </g>
</template>
