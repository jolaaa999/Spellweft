<template>
  <div class="research-notebook" role="group" aria-label="研习手札">
    <button type="button" class="bookmark" aria-haspopup="dialog" :title="path ? '查看研习路线和储备' : '查看分阶收藏'"
            @click="open('path')">
      <img v-if="path" :src="glyph(path.goal)" alt="" />
      <WorkshopArt v-else item="quill-ink" />
      <span aria-live="polite" aria-atomic="true">
        <strong>{{ path ? '研习目标 · ' + path.goal.name : full ? '织式已集齐' : '选择研习目标' }}</strong>
        <small v-if="path">剩余 {{ path.steps.length }} 项 · {{ points?.missing ? '还差 ' + points.missing + ' 研究点' : '研究点已齐' }}</small>
        <small v-else>{{ full ? '查看各阶收藏' : '在卡片上点「设为目标」，查看前置与材料缺口' }}</small>
      </span>
      <HubIcon name="chevron" :size="15" />
    </button>
    <button v-if="path" type="button" class="next-step" :class="{ ready: path.next.affordable }"
            :aria-label="'下一项 · ' + path.next.project.name + (path.next.affordable ? '，可研究' : '，储备不足')"
            @click="seek(path.next.project.id)">
      <HubIcon :name="path.next.affordable ? 'research' : 'codex'" :size="17" />
      下一项 · {{ path.next.project.name }} <HubIcon name="chevron" :size="14" />
    </button>
    <button type="button" class="collection" aria-haspopup="dialog" @click="open('collection')">
      收藏 {{ collection.owned }} / {{ collection.total }}
      <i class="track" aria-hidden="true"><i :style="{ width: percent(collection.owned, collection.total) }" /></i>
    </button>
    <button type="button" class="sources" aria-haspopup="dialog" @click="open('sources')">
      <HubIcon name="help" :size="16" />研究点来源
    </button>
  </div>

  <dialog class="notebook-layer" ref="dialog" aria-labelledby="notebook-title" @keydown.esc.stop @keydown.tab="wrap"
          @cancel.prevent="close" @click.self="close">
    <section class="notebook-page">
      <header>
        <WorkshopArt :item="page === 'sources' ? 'potion-vial' : page === 'collection' ? 'open-grimoire' : 'quill-ink'" />
        <h2 id="notebook-title">{{ page === 'sources' ? '研究点来源' : page === 'collection' ? '分阶收藏' : '研习路线' }}</h2>
        <button class="close" type="button" aria-label="关闭手札" autofocus @click="close"><HubIcon name="close" /></button>
      </header>

      <div class="leaves" :key="page" tabindex="0">
        <template v-if="page === 'path' && path">
          <div class="itinerary">
            <div>
              <h3>还需研究 {{ path.steps.length }} 项</h3>
              <ol>
                <li v-for="({ project, prereqMet, affordable }, i) in path.steps" :key="project.id">
                  <button type="button" class="route-step" @click="seek(project.id)">
                    <span class="number">{{ i + 1 }}</span>
                    <img :src="glyph(project)" alt="" />
                    <span>
                      <b>{{ project.name }}</b>
                      <small>{{ project.id === path.goal.id ? '目标' : '前置' }} · {{ project.cost.researchPoints }} 研究点</small>
                    </span>
                    <span :class="{ ready: prereqMet && affordable }">
                      {{ !prereqMet ? '待前置' : affordable ? '可研究' : '储备不足' }}
                    </span>
                    <HubIcon name="chevron" :size="14" />
                  </button>
                </li>
              </ol>
            </div>
            <div class="reserves">
              <h3>储备 <small>持有 / 剩余总需</small></h3>
              <div v-for="cost in path.costs" :key="cost.id" class="reserve">
                <span><ReserveFlask :resource="cost.id" :have="cost.have" :need="cost.need" />{{ cost.name }}</span>
                <b>{{ cost.have }} / {{ cost.need }}</b>
                <span :class="cost.missing ? 'missing' : 'ready'">{{ cost.missing ? '缺 ' + cost.missing : '已齐' }}</span>
              </div>
            </div>
          </div>
          <p>合计包含未完成的前置和目标织式。选中步骤查看卡片，点「开始研究」时才会扣除该项费用。</p>
        </template>
        <template v-else-if="page === 'sources'">
          <div v-if="latest" class="last-entry">
            <h3>上次远征 · 带回 {{ latest.researchPoints }} 研究点</h3>
            <span v-for="row in latest.voyage?.study" :key="row.label">{{ row.label }} +{{ row.points }}</span>
          </div>
          <dl>
            <div v-for="entry in STUDY_GUIDE" :key="entry.label">
              <dt>{{ entry.label }}</dt>
              <dd>{{ entry.detail }}</dd>
            </div>
          </dl>
        </template>
        <template v-else>
          <h3>永久织式 · {{ collection.owned }} / {{ collection.total }}</h3>
          <p>{{ full ? '全部织式已入藏，可以前往编杖台搭配新组合。' : '挑一张尚未入藏的织式，在卡片上设为目标。随时可以更换或取消，已完成的研究都会保留。' }}</p>
          <div v-for="tier in collection.tiers" :key="tier.tier" class="volume">
            <span>第 {{ tier.tier }} 阶</span>
            <i class="track" aria-hidden="true"><i :style="{ width: percent(tier.owned, tier.total) }" /></i>
            <b>{{ tier.owned }} / {{ tier.total }}</b>
            <button v-if="tier.example" type="button" @click="seek(tier.example.id)">
              <img :src="glyph(tier.example)" alt="" />查看{{ tier.example.name }} <HubIcon name="chevron" :size="14" />
            </button>
            <span v-else class="ready">已集齐</span>
          </div>
        </template>
      </div>

      <footer>
        <button v-if="page === 'path' && path" type="button" @click="cancelGoal">取消目标</button>
        <button v-else-if="path" type="button" @click="open('path')">查看研习路线</button>
        <button v-if="page !== 'sources'" type="button" @click="open('sources')">研究点来源</button>
        <GameButton v-if="page === 'path' && path" compact variant="gold" label="前往下一项" @click="seek(path.next.project.id)" />
        <GameButton v-else-if="page === 'sources' || full" compact variant="gold" :label="full ? '前往装配' : '准备出发'" @click="prepare" />
        <GameButton v-else compact variant="gold" label="返回卡片" @click="close" />
      </footer>
    </section>
  </dialog>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref } from "vue";
