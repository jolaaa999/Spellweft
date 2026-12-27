<script setup lang="ts">
import { computed } from "vue";
import { HZ, WINDUP } from "../../game/expedition/vigil/state";
import { VIGIL_BEATS, type VigilFrame } from "../../game/expedition/vigil/types";

const props = defineProps<{ frame: VigilFrame }>();
const danger = computed(() => props.frame.omens.length > 0);
const complete = computed(() => props.frame.beats === VIGIL_BEATS);
const label = computed(() => complete.value ? "守印完成" :
  danger.value ? props.frame.name : props.frame.inside ? "星冕守印" : "回到阵内");
const time = computed(() => Math.ceil(10 * (danger.value ?
  (1 - props.frame.warning) * WINDUP / HZ : props.frame.remaining)) / 10);
const hint = computed(() => danger.value ? props.frame.hint :
  complete.value ? "三拍齐鸣 · 封印已解" :
  !props.frame.inside ? props.frame.hint : props.frame.result ? props.frame.hint : "留阵蓄力 · 离阵保留进度");
const fill = (n: number) => n <= props.frame.beats ? 1 :
  n === props.frame.beats + 1 ? props.frame.progress : 0;
</script>

<template>
  <aside class="vigil-meter" :class="{ danger, complete, away: !frame.inside }"
         :data-defending="frame.biome" :data-beats="frame.beats" :data-inside="frame.inside" :data-omen="danger">
    <svg class="diadem" viewBox="0 0 60 60" aria-hidden="true" fill="none" stroke="currentColor">
      <circle cx="30" cy="30" r="26" stroke-dasharray="1 2.39" opacity=".66"/>
      <circle cx="30" cy="30" r="22" opacity=".26"/>
      <circle v-if="danger" cx="30" cy="30" r="22" transform="rotate(-90 30 30)" stroke-width="3"
              pathLength="1" stroke-dasharray="1" :stroke-dashoffset="frame.warning" />
      <path d="M13 21 24 30 30 14 36 30 47 21 41 38 Q30 42 19 38Z"
            fill="currentColor" fill-opacity=".16" stroke-linejoin="round" stroke-width="1.7"/>
      <path d="M18 41Q30 46 42 41M21 34Q30 37 39 34"/>
      <path d="M30 24 33 30 30 34 27 30Z" fill="currentColor" />
    </svg>
    <div class="reading">
      <div class="headline">
        <strong>{{ label }}</strong>
        <span>{{ frame.beats }} / {{ VIGIL_BEATS }}</span>
        <time v-if="!complete" :class="{ countdown: danger }">{{ time.toFixed(1) }}s</time>
      </div>
      <div class="filament" role="progressbar" aria-label="本站守印进度" aria-valuemin="0" aria-valuemax="100"
           :aria-valuenow="Math.floor(100 * (frame.beats + (complete ? 0 : frame.progress)) / VIGIL_BEATS)">
        <span v-for="n in VIGIL_BEATS" :key="n" :class="{ lit:n<=frame.beats }">
          <i :style="{ transform: 'scaleX('+fill(n)+')' }"></i>
        </span>
      </div>
      <div class="call" role="status" aria-atomic="true">{{ hint }}</div>
    </div>
  </aside>
</template>

<style scoped>
.vigil-meter {
  --shine:#ffdd8f; --spark:#a6fce9; --ground:#062d34f5; --face:#ffecc0;
  color:var(--face); background:linear-gradient(90deg,transparent,var(--ground) 12% 88%,transparent);
  display:flex; align-items:center; gap:.54em; padding:.38em 2.15em .44em 1.16em;
  font:600 clamp(12px,1.68vh,16px)/1.2 var(--sw-body); text-shadow:0 1px 3px #080b11;
  width:min(24em,100%); box-sizing:border-box; font-variant-numeric:tabular-nums;
}
.danger { --shine:#ffb187; --spark:#ff977f; --ground:#591831f7; --face:#fff3cc; }
.complete { --ground:#3f3418f7; --spark:#ffdc8c; }
.away:not(.danger) { --ground:#151939ed; --spark:#bacfee; }
.diadem { width:3.36em; color:var(--shine); flex:none;
  filter:drop-shadow(0 1px 2px #090b1ad1); }
.reading { flex:auto; min-width:0; }
.headline { display:flex; gap:.65em; align-items:baseline; }
strong { font:700 1.12em/1.25 var(--serif); letter-spacing:.07em; }
.headline span { color:var(--shine); }
time { margin-left:auto; }
.countdown { color:#ffded0; font-weight:800; }
.filament { display:flex; gap:6px; padding:.35em 2px .39em; }
.filament span { position:relative; flex:1; height:4px; background:#0008; }
.filament span::after {
  content:""; position:absolute; width:5px; height:5px; top:-1px; right:-3px;
  transform:rotate(45deg); border:1px solid var(--shine); background:#111c26;
}
.filament span.lit::after { background:var(--shine); box-shadow:0 0 6px var(--shine); }
i { display:block; transform-origin:left; width:100%; height:100%;
  background:linear-gradient(90deg,var(--spark),#fff6db); }
.call { font-size:.97em; color:var(--spark); line-height:1.25; }
.danger .call { color:#fff3df; }
@media(max-height:560px), (max-width:840px) {
  .vigil-meter { padding:.22em 1em; gap:.42em; }
  .diadem { width:2.25em; }
  .call { font-size:11px; }
  .filament { padding:.26em 0; }
  .headline { gap:.4em; }
  strong { font-size:1em; }
}
</style>
