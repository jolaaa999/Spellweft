<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import { eliteBiomes, eliteDefinition, eliteInfo } from "../../game/expedition/elites";
import { FORMS } from "../../game/expedition/wards/forms";
import { areas } from "../../game/expedition/layout";
import ElitePortrait from "../../game/expedition/elites/ElitePortrait.vue";
import type { TrialHunt } from "./trial";

const props=defineProps<{current?:TrialHunt}>();
const emit=defineEmits<{ cancel:[]; choose:[hunt:TrialHunt] }>();
const dialog=ref<HTMLDialogElement>();
const stage=ref<1|2|3>(props.current?.rank??1);
const rows=computed(()=>eliteBiomes.map(biome=>({
  biome, info: eliteInfo(biome), hp: eliteDefinition(biome, stage.value).maxHp, form: FORMS[biome],
})));
const labels=["初遇","追猎","决斗"];
onMounted(() => {
  dialog.value?.showModal();
  dialog.value?.querySelector<HTMLButtonElement>(".ranks [aria-pressed=true]")?.focus({ preventScroll: true });
});
onBeforeUnmount(()=>dialog.value?.close());
</script>

<template>
  <dialog class="hunts" ref="dialog" aria-labelledby="hunt-name" @cancel.prevent.stop="emit('cancel')">
    <div class="mast">
      <div><small>试法庭　/　单人对练</small><h2 id="hunt-name">选择狩猎精英</h2></div>
      <div class="ranks" role="group" aria-label="猎场强度">
        <button v-for="n in ([1,2,3] as const)" :key="n" type="button" :aria-pressed="stage === n"
                @click="stage = n">{{ n }} 阶 · {{ labels[n - 1] }}</button>
      </div>
      <button type="button" class="return" @click="emit('cancel')">返回 <kbd>Esc</kbd></button>
    </div>
    <div class="beasts">
      <button v-for="{biome,info,hp,form} in rows" :key="biome" type="button" :data-duel="biome"
              :aria-current="current?.biome === biome && current.rank === stage ? 'true' : undefined"
              :style="{ '--gem':info.color }" @click="emit('choose',{biome,rank:stage})">
        <span class="seal"><ElitePortrait :biome="biome" /></span>
        <span class="note">
          <small>{{ areas[biome] }}<em v-if="current?.biome === biome && current.rank === stage">当前对手</em></small>
          <strong>{{ info.name }}</strong><span class="measure">生命 {{ hp }}　·　{{ info.role }}</span>
          <span>{{ info.tip }}</span>
        </span>
        <span class="counter"><b>{{ form.name }}</b>{{ form.hint }}</span>
      </button>
    </div>
    <p>保留当前法杖和加持。半血后对手会换招。练习不消耗药剂，也不发放猎印或材料。</p>
  </dialog>
</template>

