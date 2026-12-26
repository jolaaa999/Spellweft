<template>
  <div class="veil" role="status" aria-live="polite">
    <template v-if="transfer && !error">
      <div class="passage" :style="{'--glow':eliteInfo(transfer.area).color}">
        <div class="portal">
          <svg class="ring" viewBox="0 0 200 200" fill="none" aria-hidden="true">
            <circle cx="100" cy="100" r="87" stroke="currentColor" stroke-opacity=".6"/>
            <circle cx="100" cy="100" r="81" stroke="currentColor" stroke-width="5" stroke-dasharray="1 6.069"/>
            <path d="M100 1 110 17 100 28 90 17ZM100 199 110 183 100 172 90 183Z M1 100 17 90 28 100 17 110Z M199 100 183 90 172 100 183 110Z" stroke="currentColor" fill="#14242c"/>
            <path d="m100 8 5 8-5 5-5-5ZM100 192l5-8-5-5-5 5Z" fill="currentColor"/>
          </svg>
          <ElitePortrait :biome="transfer.area" class="beast"/>
        </div>
        <span>远征第{{ transfer.rank===2?'二':'三' }}站　·　猎印 {{ transfer.rank-1 }}/3</span>
        <strong>{{ areas[transfer.area] }}</strong>
        <b>追踪 {{ eliteName(transfer.area) }}</b>
        <p>{{ eliteTip(transfer.area) }}</p>
      </div>
    </template>
    <template v-else>
    <WorkshopArt item="astrolabe-large" />
    <span>S P E L L W E F T</span>
    <strong>{{ error ? "遗迹加载失败" : "正在展开遗迹" }}</strong>
    <p v-if="error">请检查网络或刷新页面重试。</p>
    <p v-else>调整法杖上的织式顺序，可以改变下一次施法。</p>
    </template>
  </div>
</template>

<script setup lang="ts">
import WorkshopArt from "./WorkshopArt.vue";
import ElitePortrait from "../../game/expedition/elites/ElitePortrait.vue";
import { eliteName, eliteTip, eliteInfo } from "../../game/expedition/elites";
import { areas } from "../../game/expedition/layout";
import type { ExpeditionBiome } from "../../game/expedition/types";
defineProps<{ error?: Error; transfer?: {area:ExpeditionBiome;rank:number} }>();
</script>

<style scoped>
.veil {
  position: absolute; inset: 0; z-index: 44; display: flex; flex-direction: column;
  justify-content: center; align-items: center; gap: 12px; text-align: center;
  color: #f7dfaa; background: radial-gradient(ellipse, #161328dd, #080919fa),
    url("/assets/art/library/backgrounds/astral-ruins-hall.png") center / cover;
}
.workshop-art { width: clamp(118px, 25vh, 230px); aspect-ratio: 1; object-fit: contain; animation: float 2.8s ease-in-out infinite; }
span { font: 13px Georgia,serif; letter-spacing: .28em; }
strong { font: 600 24px var(--serif); letter-spacing: .22em; }
p { color: #c7c2dc; font-size: 14px; }
@keyframes float { 50% { transform: translateY(-7px); filter: drop-shadow(0 0 17px #a18de78a); } }
@media (prefers-reduced-motion: reduce) { .workshop-art { animation: none; } }
.passage { display:grid; justify-items:center; gap:clamp(6px,1.35vh,14px); width:min(32em,90vw); }
.passage span { margin-top:.6em;letter-spacing:.18em;font:600 .82em var(--serif);color:#e1c082; }
.passage strong { font-size:clamp(28px,4.5vh,50px);letter-spacing:.16em; margin-left:.18em;color:#fff3d3; text-shadow:0 4px 12px #030c15 }
.passage b { color:var(--glow);font-size:1.2em }
.passage p { max-width:28em;line-height:1.6;color:#e1dfca;margin:0; }
.portal { width:clamp(125px,32vh,275px);aspect-ratio:1;position:relative;isolation:isolate;color:#e8c685 }
.portal::before { content:"";position:absolute;inset:5%;border-radius:50%;z-index:-1;opacity:.25;background:radial-gradient(circle,var(--glow),#24304066 60%,transparent 68%);box-shadow:0 0 80px var(--glow); }
.ring,.beast { position:absolute;inset:0;width:100% }.beast{inset:16%;width:68%;filter:drop-shadow(0 6px 7px #060f19)}
@media (prefers-reduced-motion:no-preference){
  .passage {animation:unveil .25s ease-out}
  .portal .ring {animation:rotation 28s linear infinite}
  @keyframes rotation{to{transform:rotate(360deg)}}
  @keyframes unveil{from{opacity:0;transform:scale(.965)}}
}
</style>