import { spellIconUrl } from "../../../game/spellIcons";
import { wrapDialogTab } from "../../../ui/dialogFocus";
import { spellView, type AdventureRecord, type ResearchProject } from "../../data/content";
import { STUDY_GUIDE } from "../../growth/study";
import { setResearchTarget } from "../../state/hubStore";
import { navigateTo } from "../../state/navigation";
import GameButton from "../GameButton.vue";
import HubIcon from "../HubIcon.vue";
import WorkshopArt from "../WorkshopArt.vue";
import ReserveFlask from "./ReserveFlask.vue";
import { researchCollection, type researchPath } from "./researchPath";

const props = defineProps<{ path: ReturnType<typeof researchPath>; known: ReadonlySet<string>; latest?: AdventureRecord }>();
const emit = defineEmits<{ seek: [id: string] }>();
const dialog = ref<HTMLDialogElement>();
type Page = "path" | "sources" | "collection";
const page = ref<Page>(props.path ? "path" : "collection");
const collection = computed(() => researchCollection(props.known));
const full = computed(() => collection.value.owned === collection.value.total);
const points = computed(() => props.path?.costs.find(cost => cost.id === "research-points"));
const percent = (have: number, need: number) => (need ? Math.min(have / need, 1) : 1) * 100 + "%";
const glyph = (project: ResearchProject) => spellIconUrl(project.spellId, spellView(project.spellId)?.kind ?? "projectile");

