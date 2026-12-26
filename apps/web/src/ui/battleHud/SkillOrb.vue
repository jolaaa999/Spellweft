<script setup lang="ts">
import type { SkillHudState } from "../hud";
import { cooldownSweepBackground, coolingText, fillPercent } from "../hudGauge";
import HudMark from "./HudMark.vue";
import { skillIconStyle } from "../../game/skillArt";

defineProps<{ skill: SkillHudState }>();
</script>

<template>
  <div
    class="skill"
    :class="{ ready: skill.unlocked && skill.ready, cooling: !skill.ready && skill.unlocked, locked: !skill.unlocked }"
    :data-slot="skill.slot" :data-ability="skill.id"
    :title="skill.name + ' · ' + skill.slot + ' · 冷却 ' + Number(skill.cooldown.toFixed(1)) + ' 秒'"
  >
    <div class="skill-orb">
      <span v-if="skill.unlocked && skill.id" class="skill-glyph" aria-hidden="true" :style="skillIconStyle(skill.id)" />
      <img v-else-if="skill.unlocked" class="skill-glyph" alt=""
           :src="skill.slot === 'E' ? '/assets/art/library/icons/fire.png' : '/assets/art/library/icons/explosion.png'" />
      <HudMark v-else icon="lock" />
      <span v-if="skill.unlocked && !skill.ready" class="skill-sweep"
            :style="{ background: cooldownSweepBackground(skill.readyIn, skill.cooldown) }" aria-hidden="true" />
      <svg class="skill-rim" viewBox="0 0 60 60" aria-hidden="true" fill="none" stroke="currentColor">
        <circle cx="30" cy="30" r="23" stroke-width="1.6" />
        <path d="M8 44a26 26 0 0 1 13-38m18 0a26 26 0 0 1 13 38M11 42 1 30l4-7m44 19 10-12-4-7"/>
        <path fill="currentColor" d="m30 0 4 5-4 5-4-5Zm-3 4 3 3 3-3h-6ZM6 27l2 3-2 3-2-3ZM54 27l2 3-2 3-2-3Z"/>
        <path d="m16 15 7-4-5-1m26 5-7-4 5-1M9 42q7 13 19 12m23-12Q44 55 32 54" opacity=".7" />
      </svg>
      <kbd class="skill-key">{{ skill.slot }}</kbd>
    </div>
    <div class="skill-meta">
      <span class="skill-name">{{ skill.name }}</span>
      <span class="skill-state">
        <template v-if="!skill.unlocked">未解锁</template>
        <template v-else-if="skill.ready">就绪</template>
        <template v-else>{{ coolingText(skill.readyIn) }}</template>
      </span>
      <span v-if="skill.unlocked && !skill.ready" class="skill-bar" aria-hidden="true">
        <span class="skill-bar-fill" :style="{ width: (100 - fillPercent(skill.readyIn, skill.cooldown)) + '%' }" />
      </span>
    </div>
  </div>
</template>

<style scoped>
.skill {
  display: flex;
  gap: .28em;
  align-items: center;
  font-size: var(--hud-small);
  text-align: center;
  width: 10.05em;
  color: var(--brass);
  text-shadow: 0 1px 3px #000;
}
.skill[data-slot="E"] { flex-direction: row-reverse; }
.skill-orb {
  position: relative;
  width: 5.1em;
  height: 5.1em;
  flex: none;
  display: grid;
  place-items: center;
  background: radial-gradient(circle, #60442c 0%, #241d2a 53%, #07151c 54% 61%, transparent 62%);
  filter: drop-shadow(0 2px 3px #020805af);
}
.skill-orb .rune { font-size: 2em; }
.skill-glyph { width: 68%; height: 65%; margin-top: -.32em; object-fit: contain; }
.skill-rim { position: absolute; inset: 0; width: 100%; height: 100%; }
.skill-sweep { position: absolute; inset: 12%; border-radius: 50%; }
.skill .skill-key {
  position: absolute;
  bottom: -2%;
  left: 50%;
  transform: translateX(-50%);
  display: grid;
  place-items: center;
  width: 1.8em;
  height: 1.45em;
  padding: 0;
  border: 1px solid var(--brass);
  border-radius: 3px;
  font: 700 1em/1 var(--serif, serif);
  color: var(--ivory);
  background: linear-gradient(#1e3938, #08161a);
}
.skill-meta { position: relative; flex: 1; min-width: 0; }
.skill-name, .skill-state { display: block; }
.skill-name { color: var(--ivory); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.skill-state { margin-top: .17em; font-weight: 700; font-variant-numeric: tabular-nums; color: var(--mint); }
.skill-bar { position: absolute; left: 4%; right: 4%; bottom: -.36em; height: 2px; background: #16333a; }
.skill-bar-fill { display: block; height: 100%; background: #ffd588; }
.skill.cooling { color: #967c5f; }
.skill.cooling .skill-state { color: #ffdd9e; }
.skill.cooling .skill-glyph { opacity: .7; }
.skill.locked, .skill.locked .skill-state { color: #a5b8b6; }
.skill.locked .skill-orb { filter: grayscale(1); }
@media (prefers-reduced-motion: no-preference) {
  .skill.ready .skill-rim { animation: recharge .65s ease-out; }
  @keyframes recharge {
    from { color: #fff; filter: drop-shadow(0 0 5px #ffcc69); transform: scale(1.09); }
  }
}
@media (max-width: 1080px), (max-height: 620px) {
  .skill, .skill[data-slot="E"] { flex-direction: column; width: 5.6em; gap: .35em; }
  .skill-orb { width: 4em; height: 4em; }
  .skill-meta { max-width: 100%; line-height: 1.14; }
}
</style>
