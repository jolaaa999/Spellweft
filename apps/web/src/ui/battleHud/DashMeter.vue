<script setup lang="ts">
import { computed } from "vue";
import { hud } from "../hud";

const colors = { fire:"#ffad63", ice:"#81e8ff", lightning:"#cdc2ff", poison:"#b8f876", arcane:"#f2afff" };
const signal = computed(()=>hud.dash?.ready && !hud.map.open && hud.phase==="playing" && !hud.entering
  ? hud.dash.signal : undefined);
const reply = computed(()=>!signal.value && !hud.map.open && hud.phase==="playing" && !hud.entering
  ? hud.dash?.reply : undefined);
const timing = computed(()=>signal.value==="side" ? (hud.dash?.axis ?? "横闪") : "离圈");
const label = computed(()=>{
  const ready=hud.dash?.ready ? "冲刺就绪" : "冲刺冷却 "+hud.dash?.wait+" 秒";
  if (reply.value) return ready+"，掠影反击 "+reply.value.count+" 枚";
  if (signal.value) return ready+"，"+(hud.dash?.axis ? hud.dash.axis+" 横移" : "离圈")+"并按 Shift";
  return ready;
});
</script>

<template>
  <div v-if="hud.dash" class="dash" :class="{charged:hud.dash.ready,rush:hud.dash.active,armed:signal,returned:reply}"
       :aria-label="label" role="img" :data-ready="hud.dash.ready" :data-evade="signal" :data-axis="hud.dash.axis"
       :data-riposte="reply?.count" :style="reply ? {'--echo':colors[reply.element]} : undefined">
    <svg viewBox="0 0 62 52" fill="none" aria-hidden="true" stroke-linejoin="round">
      <path class="back" d="M31 1 47 8 54 23 47 38 31 46 15 38 8 23 15 8Z"/>
      <circle cx="31" cy="23" r="19" stroke="#526261" stroke-width="1.25" />
      <circle cx="31" cy="23" r="19" stroke="currentColor" stroke-width="2" pathLength="100"
              transform="rotate(-90 31 23)" :stroke-dasharray="hud.dash.charge+' 100'" stroke-linecap="round"/>
      <path class="wings" d="M11 10 4 23l7 13M51 10l7 13-7 13M28 2l3 3 3-3" stroke="currentColor" stroke-width="1.5" />
      <g v-if="hud.dash.ready||hud.dash.active">
        <path d="m16 28 10-7-3-6 12 5-8 7zm8 4 14-10-5-9 14 7-9 9z" fill="currentColor"/>
        <path d="m19 21 4-2m-3 12 5-2m-6 5 3-1" stroke="#fcf3c8" stroke-linecap="round"/>
      </g>
      <text v-else x="31" y="28" fill="#fff3d1" font-size="14" font-weight="700" text-anchor="middle">{{ hud.dash.wait }}</text>
    </svg>
    <kbd v-if="!reply">Shift</kbd>
    <span v-if="signal" class="prompt">{{ timing }}</span>
    <span v-else-if="reply" :key="reply.tick" class="receipt">反击 <b>×{{ reply.count }}</b></span>
  </div>
</template>

<style scoped>
.dash {
  display:grid;position:relative;flex:none;justify-items:center;
  width:4.4em;color:#93b0b4;font-size:var(--hud-small);font-variant-numeric:tabular-nums;
}
svg{display:block;width:4.23em;filter:drop-shadow(0 .15em .25em #001a1d)}
.back{fill:#071f29;stroke:#c59962;stroke-width:1.2}
.wings{opacity:.42}
.charged{color:#8df4d3}
.charged .back{fill:#0e393b}
.rush{color:#ffdd99}
.armed{color:#ffe29a}
.armed .back{fill:#65331e;stroke:#ffdb85}
.armed .wings,.returned .wings{opacity:1}
.returned{color:var(--echo)}
kbd,.receipt,.prompt{
  display:block;width:max-content;white-space:nowrap;font:600 .89em/1.25 var(--sw-body);
  color:inherit;background:#0b2029;border:1px solid #967958;border-radius:4px;
  padding:.04em .36em;margin-top:-.34em;z-index:1;
}
.prompt{position:absolute;top:-.54em;background:#ffda8a;color:#361a0b;border-color:#ffe09a;letter-spacing:.12em}
.receipt{font-size:1em;background:#071923;color:#f6f3db;padding-inline:.35em;border-color:var(--echo)}
.receipt b{color:var(--echo)}
@media(prefers-reduced-motion:no-preference){
  .charged svg{animation:refill .3s ease-out}
  .rush svg{animation:push .16s ease-out}
  .receipt{animation:answer .24s cubic-bezier(.2,.8,.2,1)}
  .armed .wings{animation:call .35s ease-out;transform-origin:50% 44%}
  @keyframes refill{25%{transform:scale(1.09)}}
  @keyframes push{35%{transform:translateX(2px) scale(.86)}}
  @keyframes answer{from{transform:translateY(.26em) scale(.8);opacity:.45}}
  @keyframes call{from{transform:scaleX(1.24);opacity:.25}}
}
@media(max-width:750px),(max-height:520px){
 .dash{font-size:11px;width:4.28em}svg{width:3.54em}
 .prompt{top:-.4em}.receipt{font-size:.96em}
}
</style>
