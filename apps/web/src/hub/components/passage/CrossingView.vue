<script setup lang="ts">
import { computed } from "vue";
import { eliteInfo, eliteName, eliteTip } from "../../../game/expedition/elites";
import ElitePortrait from "../../../game/expedition/elites/ElitePortrait.vue";
import { areas } from "../../../game/expedition/layout";
import type { Crossing } from "../../../game/passage/route";
import { SKIES } from "../../../game/passage/skies";
import RealmSky from "./RealmSky.vue";

const props = defineProps<{ trip: Crossing }>();
const sky = computed(() => SKIES[props.trip.area]);
const target = computed(() => eliteInfo(props.trip.area));
const echo = computed(() => props.trip.dual && props.trip.from ? eliteName(props.trip.from) : null);
</script>

<template>
  <div class="passage" :class="{ unveiling: trip.unveiling }" :data-arrival="trip.area"
       role="status" aria-live="polite" :style="{ '--aura': target.color, '--ink': sky.ink, '--light': sky.horizon }">
    <RealmSky :area="trip.area" />
    <div class="rail" aria-hidden="true"></div>
    <div class="book">
      <div class="way">
        <span v-if="trip.from">{{ areas[trip.from] }}</span>
        <svg v-if="trip.from" viewBox="0 0 112 14" aria-hidden="true">
          <path d="M0 7H102M102 1 110 7 102 13 104 7Z" fill="currentColor" stroke="currentColor"/>
          <path class="spark" d="M0 7 7 3 14 7 7 11Z" fill="#fffbe6"/>
        </svg>
        <span>第{{ trip.rank === 2 ? "二" : "三" }}站</span>
      </div>
      <div class="portal">
        <div class="inner"></div>
        <svg class="compass" viewBox="0 0 200 200" fill="none" aria-hidden="true">
          <g stroke="currentColor">
            <circle cx="100" cy="100" r="89" stroke-opacity=".49"/>
            <circle cx="100" cy="100" r="86" stroke-width="3" stroke-dasharray=".85 4.779"/>
            <circle cx="100" cy="100" r="78" stroke-opacity=".81"/>
            <g v-for="i in 12" :key="i" :transform="'rotate('+i*30+' 100 100)'">
              <path d="M100 5L106 15 100 20 94 15Z" fill="var(--ink)"/>
              <path d="M100 9L102 14 100 17 98 14Z" :fill="i%3===0 ? 'var(--aura)' : 'currentColor'"/>
              <path d="M106 15Q118 17 126 27L137 23" stroke-opacity=".66"/>
            </g>
          </g>
        </svg>
        <ElitePortrait :biome="trip.area" class="portrait" />
      </div>
      <strong>{{ areas[trip.area] }}</strong>
      <div class="tally" :aria-label="'猎印 '+(trip.rank-1)+'/3'">
        <svg v-for="n in 3" :key="n" viewBox="0 0 22 24" aria-hidden="true" :class="{ earned:n<trip.rank }">
          <path d="M11 1 21 8V15L11 23 1 15V8Z" stroke="currentColor" :fill="n<trip.rank ? '#7c562e' : 'none'" />
          <path d="M11 4 17 9 11 20 5 9Z" :fill="n<trip.rank ? 'currentColor' : 'none'" stroke="currentColor"/>
        </svg>
      </div>
      <p class="quarry">
        {{ echo ? "双猎" : "追踪" }}　<b>{{ target.name }}</b>
        <span v-if="echo">　与　残影·{{ echo }}</span>
      </p>
      <p class="clue">{{ eliteTip(trip.area) }}</p>
    </div>
  </div>
</template>

