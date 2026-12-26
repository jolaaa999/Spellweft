<template>
  <HubShell>
    <template #backdrop><PageBackdrop /></template>

    <div v-if="profile" class="page roster-page" :style="weaverTheme(character)">
      <header class="page-head">
        <div class="page-head-main">
          <button type="button" class="back-btn" title="返回大厅" aria-label="返回大厅" @click="goBack()"><HubIcon name="back" :size="18" /></button>
          <div class="page-titles"><h1>角色与技能</h1></div>
          <span class="roster-note">{{ rosterHint }}</span>
        </div>
        <GameButton label="全局天赋" icon="talents" compact @click="navigateTo('/talents')" />
      </header>

      <div class="page-body">
        <WeaverRoster :profile="profile" />
        <div class="character-hero">
          <aside class="character-portrait" :class="{ 'has-model': inspect }">
            <svg class="portrait-astrolabe" viewBox="0 0 300 420" fill="none" stroke="currentColor" aria-hidden="true">
              <circle cx="150" cy="177" r="137" stroke-dasharray="1 8" stroke-width="4" />
              <circle cx="150" cy="177" r="128" />
              <circle cx="150" cy="177" r="98" stroke-width=".8" stroke-dasharray="2 4 29 6" />
              <path d="M150 10L286 177L150 369L14 177ZM150 36L275 246H25ZM150 320L25 104H275Z" opacity=".7" />
              <path d="M150 16L157 40L150 63L143 40Z" fill="currentColor" />
            </svg>
            <FigureShelf v-model="inspect" :actor-id="character.id" :label="character.name" hero>
              <img :key="character.id" :src="character.portrait" :alt="character.name" draggable="false" />
            </FigureShelf>
            <div class="portrait-name" aria-live="polite">
              <h2>{{ character.name }}</h2>
              <p>{{ character.title }}</p>
            </div>
            <div class="portrait-level"><HubIcon name="check" :size="14" />已选出战</div>
          </aside>

          <section class="character-info">
            <div class="record">
              <h2><HubIcon :name="weaverSigil(character)" :size="20" />{{ element.name }}系 · {{ character.role }}</h2>
              <p class="character-quote">{{ character.description }}</p>
              <dl class="values">
                <div><dt>出发生命</dt><dd>{{ character.base.health + Math.max(0, Math.floor(bonuses.maxHealth)) }}</dd></div>
                <div><dt>法杖法力</dt><dd>{{ wand.manaMax + Math.max(0, Math.floor(bonuses.maxMana)) }}</dd></div>
                <div><dt>可用技能点</dt><dd>{{ availablePoints }}</dd></div>
              </dl>
            </div>
            <div class="arts">
              <div v-for="skill in skills" :key="skill.skillId" class="art-row">
                <span class="art-icon" :style="skillIconStyle(skill.skillId)">
                  <kbd>{{ skill.slot }}</kbd>
                </span>
                <div>
                  <h3>{{ skill.name }} <small>冷却 {{ seconds(skill.cooldown) }}</small></h3>
                  <p>{{ skill.description }}</p>
                </div>
              </div>
            </div>
            <div class="progression">
              <div class="route">
                <b>Lv.{{ level }}</b>
                <span class="level-track" :class="{ half: runs % 2 }"><i></i><i></i></span>
                <span>再完成 {{ 2 - runs % 2 }} 次冒险升级</span>
              </div>
              <GameButton label="打开技能树" icon="skills" variant="gold" compact @click="openTree" />
            </div>
          </section>
          <FamiliarCollection :profile="profile" />
        </div>
      </div>
    </div>
  </HubShell>
</template>

