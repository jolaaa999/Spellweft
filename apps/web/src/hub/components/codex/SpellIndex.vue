<template>
  <aside class="ribbon" @keydown="focusChoice($event, '.book-item')">
    <h3>查找织式</h3>
    <input ref="search" v-model.trim="query" type="search" placeholder="名称、元素或效果" aria-label="搜索法术" />
    <button class="book-item" :aria-pressed="filter === ''" @click="filter = ''">全部元素 <small class="trailing">{{ results.length }}</small></button>
    <button v-for="el in elements" :key="el.id" class="book-item" :aria-pressed="filter === el.id" @click="filter = el.id">
      <span class="swatch" :style="{ color: el.color }" />{{ el.name }}
      <small class="trailing">{{ counts.get(el.id) ?? 0 }}</small>
    </button>
    <label class="owned"><input type="checkbox" v-model="onlyOwned" />只看已解锁</label>
  </aside>
  <section class="leaf">
    <h3 role="status">{{ title }} · {{ spells.length }}</h3>
    <div class="spell-list spaced" role="group" aria-label="选择法术" ref="list" @keydown="focusChoice($event, '.book-item')">
      <button v-for="spell in spells" :key="spell.id" class="book-item" :aria-pressed="selected?.id === spell.id"
              @click="select(spell.id)">
        <img :src="icon(spell.id)" alt="" />
        <span><strong>{{ spell.name }}</strong><small>{{ SPELL_KIND_NAMES[spell.kind] }} · {{ manaLabel(spell.manaCost) }}</small></span>
        <span class="trailing" :class="{ jade: known(spell.id) }">
          {{ known(spell.id) ? "已解锁" : goal?.spellId === spell.id ? "研习目标" : "待研究" }}
        </span>
      </button>
    </div>
    <template v-if="!spells.length">
      <p>没有符合条件的法术。</p><GameButton label="清除筛选" @click="resetFilter" />
    </template>
  </section>
  <aside v-if="selected" ref="details" class="margin-notes" tabindex="-1" aria-label="法术详情">
    <div class="book-lead">
      <span class="rune" :style="{ color: selected.element.color }">
        <FolioDial />
        <img :src="icon(selected.id)" alt="" />
      </span>
      <div><h2 aria-live="polite">{{ selected.name }}</h2><p>{{ SPELL_KIND_NAMES[selected.kind] }} · {{ usesLabel(SPELLS[selected.id].maxUses) }}</p></div>
    </div>
    <p>{{ selected.summary }}</p>
    <GameButton label="免费试射" icon="arcane" @click="trySpells([selected.id])" />
    <ItemRecord :profile="profile" :subject="selected" />
    <p v-for="line in selected.behavior" :key="line">{{ line }}</p>
    <div class="book-line"><span>{{ selected.manaCost < 0 ? '回复法力' : '法力消耗' }}</span><b>{{ Math.abs(selected.manaCost) }}</b></div>
    <div v-if="selected.damage !== null" class="book-line">基础伤害 <b>{{ selected.damage }}</b></div>
    <div v-if="selected.speed !== null" class="book-line">飞行速度 <b>{{ selected.speed }}</b></div>
    <div v-if="selected.radius !== null" class="book-line">半径 <b>{{ selected.radius }}</b></div>
    <div v-if="selected.lifetime !== null" class="book-line">持续时间 <b>{{ selected.lifetime }} 秒</b></div>
    <div v-if="selected.explosion" class="book-line">爆炸 <b>{{ selected.explosion.damage }} 伤害 · 半径 {{ selected.explosion.radius }}</b></div>
    <template v-if="!known(selected.id) && research">
      <div class="study-heading spaced">
        <h3>研究所需</h3>
        <ResearchBookmark v-if="!research.completed" :project="research.project" :target="goal?.id" />
      </div>
      <p>{{ research.project.cost.researchPoints }} 研究点 · {{ materialCost }}</p>
      <p v-if="!research.prereqMet">先研究 {{ prerequisites }}</p>
      <p v-else :class="{ jade: research.affordable }">{{ research.affordable ? '资源充足，可以研究' : '资源尚未集齐' }}</p>
      <p v-if="path && path.steps.length > 1">含前置共 {{ path.steps.length }} 项。</p>
      <p v-if="shortfall" class="missing">合计还缺 {{ shortfall }}</p>
      <GameButton label="前往研究台" variant="gold" icon="research" @click="studySpell(selected.id)" />
    </template>
    <GameButton v-else label="前往装配" variant="gold" icon="start" @click="go('/adventure/prepare')" />
  </aside>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from "vue";
