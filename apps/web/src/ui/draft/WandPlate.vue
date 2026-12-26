<template>
  <g :data-wand="gift.motif">
    <defs>
      <!-- A shared brass grip, local crown at 0,0. Each head has a different silhouette. -->
      <g :id="prefix+'-grip'">
        <path d="M-15 0L-11 181L0 212L13 181L15 0Z" fill="#5c2733" stroke="#1b1020" stroke-width="5" />
        <path d="M-11 0L-8 172L-4 177L1 0Z" fill="#c0743e" />
        <path d="M-2 0L2 175L11 171L9 0Z" :fill="ink[0]" />
        <path v-for="i in 7" :key="i" :transform="'translate(0 '+(12+i*15)+')'"
              d="M-15 0L15 -10L15 -4L-15 7Z" :fill="paint('gold')" />
        <path d="M-24 -6L-17 14L-21 21L-17 28H17L21 21L17 14L24 -6Z" :fill="paint('gold')" stroke="#683327" stroke-width="3" />
        <path d="M-17 14H17M-16 25H16" stroke="#ffe4a6" stroke-width="2.4" />
      </g>
      <g :id="prefix+'-mirror'">
        <path d="M-86 0L-46 -17H46L86 0L47 19H-46Z" :fill="paint('gold')" :stroke="ink[0]" stroke-width="4" />
        <path d="M-65 0L-42 -11H42L65 0L42 10H-42Z" fill="#276da1" stroke="#feebbc" stroke-width="2.5" />
        <path d="M-57 1L-32 -10H-15L-38 9H-42ZM-25 9L-6 -10H21L-1 9ZM12 9L29 -10H39L25 9Z" fill="#abefff" />
        <path d="M-76 9Q-50 32 -10 26L0 38L10 26Q53 31 76 9L42 16L12 17L0 23L-12 17L-41 16Z" :fill="paint('gold')" />
        <path d="M0 18L10 27L0 37L-10 27Z" :fill="paint('gem')" stroke="#fbf1ce" stroke-width="2" />
      </g>
    </defs>

    <!-- Strike three rising wavefronts through a tuning fork. -->
    <g v-if="gift.motif === 'echo'" transform="rotate(-3 288 128)">
      <path d="M75 126L492 72L450 124L518 179Z" :fill="ink[2]" opacity=".45" />
      <g transform="translate(133 128) rotate(90)">
        <use :href="refOf('grip')" />
        <path d="M-42 -82L-42 -36Q-42 0 0 0T42 -36V-82"
              stroke="#3b182b" stroke-width="26" fill="none" />
        <path d="M-42 -82L-42 -36Q-42 0 0 0T42 -36V-82"
              :stroke="paint('gold')" stroke-width="19" fill="none" />
        <path d="M-40 -78V-33Q-38 -2 1 -2M44 -72V-27" fill="none" stroke="#ffe59d" stroke-width="3" />
        <g v-for="s in [-1, 1]" :key="s" :transform="'translate('+s*42+' -82)'">
          <path d="M-14 4L0 -17L14 4L9 13H-9Z" :fill="paint('gem')" stroke="#ffdc81" stroke-width="3" />
        </g>
        <path d="M-26 -48L0 -90L27 -48L0 -19Z" :fill="paint('gem')" stroke="#ffd772" stroke-width="3" />
        <path d="M0 -90L5 -53L-26 -48Z" fill="#fff3bb" />
      </g>
      <g fill="none" stroke="#ffd660">
        <path d="M197 126L445 127M214 96L442 85M224 165L442 180" stroke-width="2" opacity=".54" />
        <path d="M209 121L262 134L282 118L313 130L344 117L381 129" stroke-width="5" />
      </g>
      <g v-for="(matrix, i) in pulses" :key="matrix" :transform="matrix">
        <path d="M-22 -72Q54 0 -22 72" fill="none" stroke="#f79432" stroke-width="29" opacity=".28" />
        <path d="M-26 -80Q72 0 -26 80Q34 0 -26 -80Z" :fill="paint('gold')" stroke="#ffe7a8" stroke-width="3" />
        <path d="M-18 -71Q49 0 -18 71" fill="none" stroke="#fff9c4" stroke-width="5" />
        <use :href="refOf('glint')" :transform="'translate(12 '+(-21+i*13)+')'" />
      </g>
      <path d="M366 128L412 107L409 124L468 86L455 116L499 117L443 155L449 133L382 150L394 133Z"
            fill="#ffbc25" stroke="#fff2b7" stroke-width="3.6" />
      <path d="M396 134L463 98L447 125L489 121L444 140L451 129Z" fill="#fff9c2" />
      <path d="M420 141L411 173L459 160L485 182" stroke="#fff9c2" stroke-width="3" fill="none" />
    </g>

    <!-- A central prism sends one guided shot out from each wing. -->
    <g v-else-if="gift.motif === 'prism'" transform="translate(288 126)">
      <use :href="refOf('grip')" transform="translate(0 59)" />
      <g v-for="s in [-1, 1]" :key="s" :transform="'scale('+s+' 1)'">
        <path d="M18 38C70 34 78 -80 178 -68Q139 -44 139 -5L103 3L136 11Q119 35 93 42L109 50Q67 74 26 63Z"
              :fill="paint('enamel')" stroke="#612e53" stroke-width="7" />
        <path d="M18 38C70 34 78 -80 178 -68Q139 -44 139 -5L103 3L136 11Q119 35 93 42L109 50Q67 74 26 63Z"
              fill="none" :stroke="paint('gold')" stroke-width="6" />
        <path d="M33 46L108 -37L166 -64L83 18L125 -4L93 32L71 42L97 47L59 53Z" :fill="paint('gem')" />
        <path d="M67 14L161 -62L125 -18ZM76 33L109 9L128 11L91 27Z" :fill="ink[4]" opacity=".76" />
        <path d="M64 47Q151 2 176 -18Q226 -55 239 -12" fill="none" :stroke="ink[3]" stroke-width="9" opacity=".47" />
        <path d="M63 48Q162 47 181 0T232 -17M92 57Q199 33 201 -12" fill="none" :stroke="ink[4]" stroke-width="3.5" />
        <g transform="translate(187 -10)">
          <circle r="58" :fill="paint('light')" />
          <path d="M-22 25L-12 -13L23 -28L23 -2L2 22Z" :fill="paint('gem')" stroke="#fff8d7" stroke-width="3.6" />
          <path d="M-22 25L0 -3L23 -28L7 9Z" fill="#fff3dc" />
          <path d="M-10 46Q54 24 42 -26" fill="none" stroke="#ffc776" stroke-width="3.5" />
        </g>
      </g>
      <path d="M0 -85L78 38L0 75L-78 38Z" :fill="paint('gold')" stroke="#522138" stroke-width="5" />
      <path d="M0 -69L64 34L0 60L-64 34Z" :fill="paint('gem')" stroke="#fff2c6" stroke-width="3" />
      <path d="M0 -69L-64 34L-17 12Z" fill="#fce5ff" />
      <path d="M0 -69L-17 12L64 34Z" fill="#c470ff" />
      <path d="M-64 34L-17 12L0 60Z" fill="#5d2798" />
      <path d="M0 -69L33 23L64 34Z" fill="#ffcafa" />
      <path d="M-17 12L64 34L0 60Z" fill="#592778" />
      <path d="M-63 35L-17 12L63 34M0 -69L-17 12L0 60" fill="none" stroke="#fff5fa" stroke-width="2" />
      <use :href="refOf('glint')" transform="translate(-16 11) scale(1.24)" />
    </g>

    <!-- Two polished surfaces and the three consecutive segments of a ricochet. -->
    <g v-else-if="gift.motif === 'rebound'">
      <use :href="refOf('mirror')" transform="translate(244 68) scale(1 -1)" />
      <use :href="refOf('mirror')" transform="translate(359 184)" />
      <g transform="translate(102 162) rotate(58)">
        <use :href="refOf('grip')" transform="translate(0 46) scale(.85)" />
        <path d="M-56 9L-34 -44H34L56 9L19 45H-19Z" :fill="paint('gold')" :stroke="ink[0]" stroke-width="5" />
        <path d="M-42 8L-25 -32H25L42 8L13 34H-13Z" :fill="paint('enamel')" stroke="#fff2b6" stroke-width="3" />
        <path d="M-42 8L-25 -32H25L-12 4Z" fill="#b0f7ff" />
        <path d="M-30 15L11 -31H24L-18 26ZM-5 25L27 -17L31 -7L5 26Z" fill="#fff9dd" />
        <path d="M-58 16H58L43 27H-45Z" :fill="paint('gold')" stroke="#6a3924" stroke-width="2.3" />
      </g>
      <path d="M121 150L244 68L359 184L490 104" fill="none" :stroke="ink[2]" stroke-width="30" opacity=".42" />
      <path d="M121 150L244 68L359 184L490 104" fill="none" :stroke="ink[3]" stroke-width="13" />
      <path d="M121 150L244 68L359 184L490 104" fill="none" stroke="#fffce7" stroke-width="5.4" />
      <path d="M141 157L230 88M270 77L347 150M380 193L460 139M200 98L207 98L203 108M290 127L306 130L303 116"
            fill="none" :stroke="ink[3]" stroke-width="2.7" />
      <g v-for="f in ['translate(244 68)','translate(359 184)']" :key="f" :transform="f">
        <circle r="44" :fill="paint('light')" />
        <use :href="refOf('glint')" transform="scale(2.24 1.73)" />
      </g>
      <path d="M424 140L461 98L498 99L480 126Z" :fill="paint('gem')" stroke="#dcfbff" stroke-width="3" />
      <path d="M424 140L461 98L498 99L465 111Z" fill="#cbfaff" />
    </g>
  </g>
</template>

<script setup lang="ts">
import { computed } from "vue";
import { dyes, type Gift } from "./ink";

const props = defineProps<{ prefix: string; gift: Gift }>();
const ink = computed(() => dyes[props.gift.element]);
const refOf = (name: string) => "#" + props.prefix + "-" + name;
const paint = (name: string) => "url(" + refOf(name) + ")";
const pulses = ["translate(240 128) scale(.62)", "translate(296 128) scale(.81)", "translate(355 128)"];
</script>
