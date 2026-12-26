<template>
  <dialog ref="panel" class="trial-study" aria-labelledby="study-title" aria-describedby="study-instructions"
          @cancel.stop.prevent="cancel" @keydown.stop>
    <div class="heading">
      <div><small>试法庭　/　观星台</small><h2 id="study-title">进化试演</h2></div>
      <button type="button" class="back" @click="cancel">取消 <kbd>Esc</kbd></button>
    </div>
    <div class="study-scroll">
      <p id="study-instructions">每道法术至多两项进化。搭配天赋、法杖与角色加持，试试出手方式的变化。所有选择只在本次练习生效。</p>
      <div role="group" aria-label="选择法术或法杖" class="subjects">
        <button v-for="id in plan.groups.keys()" type="button" :key="id" :data-subject="id"
                :aria-pressed="id === subject" @click="subject = id">
          <HubIcon v-if="id === 'wand'" name="wand" :size="23" />
          <HubIcon v-else-if="studyGroups[id]" name="star" :size="20" />
          <img v-else :src="spellIconUrl(id, PLAY_SPELLS[id].kind)" alt="" draggable="false" />
          {{ studyGroups[id] ?? PLAY_SPELLS[id].name }}
          <i v-if="amount(id)">{{ amount(id) }}</i>
        </button>
      </div>
      <div v-if="group.length" class="study-grid">
        <button v-for="{ gift, enabled, chosen } in group" type="button" class="option" :key="gift.definition.id"
                :data-study="gift.definition.id" :data-element="gift.face.element" :aria-pressed="chosen"
                :disabled="!enabled" @click="pick(gift.definition.id)">
          <span class="scene">
            <RewardDiagram :reward="gift.definition.id" :trait="gift.face" />
            <span class="check" aria-hidden="true">{{ chosen ? "✓" : "＋" }}</span>
          </span>
          <span class="headline"><GiftSeal :gift="gift.face"/>{{ gift.definition.name }}</span>
          <span class="effect">{{ gift.definition.description }}</span>
          <span class="condition">{{ enabled ? gift.forecast : "先取下一项已选进化" }}</span>
        </button>
      </div>
      <p v-else class="blank">当前编排没有可试用的进化。请先选择能发射飞弹的组合。</p>
      <section v-if="plan.score && plan.selected.length" class="trace" aria-label="共鸣预览">
        <header>
          <b>{{ plan.score.tier ? resonanceNames[plan.score.tier] + " · 基础共鸣 " + plan.score.basic + " 条" : "搭配提示" }}</b>
          <span>9 级需四条基础共鸣和三类加持，13 级六条可追加职业招式</span>
        </header>
        <div class="traces">
          <article v-for="l in ordered" :key="l.id" :class="{ near: l.missing }" :data-match="l.id">
            <div><strong>{{ l.name }}</strong><span v-if="l.missing">{{ l.missing }}</span></div>
            <small>{{ l.recipe }}</small>
            <p>{{ l.description }}</p>
          </article>
        </div>
      </section>
    </div>
    <div class="bottom">
      <div role="status" aria-live="polite">已选 <b>{{ plan.selected.length }}</b> 项<span v-if="plan.score?.links.length">　·　点亮 {{ plan.score.links.length }} 项</span><span v-else>　·　应用后重置靶场</span></div>
      <button type="button" class="clear" :disabled="!plan.selected.length" @click="clearAll">全部取下</button>
      <button type="button" class="confirm" @click="confirm">{{ plan.selected.length ? "应用试演" : "使用原版" }}</button>
    </div>
  </dialog>
</template>
<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef } from "vue";
import type { WandDefinition } from "@spellweft/spell-core";
import { practicePlan } from "../../game/draft/practice";
import { PLAY_SPELLS } from "../../game/draft/pacedSpells";
import { spellIconUrl } from "../../game/spellIcons";
import RewardDiagram from "../../ui/battleHud/RewardDiagram.vue";
import { resonanceNames } from "../../ui/draft/ink";
import GiftSeal from "../../ui/draft/GiftSeal.vue";
import HubIcon from "../components/HubIcon.vue";
import { studyGroups } from "./ensembles";

