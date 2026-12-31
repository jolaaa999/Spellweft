<template>
  <section v-if="hud.phase === 'levelup'" class="overlay" :class="{ measured: hud.perfVisible }"
      role="dialog" aria-modal="true" aria-labelledby="reward-title" aria-describedby="reward-guide"
      @pointerdown.stop @keydown="navigate">
    <div class="dialog" :class="{ linked: hasDetails }" @mousedown="retainFocus">
      <header class="heading">
        <div class="title">
          <div class="rank" :aria-label="'当前等级 ' + hud.level">
            <svg viewBox="0 0 68 68" aria-hidden="true" focusable="false">
              <path fill="#143038" d="M34 3 58 16 64 37 50 58 34 65 18 58 4 37 10 16Z" />
              <circle cx="34" cy="34" r="25" stroke-width=".8" />
              <path fill="#ebc580" stroke="none" d="M34 0 38 6 34 13 30 6ZM34 55 38 62 34 68 30 62ZM0 34 5 30 11 34 5 38ZM57 34 63 30 68 34 63 38Z" />
            </svg>
            <span>等级</span><b>{{ hud.level }}</b>
          </div>
          <h2 id="reward-title">选择一项奖励</h2>
        </div>
        <WandPreview :offer="preview" />
      </header>
      <div ref="deck" class="cards" :data-count="offers.length" :data-lines="lines">
        <button
          v-for="(offer, index) in offers" :key="offer.id" type="button" class="card" :style="offer.style"
          :data-family="offer.trait?.family ?? (offer.id.startsWith('upgrade.spell.') ? 'spell' : 'gear')"
          :data-motif="offer.trait?.motif" :data-reward="offer.id"
          :class="{ inspecting: index === inspected }"
          :aria-describedby="hasDetails && index === inspected ? 'reward-links' : undefined"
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
              <span class="name">{{ offer.name }}</span>
              <span class="badge">
                <span>{{ offer.trait ? offer.type : offer.element }}</span>
                <i aria-hidden="true"></i>
                <span>{{ offer.trait ? offer.cost : offer.type }}</span>
              </span>
            </span>
            <span class="desc">{{ offer.description }}</span>
            <span class="outcome">
              <span v-if="offer.forecast" class="forecast" :class="{ stowed: offer.spellSlot === -1 }">
                <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                  <path d="M12 1Q13 11 23 12Q13 13 12 23Q11 13 1 12Q11 11 12 1Z" />
                  <path d="M4 4L9 7L7 9ZM20 4L17 9L15 7ZM20 20L15 17L17 15ZM4 20L7 15L9 17Z" />
                </svg>
                <span>{{ offer.forecast }}</span>
              </span>
              <span v-if="lines" class="choices">
                <span v-if="offer.path.active.length" class="awakens"
                      :style="{ '--tone': dyes[offer.path.active[0].element][3] }">
                  <BloomSeal :tier="3" />
                  点亮 <strong>{{ offer.path.active[0].name }}</strong>
                  <b v-if="offer.path.active.length > 1" :aria-label="'另有 ' + (offer.path.active.length - 1) + ' 条共鸣'">
                    +{{ offer.path.active.length - 1 }}
                  </b>
                </span>
                <span v-if="offer.path.pending" class="pairing">
                  <BloomSeal :tier="0" />
                  <span>{{ offer.path.pending.name }} <span class="need">{{ offer.path.pending.missing }}</span></span>
                </span>
                <span v-else-if="offer.path.hint" class="pairing">
                  <BloomSeal :tier="0" />{{ offer.path.hint }}
                </span>
              </span>
            </span>
          </span>
        </button>
      </div>
      <aside v-if="hasDetails && preview" ref="details" class="link-preview"
             :class="{ paired }" aria-label="共鸣预览">
        <div id="reward-links" aria-live="polite" aria-atomic="true">
          <div v-for="{ link, pending } in visible.rows" :key="link.id"
               :class="['entry', pending ? 'future' : 'thread']"
               :data-link="link.id" :style="{ '--tone': dyes[link.element][3] }">
            <div class="link-name">
              <BloomSeal :tier="pending ? 0 : 3" />
              <div>
                <span>{{ pending ? "搭配目标" : "选择即点亮" }}</span>
                <strong>{{ link.name }}</strong>
              </div>
            </div>
            <div class="formula">
              <span class="recipe">{{ link.recipe }}</span>
              <span v-if="pending" class="missing">{{ link.missing }}</span>
            </div>
            <span class="effect">{{ link.description }}</span>
          </div>
          <p v-if="!visible.rows.length" class="standalone">
            <strong>{{ preview.name }}</strong>
            {{ preview.path.hint || (preview.spellSlot === -1 ? "先放入背包，战斗中按 Tab 编排法杖" : "本次选择不会点亮新的共鸣") }}
          </p>
        </div>
        <div v-if="visible.count > 1" class="pages">
          <button type="button" tabindex="-1" aria-keyshortcuts="PageUp" aria-label="上一页共鸣"
                  title="上一页 · Page Up" @mousedown.prevent @click="turnPage(-1)">
            <svg viewBox="0 0 20 20" aria-hidden="true"><path d="m13 4-6 6 6 6" /></svg>
          </button>
          <span>{{ visible.current + 1 }} / {{ visible.count }}</span>
          <button type="button" tabindex="-1" aria-keyshortcuts="PageDown" aria-label="下一页共鸣"
                  title="下一页 · Page Down" @mousedown.prevent @click="turnPage(1)">
            <svg viewBox="0 0 20 20" aria-hidden="true"><path d="m7 4 6 6-6 6" /></svg>
          </button>
        </div>
      </aside>
      <div class="sub" id="reward-guide">
        <span>按数字键 <kbd v-for="n in offers.length" :key="n">{{ n }}</kbd> 或点击选择</span>
        <span class="keys">
          <kbd>←</kbd> <kbd>→</kbd> 预览
          <kbd>Enter</kbd> 选择
        </span>
        <span v-if="visible.count > 1"><kbd>PgUp</kbd> <kbd>PgDn</kbd> 翻看共鸣</span>
        <span v-else-if="!hasDetails">选好后可按 <kbd>Tab</kbd> 编排法杖</span>
        <div v-if="offers.length > 1" class="touch-preview">
          <button type="button" tabindex="-1" aria-label="预览上一项奖励" @mousedown.prevent @click="move(-1)">上一项</button>
          预览
          <button type="button" tabindex="-1" aria-label="预览下一项奖励" @mousedown.prevent @click="move(1)">下一项</button>
        </div>
      </div>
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
import WandPreview from "./draft/WandPreview.vue";
import { previewRows, rewardPath } from "./draft/choice";