import { SPELLS } from "@spellweft/game-data";
import { spellIconUrl } from "../../../game/spellIcons";
import { researchCheck } from "../../adapters/progressionAdapter";
import { ELEMENTS, manaLabel, matchesSpell, RESOURCE_META, SPELL_KIND_NAMES, SPELL_VIEWS, researchProject, type HubProfile } from "../../data/content";
import { navigateTo as go } from "../../state/navigation";
import { studySpell, takeSpellSelection, trySpells } from "../../state/trySpell";
import GameButton from "../GameButton.vue";
import ItemRecord from "../records/ItemRecord.vue";
import ResearchBookmark from "../workshop/ResearchBookmark.vue";
import { researchPath } from "../workshop/researchPath";
import { usesLabel } from "../wand/loadout";
import { focusChoice, revealChapter } from "./choiceKeys";
import FolioDial from "./FolioDial.vue";

const props = defineProps<{
  mode: "spells" | "modifiers" | "triggers";
  title: string;
  profile: HubProfile;
}>();
const known = (id: string) => props.profile.meta.library.unlocked.includes(id);
const icon = (id: string) => spellIconUrl(id, SPELLS[id]?.kind);
const search = ref<HTMLInputElement>();
const list = ref<HTMLElement>();
const details = ref<HTMLElement>();
const filter = ref("");
const onlyOwned = ref(false);
const query = ref("");
const selectedId = ref(takeSpellSelection());
const candidates = computed(() => SPELL_VIEWS.filter(s =>
  props.mode === "modifiers" ? ["modifier", "multicast"].includes(s.kind)
    : s.kind === (props.mode === "triggers" ? "trigger" : "projectile")));
const elements = computed(() => ELEMENTS.filter(el => candidates.value.some(s => s.element.id === el.id)));
const results = computed(() => candidates.value.filter(s =>
  (!onlyOwned.value || known(s.id)) && matchesSpell(s, query.value)));
const counts = computed(() => {
  const grouped = new Map<string, number>();
  for (const { element } of results.value) grouped.set(element.id, (grouped.get(element.id) ?? 0) + 1);
  return grouped;
});
const spells = computed(() => results.value.filter(s => !filter.value || filter.value === s.element.id));
const selected = computed(() => spells.value.find(s => s.id === selectedId.value) ?? spells.value[0]);
const research = computed(() => {
  const project = selected.value && researchProject(selected.value.id);
  return project ? researchCheck(props.profile, project) : null;
});
const goal = computed(() => researchPath(props.profile)?.goal);
const path = computed(() => research.value ? researchPath(props.profile, research.value.project.id) : null);
const prerequisites = computed(() => path.value?.steps.slice(0, -1).map(step => step.project.name).join(" → ") ||
  research.value?.missingPrereqs.map(id => researchProject(id)?.name).join("、"));
const shortfall = computed(() => path.value?.costs.filter(cost => cost.missing > 0)
  .map(cost => cost.missing + " " + cost.name).join("、"));
const materialCost = computed(() => Object.entries(research.value?.project.cost.resources ?? {})
  .map(([id, amount]) => amount + " " + RESOURCE_META[id as keyof typeof RESOURCE_META].name).join(" · "));

function resetFilter() {
  query.value = "";
  filter.value = "";
  onlyOwned.value = false;
  search.value?.focus();
}
function select(id: string) {
  selectedId.value = id;
  void revealChapter(details.value);
}
watch([query, filter, onlyOwned], () => {
  selectedId.value = "";
  if (details.value) details.value.scrollTop = 0;
  if (list.value?.parentElement) list.value.parentElement.scrollTop = 0;
});
onMounted(() => {
  if (!selectedId.value) return;
  const entry = list.value?.querySelector<HTMLButtonElement>('[aria-pressed="true"]');
  entry?.focus({ preventScroll: true });
  entry?.scrollIntoView({ block: "nearest" });
  void revealChapter(details.value);
});
</script>

<style scoped>
.rune { flex: 0 0 32%; position: relative; display: grid; place-items: center; }
.rune .folio-dial { width: 100%; opacity: .6; }
.rune img { position: absolute; width: 70%; object-fit: contain; }
.spell-list { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(215px, 100%), 1fr)); gap: 3px 1em; }
.spell-list .trailing { font-size: max(12px, .86em); white-space: nowrap; }
.swatch { flex: none; width: .62em; height: .62em; background: currentColor; transform: rotate(45deg); }
.owned { display: flex; align-items: center; gap: .4em; margin-top: 1em; cursor: pointer; }
input { accent-color: var(--jade); }
input[type=search] {
  width: 100%; border: 1px solid var(--line); color: var(--text); padding: .68em; background: #081921; font: inherit;
}
input[type=search]::placeholder { color: var(--mist); }
input:focus-visible { outline: 2px solid var(--jade); outline-offset: 1px; }
.margin-notes .gbtn { margin-bottom: .9em; }
.study-heading { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: .5em; }
.margin-notes .missing { color: var(--sw-warn, #ff9a80); }
@media (max-width: 760px) {
  .leaf .spell-list { max-height: min(45vh, 320px); overflow: auto; }
}
</style>