async function open(view: Page) {
  page.value = view === "path" && !props.path ? "collection" : view;
  await nextTick();
  const layer = dialog.value;
  if (!layer?.isConnected) return;
  if (!layer.open) layer.showModal();
  else layer.querySelector<HTMLButtonElement>(".close")?.focus();
}
function close() { dialog.value?.close(); }
function wrap(event: KeyboardEvent) {
  const controls = dialog.value?.querySelectorAll<HTMLElement>("button:enabled, [tabindex='0']");
  if (controls) wrapDialogTab(event, Array.from(controls));
}
function seek(id: string) {
  close();
  emit("seek", id);
}
function cancelGoal() {
  if (setResearchTarget(null)) close();
}
function prepare() {
  close();
  navigateTo("/adventure/prepare");
}
defineExpose({ openPath: () => open("path") });
onBeforeUnmount(close);
</script>

<style scoped>
.research-notebook, .research-notebook button, .notebook-page :where(button:not(.gbtn)), header, footer,
.reserve > span, .volume { display: flex; align-items: center; }
.research-notebook {
  flex: none; gap: .25em clamp(10px, 1.7vw, 25px); padding: .23em .85em .23em .55em;
  margin-bottom: .7em; border-block: 1px solid var(--edge); color: var(--gold);
  background:
    repeating-linear-gradient(114deg, #f3c77306 0 1px, transparent 1px 9px),
    linear-gradient(93deg, #344336ac, #153a3bd4 39%, #0d222cbd);
}
.research-notebook button, .notebook-page :where(button:not(.gbtn)) {
  gap: .38em; padding: .3em; min-height: 32px; cursor: pointer; background: none;
  border: 0; text-align: left; color: var(--gold);
}
.research-notebook button:hover, .notebook-page button:not(.gbtn):hover { background-color: #e7cd8b0e; color: var(--gold-bright); }
:is(.research-notebook, .notebook-page) button:focus-visible, .leaves:focus-visible {
  outline: 2px solid var(--sea); outline-offset: -2px;
}
.research-notebook .bookmark { gap: .85em; padding: .12em .4em; }
.bookmark > :is(.workshop-art, img) { width: 2.85em; height: 2.85em; object-fit: contain; }
.bookmark strong { font: 600 1.14em/1.33 var(--display); color: var(--gold-bright); letter-spacing: .04em; }
small { display: block; margin-top: .2em; color: var(--muted); font: 400 max(12px, .91em)/1.35 var(--sans); }
.research-notebook .collection { margin-left: auto; flex-direction: column; white-space: nowrap; }
.research-notebook :is(.sources, .next-step) { white-space: nowrap; }
.research-notebook .next-step { border-left: 1px solid var(--edge); padding-left: 1em; }
.track { display: block; height: 4px; width: 100%; background: #050e16ab; }
.track i {
  display: block; height: 100%; background:
    repeating-linear-gradient(90deg, transparent 0 calc(25% - 1px), #ffffff55 calc(25% - 1px) 25%),
    linear-gradient(90deg, #518e83, var(--sea));
}
.research-notebook .ready, .ready { color: var(--sea); }
.missing { color: var(--sw-warn, #ff9a80); }
.notebook-layer {
  position: fixed; inset: 0; width: 100%; height: 100%; max-width: none; max-height: none;
  border: 0; margin: 0; padding: 0; background: transparent; font: inherit; color: var(--text);
}
.notebook-layer[open] { display: grid; place-items: center; }
.notebook-layer::backdrop { background: #030d16bf; }
.notebook-page {
  --gutter: clamp(14px, 2.2vw, 30px); display: flex; flex-direction: column;
  width: min(53em, 94vw); max-height: calc(100dvh - 30px); overflow: hidden;
  border: 1px solid var(--line-gold); box-shadow: inset 0 0 0 4px #091922, 0 16px 45px #010b15a8;
  background:
    radial-gradient(ellipse at 0 0, #26726663, transparent 59%),
    repeating-linear-gradient(115deg, #f1d29504 0 1px, transparent 1px 8px),
    linear-gradient(115deg, #163338, #0b1c29);
}
header, footer { flex: none; gap: .8em; padding: .7em var(--gutter); }
header { border-bottom: 1px solid var(--edge); }
header .workshop-art { width: 3.5em; filter: drop-shadow(0 5px 4px #07101399); }
h2, h3 { font: 600 1.56em/1.35 var(--display); letter-spacing: .08em; margin: 0; color: var(--gold-bright); }
h3 { font-size: 1.2em; }
h3 small { display: inline; font-size: .78em; letter-spacing: 0; }
.close, footer .gbtn { margin-left: auto; }
.leaves { overflow: auto; padding: 1.3em var(--gutter); overscroll-behavior: contain; }
footer { flex-wrap: wrap; border-top: 1px solid var(--edge); background: #09172354; }
p, dd { line-height: 1.7; text-wrap: pretty; color: var(--muted); }
p { margin: 1em 0 0; }
ol, dl, dd { list-style: none; margin: 0; padding: 0; }
dl > div { display: grid; grid-template-columns: minmax(7em, 24%) 1fr; align-items: baseline; gap: 1.1em; }
dl > div + div { padding-top: .75em; margin-top: .75em; border-top: 1px solid var(--edge); }
dt { color: var(--gold-bright); font: 600 1.1em var(--display); }
.last-entry { display: flex; flex-wrap: wrap; gap: .4em 1.2em; padding-bottom: 1em; margin-bottom: 1em; border-bottom: 1px solid var(--edge); color: var(--sea); }
.last-entry h3 { width: 100%; }
.itinerary { display: grid; grid-template-columns: 1fr 1fr; gap: var(--gutter); }
.reserves { padding-left: var(--gutter); border-left: 1px solid var(--edge); }
.itinerary h3 { margin-bottom: .65em; }
.notebook-page .route-step {
  width: 100%; min-height: 4.85em; padding-block: .45em; gap: .52em;
  border-bottom: 1px solid var(--edge);
}
.route-step img, .volume img { width: 2.35em; height: 2.35em; object-fit: contain; }
.route-step b { color: var(--text); font-weight: 500; }
.route-step span:last-of-type { margin-left: auto; white-space: nowrap; font-size: max(12px, .92em); }
.number {
  width: 1.6em; height: 1.6em; flex: none; display: grid; place-items: center;
  font: 600 .95em var(--serif); color: var(--gold); border: 1px solid var(--line-gold); border-radius: 50%;
}
.reserve {
  display: grid; align-items: center; grid-template-columns: 1fr auto minmax(4em, auto);
  gap: .45em .78em; padding: .28em 0; border-bottom: 1px solid var(--edge);
}
.reserve > span { gap: .6em; }
.reserve > span:last-of-type { justify-self: end; }
.reserve b, .volume b { font-weight: 500; color: var(--gold-bright); }
.volume { gap: 1em; padding-block: .42em; border-bottom: 1px solid var(--edge); }
.volume .track { flex: 1; height: 6px; }
.volume > :last-child { min-width: 13em; justify-content: end; text-align: right; }
@media (prefers-reduced-motion: no-preference) {
  .track i { transition: width .4s ease-out; }
  .notebook-layer[open] .notebook-page { animation: unfold .17s ease-out; }
}
@keyframes unfold { from { transform: translateY(7px); opacity: .45; } }
@media (max-width: 920px), (max-height: 600px) {
  .research-notebook { margin-bottom: .43em; gap: .6em; }
  .research-notebook .bookmark { gap: .45em; }
  .bookmark > :is(.workshop-art, img) { width: 2.3em; height: 2.3em; }
  header, footer { padding-block: .38em; }
  .leaves { padding-block: .85em; }
}
@media (max-width: 760px) {
  .research-notebook { flex-wrap: wrap; gap: 2px .5em; }
  .research-notebook .bookmark { flex: 1 0 100%; }
  .research-notebook .next-step { padding-left: .3em; border: none; }
  .itinerary { grid-template-columns: 1fr; }
  .reserves { border-left: 0; padding-left: 0; }
}
@media (max-width: 520px) {
  dl > div { grid-template-columns: 1fr; gap: .32em; }
  .volume { flex-wrap: wrap; gap: .35em .7em; }
  .volume > :last-child { width: 100%; }
}
</style>