<style scoped>
.passage {
  position:absolute; inset:0; z-index:44; isolation:isolate; overflow:hidden;
  display:grid; place-items:center; background:var(--ink); color:#ffeac5;
  text-align:center; font:500 clamp(14px,2.12vh,23px)/1.5 var(--sw-body);
}
.rail { position:absolute; inset:0; pointer-events:none;
  background:radial-gradient(ellipse at 50% 46%,transparent 18%,#090d1a24 46%,#040813b5 100%); }
.rail::before { content:""; position:absolute; inset:clamp(10px,3vmin,40px);
  border-block: 1px solid #f8d08c55; mask-image:linear-gradient(90deg,transparent,#000 28%,#000 72%,transparent); }
.book { position:relative; display:flex; flex-direction:column; align-items:center; width:min(100%,45em); gap:.5vh;
  text-shadow:0 2px 4px var(--ink),0 3px 19px var(--ink); }
.book::before { content:""; position:absolute; z-index:-1; inset:28% -8% -4%;
  background:radial-gradient(ellipse,var(--ink) 15%,transparent 70%); opacity:.68; }
.way { display:flex; align-items:center; justify-content:center; gap:.8em;
  letter-spacing:.12em; color:#ffe2a5; font-weight:600; padding-bottom:.18em; }
.way svg { width:5em; overflow:visible; }
.portal { width:min(38vh,43vw); aspect-ratio:1; position:relative; color:#ffe5a5; margin-top:.28em; }
.inner { position:absolute; inset:8.5%; border-radius:50%; border:1px solid #edc47f;
  background:radial-gradient(circle at 47% 60%,color-mix(in srgb,var(--aura) 33%,var(--ink)),var(--ink) 69%);
  box-shadow:0 0 32px color-mix(in srgb,var(--light) 58%,transparent), inset 0 0 20px #e9d49635; }
.compass,.portrait { position:absolute; width:100%; inset:0; }
.portrait { width:73%; inset:12.75% 13.5%; filter:drop-shadow(0 .4em .4em #050c1ca8); }
strong { font:600 clamp(32px,7vh,76px)/1.18 var(--sw-display);
  color:#fff1ca; letter-spacing:.22em; text-indent:.22em; margin-top:.08em; }
.tally { display:flex; align-items:center; gap:.48em; margin:.4em 0 .16em; color:#a59274; }
.tally::before,.tally::after { content:""; width:5.1em; height:1px; background:linear-gradient(90deg,transparent,#ffe9b3); }
.tally::after { transform:rotate(180deg); }
.tally svg { width:.97em; }
.tally .earned { color:#ffe498; filter:drop-shadow(0 0 .28em #ffae5591); }
.quarry,.clue { margin:0; line-height:1.55; text-wrap:balance; }
.quarry { font-size:1.18em; }
.quarry b { color:var(--aura); font-family:var(--sw-display); letter-spacing:.09em; }
.quarry span { color:#9ceddf; }
.clue { max-width:34em; color:#f1e8d6; }
@media (max-height:440px) { .portal { width:min(32vh,32vw); } .tally { margin-block:.18em; } }
@media (prefers-reduced-motion:no-preference) {
  .passage { animation: arrive .205s cubic-bezier(.29,0,.38,1) both; }
  .passage.unveiling { animation: reveal .26s ease-in-out both; }
  .book { animation: step .49s cubic-bezier(.18,.87,.32,1) both; }
  .compass { animation: arc 2.75s cubic-bezier(.17,.73,.23,1) both; }
  .spark { animation: sweep 1.23s cubic-bezier(.27,.85,.42,1) both; }
  @keyframes arrive { from { opacity:0; clip-path:ellipse(12% 15% at 50% 51%); } to { opacity:1; clip-path:ellipse(87% 98% at 50% 51%); } }
  @keyframes reveal { from { opacity:1; transform:scale(1); } to { opacity:0; transform:scale(1.066); } }
  @keyframes step { from { opacity:0; transform:translateY(1.2em) scale(.96); } }
  @keyframes arc { from { transform:rotate(-32deg); } to { transform:rotate(14deg); } }
  @keyframes sweep { to { transform:translateX(93px); } }
}
</style>
