<template>
  <section class="critical-summary" :class="{ detailed: rates }" aria-label="本局暴击">
    <template v-if="rates">
      <div class="odds">
        <span><CriticalMark />我方暴击率 <b>{{ percent(stats.chance) }}%</b> 伤害 ×{{ factor(stats.multiplier) }}</span>
        <span><CriticalMark incoming />敌方暴击率 <b>{{ percent(stats.enemyChance) }}%</b> 伤害 ×{{ factor(stats.enemyMultiplier) }}</span>
      </div>
      <p>敌方蓄力时就会判定暴击。看到猩红双牙圈就出圈，看到双箭就侧移。</p>
    </template>
    <div class="record">
      <span><CriticalMark v-if="!rates" />造成暴击 <b>{{ stats.outgoing }}</b> 次</span>
      <span>单次最高 <b>{{ criticalDamage(stats.peak) }}</b></span>
      <span><CriticalMark v-if="!rates" incoming />受到暴击 <b>{{ stats.incoming }}</b> 次</span>
    </div>
  </section>
</template>

<script setup lang="ts">
import type { HudCritical } from "../hud";
import CriticalMark from "./CriticalMark.vue";
import { criticalDamage } from "./criticalDamage";

defineProps<{ stats: HudCritical; rates?: boolean }>();
const percent = (chance: number) => Math.round(chance * 1000) / 10;
const factor = (multiplier: number) => Math.round(multiplier * 100) / 100;
</script>

<style scoped>
.critical-summary {
  margin: 0 0 .75em;
  padding: 6px 4px;
  font-size: max(12px,.92em);
  line-height: 1.5;
  font-variant-numeric: tabular-nums;
  color: #e7dcc9;
  background: linear-gradient(95deg, #e09d3920, #cd965510 52%, #e4315b1e);
  border-block: 1px solid #d0ad7047;
}
.detailed {
  padding: .62em .45em;
  text-align: left;
  background: linear-gradient(95deg, #9767331a, #b5565312);
}
.odds, .record { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 12px; }
.record { justify-content: space-evenly; }
.detailed .record, .odds { justify-content: space-between; }
span { display: inline-flex; gap: .33em; align-items: center; white-space: nowrap; }
svg { width: 1.55em; height: 1.55em; }
b { color: #ffda83; font: 700 1.18em/1.2 var(--serif); }
span:last-child b { color: #ff9c98; }
.odds span { color: #ffebc4; white-space: normal; flex-wrap: wrap; }
.odds span:last-child { color: #ffd3c7; }
p { margin: .5em 0 .6em; color: #c2d1d3; text-wrap: pretty; }
@media (max-width: 480px) {
  .record, .odds { justify-content: flex-start; gap: 4px 12px; }
}
</style>
