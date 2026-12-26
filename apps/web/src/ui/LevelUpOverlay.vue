<template>
  <section v-if="hud.phase === 'levelup'" class="overlay" :class="{ measured: hud.perfVisible }"
      role="dialog" aria-modal="true" aria-labelledby="reward-title" aria-describedby="reward-guide"
      @pointerdown.stop @keydown="navigate">
    <div class="dialog" :class="{ linked: maxLinks > 0 }" @mousedown="retainFocus">
      <header class="heading">
        <div class="rank" aria-label="当前等级"><i></i>等级 {{ hud.level }}<i></i></div>
        <h2 id="reward-title">选择一项奖励</h2>
      </header>
      <div ref="deck" class="cards" :data-count="offers.length">
        <button
          v-for="(offer, index) in offers" :key="offer.id" type="button" class="card" :style="offer.style"
          :data-family="offer.trait?.family ?? (offer.id.startsWith('upgrade.spell.') ? 'spell' : 'gear')"
          :data-motif="offer.trait?.motif" :data-reward="offer.id"
          :class="{ inspecting: maxLinks && index === inspected }"
          :aria-describedby="maxLinks && index === inspected ? 'reward-links' : undefined"
          @focus="inspect(index)" @pointermove="inspectPointer"
          :aria-keyshortcuts="String(index + 1)" @click="pick(offer.id)"
        >
          <span class="panorama">
            <RewardDiagram :reward="offer.id" :trait="offer.trait" />
            <span class="key">{{ index + 1 }}</span>
            <span v-if="!offer.trait || offer.cost !== offer.element" class="cost">
              {{ offer.trait ? offer.element : offer.cost }}
            </span>
          </span>
          <span class="body">
            <span class="identity">
              <span class="icon-setting">
                <GiftSeal v-if="offer.trait" :gift="offer.trait" />
                <img v-else class="icon" :src="offer.icon" alt="" />
              </span>
              <span class="badge">
                <span>{{ offer.trait ? offer.type : offer.element }}</span>
                <i aria-hidden="true"></i>
                <span>{{ offer.trait ? offer.cost : offer.type }}</span>
              </span>
              <span class="name">{{ offer.name }}</span>
            </span>
            <span class="desc">{{ offer.description }}</span>
            <span v-if="offer.forecast" class="forecast">
              <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                <path d="M12 1Q13 11 23 12Q13 13 12 23Q11 13 1 12Q11 11 12 1Z" />
                <path d="M4 4L9 7L7 9ZM20 4L17 9L15 7ZM20 20L15 17L17 15ZM4 20L7 15L9 17Z" />
              </svg>
              <span>{{ offer.forecast }}</span>
            </span>
            <span v-if="offer.links?.length" class="awakens" :style="{ '--tone': dyes[offer.links[0].element][3] }">
              <BloomSeal :tier="3" />
              点亮 <strong>{{ offer.links[0].name }}</strong>
              <b v-if="offer.links.length > 1">+{{ offer.links.length - 1 }}</b>
            </span>
            <span v-else-if="!maxLinks && offer.hint" class="pairing">
              <BloomSeal :tier="0" />{{ offer.hint }}
            </span>
          </span>
        </button>
      </div>
      <aside v-if="maxLinks && preview" ref="details" class="link-preview"
             :class="{ paired: maxLinks > 1 }" aria-label="共鸣预览">
        <div id="reward-links" aria-live="polite" aria-atomic="true">
          <div v-for="link in pageLinks" :key="link.id" class="thread" :style="{ '--tone': dyes[link.element][3] }">
            <strong><BloomSeal :tier="3" />{{ link.name }}</strong>
            <span class="recipe">{{ link.recipe }}</span>
            <span>{{ link.description }}</span>
          </div>
          <p v-if="!pageLinks.length" class="future">
            <BloomSeal :tier="0" /><strong>{{ preview.name }}</strong>
            {{ preview.hint || "本次选择不会点亮新的共鸣" }}
          </p>
        </div>
        <div v-if="pages > 1" class="pages">
          <button type="button" tabindex="-1" aria-keyshortcuts="PageUp" aria-label="上一页共鸣"
                  title="上一页 · Page Up" @mousedown.prevent @click="turnPage(-1)">‹</button>
          <span>{{ page + 1 }} / {{ pages }}</span>
          <button type="button" tabindex="-1" aria-keyshortcuts="PageDown" aria-label="下一页共鸣"
                  title="下一页 · Page Down" @mousedown.prevent @click="turnPage(1)">›</button>
        </div>
      </aside>
      <p class="sub" id="reward-guide">
        <span>按数字键 <kbd v-for="n in offers.length" :key="n">{{ n }}</kbd> 或点击选择</span>
        <i aria-hidden="true"></i>
        <span v-if="pages > 1"><kbd>PgUp</kbd> <kbd>PgDn</kbd> 翻看共鸣</span>
        <span v-else-if="maxLinks">移动鼠标或按 <kbd>←</kbd> <kbd>→</kbd> 预览共鸣</span>
        <span v-else>选择后可按 <kbd>Esc</kbd> 暂停并编排法杖</span>
      </p>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { bridge } from "../game/bridge";