const props = defineProps<{
  wand: WandDefinition;
  slots: readonly (string|null)[];
  proposed: readonly string[];
  focus: string;
  caster: string;
  level: number;
}>();
const emit = defineEmits<{ apply: [string[]]; cancel: [] }>();
const panel = ref<HTMLDialogElement>();
const draft = shallowRef([...props.proposed]);
const plan = computed(() => practicePlan(props.wand,props.slots,draft.value,props.caster,props.level,true));
const ordered = computed(()=> {
  const score=plan.value.score;
  if (!score) return [];
  return [...score.links,...score.next.slice(0,score.links.length>=4 ? 1 : 3)];
});
const subject = ref(plan.value.groups.has(props.focus) ? props.focus : [...plan.value.groups.keys()][0] ?? "wand");
const group = computed(() => plan.value.groups.get(subject.value) ?? []);
const amount = (id:string) => plan.value.groups.get(id)?.filter(o=>o.chosen).length ?? 0;

function pick(id: string) {
  const current = plan.value.selected;
  draft.value = current.includes(id) ? current.filter(s=>s!==id) : [...current,id];
}
function clearAll() {
  draft.value = [];
  void nextTick(() => panel.value?.querySelector<HTMLButtonElement>(".confirm")?.focus());
}
function cancel() {
  panel.value?.close();
  emit("cancel");
}
function confirm() {
  panel.value?.close();
  emit("apply",plan.value.selected);
}
onMounted(() => {
  panel.value?.showModal();
  panel.value?.querySelector<HTMLButtonElement>(".subjects [aria-pressed=true]")?.focus();
});
onBeforeUnmount(() => panel.value?.close());
</script>

