<template>
  <section v-if="active" class="fieldbook" :style="{ '--aura': active.known ? active.color : '#81c5c3' }">
    <aside class="index">
      <div class="count">
        <span><HubIcon name="codex" :size="18" />生灵图鉴</span>
        <strong>{{ found }}<small> / {{ pages.length }}</small></strong>
      </div>
      <div class="folio-list" ref="list" role="group" aria-label="生灵名录" @keydown="move">
        <button v-for="item in pages" :key="item.id" type="button" class="entry"
                :class="{ known: item.known }" :aria-pressed="item.id === active.id"
                @click="select(item)">
          <span class="folio-index">{{ item.number }}</span>
          <CreaturePortrait v-if="item.known" class="thumbnail" :entry="item" />
          <span v-else class="mystery"><HubIcon name="lock" :size="15" /></span>
          <span class="entry-copy">
            <strong>{{ item.known ? item.name : item.trace }}</strong>
            <span>{{ item.known ? item.rank + ' · ' + item.kills + ' 击杀' : '待目击' }}</span>
          </span>
          <HubIcon class="tick" name="chevron" :size="15" />
        </button>
      </div>
    </aside>

    <article ref="record" class="record" :aria-labelledby="'folio-' + active.number">
      <div class="plate" :class="{ 'has-model': inspect && modelId }">
        <div class="plate-head">
          <span>图录 {{ active.number }}</span>
          <span>{{ active.known ? active.rank : '目击线索' }}</span>
        </div>
        <div class="cabinet">
          <svg class="inlay" viewBox="0 0 320 320" fill="none" stroke="currentColor" aria-hidden="true">
            <circle cx="160" cy="160" r="137" stroke-dasharray="1 5" opacity=".42" />
            <circle cx="160" cy="160" r="128" opacity=".36" />
            <circle cx="160" cy="160" r="120" opacity=".17" />
            <g v-for="step in 12" :key="step" :transform="'rotate(' + step*30 + ' 160 160)'">
              <path v-if="step%3===0" d="M160 4l5 23-5 13-5-13zM151 23l9-4 9 4-9 4z" fill="currentColor" />
              <path v-else d="M160 18v16m-3-6 3 5 3-5" opacity=".68" />
            </g>
            <path d="m36 160 124-124 124 124-124 124ZM100 56l120 208H40ZM220 56 100 264h180Z" opacity=".12" />
            <ellipse cx="160" cy="241" rx="93" ry="16" stroke-width="1.5" opacity=".6" />
            <ellipse cx="160" cy="241" rx="81" ry="11" opacity=".4" />
          </svg>
          <FigureShelf v-model="inspect" :actor-id="modelId" :label="active.known ? active.name : active.trace">
            <div class="specimen-shadow"></div>
            <CreaturePortrait :key="active.id" :entry="active" class="specimen" />
            <span v-if="!active.known" class="seal"><HubIcon name="lock" :size="21" /></span>
          </FigureShelf>
        </div>
        <header aria-live="polite">
          <h2 :id="'folio-' + active.number">{{ active.known ? active.name : active.trace }}</h2>
          <template v-if="active.known">
            <p>{{ active.role }} <span>·</span> {{ active.stageHp ? '各段生命' : active.rank === '最终首领' ? '远征生命' : '基础生命' }}
              <b v-if="!active.stageHp">{{ active.hp }}</b>
            </p>
            <p v-if="active.stageHp" class="stage-hp">
              <b v-for="(hp, i) in active.stageHp" :key="i"><small>{{ ['一段','二段','三段'][i] }}</small>{{ hp }}</b>
            </p>
          </template>
          <p v-else>尚未目击</p>
        </header>
      </div>
      <div class="notes" :key="active.id">
        <template v-if="active.known">
          <dl class="ledger">
            <div><dt>相遇</dt><dd>{{ active.journeys }}<span> 局</span></dd></div>
            <div><dt aria-label="累计击杀">击败</dt><dd>{{ active.kills }}<span> 次</span></dd></div>
          </dl>
          <section aria-label="战斗应对">
            <h3><HubIcon name="sword" :size="18" />应对要领</h3>
            <p>{{ active.tip }}</p>
            <p v-if="habitatHint" class="habitat-hint">
              <strong>地形与配合</strong>{{ habitatHint }}
            </p>
            <div class="telegraphs">
              <span>进攻预警</span><span>基础蓄力</span>
            </div>
            <div v-for="attack in attacks" :key="attack.id" class="attack">
              <svg viewBox="0 0 32 32" width="28" height="28" stroke="currentColor" stroke-width="1.25"
                   fill="none" aria-hidden="true">
                <path v-if="attack.shape === 'fan'" d="M16 27 3 8Q16 0 29 8ZM16 27V8" />
                <path v-else-if="attack.shape === 'line'" d="M11 26V9L16 4l5 5v17ZM16 22v-9m-3 3 3-3 3 3" />
                <g v-else>
                  <circle cx="16" cy="16" r="11" />
                  <circle v-if="attack.shape === 'ring'" cx="16" cy="16" r="7" stroke-dasharray="4 2" />
                  <circle v-else cx="16" cy="16" r="2" fill="currentColor" />
                </g>
              </svg>
              <span>{{ attack.name }}<small>{{ shapes[attack.shape] }}</small></span><strong>{{ attack.seconds }} 秒</strong>
            </div>
          </section>
        </template>
        <template v-else>
          <section>
            <h3><HubIcon name="leaf" :size="18" />寻踪</h3>
            <p>{{ active.clue }}</p>
          </section>
          <p class="requirement">靠近它或将它击败，结算后会留下画像和招式记录。</p>
        </template>
        <section class="habitats">
          <h3><HubIcon :name="active.habitats.length ? 'codex' : 'clock'" :size="18" />{{ active.habitats.length ? '出没区域' : '现身时机' }}</h3>
          <div v-if="active.habitats.length" class="habitat-links">
            <button v-for="region in active.habitats" :key="region.id" type="button"
                    :aria-label="'查看' + region.name + '区域攻略'" @click="emit('region', region.id)">
              {{ region.name }}<HubIcon name="chevron" :size="14" />
            </button>
          </div>
          <p v-else>集齐三枚猎印后，在终战祭坛主动唤醒遗迹守卫。</p>
        </section>
        <button v-if="trophy" class="forge-link" type="button" @click="emit('forge', trophy.id)">
          <RelicIcon :id="trophy.id" />
          <span><b>{{ trophy.name }}</b>
            <small>{{ active.kills ? '已取得锻造线索' : '击败它，取得锻造线索' }}</small></span>
          遗物工坊 <HubIcon name="chevron" :size="14" />
        </button>
        <div class="foot">
          <GameButton label="准备出发" icon="start" variant="gold" compact @click="go('/adventure/prepare')" />
          <button class="rank-link" type="button" @click="emit('records', active.id)">
            查看击杀战绩<HubIcon name="chevron" :size="14" />
          </button>
          <button v-if="unseen" class="seek" type="button" @click="select(unseen, true)">
            下一条线索<HubIcon name="chevron" :size="14" />
          </button>
        </div>
      </div>
    </article>
  </section>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from "vue";