import { describeReward } from "../game/rewards";
import RewardDiagram from "./battleHud/RewardDiagram.vue";
import BloomSeal from "./draft/BloomSeal.vue";
import GiftSeal from "./draft/GiftSeal.vue";
import { dyes } from "./draft/ink";
import { hud } from "./hud";

const deck = ref<HTMLDivElement | null>(null);
const details = ref<HTMLElement>();
const offers = computed(() => hud.offer.map(describeReward));
const maxLinks = computed(() => Math.max(0, ...offers.value.map(offer => offer.links?.length ?? 0)));
const inspected = ref(0);
const page = ref(0);
const preview = computed(() => offers.value[inspected.value]);
const pages = computed(() => Math.ceil((preview.value?.links?.length ?? 0) / 2));
const pageLinks = computed(() => preview.value?.links?.slice(2 * page.value, 2 * page.value + 2) ?? []);

function inspect(index: number) {
  inspected.value = index;
  page.value = 0;
}
function inspectPointer(event: PointerEvent) {
  // Keep the card whose effects we show and the card Enter would pick in sync.
  if (maxLinks.value && event.pointerType === "mouse" && event.currentTarget instanceof HTMLButtonElement &&
      event.currentTarget !== document.activeElement) event.currentTarget.focus({ preventScroll: true });
}
function retainFocus(event: MouseEvent) {
  if (event.target instanceof Element && !event.target.closest("button")) event.preventDefault();
}
async function turnPage(delta: number) {
  if (pages.value <= 1) return;
  page.value = (page.value + delta + pages.value) % pages.value;
  await nextTick();
  details.value?.scrollIntoView({ block: "nearest" });
}
// Also watch the element for a restored level-up, where the offer can predate mount.
// Reading IDs instead of the array avoids stealing arrow-key focus on HUD updates.
watch([deck, () => hud.phase === "levelup" ? hud.level + "|" + hud.offer.map(item => item.id).join("|") : ""],
  ([container, ids]) => {
    if (!ids || !container) return;
    inspect(0);
    const overlay = container.closest<HTMLElement>(".overlay");
    if (overlay) overlay.scrollTop = 0;
    container.querySelector<HTMLButtonElement>(".card")?.focus({ preventScroll: true });
  }, { flush: "post" });

