<template>
  <section ref="ledger" class="run-traits" :class="{ 'has-links': hasLinks }" aria-label="本局成长">
    <div class="ledger-head">
      <h3>本局成长</h3>
      <span v-if="view === 'traits'">已选 {{ entries.length }} 项 <i aria-hidden="true"></i> 生效中 {{ activeCount }} 项</span>
      <span v-else-if="resonance" class="stage" :class="{ pulsing: resonance.goal > 0 }"
            :style="{ '--progress': fillPercent(resonance.beat, resonance.goal) + '%' }">
        <BloomSeal :tier="resonance.tier" />{{ resonanceNames[resonance.tier] }}
        · 基础共鸣 {{ resonance.basic }}
        <template v-if="resonance.goal > 0"> · {{ resonance.beat }} / {{ resonance.goal }} 拍</template>
      </span>
      <div v-if="hasLinks" role="group" aria-label="查看本局成长" class="ledger-nav">
        <button v-for="tab in tabs" :key="tab.key" type="button" :aria-pressed="tab.key === view"
                @click="changeView(tab.key)">
          {{ tab.name }} <b>{{ tab.count }}</b>
        </button>
      </div>
    </div>
    <template v-if="view !== 'traits'">
      <details v-for="(link, index) in shownLinks" :key="view + link.id" class="link-row"
               :data-link="link.id" :open="index === 0" :style="{ '--tint': dyes[link.element][3] }">
        <summary>
          <BloomSeal :tier="view === 'next' ? 0 : 3" />
          <strong>{{ link.name }}</strong>
          <span v-if="view === 'next'" class="status missing">{{ link.missing }}</span>
          <span class="target">{{ link.recipe }}</span>
          <svg class="chevron" viewBox="0 0 14 10" aria-hidden="true" focusable="false">
            <path d="M1.5 2L7 7.5L12.5 2" stroke="currentColor" stroke-width="2" fill="none" />
          </svg>
        </summary>
        <div class="effect"><p>{{ link.description }}</p></div>
      </details>
    </template>
    <template v-else>
      <details v-for="entry in entries" :key="entry.item.id" class="trait-row" :data-family="entry.item.trait.family"
               :class="{ inactive: !entry.item.active }" :style="{ '--tint': entry.caption.tone }">
        <summary>
          <GiftSeal :gift="entry.item.trait" />
          <strong>{{ entry.item.name }}</strong>
          <span class="status" :class="{ active: entry.item.active }">
            <i aria-hidden="true"></i>{{ entry.item.status }}
          </span>
          <span class="target">{{ entry.caption.type }} <i aria-hidden="true"></i> {{ entry.caption.target }}</span>
          <svg class="chevron" viewBox="0 0 14 10" aria-hidden="true" focusable="false">
            <path d="M1.5 2L7 7.5L12.5 2" stroke="currentColor" stroke-width="2" fill="none" />
          </svg>
        </summary>
        <div class="effect">
          <p>{{ entry.item.description }}</p>
          <p v-if="entry.item.forecast" class="forecast">{{ entry.item.forecast }}</p>
          <p v-if="entry.locations.length" class="locations">装在{{ entry.locations.join("、") }}</p>
        </div>
      </details>
    </template>
  </section>
</template>

<script setup lang="ts">
import { computed, ref } from "vue";
import type { ResonanceView } from "../../game/draft/resonance/types";
import { fillPercent } from "../hudGauge";
import { traitCaption } from "../../game/rewards";
import type { HudRunTrait, HudSlotView } from "../hud";
import BloomSeal from "./BloomSeal.vue";
import GiftSeal from "./GiftSeal.vue";
import { dyes, resonanceNames } from "./ink";

const props = defineProps<{
  traits: readonly HudRunTrait[];
  slots: readonly HudSlotView[];
  always: readonly HudSlotView[];
  resonance?: ResonanceView;
}>();

type View = "links" | "next" | "traits";
const ledger = ref<HTMLElement>();
const selected = ref<View>();
const hasLinks = computed(() => !!(props.resonance?.links.length || props.resonance?.next.length));
const tabs = computed(() => ([
  { key: "links", name: "已点亮", count: props.resonance?.links.length ?? 0 },
  { key: "next", name: "差一项", count: props.resonance?.next.length ?? 0 },
  { key: "traits", name: "已选加持", count: props.traits.length },
] as const).filter(tab => tab.count));
const view = computed(() => {
  const preferred = tabs.value.find(tab => tab.key === selected.value);
  if (preferred) return preferred.key;
  if (props.resonance?.links.length) return "links";
  return props.traits.length ? "traits" : "next";
});
const shownLinks = computed(() => view.value === "links" ? props.resonance?.links : props.resonance?.next);

function changeView(key: View) {
  selected.value = key;
  if (!ledger.value) return;
  ledger.value.scrollTop = 0;
  // At phone widths the parent is the scroll container instead.
  if (ledger.value.parentElement) ledger.value.parentElement.scrollTop = 0;
}

const activeCount = computed(() => props.traits.filter(item => item.active).length);
// Keep the order of acquisition even when a wand edit changes active status.
const entries = computed(() => props.traits.map(item => {
  const trait = item.trait;
  const locations: string[] = [];
  if (trait.family === "evolution" && trait.spellId) {
    for (const s of props.slots) if (s.spellId === trait.spellId) locations.push("第 " + (s.index + 1) + " 槽");
    for (const s of props.always) if (s.spellId === trait.spellId) locations.push("常驻槽 " + (s.index + 1));
  }
  return { item, caption: traitCaption(trait), locations };
}));
</script>

