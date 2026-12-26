<template>
  <div v-if="hud.phase === 'playing' && !hud.map.open && !hud.entering && !hud.wandOffer"
       class="rhythm">
    <div v-if="resonance?.tier" class="resonance" :data-tier="resonance.tier"
         :data-trigger="pulse?.id" :style="{ '--bloom': pulse ? dyes[pulse.element][3] : undefined,
           '--flash': pulse ? Math.max(0, .4 - pulse.age) : 0 }">
      <BloomSeal :tier="resonance.tier" />
      <strong>{{ resonanceNames[resonance.tier] }}</strong>
      <span v-if="pulse" class="trigger" :aria-label="'触发 ' + pulse.name">{{ pulse.name }}</span>
      <span v-else class="links">基础共鸣 {{ resonance.basic }}</span>
      <template v-if="resonance.goal > 0">
        <span class="meter">{{ resonance.beat }}/{{ resonance.goal }}</span>
        <div role="progressbar" class="charge" aria-label="盛放进度" aria-valuemin="0"
             :aria-valuemax="resonance.goal" :aria-valuenow="resonance.beat"
             :aria-valuetext="'法杖出手 ' + resonance.beat + ' / ' + resonance.goal + ' 次'">
          <i :style="{ width: fillPercent(resonance.beat, resonance.goal) + '%' }"></i>
        </div>
      </template>
    </div>
    <div v-if="tonics.length" class="tonics">
      <span v-for="gift in tonics" :key="gift.id" class="tonic" :aria-label="gift.name + gift.status">
        <GiftSeal :gift="gift.trait"/><small v-if="tonics.length === 1">{{ gift.name }}</small>
        {{ gift.status.replace("剩余 ", "") }}
      </span>
    </div>
    <div v-if="hud.streak >= 3" :class="['chain', { hot: hud.streak >= 8 }]"
         :style="{opacity: Math.min(1,hud.streakLife*5)}" :aria-label="'连续击败 ' + hud.streak + ' 名敌人'">
      <svg viewBox="0 0 36 36" fill="none" aria-hidden="true">
        <path fill="currentColor" d="M3 16Q15 16 19 0Q18 14 34 14Q22 17 17 34Q18 20 3 16Z"/>
        <path fill="#4a253e" d="M13 16L19 9L22 15L17 23Z"/>
        <path stroke="currentColor" stroke-width="1.3" d="M3 10L14 9M24 7L31 3M5 24L12 20M23 23L30 26"/>
      </svg>
      <b :key="hud.kills">{{ hud.streak }}</b>
      <span>连斩</span>
      <div class="wick"><i :style="{transform:'scaleX(' + hud.streakLife + ')'}"></i></div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from "vue";
import { hud } from "../hud";
import { fillPercent } from "../hudGauge";
import BloomSeal from "../draft/BloomSeal.vue";
import GiftSeal from "../draft/GiftSeal.vue";
import { dyes, resonanceNames } from "../draft/ink";

const resonance = computed(() => hud.resonance);
// Use the simulation clock. Opening the map or pausing never restarts a flash.
const pulse = computed(() => {
  const last = resonance.value?.last;
  return last && last.age <= 2 ? last : undefined;
});
const tonics = computed(() => hud.traits.filter(t => t.active && t.trait.family === "potion"));
</script>

<style scoped>
.rhythm { margin: .45em 0 0 .2em; font-variant-numeric: tabular-nums; }
.resonance {
  --bloom: #93e8ce;
  position: relative;
  isolation: isolate;
  display: grid;
  grid-template-columns: 2.12em auto minmax(0, 1fr) auto;
  align-items: center;
  gap: 0 .5em;
  width: min(100%, 19em);
  padding-right: .9em;
  font-size: max(11px, 1em);
  text-shadow: 0 1px 3px #040817, 0 0 6px #020918;
  color: var(--bloom);
  background: linear-gradient(95deg, transparent, #091927dc 12% 72%, #0b172bb8 91%, transparent);
}
.resonance[data-tier="2"] { --bloom: #e0c4ff; }
.resonance[data-tier="3"] { --bloom: #ffdc88; }
.resonance .bloom-seal { width: 100%; height: auto; }
.resonance strong { font: 700 1.16em/1.4 var(--serif); letter-spacing: .07em; color: #ffe5a9; }
.links, .trigger { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.links { color: #d0dfdf; }
.trigger { font-weight: 700; font-size: 1.08em; }
.meter { color: #fff2cd; }
.charge {
  grid-column: 2 / -1;
  margin: -.12em 0 .19em;
  height: 3px;
  background: #637283ab;
  transform: skewX(-30deg);
}
.charge i {
  display: block;
  height: 100%;
  background: linear-gradient(90deg, #b682e6, var(--bloom) 84%, #fff8cc);
}
.tonics { display: flex; flex-wrap: wrap; gap: .1em .65em; margin: .45em 0 .26em; align-items: center; }
.tonic { display: inline-flex; align-items: center; gap: .3em; color: #fff7d7;
  font-weight: 700; padding-right: .7em; background: linear-gradient(90deg,transparent,#0d1b26de 20% 82%,transparent); }
.tonic small { font-size: .97em; color: #ecd1ff; }
.tonic svg { width: 2.2em; height: 2.25em; }
.chain { --gold:#ffe690; display: flex; position: relative; align-items: center; width: fit-content;
  color: var(--gold); text-shadow: 0 2px 2px #351933, 0 0 10px #341517; gap: .41em;
  padding: .3em 2.9em .5em 0; transform: rotate(-3deg); transform-origin: left;
  background: linear-gradient(95deg, transparent, #0e1925cf 19%, #101c2bb0 59%, transparent 99%); }
.chain.hot { --gold:#ffc343; }
.chain svg { width: 2.32em; height: 2.32em; filter: drop-shadow(0 1px 3px #331617); }
.chain b { color: #fff4d5; font: 900 italic 2.15em/1 var(--serif); }
.chain span { font-family: var(--display); font-size: 1.36em; letter-spacing: .1em; }
.wick { position: absolute; bottom: .22em; left: 2em; right: 2.1em; height: 2px;
  background: #28182780; transform: skewX(-30deg); }
.wick i { display: block; height: 100%; transform-origin: left;
  background: linear-gradient(90deg, #ff943b,var(--gold) 88%,#fff); box-shadow: 0 0 5px #ffab48ad; }
@media (prefers-reduced-motion: no-preference) {
  .resonance[data-trigger]::before {
    content: "";
    position: absolute;
    inset: -.3em 0;
    z-index: -1;
    background: radial-gradient(ellipse at 24% 50%, currentColor, transparent 70%);
    opacity: var(--flash);
  }
  .chain b { animation: beat .19s ease-out; }
  @keyframes beat { from { transform: scale(1.27); color: #fff; } }
}
@media (max-height: 570px), (max-width: 800px) {
  .rhythm { font-size: .92em; }
  .resonance { gap: 0 .35em; padding-right: .6em; }
  .tonic small { display: none; }
  .tonics { gap: 1px; }
  .tonic { padding-right: .36em; }
}
@media (max-width: 560px), (max-height: 478px) {
  .rhythm { display: none; }
}
</style>