import { regularHint, regularTechnique } from "../../../game/expedition/roster";
import { isExpeditionElite } from "../../../game/expedition/elites";
import { RELICS, type RelicKey } from "../../../game/relics/catalog";
import RelicIcon from "../relics/RelicIcon.vue";
import type { CreaturePage } from "../../data/codex";
import { navigateTo as go } from "../../state/navigation";
import HubIcon from "../HubIcon.vue";
import GameButton from "../GameButton.vue";
import CreaturePortrait from "./CreaturePortrait.vue";
import FigureShelf from "../figures/FigureShelf.vue";

const props = defineProps<{ pages: CreaturePage[]; initialId?: string }>();
const emit = defineEmits<{ region: [id: string]; records: [id: string]; forge: [id: RelicKey] }>();
const list = ref<HTMLDivElement>();
const record = ref<HTMLElement>();
const selected = ref(props.initialId);
const found = computed(() => props.pages.filter(p => p.known).length);
const active = computed(() => props.pages.find(p => p.id === selected.value) ??
  props.pages.find(p => p.known) ?? props.pages[0]);
const trophy = computed(() => active.value?.known && RELICS.find(r => "enemy.elite_" + r.id === active.value.id));
const habitatHint = computed(() => active.value?.known ? regularHint(active.value.id) : undefined);
const attacks = computed(() => {
  const entry = active.value;
  if (!entry?.known) return [];
  const special = regularTechnique(entry.id);
  return special ? [...entry.attacks, special] : entry.attacks;
});
const inspect = ref(false);
// Never dispatch a locked portrait, the guardian or an unknown ID to the generic creature fallback.
const modelIds = new Set(["enemy.slime", "enemy.chaser", "enemy.archer", "enemy.hexer",
  "enemy.mage", "enemy.crystal_brute", "enemy.fungal_queen"]);
const modelId = computed(() => active.value?.known &&
  (modelIds.has(active.value.id) || isExpeditionElite(active.value.id)) ? active.value.id : "");
