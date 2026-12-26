<script setup lang="ts">
import { computed } from "vue";
import { fillPercent } from "./hudGauge";
import HudMark from "./battleHud/HudMark.vue";

const props = defineProps<{
  value: number;
  max: number;
  art: "hp" | "mp" | "xp" | "timer";
  label?: string;
  valueText?: string;
}>();

const percent = computed(() => fillPercent(props.value, props.max));
</script>

<template>
  <div class="hud-bar-wrap" :class="['hud-bar--' + art, { critical: art === 'hp' && percent <= 25 }]">
    <span class="gem"><HudMark :icon="art" /></span>
    <div class="hud-bar" role="progressbar" :aria-label="label" :aria-valuetext="valueText"
         aria-valuemin="0" :aria-valuemax="Math.max(1, max)" :aria-valuenow="Math.min(max, Math.max(0, value))">
      <!-- 装饰和文字不占填充通道，零值时无残余亮条，极低生命时不抬高宽度。 -->
      <div class="hud-bar-rail">
        <span v-if="art==='hp' && percent>0" class="recent" :style="{width:percent+'%'}" aria-hidden="true"></span>
        <div class="hud-bar-fill" :style="{ width: percent + '%' }" />
      </div>
      <div class="hud-bar-meta">
        <span class="hud-bar-label">{{ label }}</span>
        <span class="hud-bar-value">{{ valueText }}</span>
      </div>
    </div>
  </div>
</template>

<style scoped>
.hud-bar-wrap {
  --metal: #f1d28e;
  --bar-cut: polygon(0 0, calc(100% - 9px) 0, 100% 50%, calc(100% - 9px) 100%, 0 100%);
  display: flex;
  align-items: center;
  font-size: var(--hud-small, 12px);
  color: #fff8e9;
  filter: drop-shadow(0 2px 2px #000b);
}
.hud-bar--hp { --dark: #ae2547; --light: #ff6f70; }
.hud-bar--mp { --dark: #135da5; --light: #38c3ea; width: 94%; }
.hud-bar--xp, .hud-bar--timer { --dark: #976124; --light: #ffc964; width: 87%; }
.gem {
  position: relative;
  z-index: 1;
  display: grid;
  place-items: center;
  flex: none;
  width: 2.35em;
  height: 2.35em;
  background: radial-gradient(circle, #123942 0 45%, #06161e 46% 56%, #d7b26d 57% 60%, #533f23 61% 64%, transparent 65%);
  color: var(--metal);
}
.gem::before,
.gem::after {
  content: "";
  position: absolute;
  width: 14%;
  height: 14%;
  top: 43%;
  left: 0;
  transform: rotate(45deg);
  background: #e8c47d;
}
.gem::after { left: auto; right: 0; }
.gem .rune { font-size: 1.41em; }
.hud-bar { position: relative; flex: 1; min-width: 0; margin-left: -.74em; }
.hud-bar::before,
.hud-bar-rail {
  position: absolute;
  inset: 0;
  clip-path: var(--bar-cut);
}
.hud-bar::before {
  content: "";
  background: linear-gradient(105deg, #ffe5a3, #937148 28%, #715539 76%, var(--metal));
}
.hud-bar-rail { inset: 1px 2px 1px 0; background: #07161de8; }
.recent{position:absolute;inset:0 auto 0 0;background:#ffcd81}
@media (prefers-reduced-motion:no-preference){.recent{transition:width .26s ease-out .11s}}
.hud-bar-fill {
  position:relative;
  height: 100%;
  background: linear-gradient(0deg, #0c172366, transparent 65%, #fff2b94d),
    linear-gradient(90deg, var(--dark), var(--light));
}
.hud-bar-meta {
  position: relative;
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 0 1.16em 0 1em;
  line-height: 1.72;
  font-weight: 600;
  text-shadow: 0 1px 3px #050e16, 0 0 2px #061322, 0 0 4px #091a21;
  font-variant-numeric: tabular-nums;
}
.hud-bar-value { letter-spacing: .025em; white-space: nowrap; }
.hud-bar-label { white-space: nowrap; }
@media (max-width: 980px), (max-height: 620px) {
  .hud-bar--xp { width: 94%; }
  .hud-bar-meta { padding-inline: .88em .93em; }
  .hud-bar-value { letter-spacing: 0; }
}
@media (max-width: 780px) {
  .hud-bar--xp .hud-bar-meta { font-size: 11px; }
}
.hud-bar--mp .hud-bar-meta { line-height: 1.6; }
.hud-bar--xp .hud-bar-meta { line-height: 1.5; }
.hud-bar--xp .gem .rune { font-size: 1.33em; }
.critical { --metal: #ff9584; }
.critical .hud-bar-value { color: #ffb1a1; }
@media (prefers-reduced-motion: no-preference) {
  .critical .gem { animation: danger-beat 1.5s ease-in-out infinite; }
  @keyframes danger-beat { 50% { filter: drop-shadow(0 0 6px #ed4b52); } }
}
</style>