const deck = ref<HTMLDivElement | null>(null);
const details = ref<HTMLElement>();
const offers = computed(() => hud.offer.map(item => ({ ...describeReward(item), path: rewardPath(item) })));
const lines = computed(() => Math.max(0, ...offers.value.map(({ path }) =>
  Number(path.active.length > 0) + Number(!!(path.pending || path.hint)))));
const hasDetails = computed(() => offers.value.some(item => item.path.rows.length));
const compact = ref(false);
const paired = computed(() => !compact.value && offers.value.some(item => item.path.rows.length > 1));
const inspected = ref(0);
const page = ref(0);
const preview = computed(() => offers.value[inspected.value]);
const visible = computed(() => preview.value
  ? previewRows(preview.value.path, page.value, compact.value ? 1 : 2)
  : { count: 0, current: 0, rows: [] });

// 矮窗按一条一页显示，左右切牌时预留相同高度。性能栏开关也可能改变可用宽度。
watch(deck, (holder, _, clean) => {
  const overlay = holder?.closest<HTMLElement>(".overlay");
  if (!holder || !overlay) return;
  const measure = () => {
    const next = overlay.clientHeight < 735 || holder.clientWidth < 926;
    if (compact.value !== next) {
      page.value = 0;
      compact.value = next;
    }
  };
  measure();
  if (typeof ResizeObserver !== "undefined") {
    const observer = new ResizeObserver(measure);
    observer.observe(overlay);
    observer.observe(holder);
    clean(() => observer.disconnect());
  }
}, { flush: "post" });