<script setup lang="ts">
import { computed, ref } from "vue";
import { skillIconStyle } from "../../game/skillArt";
import GameButton from "../components/GameButton.vue";
import FamiliarCollection from "../components/familiars/FamiliarCollection.vue";
import FigureShelf from "../components/figures/FigureShelf.vue";
import WeaverRoster from "../components/characters/WeaverRoster.vue";
import { activeArts, seconds, weaverSigil, weaverTheme } from "../components/characters/weaverTheme";
import HubIcon from "../components/HubIcon.vue";
import HubShell from "../components/HubShell.vue";
import PageBackdrop from "../components/PageBackdrop.vue";
import { characterById, completedCharacterRuns, elementOf, wandById } from "../data/content";
import { characterAvailablePoints, permanentBonuses } from "../adapters/progressionAdapter";
import { characterSkillsPath, goBack, navigateTo } from "../state/navigation";
import { hub } from "../state/hubStore";

const inspect = ref(false);
const profile = computed(() => hub.profile!);
const character = computed(() => characterById(profile.value.selectedCharacterId));
const element = computed(() => elementOf(character.value.element));
const wand = computed(() => wandById(profile.value.selectedWandId, profile.value));
const level = computed(() => profile.value.meta.characters[character.value.id]?.level ?? 1);
const runs = computed(() => completedCharacterRuns(profile.value, character.value.id));
const availablePoints = computed(() => characterAvailablePoints(profile.value));
const bonuses = computed(() => permanentBonuses(profile.value));
const skills = computed(() => activeArts(profile.value, character.value));
const rosterHint = computed(() => hub.session?.active && !hub.session.finalized
  ? "切换只影响新冒险，继续时仍由" + characterById(hub.session.characterId).name + "出战"
  : "各自积累技能点，共享天赋和法杖");

function openTree(): void {
  navigateTo(characterSkillsPath(character.value.id));
}
</script>

