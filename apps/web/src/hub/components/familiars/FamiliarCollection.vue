<template>
  <section class="familiar-collection" aria-labelledby="familiar-title"
           :style="{ '--tint': spirit.tint, '--accent': spirit.accent, '--shadow': spirit.shadow }">
    <header>
      <h2 id="familiar-title">
        <svg viewBox="0 0 30 30" width="25" height="25" aria-hidden="true">
          <path stroke="currentColor" fill="none" d="M15 2L27 15L15 28L3 15ZM15 6a9 9 0 1 0 .1 0Z" />
          <path fill="currentColor" d="M15 5L17 13L24 15L17 17L15 25L13 17L6 15L13 13Z"/>
        </svg>
        星灵伙伴
      </h2>
      <span class="count">已结契 <b>{{ owned }}/{{ FAMILIAR_IDS.length }}</b></span>
    </header>

    <div class="showcase">
      <div class="sky" aria-hidden="true">
        <svg viewBox="0 0 220 220" class="orbit" fill="none" stroke="currentColor">
          <circle cx="110" cy="110" r="95" opacity=".43" stroke-width=".6" />
          <circle cx="110" cy="110" r="100" opacity=".53" stroke-dasharray="1 8" stroke-width="2"/>
          <path d="M110 11L194 158H26ZM110 209L194 62H26Z" opacity=".22" stroke-width=".6"/>
          <path d="M16 110C50 97 139 91 196 125S59 165 16 110Z" opacity=".4"/>
          <g v-for="n in 6" :key="n" :transform="'rotate(' + n * 60 + ' 110 110)'" fill="currentColor">
            <path d="M110 8L112 13L118 15L112 17L110 22L108 17L102 15L108 13Z" stroke="none" />
          </g>
        </svg>
        <FamiliarPortrait :key="focus" :id="focus" alive class="main-art"/>
        <i v-for="n in 6" :key="n" :style="{ '--n': n }" />
      </div>
      <div class="biography" aria-live="polite">
        <small>{{ spirit.species }} · {{ stage }}</small>
        <h3>{{ spirit.name }}</h3>
        <p>{{ spirit.lore }}</p>
        <strong>{{ progress.level ? "" : "初遇 · " }}{{ effect }}</strong>
      </div>
    </div>

    <div class="bond">
      <div class="progress-text">
        <span>羁绊{{ progress.level ? " · " + progress.level + " 阶" : " · 待结契" }}</span>
        <span v-if="progress.next">{{ spirit.goal }} <b>{{ progress.count }} / {{ progress.next }}</b></span>
        <span v-else>羁绊已满</span>
      </div>
      <div class="ranks" :aria-label="spirit.goal + '达标后自动进阶'">
        <div v-for="(gate, i) in spirit.gates" :key="i" class="rank" :class="{ earned: progress.level > i }">
          <span class="track"><i :style="{ width: fill(i) + '%' }" /></span>
          <span>{{ labels[i] }} <b>{{ gate || '初始' }}</b></span>
          <span class="magnitude">{{ magnitude(i) }}</span>
        </div>
      </div>
    </div>
    <div class="actions">
      <div class="assigned" role="status">
        <span>{{ active ? "同行中" : "独自冒险" }}</span>
        <b>{{ active?.name ?? "未选星灵" }}</b>
      </div>
      <GameButton :label="buttonText" :disabled="!progress.level" :icon="progress.level ? (chosen ? 'back' : 'star') : 'lock'"
                  :variant="chosen ? 'default' : 'gold'" :sound="false" compact @click="toggle" />
    </div>

    <div class="atlas" role="group" aria-label="选择要查看的星灵" @keydown="focusChoice($event, 'button', 'row')">
      <button v-for="entry in roster" :key="entry.id" type="button"
              :class="{ current: focus === entry.id, locked: !entry.level }"
              :aria-pressed="focus === entry.id" :style="{ '--gem': entry.tint }"
              :aria-label="entry.name + '，' + (entry.id === active?.id ? '同行中' : labels[entry.level - 1] ?? '未解锁')"
              :title="entry.name + ' · ' + entry.species" @click="inspect(entry.id)">
        <FamiliarPortrait :id="entry.id" />
        <span>{{ entry.name }}</span>
        <HubIcon v-if="!entry.level || entry.id === active?.id" :name="entry.level ? 'check' : 'lock'" :size="13" />
      </button>
    </div>
    <p class="footnote" role="status">{{ status || "伙伴加成在下次出发时生效" }}</p>
  </section>