const unseen = computed(() => {
  const i = props.pages.indexOf(active.value);
  return [...props.pages.slice(i + 1), ...props.pages.slice(0, i)].find(p => !p.known);
});
const shapes = { ring: "环形", line: "直线", fan: "扇形", circle: "圆形" };

function centerEntry(focus: boolean) {
  const el = list.value?.querySelector<HTMLButtonElement>('[aria-pressed="true"]');
  if (!el) return;
  if (focus) el.focus({ preventScroll: true });
  const rail = list.value;
  if (!rail) return;
  const bounds = rail.getBoundingClientRect();
  const item = el.getBoundingClientRect();
  // 名录在窄屏改为横排。只移动自身滚动区域，避免外层详情和页面一起滚动。
  const dx = item.left < bounds.left ? item.left - bounds.left
    : Math.max(0, item.right - bounds.left - rail.clientWidth);
  const dy = item.top < bounds.top ? item.top - bounds.top
    : Math.max(0, item.bottom - bounds.top - rail.clientHeight);
  if (dx) rail.scrollLeft += dx;
  if (dy) rail.scrollTop += dy;
}
let resize: ResizeObserver | undefined;
onMounted(() => {
  centerEntry(!!props.initialId);
  if (!list.value || typeof ResizeObserver === "undefined") return;
  resize = new ResizeObserver(() => centerEntry(false));
  resize.observe(list.value);
});
onBeforeUnmount(() => resize?.disconnect());
function select(entry: CreaturePage, focus = false) {
  selected.value = entry.id;
  void nextTick(() => {
    centerEntry(focus);
    if (record.value) record.value.scrollTop = 0;
  });
}
function move(event: KeyboardEvent) {
  if (event.altKey || event.ctrlKey || event.metaKey) return;
  const items = props.pages;
  if (!items.length) return;
  let i = Array.from(list.value?.children ?? []).indexOf(event.target as HTMLElement);
  if (i < 0) i = items.indexOf(active.value);
  switch (event.key) {
    case "ArrowUp":
    case "ArrowLeft": i = (i + items.length - 1) % items.length; break;
    case "ArrowDown":
    case "ArrowRight": i = (i + 1) % items.length; break;
    case "Home": i = 0; break;
    case "End": i = items.length - 1; break;
    default: return;
  }
  event.preventDefault();
  select(items[i], true);
}
</script>