<style scoped>
.hunts {
  box-sizing: border-box;
  width: min(1140px,95vw);
  max-width: 95vw;
  max-height: 94dvh;
  margin: auto;
  padding: clamp(16px,2.2vw,32px);
  border: 1px solid #bd9b5a99;
  border-radius: 20px 5px;
  outline: 1px solid var(--sw-rule);
  outline-offset: -7px;
  background: radial-gradient(ellipse at 0 0,#214141,transparent 55%),
    linear-gradient(120deg,var(--sw-slate),var(--sw-ink) 65%,#102630);
  color: var(--sw-paper);
  box-shadow: 0 16px 64px #02060cb8;
  font: clamp(13px,1.03vw,16px)/1.5 var(--sw-body);
  font-variant-numeric: tabular-nums;
}
.hunts[open] { display: flex; flex-direction: column; }
.hunts::backdrop { background: #020812c9; backdrop-filter: blur(5px); }
.hunts button { font: inherit; color: inherit; cursor: pointer; }
.hunts button:focus-visible { outline: 2px solid var(--sw-jade); outline-offset: 2px; }
.mast, .ranks { display: flex; align-items: center; }
.mast {
  flex: none;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: .7em 1.5em;
  padding: 0 .38em 1em;
}
h2 { color: #ffebbc; font: 700 clamp(22px,2.15vw,32px)/1.25 var(--sw-display); letter-spacing: .075em; margin: .15em 0 0; }
small { display: block; color: var(--sw-jade); font-size: max(12px,.88em); letter-spacing: .1em; }
.hunts .return { border: 1px solid #b69a66a6; background: var(--sw-ink); color: var(--sw-paper); border-radius: 5px; padding: .55em .9em; }
.ranks { gap: .4em; }
.hunts .ranks button { background: transparent; border: none; border-bottom: 2px solid var(--sw-rule); color: #c0d6d4; padding: .52em 1.15em; border-radius: 5px 5px 0 0; }
.hunts .ranks button:hover { color: var(--sw-jade); border-color: currentColor; }
.hunts .ranks [aria-pressed=true] { color: var(--sw-gold); background: linear-gradient(transparent,#966c3559); border-color: var(--sw-gold); }
.hunts .return:hover { background: var(--sw-gold); color: var(--sw-ink); }
.beasts {
  display: grid;
  grid-template-columns: repeat(3,minmax(0,1fr));
  gap: clamp(8px,1vw,15px);
  padding: 4px;
  min-height: 0;
  overflow: auto;
  overscroll-behavior: contain;
  scroll-padding: 4px;
  scrollbar-width: thin;
  scrollbar-color: #bea46885 transparent;
}
.hunts .beasts button {
  position: relative;
  isolation: isolate;
  display: grid;
  grid-template-columns: 35% minmax(0,1fr);
  align-items: center;
  gap: .8em;
  padding: 1.14em .9em 1.14em .5em;
  text-align: left;
  background: linear-gradient(110deg,#18334095,#0819229c);
  border: 1px solid color-mix(in srgb,var(--gem) 26%,transparent);
  border-radius: 4px 18px;
}
.beasts button::before {
  content: "";
  position: absolute;
  inset: 0;
  opacity: .17;
  border-radius: inherit;
  background: radial-gradient(ellipse at 18% 48%,var(--gem),transparent 65%);
  z-index: -1;
}
.hunts .beasts button:is(:hover,:focus-visible) { border-color: var(--gem); }
.hunts .beasts button[aria-current] { border-color: var(--sw-gold); box-shadow: inset 3px 0 var(--sw-gold); }
.seal { display: grid; place-items: center; position: relative; }
.seal::before, .seal::after {
  content: "";
  position: absolute;
  width: 96%;
  aspect-ratio: 1;
  border: 1px solid var(--gem);
  opacity: .25;
  transform: rotate(45deg) scale(.73);
  border-radius: 12%;
  z-index: -1;
}
.seal::after { border-radius: 50%; transform: none; border-style: dashed; }
.seal svg { display: block; width: 100%; filter: drop-shadow(0 5px 5px #03091999); }
.beasts small { display: flex; flex-wrap: wrap; gap: .45em; align-items: center; color: var(--gem); }
.beasts em { color: #ffdc94; font-style: normal; }
.note { display: grid; gap: .35em; line-height: 1.5; text-wrap: pretty; }
strong { color: #fff3d7; font: 700 1.47em/1.35 var(--sw-display); letter-spacing: .045em; }
.measure { font-size: max(12px,.94em); color: #c2d7d7; }
.counter {
  grid-column: 1 / -1;
  align-self: end;
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: .1em .5em;
  border-top: 1px solid #c6ddcf2e;
  margin-left: .35em;
  padding-top: .5em;
  color: #c6ebe3;
  font-size: max(12px,.92em);
}
.counter b { color: var(--gem); }
p { flex: none; font-size: max(12px,.94em); color: var(--sw-muted); margin: 1em .38em 0; line-height: 1.5; }
@media (prefers-reduced-motion: no-preference) {
  .seal svg { transition: transform .2s var(--sw-ease); }
  .beasts button:is(:hover,:focus-visible) svg { transform: translateY(-3px) scale(1.06); }
  .hunts .beasts button:active { transform: scale(.985); }
}
@media (max-width: 980px) { .beasts { grid-template-columns: repeat(2,minmax(0,1fr)); } }
@media (max-height: 620px) {
  .hunts { padding: 15px; }
  .mast { padding-bottom: .5em; }
  .hunts .beasts button { padding-block: .55em; row-gap: .46em; }
  .note { gap: .22em; }
  p { margin-top: .54em; }
}
@media (max-width: 675px) {
  .ranks { order: 1; flex-basis: 100%; }
  .hunts .ranks button { flex: 1; padding: .4em .25em; }
  .beasts { grid-template-columns: 1fr; }
  .hunts .beasts button { grid-template-columns: min(27%,115px) 1fr; padding-block: .76em; }
}
</style>
