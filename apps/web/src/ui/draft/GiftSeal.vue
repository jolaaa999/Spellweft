<template>
  <svg class="gift-seal" viewBox="-34 -34 68 70" aria-hidden="true" focusable="false">
    <defs>
      <linearGradient :id="id + '-rim'" x1="17%" y1="0%" x2="80%" y2="100%">
        <stop stop-color="#fff4bf" /><stop offset=".26" stop-color="#e8ab53" />
        <stop offset=".54" stop-color="#996333" /><stop offset=".78" stop-color="#f7cd79" />
        <stop offset="1" stop-color="#f9e6a2" />
      </linearGradient>
      <radialGradient :id="id + '-gem'" cx=".32" cy=".22" r=".78">
        <stop :stop-color="colors[2]" /><stop offset=".53" :stop-color="colors[1]" />
        <stop offset=".91" :stop-color="colors[0]" /><stop offset="1" :stop-color="colors[1]" />
      </radialGradient>
    </defs>
    <g stroke-linejoin="round">
      <path :d="frame" :fill="paint('rim')" stroke="#261512" stroke-width="1.5" />
      <path :d="frame" transform="scale(.87)" :fill="paint('gem')" stroke="#402323" stroke-width="1.4" />
      <path :d="frame" transform="scale(.81)" fill="none" :stroke="colors[3]" stroke-width="1" opacity=".6" />
      <g transform="scale(.86)" fill="none" stroke-linecap="round">
        <path :d="stamp" stroke="#170d22" stroke-width="5.6" />
        <path :d="stamp" :stroke="colors[4]" stroke-width="3.2" />
      </g>
      <path d="M-21 -19L-19 -16L-12 -15L-19 -14L-21 -10L-22 -14L-28 -15L-22 -16Z" fill="#fffddc" />
    </g>
  </svg>
</template>

<script setup lang="ts">
import { computed, useId } from "vue";
import { dyes, effectStamp, type Gift } from "./ink";

const props = defineProps<{ gift: Gift }>();
const id = "seal-frame-" + useId();
const paint = (suffix: string) => "url(#" + id + "-" + suffix + ")";
const colors = computed(() => dyes[props.gift.element]);
const stamp = computed(() => effectStamp(props.gift));
const frames = {
  hero: "M0 -32Q10 -25 29 -23C30 8 22 22 0 34C-22 22 -30 8 -29 -23Q-10 -25 0 -32Z",
  wand: "M0 -33L14 -26L27 -24L29 -10V12L25 24L12 26L0 34L-12 26L-25 24L-29 12V-10L-27 -24L-14 -26Z",
  potion: "M0 -31A31 31 0 1 0 .01 -31Z",
  talent: "M0 -32Q11 -24 23 -25Q24 -14 32 0Q24 14 23 25Q11 24 0 32Q-11 24 -23 25Q-24 14 -32 0Q-24 -14 -23 -25Q-11 -24 0 -32Z",
  skill: "M0 -33L9 -27L23 -26L27 -11L33 0L27 11L23 26L9 27L0 33L-9 27L-23 26L-27 11L-33 0L-27 -11L-23 -26L-9 -27Z",
  evolution: "M0 -33L28 -17L29 16L0 34L-29 16L-28 -17Z",
};
const frame = computed(() => frames[props.gift.family]);
</script>