// 读档后、焦点被浏览器移走时，仍让 Tab/方向键能回到候选卡片上。
function returnToDeck(event:KeyboardEvent) {
  const container=deck.value;
  if (!container || hud.phase!=="levelup" || event.defaultPrevented || event.isComposing ||
      event.altKey || event.ctrlKey || event.metaKey || !["Tab","ArrowLeft","ArrowRight","ArrowUp","ArrowDown"].includes(event.key)) return;
  if (event.target instanceof Element && (container.closest(".overlay")?.contains(event.target) ||
      event.target.closest('input,textarea,select,dialog,[role="dialog"],[contenteditable="true"]'))) return;
  const cards=container.querySelectorAll<HTMLButtonElement>(".card");
  const choice=cards[event.shiftKey || event.key==="ArrowLeft" || event.key==="ArrowUp" ? cards.length-1 : 0];
  if (!choice) return;
  event.preventDefault();
  event.stopPropagation();
  choice.focus({preventScroll:true});
}
onMounted(()=>document.addEventListener("keydown",returnToDeck,true));
onBeforeUnmount(()=>document.removeEventListener("keydown",returnToDeck,true));

function pick(id: string) {
  if (hud.phase === "levelup") bridge.actions?.pickUpgrade(id);
}
function navigate(event: KeyboardEvent) {
  if (event.altKey || event.metaKey || event.ctrlKey) return;
  if (event.key === " " || event.key === "Shift" || event.key === "Enter") {
    event.stopPropagation();
    if (event.repeat) event.preventDefault();
    return;
  }
  if (pages.value > 1 && (event.key === "PageDown" || event.key === "PageUp")) {
    event.preventDefault();
    event.stopPropagation();
    turnPage(event.key === "PageDown" ? 1 : -1);
    return;
  }
  const keys = ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Tab"];
  if (!keys.includes(event.key)) return;
  const cards = Array.from(deck.value?.querySelectorAll<HTMLButtonElement>(".card") ?? []);
  if (cards.length === 0) return;
  event.preventDefault();
  event.stopPropagation();
  const reverse = event.shiftKey || event.key === "ArrowLeft" || event.key === "ArrowUp";
  const i = cards.findIndex(card => card === document.activeElement);
  const start = i < 0 && reverse ? 0 : i;
  cards[(start + cards.length + (reverse ? -1 : 1)) % cards.length].focus();
}
</script>

