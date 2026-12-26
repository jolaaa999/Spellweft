<template>
  <div class="weaver-roster" :class="{ compact }" role="group" aria-label="选择出战织者"
       @keydown="focusChoice($event, '.roster-card', 'row')">
    <button
      v-for="hero in CHARACTERS" :key="hero.id" type="button" class="roster-card"
      :data-hero="hero.id" :aria-pressed="hero.id === profile.selectedCharacterId"
      :aria-label="hero.name + '，' + hero.role + '，等级 ' + level(hero.id)"
      :title="hero.name + ' · ' + hero.role + ' · ' + hero.tree.skills.E.name + ' / ' + hero.tree.skills.Q.name"
      :style="weaverTheme(hero)" @click="choose(hero.id)"
    >
      <WeaverCameo :character="hero" />
      <span class="weaver-name">{{ hero.name }}
        <span v-if="!compact" class="weaver-level">Lv.{{ level(hero.id) }}</span>
      </span>
      <span v-if="!compact" class="weaver-role"><HubIcon :name="weaverSigil(hero)" :size="13" />{{ hero.role }}</span>
      <span class="chosen" aria-hidden="true">
        <HubIcon v-if="hero.id === profile.selectedCharacterId" name="check" :size="14" />
      </span>
    </button>
  </div>
</template>

<script setup lang="ts">
import { CHARACTERS, type HubProfile } from "../../data/content";
import { selectCharacter } from "../../state/hubStore";
import { playHubSound } from "../../state/hubAudio";
import { focusChoice } from "../codex/choiceKeys";
import HubIcon from "../HubIcon.vue";
import WeaverCameo from "./WeaverCameo.vue";
import { weaverSigil, weaverTheme } from "./weaverTheme";

const props = defineProps<{ profile: HubProfile; compact?: boolean }>();
const level = (id: string) => props.profile.meta.characters[id]?.level ?? 1;
function choose(id: string): void {
  if (props.profile.selectedCharacterId === id) return;
  selectCharacter(id);
  playHubSound("click");
}
</script>

<style scoped>
.weaver-roster {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 0;
  border-block: 1px solid var(--line); background: linear-gradient(100deg, #102a34bf, #091e28b3);
}
.roster-card {
  position: relative;
  isolation: isolate;
  display: grid;
  grid-template-columns: auto 1fr auto;
  grid-template-rows: auto auto;
  align-items: center;
  column-gap: clamp(10px, 1.15vw, 20px);
  padding: 8px clamp(12px, 1.4vw, 24px);
  color: var(--text);
  background: transparent;
  border: none; border-bottom: 2px solid transparent;
  cursor: pointer;
  text-align: left;
  transition: border-color .2s ease, background-color .2s ease;
}
.roster-card::before {
  content: "";
  position: absolute;
  bottom: -1px;
  left: 8%; right: 8%;
  height: 2px;
  background: linear-gradient(90deg, transparent, var(--weaver), transparent);
  transform: scaleX(0);
  transition: transform .23s ease;
}
.cameo {
  grid-area: 1 / 1 / 3 / 2;
  width: clamp(42px, 5.9vh, 65px);
  transition: transform .23s ease;
}
.weaver-name { font: 600 clamp(15px, 1.28vw, 21px) var(--display); letter-spacing: .1em; }
.weaver-level { margin-left: .35em; color: var(--muted); font: 500 13px var(--serif); letter-spacing: .04em; }
.weaver-role { display: inline-flex; gap: 6px; align-items: center; color: var(--muted); font-size: 12px; }
.weaver-role svg { color: var(--weaver); }
.chosen {
  grid-area: 1 / 3 / 3 / 4;
  width: 21px; height: 21px;
  display: grid;
  place-items: center;
  border: 1px solid transparent;
  transform: rotate(45deg);
}
.chosen svg { transform: rotate(-45deg); }
.roster-card:hover { background-color: #dce8de0a; }
.roster-card:focus-visible { outline: 2px solid var(--weaver); outline-offset: -2px; }
.roster-card[aria-pressed="true"] {
  background: linear-gradient(90deg, color-mix(in srgb, var(--weaver) 20%, transparent), transparent);
  border-color: var(--weaver);
}
.roster-card[aria-pressed="true"] .weaver-name { color: var(--weaver); }
.roster-card[aria-pressed="true"] .chosen { color: #111229; background: var(--weaver); }
.roster-card[aria-pressed="true"] .cameo { box-shadow: 0 0 0 1px var(--weaver), 0 0 17px var(--weaver-glow); }
.roster-card:hover .cameo, .roster-card[aria-pressed="true"] .cameo { transform: scale(1.08); }
.roster-card[aria-pressed="true"]::before { transform: scaleX(1); }

.compact { gap: 5px; background: none; border: none; }
.compact .roster-card {
  background: linear-gradient(180deg, transparent, #0c132055);
  border: 0;
  grid-template-columns: minmax(0, 1fr);
  place-items: center;
  padding: 4px 2px 5px;
  gap: 6px;
}
.compact .roster-card:hover, .compact .roster-card[aria-pressed="true"] {
  background: radial-gradient(ellipse at bottom center, var(--weaver-shade), transparent 80%);
}
.compact .cameo { grid-area: auto; width: 32px; }
.compact .weaver-name { font-size: 12px; letter-spacing: .03em; }
.compact .chosen { display: none; }
@media (max-width: 740px) {
  .weaver-roster:not(.compact) .roster-card {
    grid-template-columns: 1fr;
    justify-items: center;
    padding: 7px 3px;
    gap: 5px;
  }
  .cameo { grid-area: auto; }
  .weaver-role { font-size: 11px; }
  .chosen, .weaver-level { display: none; }
}
@media (prefers-reduced-motion: reduce) {
  .roster-card, .roster-card::before, .cameo { transition: none; }
}
</style>