</template>

<script setup lang="ts">
import { computed, ref } from "vue";
import type { HubProfile } from "../../data/content";
import { activeFamiliar, FAMILIARS, FAMILIAR_IDS, familiarEffect, familiarProgress, type FamiliarId } from "../../data/familiars";
import { selectFamiliar } from "../../state/hubStore";
import { playHubSound } from "../../state/hubAudio";
import { focusChoice } from "../codex/choiceKeys";
import GameButton from "../GameButton.vue";
import HubIcon from "../HubIcon.vue";
import FamiliarPortrait from "./FamiliarPortrait.vue";

const props = defineProps<{ profile: HubProfile }>();
const labels = ["初遇", "相伴", "共鸣"];
const active = computed(() => activeFamiliar(props.profile));
const focus = ref<FamiliarId>(active.value?.id ?? "dew");
const status = ref("");
const spirit = computed(() => FAMILIARS[focus.value]);
const progress = computed(() => familiarProgress(props.profile, focus.value));
const stage = computed(() => labels[progress.value.level - 1] ?? "未解锁");
const chosen = computed(() => active.value?.id === focus.value);
const effect = computed(() => familiarEffect(focus.value, progress.value.level).effect);
const roster = computed(() => FAMILIAR_IDS.map((id) => ({
  id, ...FAMILIARS[id], level: familiarProgress(props.profile, id).level,
})));
const owned = computed(() => roster.value.filter((entry) => entry.level > 0).length);
const buttonText = computed(() => !progress.value.level ? "尚未解锁" : chosen.value ? "休息" : "携带出战");

function fill(i: number): number {
  const gates = spirit.value.gates;
  const from = gates[i - 1] ?? 0;
  return gates[i] === 0 ? 100 : Math.max(0, Math.min(100, 100 * (progress.value.count - from) / (gates[i] - from)));
}

function magnitude(i: number): string {
  return familiarEffect(focus.value, i + 1).effect.split(" ").at(-1) ?? "";
}

function inspect(id: FamiliarId) {
  focus.value = id;
  status.value = "";
  playHubSound("click");
}

function toggle() {
  const next = chosen.value ? null : focus.value;
  if (!selectFamiliar(next)) {
    status.value = "暂时无法变更伙伴，请查看档案状态";
    return;
  }
  playHubSound("confirm");
  status.value = next ? "下次出发，" + spirit.value.name + "将与你同行" : "下次出发，你将独自冒险";
}
</script>