<style scoped>
.fieldbook {
  --gold-rule: #d0af6d6b;
  --pitch: #081320;
  --tint: color-mix(in srgb, var(--aura) 18%, transparent);
  display: grid;
  grid-template-columns: clamp(218px, 23%, 318px) 1fr;
  flex: 1 1 100%;
  min-height: 0;
  align-items: stretch;
  isolation: isolate;
}
section.fieldbook { padding: 0; overflow: hidden; }
.index {
  display: flex;
  flex-direction: column;
  min-height: 0;
  background: linear-gradient(90deg, #0b1e29de, #0c2430ab 94%, #07151cce);
  border-right: 1px solid var(--gold-rule);
}
.count, .count span, .plate-head, .telegraphs, .attack, .notes h3, .foot, .seek, .rank-link, .habitat-links button {
  display: flex;
  align-items: center;
  gap: .6em;
}
.count, .plate-head, .telegraphs, .foot { justify-content: space-between; }
.count {
  padding: 1em 1.15em;
  color: var(--gold-bright);
  border-bottom: 1px solid var(--seam);
}
.count span { font: 600 1.17em var(--display); letter-spacing: .06em; }
.count strong { color: var(--jade); font-weight: 600; white-space: nowrap; }
.count small { font-weight: 400; }
.folio-list { overflow: auto; min-height: 0; padding: .4em .55em .7em; }
.entry {
  width: 100%;
  display: grid;
  grid-template-columns: 1.7em clamp(32px, 4.2vw, 58px) 1fr 15px;
  align-items: center;
  gap: .48em;
  min-height: 3.93em;
  padding: .43em .45em;
  border: 1px solid transparent;
  border-bottom-color: var(--seam);
  cursor: pointer;
  background: transparent;
  text-align: left;
}
.folio-index { text-align: center; font: 500 .92em Georgia, serif; color: #b69b68; letter-spacing: .08em; }
.entry-copy { display: grid; gap: .16em; min-width: 0; overflow-wrap: anywhere; }
.entry-copy strong { font-family: var(--display); color: var(--mist); font-size: 1.02em; font-weight: 500; }
.entry-copy span { font-size: max(12px, .85em); color: var(--dim); }
.entry.known strong { color: #fff0c9; }
.entry.known .entry-copy span { color: var(--jade); }
.mystery {
  width: 2em;
  height: 2em;
  display: grid;
  place-items: center;
  justify-self: center;
  transform: rotate(45deg);
  color: #8baabb;
  border: 1px solid #66879aa8;
  background: radial-gradient(circle at 30% 25%, #3d5c7161, #10203333);
}
.mystery .hub-icon { transform: rotate(-45deg); }
.tick { opacity: 0; }
.entry[aria-pressed=true] {
  background: linear-gradient(110deg, var(--tint), #1a36402e);
  box-shadow: inset 3px 0 var(--aura);
}
.entry[aria-pressed=true] strong, .entry[aria-pressed=true] .tick { color: var(--aura); opacity: 1; }
.entry:hover { background-color: #35526563; }
.fieldbook button:focus-visible { outline: 2px solid var(--gold-bright); outline-offset: -2px; }
.record {
  min-width: 0;
  min-height: 0;
  overflow: auto;
  display: grid;
  grid-template-columns: minmax(246px, 1fr) minmax(328px, 1.01fr);
  background: linear-gradient(120deg, #183c3b70, #091d27e8);
}
.plate {
  display: grid;
  grid-template-rows: auto minmax(200px, 1fr) auto;
  align-items: center;
  justify-items: center;
  padding: clamp(16px, 2.3vh, 32px) clamp(14px, 2vw, 30px) clamp(22px, 5vh, 58px);
  text-align: center;
  position: relative;
  border-right: 1px solid var(--gold-rule);
  background:
    radial-gradient(ellipse at 50% 52%, var(--tint), transparent 66%),
    repeating-linear-gradient(45deg, transparent 0 19px, #dbedf706 19px 20px),
    repeating-linear-gradient(-45deg, transparent 0 19px, #dbedf706 19px 20px),
    linear-gradient(36deg, #10232f, #173c44 48%, #102934);
}
.plate-head {
  width: 100%;
  color: var(--gold-bright);
  font: 500 1em var(--serif);
  letter-spacing: .12em;
}
.plate-head::before {
  content: "";
  order: 1;
  height: 1px;
  flex: 1;
  background: linear-gradient(to right, transparent, var(--gold-rule), transparent);
}
.plate-head span + span { order: 2; }
.cabinet {
  width: min(100%, 48vh, 455px);
  aspect-ratio: 1;
  position: relative;
  background: radial-gradient(ellipse closest-side, var(--tint), transparent 95%);
}
.inlay { width: 100%; height: 100%; position: absolute; inset: 0; color: var(--aura); }
.plate.has-model { grid-template-rows: auto minmax(250px, 1fr) auto; row-gap: .45em; }
.plate.has-model .inlay { opacity: .45; }
.plate.has-model .inlay ellipse { display: none; }
.plate.has-model .cabinet { height: min(100%, 455px); min-height: 250px; aspect-ratio: auto; }
.specimen-shadow {
  position: absolute;
  left: 22%;
  bottom: 21%;
  width: 56%;
  height: 8%;
  background: radial-gradient(ellipse closest-side, #03091ddd, transparent);
}
.specimen {
  position: absolute;
  width: 73%;
  left: 13.5%;
  bottom: 22%;
}
.seal {
  position: absolute;
  display: grid;
  place-items: center;
  left: 50%;
  bottom: 18%;
  width: 2.6em;
  height: 2.6em;
  color: var(--gold-bright);
  transform: translateX(-50%);
  background: #0c1926;
  border: 1px solid var(--gold);
  border-radius: 50%;
  box-shadow: 0 0 0 4px #102635, 0 0 22px var(--tint);
}
.plate h2 { font-size: clamp(1.7em, 2.3vw, 2.6em); }
.plate header p { color: var(--aura); margin-top: .45em; }
.plate header span { margin: 0 .52em; }
.plate header b { color: var(--text); }
.stage-hp { display: flex; gap: 1em; justify-content: center; font-variant-numeric: tabular-nums; }
.stage-hp small { display: block; color: var(--aura); font-weight: 400; margin-bottom: .12em; }
.notes {
  display: flex;
  flex-direction: column;
  align-self: center;
  gap: clamp(1.05em, 2.6vh, 2.2em);
  padding: clamp(18px, 2.35vw, 42px);
}
.ledger {
  display: flex;
  align-items: center;
  margin: 0;
  padding-bottom: 1.18em;
  border-bottom: 1px solid var(--gold-rule);
  color: var(--mist);
}
.ledger div { flex: 1; min-width: 0; overflow-wrap: anywhere; }
.ledger div + div { border-left: 1px solid var(--seam); padding-left: 1.8em; }
.ledger dt { font-size: .9em; }
.ledger dd { font: 600 1.84em Georgia, var(--display); margin: .18em 0 0; color: var(--aura); }
.ledger dd span { font: 400 .52em var(--sans); color: var(--mist); }
.notes h3 { margin-bottom: .5em; font-size: 1.26em; }
.notes p { line-height: 1.8; }
.notes .habitat-hint { margin-top: .7em; font-size: .94em; color: var(--mist); }
.habitat-hint strong { display: inline; color: var(--aura); margin-right: .7em; font: 600 1.1em var(--display); }
.notes .requirement { padding: .75em .96em; border-left: 2px solid var(--aura); background: #527c8836; color: #d4f6f0; }
.telegraphs { margin-top: 1em; color: #9eb5c4; font-size: .89em; padding-bottom: .34em; }
.attack { border-top: 1px solid var(--seam); gap: .67em; padding-block: .4em; }
.attack svg { color: var(--aura); }
.attack small { color: var(--mist); font-size: .86em; margin-left: .64em; }
.attack strong { color: var(--gold-bright); font-weight: 500; margin-left: auto; }
.habitat-links { display: flex; flex-wrap: wrap; gap: .36em .56em; }
.habitat-links button, .foot :is(.seek, .rank-link) {
  padding: .45em .62em;
  background: transparent;
  border: 0;
  color: var(--jade);
  cursor: pointer;
  font-size: .97em;
  border-bottom: 1px solid #7cb5b460;
  gap: .15em;
}
.habitat-links button:hover, .foot :is(.seek, .rank-link):hover { color: var(--gold-bright); border-color: var(--gold); }
.forge-link {
  display:flex; align-items:center; gap:.55em; text-align:left; padding:.55em .65em; width:100%; border:1px solid var(--sw-rule);
  background:linear-gradient(90deg,#27705844,transparent); color:var(--gold-bright); cursor:pointer;
}
.forge-link:hover { border-color: var(--gold); }
.forge-link .relic-icon { width:3.3em; }
.forge-link span { flex:1; }
.forge-link small { display:block; margin-top:.2em; font-size:max(12px,.9em); color:var(--jade); }
.foot { flex-wrap: wrap; }
.foot .gbtn { margin-top: 0; }
@media (prefers-reduced-motion: no-preference) {
  .specimen { animation: emerge .26s ease-out; }
  @keyframes emerge { from { opacity: .1; transform: translateY(7px); } }
}
@media (max-height: 770px) {
  .notes { gap: 1.1em; padding: 1.28em 1.55em; }
  .ledger { padding-bottom: .78em; }
  .attack { padding-block: .24em; }
  .entry { min-height: 3.66em; padding-block: .31em; }
  .thumbnail { width: 3em; }
}
@media (max-width: 1080px) {
  section.fieldbook { grid-template-columns: 206px 1fr; }
  .entry { grid-template-columns: 1.4em 36px 1fr; }
  .tick { display: none; }
  .notes { padding: 1.3em; }
}
@media (max-width: 920px) {
  section.fieldbook { display: block; overflow: visible; }
  .index { border-right: 0; border-bottom: 1px solid var(--gold-rule); }
  .count { padding-block: .53em; }
  .folio-list { display: flex; gap: .44em; padding-block: .48em; }
  .entry { flex: 0 0 auto; width: auto; min-width: 158px; padding-inline: .8em; }
  .record { overflow: visible; grid-template-columns: 42% 58%; }
  .plate { height: fit-content; min-height: 100%; }
  .cabinet { width: min(100%, 36vw); }
}
@media (max-width: 675px) {
  .record { display: block; }
  .plate {
    position: static;
    min-height: auto;
    padding: .8em 1em;
    border: 0;
    border-bottom: 1px solid var(--gold-rule);
    grid-template-columns: 48% 52%;
    grid-template-rows: auto auto;
  }
  .plate-head { grid-column: 1 / -1; font-size: .92em; }
  .plate h2 { font-size: 1.55em; }
  .cabinet { width: min(100%, 160px); }
  .plate.has-model { grid-template-columns: minmax(0, 1fr); grid-template-rows: auto auto auto; gap: .55em; }
  .plate.has-model .cabinet { width: min(100%, 292px); height: auto; aspect-ratio: 1; }
  .seal { width: 1.8em; height: 1.8em; bottom: 10%; }
  .seal .hub-icon { width: 14px; }
  .entry { min-width: 136px; }
  .notes { padding: 1.25em; }
}
</style>