function inspect(index: number) {
  inspected.value = index;
  page.value = 0;
}
function inspectPointer(event: PointerEvent) {
  // Keep the card whose effects we show and the card Enter would pick in sync.
  if (event.pointerType === "mouse" && event.currentTarget instanceof HTMLButtonElement &&
      event.currentTarget !== document.activeElement) event.currentTarget.focus({ preventScroll: true });
}
function retainFocus(event: MouseEvent) {
  if (event.target instanceof Element && !event.target.closest("button")) event.preventDefault();
}
async function turnPage(delta: number) {
  if (visible.value.count <= 1) return;
  page.value = (visible.value.current + delta + visible.value.count) % visible.value.count;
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
  if (event.altKey || event.metaKey || event.ctrlKey || event.isComposing || event.defaultPrevented) return;
  if (event.key === " " || event.key === "Shift" || event.key === "Enter") {
    event.stopPropagation();
    if (event.repeat) event.preventDefault();
    return;
  }
  if (visible.value.count > 1 && (event.key === "PageDown" || event.key === "PageUp")) {
    event.preventDefault();
    event.stopPropagation();
    turnPage(event.key === "PageDown" ? 1 : -1);
    return;
  }
  const keys = ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Tab"];
  if (!keys.includes(event.key)) return;
  event.preventDefault();
  event.stopPropagation();
  const reverse = event.shiftKey || event.key === "ArrowLeft" || event.key === "ArrowUp";
  move(reverse ? -1 : 1);
}

