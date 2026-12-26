<script setup lang="ts">
import { computed } from "vue";
import type { GuardReadout } from "../../game/expedition/wards/types";
import { coolingText, fillPercent } from "../hudGauge";
import { criticalDamage } from "./criticalDamage";

const props = defineProps<{ guard: GuardReadout }>();
const pending = computed(() => props.guard.phase === "windup");
const shielding = computed(() => props.guard.phase === "active" && props.guard.maxShield > 0);
const timed = computed(() => pending.value || props.guard.phase === "active" || props.guard.phase === "broken");
const status = computed(() => {
  switch (props.guard.phase) {
    case "windup": return "蓄势";
    case "active": return shielding.value ? "护盾" : "防御中";
    case "broken": return "破防";
    case "healed": return "恢复 +" + criticalDamage(props.guard.healed);
    case "faded": return props.guard.hint || "护盾消散";
  }
});
</script>

<template>
  <section class="enemy-guard" :data-guard="guard.kind" :data-guard-phase="guard.phase"
           :data-shield="guard.shield" :data-max-shield="guard.maxShield"
           :data-healed="guard.healed" :data-boosted="guard.boosted" :aria-label="guard.name + ' · ' + status">
    <div class="guard-line">
      <span class="guard-name">
        <svg viewBox="0 0 22 24" fill="none" stroke="currentColor" stroke-width="1.7"
             stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path v-if="guard.phase === 'broken'" d="M10 2 2 5v6q1 6 7 10l1-7-4-2 4-4Zm5 1-2 5 4 4-4 3-1 7q8-5 8-11V5Z" />
          <g v-else>
            <path d="M11 1Q7 4 2 5v6q1 7 9 12 8-5 9-12V5q-5-1-9-4Z" fill="currentColor" fill-opacity=".14"/>
            <path v-if="guard.phase === 'healed'" d="M11 7v9M6.5 11.5h9" stroke-width="3" />
            <path v-else-if="pending" d="M11 6v7m0 3v.1" stroke-width="2.5" />
            <path v-else d="m11 6 4 5-4 6-4-6Z" fill="currentColor"/>
          </g>
        </svg>
        {{ guard.name }}
        <span v-if="guard.boosted && (pending || shielding)" class="guard-boost" aria-label="环境强化">强化</span>
      </span>
      <span role="status" class="guard-event">{{ status }}</span>
      <span v-if="shielding" class="guard-shield">{{ Math.ceil(guard.shield) }}<span> / {{ Math.ceil(guard.maxShield) }}</span></span>
      <span v-if="timed && guard.remaining > 0" class="guard-clock">{{ coolingText(guard.remaining) }}</span>
      <span v-if="guard.phase !== 'faded' && guard.hint" class="guard-hint">{{ guard.hint }}</span>
    </div>
    <div v-if="shielding" class="guard-meter" role="progressbar" :aria-label="guard.name + '护盾'"
         aria-valuemin="0" :aria-valuenow="guard.shield" :aria-valuemax="guard.maxShield">
      <span :style="{ transform: 'scaleX(' + fillPercent(guard.shield, guard.maxShield) / 100 + ')' }" />
    </div>
  </section>
</template>

<style scoped>
.enemy-guard {
  --seal: #91e4f4;
  width: 100%;
  min-width: 0;
  box-sizing: border-box;
  margin-top: .24em;
  padding-block: .18em;
  color: var(--seal);
  text-shadow: 0 1px 3px #02101a;
  background: linear-gradient(90deg,transparent,#081b27e8 9% 91%,transparent);
  font: 600 clamp(12px, .95em, 14px)/1.38 var(--sw-body);
  font-variant-numeric: tabular-nums;
  pointer-events: none;
  container: ward / inline-size;
}
[data-guard-phase="windup"] { --seal: #ffce84; }
[data-guard-phase="broken"] { --seal: var(--sw-jade); }
[data-guard-phase="healed"] { --seal: #ffaf94; }
[data-guard-phase="faded"] { --seal: #b4c6ca; }
.guard-line {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: .1em .45em;
}
.guard-name, .guard-clock, .guard-event, .guard-shield { white-space: nowrap; }
.guard-name { display: inline-flex; align-items: center; gap: .24em; }
.guard-name svg { width: 1.2em; height: 1.35em; }
.guard-boost { color: #ffd18b; font-weight: 700; }
.guard-shield { color: #e0f9ff; margin-left: -.22em; }
.guard-shield span { color: #bfd3da; font-weight: 500; }
.guard-clock { min-width: 2.35em; color: var(--sw-paper); text-align: center; }
.guard-hint { color: #fff0cb; text-align: center; text-wrap: balance; }
.guard-meter { height: 3px; margin: .2em .28em 0; background: #142e3e; }
.guard-meter > span {
  display: block;
  width: 100%;
  height: 100%;
  background: linear-gradient(90deg,#4299bc,var(--seal));
  transform-origin: left;
}
@container ward (max-width: 375px) {
  .guard-line { gap: .08em .36em; font-size: 12px; }
  .guard-shield span { display: none; }
}
@container ward (max-width: 245px) {
  .guard-hint { flex-basis: 100%; }
}
@media (prefers-reduced-motion: no-preference) {
  [data-guard-phase="broken"] .guard-event,
  [data-guard-phase="healed"] .guard-event { animation: seal-fall .26s ease-out; }
  @keyframes seal-fall { from { color: #fff9e6; text-shadow: 0 0 6px currentColor; } }
}
</style>
