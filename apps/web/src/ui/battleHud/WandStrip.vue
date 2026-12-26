<script setup lang="ts">
import { computed } from "vue";
import { spellIconUrl } from "../../game/spellIcons";
import { hud } from "../hud";
import HudMark from "./HudMark.vue";

// 常驻牌以各自的图标和中文名列出，无需同时重复英文计数。
const wandTags = computed(() => hud.wandTags.filter(tag => !tag.startsWith("Always Cast") || !hud.alwaysCast.length));
</script>

<template>
  <div class="panel panel-wand" :class="{ comparing: (hud.wandOffer || hud.altarPrompt || hud.journey?.choosing) && !hud.map.open }">
    <div class="wand-line">
      <HudMark icon="wand" />
      <span class="wand-title">{{ hud.wandName }}</span>
      <span v-for="tag in wandTags" :key="tag" class="wand-tag">{{ tag }}</span>
      <span class="aim-mode" v-if="hud.attackMode">
        <HudMark icon="target" />{{ hud.attackMode }} <kbd>F</kbd>
      </span>
    </div>
    <div v-if="hud.perfVisible" class="wand-subtitle">{{ hud.presetLabel }}</div>
    <div v-if="hud.alwaysCast.length" class="wand-always" :class="{ crowded: hud.alwaysCast.length > 2 }">
      <span class="wand-always-label">常驻</span>
      <span v-for="(spell, index) in hud.alwaysCast" :key="index" class="wand-always-card" :class="{ lit:hud.castSlots?.includes(-index-1) }" :aria-label="spell.name">
        <img alt="" :src="spellIconUrl(spell.spellId, spell.kind)" />
        <span>{{ spell.name }}</span>
      </span>
    </div>
    <div v-if="hud.slots.length" class="slots" :class="{ dense: hud.slots.length > 7 }"
         :style="{ '--capacity': hud.slots.length, '--balanced': Math.ceil(hud.slots.length / 2) }"
         role="list" aria-label="法术顺序">
      <div v-for="slot in hud.slots" :key="slot.index" class="slot" :class="[slot.kind,{lit:hud.castSlots?.includes(slot.index)}]" role="listitem"
           :aria-label="(slot.index + 1) + ' · ' + (slot.spellId ? slot.name + '，法力 ' + slot.manaCost : '空槽')">
        <img v-if="slot.spellId" class="slot-icon" :src="spellIconUrl(slot.spellId, slot.kind)" alt="" />
        <span v-else class="slot-icon slot-icon-empty">{{ slot.index + 1 }}</span>
        <span v-if="slot.spellId" class="slot-name">{{ slot.name }}</span>
        <span v-if="slot.kind === 'modifier'" class="slot-scope" aria-label="影响后续">
          <svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2 6h7M6 2l4 4-4 4" fill="none" stroke="currentColor" stroke-width="2"/></svg>
        </span>
      </div>
    </div>
  </div>
</template>