<style scoped>
.trial-study {
  --amber: var(--sw-gold);
  --mint: var(--sw-jade);
  margin: auto;
  width: min(56rem, 96vw);
  max-width: 96vw;
  max-height: 94dvh;
  padding: 0;
  border: 1px solid #94764b;
  outline: 1px solid #fbe4b764;
  outline-offset: -6px;
  font: clamp(13px, 1.09vw, 16px)/1.5 var(--sw-body);
  color: var(--sw-paper);
  background: radial-gradient(ellipse at top left,#19454990,transparent 68%),var(--sw-ink);
  box-shadow: 0 24px 80px #000b;
  border-radius: 16px 4px;
}
.trial-study[open] { display: flex; flex-direction: column; }
.trial-study::backdrop { background: #010b16be; backdrop-filter: blur(5px); }
.trial-study :is(h2,p) { margin: 0; }
.trial-study button { cursor: pointer; background: transparent; border: 1px solid #d6bf8147; color: #f0ead6;
  font: inherit; padding: .54em .83em; border-radius: .33em; }
.trial-study button:disabled { opacity: .46; cursor: default; }
.trial-study button:hover:not(:disabled), .trial-study button:focus-visible { border-color: var(--mint); }
.trial-study button:focus-visible { outline: 2px solid var(--mint); outline-offset: 2px; }
.heading,.bottom,.subjects,.headline { display: flex; align-items: center; gap: .65em; }
.heading,.bottom { flex: none; padding: 1.12em 1.65em; }
.heading { justify-content: space-between; background: linear-gradient(90deg,#1f43484f,transparent); border-bottom: 1px solid var(--sw-rule); }
h2,.headline { font-family: var(--display); font-weight: 700; color: #ffe6b6; }
h2 { font-size: 1.9em; letter-spacing: .09em; }
.heading small,.condition { color: var(--mint); }
.heading small { letter-spacing: .14em; font-size: max(12px,.85em); }
.back kbd { font: inherit; font-size: .83em; margin-left: .45em; color: var(--amber); }
.study-scroll {
  min-height: 0;
  padding: .7em 1.65em 1.2em;
  overflow: auto;
  scrollbar-width: thin;
  scrollbar-color: #bea46885 transparent;
  overscroll-behavior: contain;
  scroll-padding: .5em;
}
#study-instructions { color: #bed1d8; font-size: .94em; line-height: 1.65; }
.subjects { margin: 1em 0; flex-wrap: wrap; gap: .5em; }
.trace { margin-top: 1.1em; padding: .9em 0 .5em; border-top: 1px solid #729d9b57; }
.trace header,.trace article div { display:flex; gap: .5em; justify-content: space-between; align-items: baseline; flex-wrap: wrap; }
.trace header { color:var(--mint); }
.trace header span, .trace small { color:#abc4cc; font-size:.88em; }
.traces { display:grid; grid-template-columns: repeat(auto-fit,minmax(min(100%,17em),1fr)); gap: .75em; margin-top:.7em; }
.trace article { padding: .25em .8em; border-left:2px solid #85d3bd91; line-height:1.6; }
.trace article strong { font:700 1.17em var(--display); color:#ffdaa1; }
.trace article.near { border-color:#94774a82; }
.trace article.near span { color:#edce9b; font-size:.88em; }
.trace article p { color:#d8e5f1; font-size:.94em; margin-top:.15em; }
.trace article.near p { color:#adc1cc; }
.subjects button {
  display: inline-flex;
  align-items: center;
  gap: .35em;
  font-size: max(13px,.94em);
  padding: .42em .58em;
  border: 0;
  border-radius: 7px 7px 0 0;
  border-bottom: 2px solid #acc6c834;
}
.subjects [aria-pressed=true] {
  color: var(--mint);
  border-color: currentColor;
  background: linear-gradient(transparent,#255152);
}
.subjects button:hover { color: var(--sw-paper); background-color: #2354544d; }
.subjects img { width: 1.68em; height: 1.68em; }
.subjects i { font: 700 .84em var(--serif); color: #102335; background: var(--amber); padding: .1em .45em; border-radius: .8em; }
.study-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 1em; }
button.option {
  --gem: #dcb5ff;
  text-align: left; color: #e1e8f3; padding: 0; border-radius: .96em .28em; overflow: hidden;
  display: flex; flex-direction: column; background: linear-gradient(168deg,#16334386,#0a1926 88%);
}
button.option[data-element=ice] { --gem:#85eaff; }
button.option[data-element=fire] { --gem:#ffb77f; }
button.option[data-element=lightning] { --gem:#fcda79; }
button.option[data-element=poison] { --gem:#acfa93; }
button.option[aria-pressed=true] { border-color: var(--mint); box-shadow: inset 0 0 16px #4bedd51c, 0 0 0 2px #61edbe61; background: #153d40; }
.scene { position: relative; display: block; width: 100%; aspect-ratio: 2.3; overflow: hidden; border-bottom: 1px solid #e8c48282; }
.scene :deep(svg) { display:block; width: 100%; height: 100%; }
.check { position: absolute; right: .53em; top: .53em; border: 1px solid #f8e4bb82; background: #020e21c7;
  border-radius: 50%; color: white; width: 1.62em; height: 1.62em; display: grid; place-items: center; font-weight: 700; }
[aria-pressed=true] .check { color: #0e292e; background: var(--mint); border-color: #e5fff8; }
.headline { gap: .37em; margin: .68em .74em .35em; font-size: 1.24em; color: var(--gem); }
.headline svg { width: 1.68em; height: 1.74em; }
.effect { margin: .22em 1em 1em; font-size: .95em; line-height: 1.61; }
.condition { margin: auto 1em 0; align-self: stretch; padding: .82em 0 1em; border-top: 1px solid #ac996757; color: var(--amber); font-size: .87em; }
.bottom { justify-content: end; background: #040e1d66; border-top: 1px solid var(--sw-rule); }
.bottom div { margin-right: auto; font-size: .93em; }
.bottom b { color: var(--mint); font-size: 1.26em; }
.bottom span { color: #a7c4c8; }
.bottom button.confirm { background: linear-gradient(#f7e0a5,#e8b96e); border: 1px solid #ffe6ad; color: #21142c; font-weight: 750; }
.bottom button.confirm:enabled:hover { background: #ffe2a4; }
.blank { padding: 3em 0; }
@media (prefers-reduced-motion: no-preference) {
  .trial-study button { transition: transform .15s var(--sw-ease), background-color .16s, border-color .16s; }
  .trial-study button:enabled:active { transform: translateY(1px); }
  .trial-study .option:enabled:hover { transform: translateY(-2px); }
}
@media (max-height: 650px), (max-width: 760px) {
  .heading,.bottom { padding: .78em 1.3em; }
  .heading small,.bottom span { display: none; }
  h2 { font-size: 1.45em; }
  .study-scroll { padding: .2em 1.25em .75em; }
  .study-grid { gap: .62em; }
  .scene { aspect-ratio: 3.1; }
  .subjects { margin-block: .5em .77em; }
  .effect { margin: .1em .7em .68em; }
}
@media (max-width: 570px) {
  .study-grid { grid-template-columns: 1fr; }
  button.option { display: grid; grid-template-columns: 1fr 2fr; }
  .scene { grid-row: 1 / 4; height: 100%; aspect-ratio: auto; }
  .scene :deep(svg) { position: absolute; inset: 0; }
  .headline,.effect,.condition { margin: .4em .6em; }
  .condition { padding: .35em 0 0; }
  .bottom { gap:.36em; }
  .bottom button { padding:.5em; }
}
</style>