<style scoped>
.run-traits {
  grid-area: 1 / 2;
  min-height: 0;
  padding: 0 1.45em 1.45em;
  overflow: auto;
  scrollbar-width: thin;
  scrollbar-color: #92c4c459 transparent;
  overscroll-behavior: contain;
  scroll-padding-block: 4.6em 1em;
  container: ledger / inline-size;
  background: radial-gradient(ellipse at 40% 0, #23454d4f, transparent 55%), #06131d87;
  border-left: 1px solid var(--line);
}
.ledger-head {
  position: sticky;
  top: 0;
  z-index: 1;
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: .5em;
  flex-wrap: wrap;
  padding: 1em 0 .42em;
  color: var(--sub);
  background: linear-gradient(105deg, #102c35, #0a1c28);
  border-bottom: 1px solid var(--edge);
  box-shadow: 0 4px 10px #08131d8c;
}
.ledger-head h3 { margin: 0; color: var(--warm); font: 700 1.31em/1.42 var(--serif-heading); letter-spacing: .06em; }
.ledger-head span, .status, .target { display: flex; align-items: center; gap: .56em; font-size: max(13px,.92em); }
.ledger-head .stage { color: var(--mint); font-weight: 600; gap: .35em; }
.stage.pulsing { position: relative; }
.stage.pulsing::after {
  content: "";
  position: absolute;
  inset: auto .15em -.18em 2em;
  height: 2px;
  background: linear-gradient(90deg, var(--mint) var(--progress), #52717761 var(--progress));
}
.has-links { scroll-padding-top: 7.6em; }
.ledger-nav {
  display: flex;
  flex: 1 0 100%;
  gap: .4em;
  margin-top: .32em;
  font-size: max(12px, .94em);
}
.ledger-nav button {
  flex: 1;
  padding: .48em .2em;
  font: inherit;
  color: var(--sub);
  background: transparent;
  border-radius: 8px 4px 0 0;
  border: 0;
  border-bottom: 2px solid var(--line);
  cursor: pointer;
}
.ledger-nav button[aria-pressed="true"] {
  border-color: var(--warm);
  background: linear-gradient(transparent,#97662b54);
  color: #ffdfa8;
}
.ledger-nav b { font: 700 1.05em Georgia, serif; margin-left: .16em; }
.ledger-nav button:hover { color: var(--ink); background-color: #7adcc315; }
.ledger-nav button:active { background-color: #7adcc329; }
.ledger-nav button:focus-visible { outline: 2px solid var(--warm); outline-offset: 1px; }
.run-traits i { flex: none; width: 4px; height: 4px; transform: rotate(45deg); background: currentColor; }
.trait-row, .link-row {
  border-bottom: 1px solid var(--line);
  background: radial-gradient(ellipse 70px 52px at 30px 32px, color-mix(in srgb, var(--tint) 11%, transparent), transparent);
}
.trait-row[open], .link-row[open] { background-color: #1d39454d; box-shadow: inset 2px 0 var(--tint); }
summary {
  display: grid;
  grid-template-columns: 2.95em minmax(0, 1fr) auto 12px;
  align-items: center;
  gap: .08em .74em;
  padding: .78em .48em;
  list-style: none;
  cursor: pointer;
}
summary::-webkit-details-marker { display: none; }
summary:hover { background: #80b7be12; }
summary:focus-visible { outline: 2px solid var(--warm); outline-offset: -2px; }
.gift-seal, .link-row .bloom-seal { grid-area: 1 / 1 / 3 / 2; width: 100%; height: auto; }
.link-row .bloom-seal { color: var(--tint); width: 88%; justify-self: center; }
.link-row { overflow-wrap: anywhere; }
.link-row .missing { color: #ffe0a4; }
.link-row .target { display: block; }
.inactive .gift-seal { filter: saturate(.52); }
summary strong { color: var(--ink); font: 700 1.18em/1.35 var(--serif-heading); }
.target { grid-column: 2 / 4; line-height: 1.5; color: var(--tint); }
.target i { width: 3px; height: 3px; opacity: .77; }
.status { justify-self: end; color: var(--sub); text-align: right; font-weight: 600; }
.status i { width: 6px; height: 6px; background: none; border: 1px solid currentColor; }
.status.active { color: var(--mint); }
.status.active i { background: currentColor; box-shadow: 0 0 7px #75e1bc72; }
.chevron { grid-area: 1 / 4 / 3 / 5; width: 12px; color: var(--warm); }
[open] .chevron { transform: rotate(180deg); }
.effect {
  padding: .12em 1.65em .85em 4.17em;
  font-size: 1em;
  line-height: 1.64;
  color: #e3eae8;
}
.effect p { margin: 0; }
.effect .forecast { margin-top: .32em; color: var(--warm); font-weight: 600; }
.effect .locations { margin-top: .26em; color: var(--sub); font-size: max(12px,.92em); }
@media (max-width: 1000px), (max-height: 680px) {
  .run-traits { padding-inline: 13px; }
  .ledger-head { padding-block: .68em .38em; }
}
@media (max-width: 780px) {
  .run-traits { overflow: visible; border-left: none; }
}
@container ledger (max-width: 350px) {
  summary { gap: .17em .5em; grid-template-columns: 2.6em minmax(0, 1fr) auto 10px; padding-inline: .15em; }
  summary strong { font-size: 1.1em; }
  .effect { padding-inline: .15em; }
}
@container ledger (max-width: 280px) {
  .gift-seal, .link-row .bloom-seal { grid-row: 1 / 4; }
  summary strong, .target, .status { grid-column: 2 / 4; }
  .status { grid-row: 3; justify-self: start; }
  .target { grid-row: 2; }
  .chevron { grid-row: 1 / 4; }
}
</style>