<style scoped>
.familiar-collection {
  background:
    radial-gradient(ellipse at 15% 25%, color-mix(in srgb, var(--shadow) 43%, transparent), transparent 55%),
    linear-gradient(135deg, #17394773, #10232da6);
  border-left: 1px solid var(--line); display: flex; flex-direction: column; min-width: 0;
  padding: 15px clamp(15px, 1.52vw, 26px) 10px; gap: 10px;
}
header, h2, .actions, .progress-text, .assigned { display: flex; align-items: center; gap: 9px; }
header, .actions, .progress-text { justify-content: space-between; }
header { border-bottom: 1px solid var(--line-soft); padding-bottom: 10px; }
h2 { margin: 0; color: var(--gold-bright); font: 600 20px var(--display); letter-spacing: .12em; }
.count, .progress-text, .assigned, .footnote { font-size: max(12px, .94em); color: var(--muted); }
b { color: var(--text); font-weight: 500; font-variant-numeric: tabular-nums; }
.count b { color: var(--gold); margin-left: 5px; }
.showcase { display: grid; grid-template-columns: 53% minmax(0,1fr); align-items: center; flex: 1; }
.sky { position: relative; display: grid; place-items: center; color: var(--tint); width: 100%; max-width: 275px; justify-self: center; }
.orbit { position: absolute; width: 100%; height: 100%; animation: turn 130s linear infinite; }
.sky::after { content: ""; width: 66%; height: 9%; position: absolute; bottom: 5%; border-radius: 50%;
  border: 1px solid var(--tint); background: radial-gradient(closest-side, var(--accent), transparent); opacity: .48; }
.main-art { height: clamp(146px, 21vh, 235px); width: 100%; filter: drop-shadow(0 6px 8px #08102e87); z-index: 1; }
.sky i { position: absolute; width: 3px; height: 3px; border-radius: 50%; box-shadow: 0 0 7px 1px currentColor;
  background: currentColor; transform: rotate(calc(var(--n) * 53deg)) translateY(-73px); animation: gleam 3.2s infinite alternate; animation-delay: calc(var(--n) * -.7s); }
.biography { padding-left: 10px; }
.biography small { color: var(--tint); font-size: 12px; letter-spacing: .08em; }
h3 { color: #fff4d9; font: 600 clamp(26px,2.3vw,36px) var(--display); margin: 2px 0 6px; letter-spacing: .18em; }
.biography p { font-size: max(12px, .93em); color: var(--muted); line-height: 1.7; margin: 0 0 8px; }
.biography strong { color: var(--tint); font-weight: 500; font-size: 14px; }
.bond { padding: 11px 0; border-block: 1px solid var(--line-soft); }
.progress-text { margin-bottom: 9px; }
.progress-text b { color: var(--tint); margin-left: 6px; }
.ranks { display: grid; grid-template-columns: repeat(3,1fr); gap: 13px; }
.rank { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 5px; color: var(--dim); font-size: max(12px, .88em); }
.rank b { font-size: .95em; color: inherit; }
.track { position: relative; width: 100%; height: 3px; background: #464561; }
.track::after { content:""; position:absolute; right: 0; top: -2px; width: 7px; height: 7px;
  background: #54516c; border: 1px solid #757592; transform: rotate(45deg); }
.track i { display: block; height: 100%; background: var(--tint); transition: width .3s ease; }
.earned .track::after { background: var(--tint); border-color: #f6f0dc; box-shadow: 0 0 8px var(--accent); }
.earned { color: var(--tint); }
.magnitude { font-variant-numeric: tabular-nums; }
.actions .gbtn { min-width: 135px; justify-content: center; }
.assigned b { font-size: 15px; color: var(--gold-bright); }
.atlas { display: grid; grid-template-columns: repeat(4,minmax(0,1fr)); gap: 8px; }
.atlas button { display: grid; place-items: center; color: var(--muted); border: 0; border-bottom: 2px solid transparent;
  position: relative; padding: 3px 0 5px; min-width: 0; background: transparent;
  cursor: pointer; transition: border-color .15s, background-color .15s; }
.atlas button:hover, .atlas button.current { border-color: var(--gem); color: var(--gem);
  background: radial-gradient(at center top, color-mix(in srgb, var(--gem) 18%, transparent), transparent 89%); }
.atlas button:focus-visible { outline: 2px solid var(--gold-bright); outline-offset: 2px; }
.atlas .spirit-art { height: clamp(45px,7.1vh,70px); width: 100%; }
.atlas .locked:not(.current) .spirit-art { filter: saturate(.65); opacity: .8; }
.atlas button > span { font-size: 12px; letter-spacing: .12em; }
.atlas button > :last-child:not(span) { position: absolute; right: 6px; top: 6px; }
.footnote { text-align: center; margin: 0; font-size: max(12px, .91em); }
@keyframes turn { to { transform: rotate(360deg); } }
@keyframes gleam { 0%, 30% { opacity: .15; } 90%, 100% { opacity: .9; } }
@media (max-height: 770px) {
  .familiar-collection { gap: 8px; padding-top: 13px; }
  .main-art { height: 168px; }
  .bond { padding: 8px 0; }
}
@media (max-width: 470px) {
  .actions, header, .progress-text { flex-wrap: wrap; }
  .showcase { grid-template-columns: 44% minmax(0, 1fr); }
  .atlas { gap: 3px; }
}
@media (prefers-reduced-motion: reduce) {
  .orbit, .sky i { animation: none; }
  .track i { transition: none; }
}
</style>
