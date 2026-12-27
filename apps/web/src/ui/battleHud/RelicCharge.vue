<script setup lang="ts">
import { computed } from "vue";
import { relicById } from "../../game/relics/catalog";
import type { RelicStatus } from "../../game/relics";
import RelicIcon from "../../hub/components/relics/RelicIcon.vue";

const props = defineProps<{ item: RelicStatus; expanded?: boolean }>();
const entry = computed(() => relicById(props.item.id));
const label = computed(() => props.item.readyIn > 0
  ? (Math.ceil(props.item.readyIn * 10) / 10).toFixed(1) + "s"
  : props.item.goal ? props.item.pips + "/" + props.item.goal : "就绪");
</script>

<template>
  <section :class="['relic-badge', { expanded, primed: item.charge >= 1 }]"
           :style="{ '--tint': entry.color }" :aria-label="entry.name + ' · ' + item.hint"
           :data-relic-live="item.id" :data-triggers="item.count">
    <div class="jewel">
      <RelicIcon :id="item.id" :rank="item.rank" />
      <span v-if="item.count && !expanded" :key="item.count" class="pulse" aria-hidden="true"></span>
    </div>
    <div class="caption">
      <div><b>{{ entry.name }}</b><span v-if="expanded">{{ item.rank }} 阶</span><em>{{ label }}</em></div>
      <progress :value="item.charge" max="1" :aria-label="entry.name + '蓄能'" />
    </div>
    <div v-if="expanded" class="detail">
      <p>{{ entry.trigger }}　·　已触发 {{ item.count }} 次</p>
      <span v-for="step in entry.steps.slice(0,item.rank)" :key="step">{{ step }}</span>
    </div>
  </section>
</template>

<style scoped>
.relic-badge {
  position: relative; display: grid; align-items: center; grid-template-columns: 2.35em 1fr;
  width: min(13.2em,100%); padding: .15em .78em .21em .04em; gap: .28em .5em;
  font: 500 max(12px,.94em)/1.25 var(--sw-body); color: #e2eee4; text-shadow: 0 1px 3px #092025;
  background: linear-gradient(96deg,#071821e6,#0c2534bc 74%,transparent);
  border-radius: 2em .3em .3em 2em; font-variant-numeric: tabular-nums;
}
.jewel { position: relative; display: grid; place-items: center; width: 100%; aspect-ratio:1; }
.jewel :deep(.relic-icon) { width: 100%; }
.caption { min-width: 0; }
.caption div { display: flex; align-items: center; gap: .55em; white-space: nowrap; }
.caption b { font: 600 1.08em/1.35 var(--display, var(--sw-display)); color: #ffe3a6; }
.caption em { font-style: normal; font-weight: 600; color: var(--tint); margin-left: auto; }
progress { appearance: none; display: block; border: 0; margin-top: .15em; height: 3px; width: 100%; background:#97bea638; }
progress::-webkit-progress-bar { background: transparent; }
progress::-webkit-progress-value { background: var(--tint); }
progress::-moz-progress-bar { background: var(--tint); }
.primed progress { box-shadow: 0 0 .6em color-mix(in srgb,var(--tint) 62%,transparent); }
.expanded {
  width: auto; margin-block: .35em .85em; grid-template-columns: 3.3em 1fr; padding: .7em .8em;
  background: linear-gradient(95deg,color-mix(in srgb, var(--tint) 12%, transparent), transparent);
  border: 1px solid var(--line); border-radius: 1em .2em;
}
.detail { grid-column: 1/-1; line-height: 1.55; color: #cadbdc; }
.detail p { margin: 0 0 .24em; color: var(--tint); font-weight: 600; }
.detail span { display: block; }
@media (prefers-reduced-motion:no-preference) {
  .pulse { position: absolute; inset: .15em; border-radius: 50%; border: 1px solid var(--tint);
    animation: wake .55s ease-out both; }
  @keyframes wake { from { transform: scale(.6); opacity: 1; } to { transform: scale(1.85); opacity: 0; } }
}
@media (max-height:560px), (max-width:950px) {
  .relic-badge:not(.expanded) { width: min(11em,100%); grid-template-columns: 1.85em 1fr; gap: .36em; }
}
</style>