<style scoped>
.overlay {
  --rail: 0px;
  --display: var(--sw-display);
  --sans: var(--sw-body);
  position: absolute;
  inset: 0 var(--rail) 0 0;
  z-index: 20;
  overflow: auto;
  overscroll-behavior: contain;
  pointer-events: auto;
  display: flex;
  color: var(--sw-paper);
  text-align: center;
  background: #020b1273;
}
.overlay::before {
  position: fixed;
  inset: 0 var(--rail) 0 0;
  z-index: -1;
  content: "";
  background: radial-gradient(ellipse at 50% 39%, #15333d70, #030c17b0 67%, #010712dc);
  backdrop-filter: blur(4px);
  pointer-events: none;
}
/* The optional statistics panel occupies the right-hand HUD column. */
.overlay.measured { --rail: calc(clamp(193px, 20vw, 252px) + clamp(10px, 1.35vw, 20px) + 9px); }
.dialog {
  width: min(94%, 1072px);
  flex: none;
  margin: auto;
  padding-block: clamp(15px, 3.2vh, 36px);
  font-family: var(--serif, serif);
  container: rewards / inline-size;
}
.heading { margin-bottom: clamp(18px, 3.5vh, 35px); color: #fff1d5; text-shadow: 0 3px 18px #031017; }
.rank {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 1em;
  font-weight: 700;
  letter-spacing: .16em;
  color: var(--sw-gold);
  font-size: clamp(13px, 1.5vw, 17px);
}
.rank i {
  position: relative;
  width: clamp(48px, 9vw, 116px);
  height: 1px;
  background: linear-gradient(90deg, transparent, #e7bc70);
}
.rank i:last-child { transform: rotate(180deg); }
.rank i::after {
  content: "";
  position: absolute;
  top: -3px;
  right: 0;
  width: 7px;
  height: 7px;
  border: 1px solid #ffdfa2;
  transform: rotate(45deg);
  box-shadow: -4px 4px 0 -2px #ffdfa2;
}
h2 {
  font: 700 clamp(27px, 3.45vw, 44px)/1.17 var(--display, serif);
  letter-spacing: .09em;
  margin: .18em 0 0;
}
.cards {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: clamp(10px, 2.1cqi, 24px);
  justify-content: center;
}
.cards[data-count="1"] { grid-template-columns: minmax(0, 342px); }
.cards[data-count="2"] { grid-template-columns: repeat(2, minmax(0, 342px)); }
.card {
  --metal: #c09253;
  --edge: 19px 5px;
  --inset: 14px 2px 0 0;
  position: relative;
  display: flex;
  flex-direction: column;
  min-width: 0;
  border: 1px solid var(--metal);
  border-radius: var(--edge);
  padding: 4px;
  background: linear-gradient(151deg, #fff1b3, #ab7542 12%, #5a381d 29%, #bb854f 51%, #38291e 78%, #cf9e64);
  box-shadow: 0 16px 25px #01070c85, inset 0 0 0 2px #071923;
  color: inherit;
  text-align: left;
  font-size: clamp(14px, 1.54cqi, 16.5px);
  font-family: inherit;
  cursor: pointer;
  transition: transform .21s var(--sw-ease), box-shadow .21s var(--sw-ease);
  scroll-margin-block: 12px;
}
.card[data-family="hero"] { --edge: 10px 10px 25px 25px; --inset: 6px 6px 0 0; }
.card[data-family="potion"] { --edge: 29px 29px 9px 9px; --inset: 25px 25px 0 0; }
.card[data-family="talent"] { --edge: 5px 22px 5px 15px; --inset: 1px 18px 0 0; }
.card[data-family="skill"] { --edge: 7px 24px; --inset: 3px 20px 0 0; }
.card[data-family="evolution"] { --edge: 20px; --inset: 16px 16px 0 0; }
.dialog:not(.linked) .card:is(:hover, :focus-visible), .card.inspecting {
  --metal: var(--ink);
  z-index: 1;
  outline: 2px solid var(--ink);
  outline-offset: 3px;
  transform: translateY(-5px);
  box-shadow: 0 12px 36px color-mix(in srgb, var(--ink) 24%, #02071199), inset 0 0 0 2px #331e12;
}
.card:focus-visible .key, .card.inspecting .key {
  background: var(--ink);
  color: var(--sw-ink);
  border-color: #ffe09c;
  text-shadow: none;
}
.card:active { transform: translateY(-1px); }
@media (prefers-reduced-motion: no-preference){
  .dialog .cards button.card:enabled:active { transform:translateY(1px) scale(.979);transition:transform .055s ease-out;filter:brightness(1.12) }
}
.panorama {
  position: relative;
  isolation: isolate;
  display: block;
  flex: none;
  width: 100%;
  aspect-ratio: 2.22;
  overflow: hidden;
  border-radius: var(--inset);
  background: #111a2a;
}
.etch {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  transition: transform .45s ease;
}
.card:is(:hover, :focus-visible) .etch { transform: scale(1.048); }
.panorama::after {
  position: absolute;
  inset: 0;
  content: "";
  background: linear-gradient(121deg, transparent 34%, #fff5c632 50%, transparent 65%) 150% 0 / 300% 100% no-repeat;
  box-shadow: inset 0 -14px 18px -11px #030e1f, inset 0 1px 0 #f0dda65e;
  transition: background-position .6s ease-out;
  pointer-events: none;
}
.card:is(:hover, :focus-visible) .panorama::after { background-position: -50% 0; }
.key, .cost {
  position: absolute;
  font-weight: 700;
  color: #ffe1a7;
  text-shadow: 0 1px 2px #000;
  background-color: #06101cde;
}
.key {
  display: grid;
  place-items: center;
  left: .81em;
  top: 0;
  width: 1.54em;
  height: 2.05em;
  padding-bottom: .29em;
  font: 700 1.21em/1 Georgia, serif;
  background: linear-gradient(145deg, #322331, #07111ee8 60%);
  border-inline: 1px solid #ebc47dcc;
  clip-path: polygon(0 0, 100% 0, 100% 100%, 50% 81%, 0 100%);
}
.cost {
  right: .74em;
  top: .72em;
  padding: .17em .59em;
  border: 1px solid #ebc47d77;
  border-radius: 4px 9px;
  font: 600 max(12px,.85em)/1.48 var(--sans, sans-serif);
  white-space: nowrap;
}
.body {
  display: flex;
  flex-direction: column;
  flex: 1;
  width: 100%;
  padding: 1.05em 1.16em .95em;
  background:
    radial-gradient(ellipse at 2% -8%, color-mix(in srgb, var(--ink) 18%, transparent), transparent 66%),
    radial-gradient(ellipse at 97% 110%, color-mix(in srgb, var(--ink) 9%, transparent), transparent 57%),
    linear-gradient(151deg, #102630, #08171f 68%, #0b1820);
  border: 1px solid #f5db9b3d;
  border-top: 1px solid var(--metal);
  border-radius: inherit;
  border-top-left-radius: 0;
  border-top-right-radius: 0;
}
.identity {
  display: grid;
  align-items: center;
  grid-template-columns: 3.38em minmax(0, 1fr);
  gap: .18em .75em;
}
.icon-setting {
  grid-row: 1 / 3;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  min-width: 0;
  place-items: center;
  filter: drop-shadow(0 3px 3px #0009);
}
.gift-seal { width: 100%; height: auto; }
.icon {
  width: 3.2em;
  height: 3.2em;
  padding: .13em;
  border: 1px solid var(--metal);
  border-radius: 31% 13%;
  background: #091421;
  object-fit: contain;
}
.badge {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: .1em .52em;
  font: 600 max(12px,.85em)/1.3 var(--sans, sans-serif);
  letter-spacing: .045em;
  color: var(--ink);
}
.badge i, .sub i {
  width: 4px;
  height: 4px;
  background: currentColor;
  transform: rotate(45deg);
}
.name {
  font: 700 1.55em/1.2 var(--display, serif);
  text-wrap: balance;
  text-shadow: 0 1px 2px #0008;
}
.desc {
  margin: .9em 0 1em;
  font: 400 1em/1.6 var(--sans, sans-serif);
  color: #e0e9e6;
  text-wrap: pretty;
}
.forecast {
  display: flex;
  align-items: center;
  gap: .55em;
  margin-top: auto;
  padding-top: .78em;
  position: relative;
  font: 600 .92em/1.5 var(--sans, sans-serif);
  color: #f8d898;
  font-variant-numeric: tabular-nums;
}
.forecast::before {
  content: "";
  position: absolute;
  top: 0;
  left: 0;
  width: 100%;
  height: 1px;
  background: linear-gradient(to right, #e6ba7159, #ffe1a985 60%, #e6ba710a);
}
.forecast svg { flex: 0 0 1.16em; height: 1.16em; fill: currentColor; }
/* Reserve the recipe line only when another card actually has one. */
@container rewards (min-width: 676px) {
  .cards:has(.pairing,.awakens) .forecast:last-child { margin-bottom: 1.76em; }
}
.awakens, .pairing {
  display: flex;
  align-items: center;
  gap: .5em;
  margin-top: .38em;
  font: 500 max(12px, .87em)/1.46 var(--sans, sans-serif);
  color: #bcd5d4;
}
.awakens {
  background: linear-gradient(90deg, transparent, color-mix(in srgb, var(--tone) 11%, transparent) 15%, transparent);
  color: #f9eace;
}
.awakens strong, .awakens .bloom-seal, .thread strong { color: var(--tone); }
.awakens strong { font: 700 1.18em/1.35 var(--serif, serif); letter-spacing: .045em; }
.awakens b { color: #fff1bf; font: 700 1.13em Georgia, serif; }
.link-preview {
  display: flex;
  align-items: center;
  gap: .9em;
  min-height: 4.6em;
  margin-top: 1.1em;
  padding: .55em 1.15em;
  background:
    radial-gradient(ellipse at 10% 5%, #487e7e38, transparent 62%),
    linear-gradient(110deg, #0b1b28f2, #0d1e29ea 80%, #142c35dc);
  border-block: 1px solid #e9bd7270;
  box-shadow: 0 9px 17px #01060d5c, inset 0 3px #09161b9c;
  font: 500 clamp(13px, 1.36cqi, 15px)/1.48 var(--sans, sans-serif);
  color: #ecf3ed;
  text-align: left;
  overflow-wrap: anywhere;
}
/* Reserve the space for two wrapped entries so switching previews keeps the cards still. */
.link-preview.paired { min-height: 8.3em; }
#reward-links { min-width: 0; flex: 1; }
.thread {
  display: grid;
  grid-template-columns: minmax(7.7em, .52fr) 1fr 1.7fr;
  align-items: center;
  gap: .1em 1em;
  padding-block: .25em;
}
.thread + .thread { border-top: 1px solid #99d3cd38; }
.thread strong, .future, .pages { display: flex; align-items: center; gap: .5em; }
.thread strong, .future strong { font: 700 1.13em/1.38 var(--serif, serif); }
.thread .bloom-seal { width: 1.45em; height: 1.45em; }
.recipe { color: #f5d5a1; }
.future { gap: .64em; margin: 0; justify-content: center; flex-wrap: wrap; }
.future strong { color: #ffddaa; }
.pages { color: #ffe4a6; font-variant-numeric: tabular-nums; }
.pages button {
  width: 1.28em;
  height: 1.36em;
  padding: 0 0 .16em;
  border-radius: 9px 3px;
  border: 1px solid #dbb56b92;
  background: #172d3b;
  color: inherit;
  font: 700 1.65em/1 Georgia, serif;
  cursor: pointer;
}
.pages button:is(:hover, :focus-visible) { background: #365565; border-color: #ffe4a6; }
.pages button:active { background: var(--sw-gold); color: var(--sw-ink); }
.linked .sub { margin-top: 1em; }
.sub kbd + kbd { margin-left: .28em; }
.sub {
  display: flex;
  justify-content: center;
  align-items: center;
  gap: .9em;
  flex-wrap: wrap;
  color: #e4e6dc;
  margin: 1.9em 0 0;
  font: 400 clamp(12px, 1.35cqi, 15px)/1.6 var(--sans, sans-serif);
}
.sub i { color: #e4bf75; }
kbd {
  font: 600 .96em/1.3 Georgia, serif;
  border-radius: 3px;
  border: 1px solid #d9c59b87;
  background: #0917239c;
  color: #ffe5aa;
  padding: .1em .4em;
}
@media (max-width: 780px) {
  .overlay.measured { --rail: calc(min(42vw, 174px) + 18px); }
}
@media (max-height: 745px) {
  .linked { padding-block: 14px; }
  .linked .heading { display: flex; justify-content: center; align-items: center; gap: 1em; margin-bottom: 18px; }
  .linked .rank i { width: 2.6em; }
  .linked h2 { margin: 0; font-size: 28px; }
}
@media (max-height: 650px) {
  .dialog { padding-block: 12px; }
  .heading { margin-bottom: 16px; }
  h2 { font-size: 28px; }
  .panorama { max-height: 21vh; }
  .sub { margin-top: 1.12em; }
  .body { padding-block: .73em; }
  .desc { margin-block: .63em .81em; }
  .forecast { padding-top: .58em; }
  .linked h2 { font-size: 25px; }
  .linked .card { font-size: 14px; }
  .linked .desc { margin-block: .48em .61em; line-height: 1.48; }
  .linked .sub { margin-top: .62em; }
  .link-preview { margin-top: .73em; padding: .33em .77em; font-size: 13px; min-height: 4.3em; }
  .link-preview.paired { min-height: 7.9em; }
}
@media (max-height: 590px) {
  .linked .body { padding-block: .62em; }
  .measured .linked .card { font-size: 13px; }
}
@media (max-height: 480px) {
  .heading { display: flex; align-items: center; justify-content: center; gap: .8em; }
  .rank i { display: none; }
  h2 { font-size: 21px; margin: 0; }
  .card { font-size: 13px; }
  .panorama { max-height: 18vh; }
  .body { padding-block: .5em; }
  .sub { margin-top: .72em; }
}
@container rewards (max-width: 840px) {
  .body { padding-inline: .74em; }
  .identity { grid-template-columns: 2.86em minmax(0, 1fr); gap: .23em .5em; }
  .icon { width: 2.72em; height: 2.72em; }
  .badge { font-size: 12px; letter-spacing: 0; }
  .name { font-size: 1.39em; }
  .thread { grid-template-columns: minmax(8em, 1fr) 1.6fr; gap: .15em .7em; }
  .thread strong { font-size: 1.04em; }
  .thread .recipe { grid-column: 1; font-size: 12px; }
  .thread > span:last-child { grid-area: 1 / 2 / 3 / 3; }
  .link-preview.paired { min-height: 9em; }
}
@container rewards (max-width: 675px) {
  .card { font-size: 13px; padding: 3px; }
  .identity { grid-template-columns: 2.38em minmax(0, 1fr); gap: .23em .42em; }
  .icon { width: 2.33em; height: 2.33em; }
  .name { font-size: 1.25em; }
  .badge { gap: .12em .29em; font-size: 12px; }
  .body { padding-inline: .62em; }
  .forecast { gap: .35em; font-size: 12px; }
  .forecast svg { flex-basis: 1em; }
  .cost { font-size: 12px; right: .5em; top: .54em; }
  .sub { gap: .48em; }
}
@container rewards (max-width: 533px) {
  .cards[data-count] { grid-template-columns: 1fr; gap: 12px; }
  .card { flex-direction: row; }
  .panorama { width: 27%; max-height: none; aspect-ratio: auto; border-radius: 12px 0 0 8px; }
  .body { min-width: 0; width: auto; border-width: 0 0 0 1px; border-bottom-left-radius: 0; }
  .desc { margin-block: .42em .57em; line-height: 1.45; }
  .key { left: .36em; font-size: 13px; }
  .cost { top: auto; right: 50%; transform: translateX(50%); bottom: .48em; padding: .1em .33em; }
  .sub { flex-direction: column; }
  .sub i { display: none; }
  .linked .heading { flex-direction: column; gap: .36em; }
  .link-preview { flex-direction: column; gap: .3em; }
  .thread { display: flex; gap: .22em .7em; flex-wrap: wrap; }
  .thread > span:last-child { width: 100%; }
}
@container rewards (max-width: 332px) {
  .identity { grid-template-columns: 2.15em minmax(0, 1fr); }
  .icon { width: 2.05em; height: 2.05em; }
  .rank i { display: none; }
  .card { --edge: 9px; }
  .cost { font-size: 11px; }
}
@container rewards (max-width: 268px) {
  .card { flex-direction: column; }
  .panorama { width: 100%; height: 73px; border-radius: 7px 7px 0 0; }
  .cost { top: .45em; right: .5em; bottom: auto; transform: none; }
  h2 { font-size: 20px; }
}
@media (prefers-reduced-motion: reduce) {
  .card, .etch, .panorama::after { transition: none; }
  .dialog:not(.linked) .card:is(:hover, :focus-visible), .card.inspecting,
  .card:is(:hover, :focus-visible) .etch { transform: none; }
}
</style>
