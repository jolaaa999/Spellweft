<template>
  <div v-if="hud.phase === 'playing' && hud.menu === 'none' && !hud.map.open && !hud.entering && hud.critical?.labels.length"
       class="critical-hud" :class="{ dense: hud.critical.labels.length >= 3 }" aria-hidden="true">
    <span v-for="hit in hud.critical.labels" :key="hit.key" class="critical-label"
          :class="hit.incoming ? 'incoming' : 'outgoing'" :data-damage="hit.damage" :data-count="hit.count"
          :style="hitStyle(hit)">
      <span class="ribbon">
        <CriticalMark :incoming="hit.incoming" />
        <span v-if="hit.incoming" class="tag">敌方暴击
          <small v-if="hit.count > 1">{{ hit.count }} 击合计</small>
        </span>
        <small v-else-if="hit.count > 1" class="multiple">×{{ hit.count }}</small>
        <b>{{ hit.incoming ? "−" : "" }}{{ criticalDamage(hit.damage) }}</b>
      </span>
    </span>
  </div>
</template>

<script setup lang="ts">
import { hud, type HudCriticalLabel } from "../hud";
import CriticalMark from "./CriticalMark.vue";
import { criticalDamage } from "./criticalDamage";

// All animation is driven by the same elapsed seconds as the world. A map,
// pause or hidden tab cannot restart an independent CSS animation.
function hitStyle(hit: HudCriticalLabel) {
  return {
    transform: `translate3d(${hit.x}px,${hit.y}px,0) translate(-50%,-50%)`,
    opacity: Math.min(1, Math.max(0, (hit.lifetime - hit.age) / .19)),
    "--impact": 1 + .16 * Math.max(0, 1 - hit.age / .16) ** 2,
  };
}
</script>

<style scoped>
.critical-hud {
  position: absolute;
  inset: 0;
  overflow: hidden;
  pointer-events: none;
  user-select: none;
}
.critical-label {
  position: absolute;
  inset: 0 auto auto 0;
  width: max-content;
  font-size: clamp(12px, 1.03vw, 14px);
  line-height: 1;
  white-space: nowrap;
  color: #ffdf78;
  --shadow: #331127;
}
.ribbon {
  position: relative;
  isolation: isolate;
  display: flex;
  align-items: center;
  gap: .28em;
  padding: .16em .77em .24em .15em;
  text-shadow: 0 1px 1px var(--shadow), 0 0 3px var(--shadow);
}
.ribbon::before, .ribbon::after {
  content: "";
  position: absolute;
  z-index: -1;
  inset: 0;
  background: linear-gradient(100deg, #40212bc2, #461b20f2 38%, #592315e3 77%, #cb6a19a8);
  clip-path: polygon(2% 31%, 32% 13%, 98% 3%, 90% 28%, 100% 32%, 91% 79%, 65% 92%, 8% 96%, 13% 68%, 0 71%);
}
.ribbon::after {
  background: #ffc353;
  clip-path: polygon(13% 96%, 89% 79%, 96% 61%, 92% 86%, 50% 98%);
}
.ribbon svg { width: 2.12em; height: 2.12em; }
.tag { display: grid; gap: 1px; text-align: center; font-weight: 800; }
.tag small { font-size: 10px; color: #ffefcb; }
b {
  color: #fff6bc;
  font: italic 800 1.89em/1 var(--serif);
  font-variant-numeric: tabular-nums;
  text-shadow: 0 2px #a95010, 0 0 4px #30151a;
}
.incoming { color: #ffddca; --shadow: #3a0618; }
.incoming .ribbon::before {
  background: linear-gradient(90deg, #73132bdb, #8e0d28fa 49%, #c8223bee 88%, #ff7270);
  clip-path: polygon(0 0, 18% 12%, 94% 3%, 100% 42%, 95% 42%, 98% 86%, 25% 87%, 15% 100%, 4% 83%);
}
.incoming .ribbon::after {
  background: #ff8878;
  clip-path: polygon(0 0, 18% 12%, 94% 3%, 94% 9%, 18% 17%, 3% 7%, 5% 72%);
}
.incoming b { font-style: normal; color: #fff3e5; text-shadow: 0 2px #6f0824, 0 0 3px #52061e; }
/* 我方短促金色伤害值，敌方保留方向明确的红底警示。 */
.outgoing .ribbon { gap:.13em; padding:.06em .17em; }
.outgoing .ribbon::after,.outgoing .ribbon::before { content:none; }
.outgoing .ribbon svg { width:1.06em; height:1.06em; }
.outgoing b { font-size:1.33em; color:#ffe396;
  text-shadow:-1px -1px 1px #251516,1px 1px 1px #180c0b,0 2px 4px #32140e; }
.outgoing .multiple { color:#fff2c4; font-size:.8em; order:2; text-shadow:0 1px 2px #120d11; }
.dense .outgoing { font-size: 12px; }
@media (max-width: 720px), (max-height: 490px) {
  .critical-label { font-size: 12px; }
  .ribbon { gap: .2em; }
  .ribbon svg { width: 1.7em; height: 1.7em; }
  b { font-size: 1.65em; }
}
@media (prefers-reduced-motion: no-preference) {
  .critical-hud:not(.dense) .ribbon { transform: scale(var(--impact)); }
}
</style>