<style scoped>
.roster-page {
  --space: clamp(12px, 1.25vw, 20px);
  font-size: calc(clamp(13px, 1vw, 16px) * var(--ui-scale, 1));
}
.roster-page .page-body { display: flex; flex-direction: column; padding-bottom: 0; }
.roster-page .weaver-roster { flex: none; }
.roster-page .page-head { align-items: center; }
.roster-note { color: var(--muted); font-size: .94em; }
.character-hero {
  display: grid; flex: 1 0 auto;
  grid-template-columns: minmax(0, 25fr) minmax(0, 34fr) minmax(377px, 41fr);
  gap: 0; margin-top: var(--space);
  border-block: 1px solid var(--line-gold);
  background: linear-gradient(122deg, #102c37ed, #081924e8 46%, #15303bcc);
  align-items: stretch;
}
.character-portrait {
  isolation: isolate; overflow: hidden; position: relative; min-height: clamp(345px, 42vh, 455px);
  min-width: 0; display: grid; place-items: center;
  background:
    radial-gradient(ellipse at 50% 37%, var(--weaver-glow), transparent 67%),
    repeating-linear-gradient(135deg, #f9e9b808 0 1px, transparent 1px 14px),
    linear-gradient(168deg, color-mix(in srgb, var(--weaver-shade) 60%, #163744), #0d2031 73%, #08131c);
}
.character-portrait img {
  position: absolute; pointer-events: none; filter: drop-shadow(0 12px 12px #08101a70);
  width: 114%; height: 92%; object-fit: contain; object-position: center 48%; left: -7%; bottom: 7%;
  animation: arrive .35s ease-out;
}
.character-portrait::after {
  content: ""; position: absolute; inset: 0; pointer-events: none;
  background: linear-gradient(transparent 62%, #071825a6 81%, #071821f7 98%);
}
.portrait-name {
  position: absolute; z-index: 2; inset: auto 0 1em; text-align: center; pointer-events: none;
}
.portrait-name h2 {
  color: var(--gold-bright); font: 600 2em/1.25 var(--display); letter-spacing: .16em;
  margin: 0; text-shadow: 0 3px 9px #071522;
}
.portrait-name p { margin: .18em 0 0; color: var(--weaver); font-size: 1em; letter-spacing: .15em; }
.character-portrait.has-model .figure-shelf { z-index: 1; }
.character-portrait.has-model .portrait-astrolabe { opacity: .32; }
.character-portrait.has-model { min-height: max(401px, calc(420px * var(--ui-scale))); }
.portrait-astrolabe { position: absolute; width: 114%; top: 0; height: 100%; color: #edcf90; opacity: .52; }
.portrait-level {
  position: absolute; left: 6px; top: 6px; z-index: 2;
  display: inline-flex; align-items: center; gap: 5px; padding: 6px 12px;
  background: linear-gradient(90deg, #0b0c19e6, #0b0c19ba 82%, transparent);
  color: var(--gold-bright); font-size: 12px;
}
.character-info {
  display: flex; flex-direction: column; min-width: 0;
  padding: clamp(15px, 1.9vw, 32px);
  gap: clamp(14px, 2vh, 27px);
  justify-content: space-between;
  background: radial-gradient(ellipse at 15% 5%, color-mix(in srgb, var(--weaver) 10%, transparent), transparent 55%);
}
.record h2, .art-row h3, .route, .level-track { display: flex; align-items: center; margin: 0; gap: 9px; }
.record h2 { color: var(--weaver); font: 600 1.43em var(--display); letter-spacing: .09em; }
.character-quote { color: var(--muted); margin: 9px 0 12px; font-size: max(12px, .96em); line-height: 1.8; }
.values {
  display: grid; grid-template-columns: 1fr 1fr 1.2fr; margin: 0;
  padding: .9em 0; border-block: 1px solid var(--line-soft);
}
.values div { display: grid; gap: 3px; justify-items: center; }
.values div + div { border-left: 1px solid var(--line); }
.values dt, .route { color: var(--muted); font-size: max(12px, .91em); }
.values dd { margin: 0; font: 600 1.65em var(--serif); font-variant-numeric: tabular-nums; }
.values div:last-child dd { color: var(--gold-bright); }
.art-row {
  display: grid; grid-template-columns: clamp(48px, 4vw, 68px) 1fr;
  align-items: center; gap: 14px;
}
.art-row + .art-row { margin-top: 18px; }
.art-icon { position: relative; display: block; width: 100%; aspect-ratio: 1; filter: drop-shadow(0 4px 7px var(--weaver-glow)); }
.art-icon kbd { position: absolute; bottom: -4px; right: -3px; font: 600 14px var(--serif);
  border: 1px solid var(--line-gold); background: #171527; color: var(--gold-bright);
  width: 22px; height: 22px; display: grid; place-items: center; border-radius: 4px;
}
.art-row h3 { flex-wrap: wrap; gap: 5px; justify-content: space-between; color: var(--gold-bright); font: 600 1.25em var(--display); }
.art-row small { font: 400 12px var(--sans); color: var(--muted); }
.art-row p { margin: 5px 0 0; color: var(--muted); font-size: max(12px,.94em); line-height: 1.65; }
.route b { font: 600 1.34em var(--serif); color: var(--weaver); }
.level-track { flex: 1; gap: 4px; }
.level-track i { flex: 1; height: 5px; background: #626079; transform: skewX(-22deg); }
.level-track.half i:first-child { background: var(--weaver); box-shadow: 0 0 8px var(--weaver-glow); }
.progression .gbtn { width: 100%; margin-top: 13px; justify-content: center; }
@keyframes arrive { from { opacity: .2; transform: translateX(-9px); } to { opacity: 1; transform: none; } }
@media (prefers-reduced-motion: reduce) { .character-portrait img { animation: none; } }
@media (max-width: 1100px) {
  .character-hero { grid-template-columns: minmax(0, .86fr) minmax(340px, 1.14fr); }
  .familiar-collection { grid-column: 1 / -1; border-left: 0; border-top: 1px solid var(--line); }
}
@media (max-width: 740px) {
  .character-hero { grid-template-columns: minmax(0, 1fr); }
  .character-portrait { min-height: 355px; }
  .roster-note { display: none; }
  .record h2 { font-size: 1.32em; }
  .roster-page .page-head, .roster-page .page-head-main { gap: 8px; }
}
@media (max-height: 780px) {
  .character-info { padding: 13px; gap: 11px; }
  .values { padding: 6px 0; }
  .art-row + .art-row { margin-top: 12px; }
}
</style>