<style scoped>
.panel-wand {
  --limit: 10;
  position: absolute;
  bottom: var(--gutter);
  left: var(--gutter);
  width: fit-content;
  min-width: min(17.5em, 33vw);
  max-width: min(33vw, 560px);
  color: var(--ivory);
  font-size: var(--hud-small);
  text-shadow: 0 1px 2px #020d12, 0 0 5px #020d12;
  isolation: isolate;
}
.panel-wand::before {
  content: "";
  position: absolute;
  z-index: -1;
  inset: -.52em -1.4em calc(-1 * var(--gutter)) calc(-1 * var(--gutter));
  background: linear-gradient(90deg, #06181df5, #071b1de8 78%, #071b1d8c 94%, transparent);
  mask-image: linear-gradient(to top, #000 76%, #000e 87%, transparent);
}
.wand-line,
.wand-always,
.wand-always-card,
.aim-mode {
  display: flex;
  gap: .42em;
  align-items: center;
}
.wand-line { line-height: 1.5; color: var(--brass); gap: .4em; }
.wand-line > .rune { font-size: 1.35em; }
.wand-title {
  font: 700 1.24em/1.4 var(--display);
  letter-spacing: .05em;
  color: #ffe9b9;
  white-space: nowrap;
  text-overflow: ellipsis;
  overflow: hidden;
}
.aim-mode { margin-left: auto; color: #d7e9e4; font-size: .93em; flex: none; }
.aim-mode kbd { padding: .05em .36em; border: 1px solid #efd59b80; border-radius: 3px; font: 600 1em/1.25 var(--serif); }
.wand-tag { color: #a4efe1; flex: none; }
.wand-always {
  margin-top: .34em;
  font-size: .95em;
  flex-wrap: wrap;
  gap: .3em .8em;
}
.wand-always-card { gap: .15em; }
.wand-always-card img { width: 1.55em; height: 1.55em; }
.wand-always-label { color: var(--brass); }
.slots {
  --cols: min(var(--capacity), var(--limit));
  display: grid;
  gap: 4px;
  grid-template-columns: repeat(var(--cols), minmax(0, 1fr));
  width: min(33vw, calc(var(--cols) * 4.7em));
  max-width: 100%;
  margin-top: .42em;
}
.slot {
  --gem: #7db9c1;
  position: relative;
  display: grid;
  align-content: center;
  grid-template-columns: minmax(0, 1fr);
  justify-items: center;
  padding: .27em .12em .38em;
  border-radius: 4px 8px;
  border: 1px solid color-mix(in srgb, var(--gem) 52%, transparent);
  background: radial-gradient(ellipse at 50% 8%, color-mix(in srgb, var(--gem) 21%, #163034), #07161eef 84%);
  box-shadow: inset 0 0 0 2px #06111c70;
  gap: .14em;
}
.slot.modifier { --gem: #c3a3ff; }
.slot.trigger { --gem: #ffb16b; }
.slot.multicast { --gem: #6eefc7; }
.slot-icon { width: min(2.75em, 87%); height: 2.75em; object-fit: contain; }
.slot-name {
  max-width: 100%;
  font-size: max(11px, .9em);
  line-height: 1.2;
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  overflow: hidden;
  text-align: center;
  text-wrap: balance;
}
.slot-scope {
  position: absolute;
  right: -.5em;
  top: 25%;
  width: 1.1em;
  height: 1.1em;
  z-index: 1;
  border-radius: 50%;
  background: #160f2a;
  color: #dfc4ff;
}
.slot-scope svg { display: block; }
.slot.empty { place-items: center; border: 1px dashed #89a6a263; background: #06191b52; box-shadow: none; }
.slot-icon-empty { display: grid; place-items: center; color: #9aaea9; font-family: var(--serif); }

/* 宽屏十槽并排，中等视口将长杖平分，避免八加二留下大片暗区。 */
@media (max-width: 1250px) { .slots.dense { --cols: var(--balanced); } }
@media (max-width: 1230px) { .panel-wand { --limit: 7; } }
@media (max-width: 1030px) { .panel-wand { --limit: 6; } }
@media (max-width: 910px), (max-height: 620px) {
  .panel-wand { --limit: 5; }
  .slot-icon { width: 2.25em; height: 2.25em; }
  .wand-line > .rune { font-size: 1.12em; }
  .wand-title { font-size: 1.07em; }
  .wand-always.crowded .wand-always-card span { position: absolute; width: 1px; height: 1px; overflow: hidden; }
}
/* Keep the wand's actual ordering visible behind a tall loot comparison. */
@media (max-height: 665px) and (min-width: 561px) {
  .comparing .wand-always-card span, .comparing .slot-name { display: none; }
  .comparing .slots { margin-top: .2em; gap: 2px; }
  .comparing .slot { padding-block: .1em; }
  .comparing .slot-icon { width: 1.86em; height: 1.86em; }
  .comparing .wand-always { margin-top: .1em; }
  .comparing .wand-always-card img { width: 1.35em; height: 1.35em; }
}
@media (max-width: 560px) {
  .panel-wand { bottom: calc(var(--gutter) + 100px); max-width: 46vw; width: 46vw; }
  .slots { width: 100%; }
  .slot-icon { max-width: 100%; }
  .aim-mode .rune { display: none; }
  .slot-name { white-space: nowrap; text-overflow: ellipsis; display: block; }
  .wand-line { gap: .25em; }
  .wand-title { font-size: 1em; }
  .wand-always-card span { position: absolute; width: 1px; height: 1px; overflow: hidden; }
}
.panel-wand .lit{border-color:#f5d695;box-shadow:inset 0 0 12px #ffd27649,0 0 6px #ffe69960}
@media(prefers-reduced-motion:no-preference){
 .slot .slot-icon,.wand-always-card img{transition:transform .14s ease-out,filter .15s}
 .slot.lit .slot-icon,.wand-always-card.lit img{transform:translateY(-2px) scale(1.08);filter:brightness(1.22);transition-duration:.045s}
}
</style>