function move(delta: number) {
  const cards = deck.value?.querySelectorAll<HTMLButtonElement>(".card");
  if (!cards?.length) return;
  cards[(inspected.value + delta + cards.length) % cards.length].focus();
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
  scrollbar-color: #ae9165 #071721;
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
  width: min(94%, 1104px);
  flex: none;
  margin: auto;
  padding-block: clamp(13px, 2.5vh, 36px);
  font-family: var(--serif, serif);
  container: rewards / inline-size;
}
.heading, .title {
  display: flex;
  align-items: center;
  gap: 1em;
}
.heading {
  justify-content: space-between;
  margin-bottom: clamp(16px, 2.8vh, 30px);
  padding: 0 .2em clamp(10px, 1.9vh, 19px);
  position: relative;
  color: #fff1d5;
}
.heading::after, .outcome::before {
  content: "";
  position: absolute;
  inset: auto 0 0;
  height: 1px;
  background: linear-gradient(90deg, #e3be7561, #ffdc9eaa 28%, #e3be752e);
}
.rank {
  display: grid;
  justify-items: center;
  align-content: center;
  position: relative;
  width: clamp(56px, 6.55cqi, 72px);
  aspect-ratio: 1;
  font: 500 12px/1.12 var(--sans);
  color: #ffdb91;
  isolation: isolate;
}
.rank svg { position: absolute; inset: 0; width:100%; height:100%; z-index:-1; fill:none; stroke:#edc47b; stroke-width:1.4; }
.rank b { font: 700 clamp(19px,2.03cqi,24px)/1 Georgia,serif; color: #fff4cf; }
h2 {
  font: 700 clamp(28px, 3.55cqi, 42px)/1.25 var(--display, serif);
  letter-spacing: .065em;
  margin: 0;
  white-space: nowrap;
}
.cards {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: clamp(10px, 1.88cqi, 24px);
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
  font-size: clamp(14px, 1.47cqi, 16.5px);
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
.card:focus-visible, .card.inspecting {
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
  max-height: 19.5vh;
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
.card.inspecting .etch { transform: scale(1.048); }
.panorama::after {
  position: absolute;
  inset: 0;
  content: "";
  background: linear-gradient(121deg, transparent 34%, #fff5c632 50%, transparent 65%) 150% 0 / 300% 100% no-repeat;
  box-shadow: inset 0 -14px 18px -11px #030e1f, inset 0 1px 0 #f0dda65e;
  transition: background-position .6s ease-out;
  pointer-events: none;
}
.card.inspecting .panorama::after { background-position: -50% 0; }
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
  padding: .9em 1.09em .83em;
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
.badge i {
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
  margin: .72em 0 .85em;
  font: 400 1em/1.52 var(--sans, sans-serif);
  color: #e0e9e6;
  text-wrap: pretty;
}
.outcome { display: grid; margin-top: auto; padding-top: .68em; position:relative; }
.outcome::before { top:0; bottom:auto; }
.forecast, .awakens, .pairing, .link-name, .pages, .sub, .standalone {
  display: flex;
  align-items: center;
}
.forecast {
  gap: .52em;
  font: 600 .94em/1.46 var(--sans, sans-serif);
  color: #ffe0a2;
  font-variant-numeric: tabular-nums;
}
.forecast.stowed { color: #ffb18d; }
.forecast svg { flex: 0 0 1.25em; height: 1.25em; fill: currentColor; }
.choices {
  display: flex;
  flex-direction: column;
  margin-top: .33em;
  font: 500 max(12px,.86em)/1.5 var(--sans);
}
.cards[data-lines="1"] .choices { min-height: 1.77em; }
.cards[data-lines="2"] .choices { min-height: 3.54em; }
.awakens, .pairing { gap: .55em; min-height: 1.77em; }
.choices .bloom-seal { width: 1.44em; height: 1.44em; }
.awakens { color: #fbebc5; }
.awakens strong, .awakens .bloom-seal { color: var(--tone); }
.awakens strong { font: 700 1.17em/1.4 var(--display); letter-spacing: .035em; }
.awakens b { color: #fff1bf; font: 700 1.1em/1 Georgia,serif; }
.pairing { color: #c3d6d9; }
.need { color: #cfede9; }
.need::before { content: ""; display:inline-block; vertical-align:middle; margin-inline:.1em .39em; height:.8em; width:1px; background:#8ab6b190; }
.link-preview {
  display: flex;
  align-items: center;
  gap: 1.15em;
  min-height: 4.7em;
  margin-top: 1.07em;
  padding: .47em 1.15em;
  background: linear-gradient(98deg,#132f38f5,#0e1f2df7 57%,#081c27e8);
  border-block: 1px solid #e9bd7270;
  font: 500 clamp(13px, 1.33cqi, 15px)/1.46 var(--sans);
  color: #e8eeeb;
  text-align: left;
  overflow-wrap: anywhere;
}
.link-preview.paired { min-height: 9.95em; }
#reward-links { min-width: 0; flex: 1; }
.entry {
  display: grid;
  grid-template-columns: minmax(9.4em,.72fr) 1.24fr 1.93fr;
  align-items: center;
  gap: .16em 1.22em;
  padding-block: .33em;
}
.entry + .entry { border-top: 1px solid #99d3cd38; }
.link-name { gap: .67em; color: var(--tone); }
.link-name .bloom-seal { width: 2.3em; height: 2.3em; }
.link-name > div, .formula { display: grid; gap: .15em; }
.link-name span { font-size: max(12px,.86em); color: #dbe9dc; }
.link-name strong, .standalone strong { font: 700 1.21em/1.34 var(--display); }
.recipe { color: #ffe0aa; }
.future .link-name, .future .recipe { color:#d7e5df; }
.future .effect { color: #c5d7da; }
.missing { color:#ffdc93; font-weight: 600; }
.standalone { gap: .64em; margin: 0; justify-content: center; flex-wrap: wrap; }
.standalone strong { color: #ffddaa; }
.pages { color: #ffe4a6; font-variant-numeric: tabular-nums; gap: .57em; white-space: nowrap; }
.pages button, .touch-preview button {
  display: grid;
  place-items: center;
  min-width: 34px;
  min-height: 34px;
  padding: .23em;
  border-radius: 9px 3px;
  border: 1px solid #dbb56b92;
  background: #172d3b;
  color: inherit;
  font: inherit;
  cursor: pointer;
}
.pages svg { width:1.3em; height:1.3em; fill:none; stroke: currentColor; stroke-width: 1.85; }
.pages button:is(:hover, :focus-visible), .touch-preview button:is(:hover, :focus-visible) {
  background:#365565;
  border-color:#ffe4a6;
}
.pages button:active, .touch-preview button:active { background: var(--sw-gold); color: var(--sw-ink); }
.sub {
  justify-content: center;
  gap: .47em 1.75em;
  flex-wrap: wrap;
  color: #e4e6dc;
  margin: 1.15em 0 0;
  font: 400 clamp(12px, 1.32cqi, 15px)/1.6 var(--sans);
}
.sub kbd + kbd { margin-left:.23em; }
kbd {
  font: 600 .96em/1.3 Georgia, serif;
  border-radius: 3px;
  border: 1px solid #d9c59b87;
  background: #0917239c;
  color: #ffe5aa;
  padding: .1em .37em;
}
.touch-preview { display:none; }
@media (pointer:coarse) {
  .touch-preview { display:flex; align-items:center; gap:.6em; }
  .touch-preview button { padding:.25em .84em; }
  .sub .keys { display:none; }
}
@media (max-width:780px) {
  .overlay.measured { --rail: calc(min(42vw, 174px) + 18px); }
}
@media (max-height:760px) {
  .dialog { padding-block:14px; }
  .rank { width:57px; }
  h2 { font-size:32px; }
  .heading { margin-bottom:18px; padding-bottom:10px; }
  .desc { margin-block:.61em .68em; }
  .sub { margin-top:.86em; }
}
@media (max-height:660px) {
  .dialog { padding-block:12px; }
  .title { gap:.77em; }
  h2 { font-size:27px; }
  .rank { width:50px; }
  .rank b { font-size:17px; }
  .card { font-size:14px; }
  .heading { margin-bottom:15px; padding-bottom:8px; }
  .panorama { max-height: 18vh; }
  .body { padding-block:.73em; }
  .desc { margin-block:.5em .65em; line-height:1.45; }
  .outcome { padding-top:.55em; }
  .sub { margin-top:.65em; }
  .link-preview { margin-top:.75em; padding:.25em .8em; min-height:4.3em; font-size:13px; }
}
@media (max-height:530px) {
  .dialog { padding-block: 8px; }
  .rank { width:max-content; aspect-ratio:auto; flex:none; white-space:nowrap; height:32px; grid-auto-flow:column; align-items:center; gap:.4em; }
  .rank svg { display:none; }
  .rank b { font-size: 1.37em; color: var(--sw-gold); }
  .heading { margin-bottom:13px; padding-bottom:5px; }
  h2 { font-size:22px; }
  .card { font-size:13px; padding:3px; }
  .panorama { max-height:15.8vh; }
  .body { padding-block:.52em; }
  .desc { margin-block:.43em .53em; }
  .link-preview { margin-top:.57em; }
  .choices { margin-top:.15em; }
  .outcome { padding-top:.45em; }
  .sub { margin-top:.55em; }
}
@container rewards (max-width:926px) {
  .body { padding-inline:.78em; }
  .identity { grid-template-columns:2.95em minmax(0,1fr); gap:.16em .5em; }
  .icon { width:2.8em; height:2.8em; }
  .name { font-size:1.42em; }
  .badge { font-size:12px; letter-spacing:0; }
  .entry { grid-template-columns:8.6em 1fr 1.6fr; gap:.08em .75em; }
  .link-name { gap:.36em; }
  .link-name strong { font-size:1.15em; }
  .link-name .bloom-seal { width:1.7em; height:1.7em; }
  .link-preview { gap:.8em; }
  .pages { gap:.39em; }
  .sub { gap:.47em 1.14em; }
}
@container rewards (max-width:706px) {
  .heading { gap:.48em; }
  .title { gap:.4em; }
  h2 { font-size:21px; letter-spacing: .035em; }
  .card { font-size:13px; padding:3px; }
  .identity { grid-template-columns:2.38em minmax(0,1fr); gap:.14em .42em; }
  .icon { width:2.33em; height:2.33em; }
  .name { font-size:1.27em; }
  .badge { gap:.12em .3em; }
  .body { padding-inline:.64em; }
  .forecast { font-size:12px; gap:.36em; }
  .forecast svg { flex-basis:1.08em; }
  .cost { font-size:12px; right:.5em; top:.54em; }
  .sub { gap:.35em .81em; font-size:12px; }
  .entry { grid-template-columns:minmax(0,1fr) 1.32fr; gap:.14em .73em; }
  .link-name { gap:.45em; flex-wrap:wrap; }
  .link-name > div { display:flex; align-items:baseline; flex-wrap:wrap; gap:.4em; }
  .link-name .bloom-seal { width:1.34em; height:1.34em; }
  .formula { grid-column:1; font-size:12px; }
  .effect { grid-area:1 / 2 / 3 / 3; }
  .link-preview { padding-inline:.7em; font-size:12px; }
  .pages button { min-width:30px; min-height:30px; }
}
@container rewards (max-width:533px) {
  .heading { flex-direction:column; padding-bottom:10px; }
  .rank { width:max-content; aspect-ratio:auto; flex:none; white-space:nowrap; height:32px; grid-auto-flow:column; align-items:center; gap:.38em; }
  .rank svg { display:none; }
  .cards[data-count] { grid-template-columns:1fr; gap:12px; }
  .card { flex-direction:row; }
  .panorama { width:26%; max-height:none; aspect-ratio:auto; border-radius:12px 0 0 8px; }
  .body { min-width:0; width:auto; border-width:0 0 0 1px; border-bottom-left-radius:0; }
  .desc { margin-block:.42em .57em; line-height:1.45; }
  .key { left:.36em; font-size:13px; }
  .cost { top:auto; right:50%; transform:translateX(50%); bottom:.48em; padding:.1em .33em; }
  .linked .choices:empty { display:none; }
  .cards[data-lines] .choices { min-height:0; }
  .outcome { padding-top:.4em; }
  .link-preview { flex-direction:column; gap:.3em; }
  .entry { display:flex; gap:.22em .7em; flex-wrap:wrap; }
  .formula { display:flex; flex-wrap:wrap; gap:.12em .53em; }
  .entry .effect { width:100%; }
  .sub { flex-direction:column; }
  .standalone { gap:.32em; }
}
@container rewards (max-width:332px) {
  .identity { grid-template-columns:2.15em minmax(0,1fr); }
  .icon { width:2.05em; height:2.05em; }
  .card { --edge:9px; }
  .cost { font-size:11px; }
}
@container rewards (max-width:268px) {
  .card { flex-direction:column; }
  .panorama { width:100%; height:73px; border-radius:7px 7px 0 0; }
  .cost { top:.45em; right:.5em; bottom:auto; transform:none; }
  .title { flex-wrap:wrap; justify-content:center; }
  h2 { font-size:18px; }
}
@media (prefers-reduced-motion: reduce) {
  .card, .etch, .panorama::after { transition:none; }
  .card.inspecting, .card:focus-visible, .card.inspecting .etch { transform:none; }
  .card.inspecting .panorama::after { transition:none; background-image:none; }
}
</style>
