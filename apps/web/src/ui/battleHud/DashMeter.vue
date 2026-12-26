<template>
  <div v-if="hud.dash" class="dash" :class="{charged:hud.dash.ready, rush:hud.dash.active}"
       :aria-label="hud.dash.ready?'冲刺就绪':'冲刺冷却 '+hud.dash.wait+' 秒'" :data-ready="hud.dash.ready">
    <svg viewBox="0 0 46 43" fill="none" aria-hidden="true">
      <circle cx="23" cy="20" r="17" fill="#041e25" stroke="#786948" stroke-width="2"/>
      <circle cx="23" cy="20" r="17" stroke="currentColor" stroke-width="2" pathLength="100"
              transform="rotate(-90 23 20)" :stroke-dasharray="hud.dash.charge+' 100'" stroke-linecap="round"/>
      <g v-if="hud.dash.ready||hud.dash.active">
        <path d="m8 25 10-7-3-6 12 5-8 7zm8 4 14-10-5-9 14 7-9 9z" fill="currentColor"/>
        <path d="m11 18 4-2m-3 12 5-2m-6 5 3-1" stroke="#fcf3c8" stroke-linecap="round"/>
      </g>
      <text v-else x="23" y="24" fill="#efe5c3" font-size="13" font-weight="700" text-anchor="middle">{{ hud.dash.wait }}</text>
    </svg>
    <kbd>Shift</kbd>
  </div>
</template>
<script setup lang="ts">
import { hud } from "../hud";
</script>
<style scoped>
.dash{display:grid;justify-items:center;min-width:3.25em;color:#94bcb7;font-size:var(--hud-small);font-variant-numeric:tabular-nums}
svg{display:block;width:3.38em;filter:drop-shadow(0 1px 3px #001a1d)}
kbd{font:600 .89em/1.16 Georgia,serif;color:currentColor;background:#102328;border:1px solid #978667;border-radius:4px;padding:.05em .24em;margin-top:-.3em;z-index:1}
.charged{color:#8df4d3}.rush{color:#ffdd99}
@media(prefers-reduced-motion:no-preference){
  .charged svg{animation:refill .32s ease-out}
  .rush svg{animation:push .16s ease-out}
  @keyframes refill{25%{filter:drop-shadow(0 0 5px #57ffe0);transform:scale(1.09)}}
  @keyframes push{35%{transform:translateX(2px) scale(.86)}}
}
@media(max-width:750px),(max-height:520px){.dash{font-size:10px;min-width:2.84em}svg{width:2.8em}}
</style>
