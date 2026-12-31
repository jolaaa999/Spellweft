<template>
  <CrossingView v-if="transfer && !error" :trip="transfer" />
  <div v-else class="veil" role="status" aria-live="polite" :data-arrival="error ? 'failed' : stage">
    <div class="threshold">
      <svg class="compass" viewBox="0 0 100 100" fill="none" stroke="currentColor" aria-hidden="true">
        <circle cx="50" cy="50" r="38" stroke-width=".9" />
        <circle cx="50" cy="50" r="33.5" stroke-dasharray="1 3.39" />
        <g class="orbit">
          <ellipse cx="50" cy="50" rx="21" ry="43" transform="rotate(45 50 50)" />
          <ellipse cx="50" cy="50" rx="21" ry="43" transform="rotate(-45 50 50)" />
          <path d="M50 2 54 11 50 15 46 11ZM50 98 54 89 50 85 46 89ZM2 50 11 54 15 50 11 46ZM98 50 89 54 85 50 89 46Z" fill="currentColor" />
        </g>
        <path d="M50 21 55 45 80 50 55 55 50 80 45 55 20 50 45 45Z" fill="#102734" stroke-width="1.35"/>
        <path d="M50 28 50 50 46 46ZM72 50 50 50 54 46ZM50 72 50 50 54 54ZM28 50 50 50 46 54Z" fill="currentColor" stroke="none"/>
        <circle cx="50" cy="50" r="3.2" fill="#c3f6e9"/>
      </svg>
      <strong>{{ error ? "遗迹加载失败" : "遗迹之门" }}</strong>
      <p>{{ error ? "请检查网络或本地启动窗口，再刷新页面重试。" : "集齐三枚猎印，在终战祭坛唤醒遗迹守卫。" }}</p>
    </div>
    <ol v-if="!error" aria-label="进入遗迹">
      <li v-for="(label,i) in labels" :key="label" :aria-current="i===current ? 'step' : undefined"
          :class="{passed:i<current}">
        <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path d="M1 12 12 1 23 12 12 23Z" stroke="currentColor" stroke-width="1.5"/>
          <path v-if="i<=current" d="M5 12 10 10 12 5 14 10 19 12 14 14 12 19 10 14Z" fill="currentColor"/>
        </svg>
        {{ label }}
      </li>
    </ol>
  </div>
</template>

<script setup lang="ts">
import { computed } from "vue";
import type { Crossing } from "../../game/passage/route";
import CrossingView from "./passage/CrossingView.vue";

const props=withDefaults(defineProps<{
  error?: Error; transfer?: Crossing; stage?: "gate" | "terrain" | "spells"
}>(),{stage:"gate"});
const labels=["准备远征","铺设地貌","点亮法术"];
const current=computed(()=>props.stage==="spells" ? 2 : props.stage==="terrain" ? 1 : 0);
</script>

<style scoped>
.veil {
  position:absolute;inset:0;z-index:44;overflow:hidden;
  background:#0c2334 url("/assets/art/library/backgrounds/forest-threshold.webp") center 48% / cover no-repeat;
  color:#fff0c8;
  --left:max(7.8vw,calc(env(safe-area-inset-left,0px) + 20px));
}
.veil::before {
  content:"";position:absolute;inset:0;pointer-events:none;
  background:linear-gradient(90deg,#061627b8,#0a20364f 32%,transparent 64%),
    linear-gradient(0deg,#041524be,transparent 30%);
}
.threshold {position:absolute;left:var(--left);top:46%;transform:translateY(-50%);width:min(37vw,35em)}
.compass {display:block;width:clamp(50px,10vh,112px);margin:0 0 clamp(14px,3.2vh,38px);color:#f1c379}
strong {
  display:block;white-space:nowrap;letter-spacing:.09em;
  font:700 clamp(38px,5.4vw,86px)/1.25 var(--sw-display,serif);
  text-shadow:0 4px 16px #00111c80;
}
p {
  color:#e4eade;margin:1em 0 0;font:500 clamp(14px,1.27vw,20px)/1.7 var(--sw-body,sans-serif);
  text-wrap:balance;letter-spacing:.036em;
}
ol {
  position:absolute;left:var(--left);bottom:max(9vh,calc(env(safe-area-inset-bottom,0px) + 12px));
  list-style:none;margin:0;padding:0;display:flex;align-items:center;
  font:500 clamp(12px,1.12vw,18px)/1.3 var(--sw-body,sans-serif);
}
li {display:flex;align-items:center;gap:.55em;color:#b5c4ca;white-space:nowrap}
li svg {width:1.3em;flex:none}
li+li::before{content:"";width:clamp(16px,3vw,52px);height:1px;background:#76908f;margin:0 .5em 0 1.05em}
li.passed{color:#8be2c9}
li[aria-current]{color:#ffe3a5}
@media(max-aspect-ratio: 1/1){
 .veil{background-position:72% center}
 .veil::before{background:linear-gradient(0deg,#041625fa 4%,#061b2ced 21%,transparent 63%)}
 .threshold{top:auto;bottom:19%;transform:none;width:83vw}
 .compass{width:54px;margin-bottom:10px}
 strong{font-size:clamp(38px,9vw,64px)}
 p{max-width:24em}
 ol{font-size:clamp(11px,3.1vw,16px)}
 li{gap:.3em}
 li+li::before{width:4vw;margin:0 .45em}
}
@media(max-height:440px){
 .threshold{top:40%;width:50vw}.compass{width:42px;margin-bottom:6px}p{margin-top:.4em}
}
@media(prefers-reduced-motion:no-preference){
  .orbit{transform-origin:50px 50px;animation:swing 36s linear infinite}
  @keyframes swing { to { transform:rotate(360deg) } }
}
</style>
