<template>
  <section class="catalogue" :aria-label="mode === 'research' ? '研究项目' : '永久法术'">
    <ResearchNotebook v-if="mode === 'research'" ref="notebook" :path="path" :known="known"
                      :latest="profile.history?.[0]" @seek="revealStep" />
    <div class="filter-bar">
      <input ref="searchBox" v-model="search" type="search" placeholder="名称、元素或效果" class="spell-find"
             aria-label="搜索法术与效果" @input="selectedSpell = ''" />
      <select v-model="branch" class="spell-find" aria-label="法术类别">
        <option value="">全部类别</option>
        <option v-for="(label, kind) in SPELL_KIND_NAMES" :key="kind" :value="kind">{{ label }}</option>
      </select>
      <div v-if="mode === 'research'" class="research-filters" role="group" aria-label="研究进度">
        <button v-for="(label, id) in researchFilters" :key="id" type="button" class="page-tab"
                :class="{ active: activeFilter === id }" :aria-pressed="activeFilter === id" @click="activeFilter = id">
          {{ label }} <span class="filter-count">{{ counts[id] }}</span>
        </button>
      </div>
      <template v-else>
        <label class="owned"><input type="checkbox" v-model="onlyOwned" />只看已解锁</label>
        <span class="filter-note">已解锁 {{ known.size }} / {{ SPELL_VIEWS.length }}</span>
        <GameButton label="去研究台解锁" compact icon="research" variant="gold" @click="navigateTo('/workshop/research')" />
      </template>
      <button v-if="search || branch || onlyOwned || activeFilter !== 'all'" type="button" class="reset" @click="resetFilters">清除筛选</button>
      <span class="result-count" role="status">{{ total }} 项</span>
    </div>

    <div ref="shelf" class="shelf" :aria-label="mode === 'research' ? '研究清单' : '法术清单'" tabindex="0" role="region">
      <div v-if="!total" class="research-empty">
        <WorkshopArt :item="mode === 'research' ? 'quill-ink' : 'open-grimoire'" />
        <h2>{{ mode === "research" ? "没有符合条件的项目。" : "没有符合条件的法术。" }}</h2>
        <p v-if="mode === 'research' && activeFilter === 'available' && !search && !branch">
          {{ counts.done === counts.all ? "全部织式均已解锁。" : "查看前置要求和所需材料，或先到试法庭免费试射。" }}
        </p>
        <GameButton label="查看全部" icon="back" variant="gold" @click="resetFilters" />
      </div>
      <div v-else-if="mode === 'research'" class="card-grid research-list">
        <article v-for="({ project, state, check }, index) in visibleProjects" :key="project.id"
                 class="research-card" :class="[state, { marked: path?.goal.id === project.id }]"
                 :aria-label="project.name" tabindex="-1" :style="{ '--hue': project.element.color }">
          <div class="research-top">
            <span class="spell-rune">
              <img :src="spellIconUrl(project.spellId, spellView(project.spellId)?.kind ?? 'projectile')" alt="" />
            </span>
            <div>
              <h2 class="research-name">{{ project.name }}</h2>
              <span class="spell-meta">{{ project.element.name }} · 第 {{ project.tier }} 阶</span>
            </div>
            <span class="state">
              <HubIcon :name="state === 'done' ? 'check' : state === 'locked' ? 'lock' : 'research'" :size="14" />
              {{ state === 'short' ? shortage(check) : state === 'locked' ? '前置未完成' : researchFilters[state] }}
            </span>
          </div>
          <p class="research-body">{{ project.description }}</p>
          <div class="research-facts">{{ researchEffect(project) }}</div>
          <div v-if="project.requires.length" class="req-line">
            前置
            <button type="button" v-for="req in project.requires" :key="req"
                    :class="check.missingPrereqs.includes(req) ? 'unmet' : 'met'" @click="seek(req)">
              {{ researchProject(req)?.name ?? req }} ›
            </button>
          </div>
          <div class="research-foot">
            <div v-if="!check.completed" class="research-costs">
              <span v-for="cost in costEntries(profile, project)" :key="cost.id" class="cost"
                    :class="{ lack: cost.have < cost.need }"
                    :title="cost.name + ' · 持有 ' + cost.have + '，需要 ' + cost.need">
                <HubIcon :name="cost.id === 'mana-crystal' ? 'gem' : cost.icon" :size="13" />
                {{ cost.name }} {{ cost.have }}/{{ cost.need }}
              </span>
            </div>
            <span v-else class="done-note">已写入法术库</span>
            <div class="controls">
              <button v-if="path?.goal.id === project.id" class="show-path" type="button" aria-haspopup="dialog"
                      @click="notebook?.openPath()">查看路线</button>
              <ResearchBookmark v-if="!check.completed" :project="project" :target="path?.goal.id" />
              <button type="button" class="try-now" :aria-label="'试射' + project.name" @click="trySpells([project.spellId])">试射</button>
              <GameButton v-if="!check.completed" label="开始研究" compact variant="primary" :sound="false"
                          :disabled="state !== 'available'" @click="study(project.id, index)" />
            </div>
          </div>
        </article>
      </div>
      <div v-else class="card-grid spells">
        <button v-for="spell in spells" :key="spell.id" type="button" class="spell-card"
                :class="[{ locked: !known.has(spell.id) }, 'element-' + spell.element.id]"
                :style="{ '--hue': spell.element.color }" @click="readSpell(spell.id)">
          <span class="spell-head">
            <span class="spell-rune"><img :src="spellIconUrl(spell.id, spell.kind)" alt="" /></span>
            <span>
              <strong class="spell-name">{{ spell.name }}</strong>
              <span class="spell-meta">{{ spell.element.name }} · {{ SPELL_KIND_NAMES[spell.kind] }} · {{ manaLabel(spell.manaCost) }}</span>
            </span>
          </span>
          <span class="spell-desc">{{ spell.summary }}</span>
          <span class="spell-foot">
            <HubIcon :name="known.has(spell.id) ? 'check' : 'lock'" :size="13" />
            {{ known.has(spell.id) ? "永久已解锁" : path?.goal.spellId === spell.id ? "研习目标" : "未解锁" }}
            <span>{{ known.has(spell.id) ? "查看详情与试射" : "通过研究解锁" }} ›</span>
          </span>
        </button>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";
import { spellIconUrl } from "../../../game/spellIcons";
import { manaLabel, matchesSpell, researchProject, SPELL_KIND_NAMES, SPELL_VIEWS, spellView, type HubProfile } from "../../data/content";
import { navigateTo } from "../../state/navigation";
import { researchProject as complete } from "../../state/hubStore";
import { readSpell, takeSpellSelection, trySpells } from "../../state/trySpell";
import GameButton from "../GameButton.vue";
import HubIcon from "../HubIcon.vue";
import WorkshopArt from "../WorkshopArt.vue";
import ResearchBookmark from "./ResearchBookmark.vue";
import ResearchNotebook from "./ResearchNotebook.vue";
import { researchPath } from "./researchPath";
import { costEntries, researchEffect, researchFilters, researchRows, shortage } from "./workshop";

const props = defineProps<{ mode: "research" | "spells"; profile: HubProfile }>();
const known = computed(() => new Set(props.profile.meta.library.unlocked));
const path = computed(() => researchPath(props.profile));
const notebook = ref<InstanceType<typeof ResearchNotebook>>();
const searchBox = ref<HTMLInputElement>();
const shelf = ref<HTMLElement>();
const selectedSpell = ref(spellView(takeSpellSelection())?.id ?? "");
const search = ref(spellView(selectedSpell.value)?.name ?? "");
const branch = ref("");
const onlyOwned = ref(false);
const activeFilter = ref<keyof typeof researchFilters>("all");

const spells = computed(() => SPELL_VIEWS.filter(spell =>
  (!branch.value || spell.kind === branch.value) && (!onlyOwned.value || known.value.has(spell.id)) &&
  (selectedSpell.value ? selectedSpell.value === spell.id : matchesSpell(spell, search.value))));
const rows = computed(() => researchRows(props.profile));
const matches = computed(() => {
  const ids = new Set(spells.value.map(spell => spell.id));
  return rows.value.filter(({ project }) => ids.has(project.spellId));
});
const counts = computed(() => {
  const totals = { all: matches.value.length, done: 0, available: 0, locked: 0, short: 0 };
  for (const { state } of matches.value) totals[state]++;
  return totals;
});
const visibleProjects = computed(() => activeFilter.value === "all" ? matches.value :
  matches.value.filter(({ state }) => state === activeFilter.value));
const total = computed(() => props.mode === "research" ? visibleProjects.value.length : spells.value.length);

watch([search, branch, onlyOwned, activeFilter, selectedSpell], () => shelf.value?.scrollTo(0, 0));

function clearSelection() {
  selectedSpell.value = "";
  activeFilter.value = "all";
  search.value = "";
  branch.value = "";
  onlyOwned.value = false;
}

function resetFilters() {
  clearSelection();
  searchBox.value?.focus();
}

function seek(id: string, focusSearch = true) {
  const project = researchProject(id);
  if (!project) return;
  clearSelection();
  selectedSpell.value = project.spellId;
  search.value = project.name;
  if (focusSearch) searchBox.value?.focus();
}

async function revealStep(id: string) {
  seek(id, false);
  await nextTick();
  shelf.value?.querySelector<HTMLElement>(".research-card")?.focus();
}

async function study(id: string, index: number) {
  const from = document.activeElement;
  if (!await complete(id)) return;
  if (document.activeElement !== from && document.activeElement !== document.body) return;
  // 研究成功后，按钮会消失；筛选为“可研究”时整行也会移出列表。
  await nextTick();
  const actions = shelf.value?.querySelectorAll<HTMLButtonElement>(".try-now");
  const next = actions?.[Math.min(index, actions.length - 1)];
  (next ?? searchBox.value)?.focus();
}
</script>

<style scoped>
.catalogue { display: flex; flex-direction: column; height: 100%; }
.filter-bar, .research-filters, .owned, .research-top, .spell-head, .research-foot, .controls,
.research-costs, .cost, .state, .spell-foot { display: flex; align-items: center; gap: .55em; }
.filter-bar { gap: .55em 1em; flex-wrap: wrap; padding: 0 0 .82em; }
.filter-bar .spell-find {
  margin: 0; min-height: 36px; width: min(14em, 100%); padding: .52em .8em;
  font-size: 1em; color: var(--text); background: #081821e0; border: 1px solid var(--edge);
}
.filter-bar select.spell-find { width: auto; }
.spell-find::placeholder { color: var(--muted); }
.research-filters { flex-wrap: wrap; gap: 2px; }
.research-filters .page-tab { font-size: .96em; letter-spacing: normal; padding: .58em .72em; }
.filter-count { font-size: .95em; color: var(--sea); }
.owned { cursor: pointer; accent-color: var(--sea); }
.filter-note, .result-count, .done-note { color: var(--muted); }
.result-count { margin-left: auto; }
.shelf { min-height: 0; flex: 1; overflow: auto; padding-right: 3px; }
.shelf:focus-visible { outline: 1px solid var(--sea); outline-offset: -2px; }
.catalogue .card-grid {
  display: grid; grid-template-columns: repeat(auto-fit, minmax(min(408px, 100%), 1fr));
  gap: 0 clamp(12px, 1.6vw, 28px); align-items: stretch;
}
.research-card, .spell-card {
  display: flex; flex-direction: column; gap: .31em; position: relative;
  text-align: left; padding: 1em .95em .87em; border: none; border-top: 1px solid var(--edge);
  color: var(--text);
  background:
    radial-gradient(ellipse at 0 0, color-mix(in srgb, var(--hue) 10%, transparent), transparent 47%),
    linear-gradient(107deg, #102933c9, #071b2480);
}
.research-card:focus-within, .research-card:hover, .spell-card:hover { background-color: #235455; }
.research-card.done { background: linear-gradient(107deg, #103c3da6, #0b222775); }
.research-card.locked { background: #08182193; }
.research-card.marked {
  border-top-color: var(--gold); box-shadow: inset 2px 0 var(--gold);
  background: radial-gradient(ellipse at 0 0, #c5974d38, transparent 62%), #0c292ed9;
}
.research-card:focus-visible { outline: 2px solid var(--sea); outline-offset: -2px; }
.research-top, .spell-head { gap: .9em; }
.spell-rune { display: grid; place-items: center; width: 3.2em; height: 3.2em; flex: none; }
.spell-rune img { width: 100%; height: 100%; object-fit: contain; }
.research-name, .spell-name { margin: 0; font: 600 1.3em/1.3 var(--display); letter-spacing: .055em; }
.spell-meta { display: block; color: var(--hue); font-size: max(12px, .91em); margin-top: .15em; }
.state { margin-left: auto; color: var(--sea); font-size: max(12px, .92em); gap: .28em; }
.locked .state, .locked .spell-foot { color: var(--muted); }
.short .state, .research-costs .lack, .req-line .unmet { color: var(--sw-warn, #ff9a80); }
.research-body, .spell-desc { color: var(--muted); margin: .25em 0; line-height: 1.55; }
.research-facts, .req-line, .research-costs, .done-note, .spell-foot { font-size: max(12px, .92em); }
.research-facts { color: var(--gold); }
.req-line, .research-costs { color: var(--muted); }
.research-foot { justify-content: space-between; flex-wrap: wrap; gap: .5em; padding-top: .6em; margin-top: auto; }
.controls { margin-left: auto; flex-wrap: wrap; gap: .4em 1em; }
.research-costs { flex-wrap: wrap; gap: .3em .85em; }
.cost { gap: .25em; white-space: nowrap; }
.cost svg { color: var(--gold); }
.req-line button, .try-now, .show-path, .reset {
  color: var(--gold); padding: .34em; background: none; border: 0; cursor: pointer;
  text-decoration: underline; text-underline-offset: .28em;
}
.req-line .met, .try-now:hover, .show-path:hover, .reset:hover, .req-line button:hover { color: var(--sea); }
.catalogue .spells { grid-template-columns: repeat(auto-fill, minmax(min(300px, 100%), 1fr)); }
.spell-card { cursor: pointer; gap: .5em; }
.spell-card:focus-visible { outline: 2px solid var(--sea); outline-offset: -2px; }
.spell-foot { margin-top: auto; color: var(--sea); }
.spell-foot span { margin-left: auto; color: var(--gold); }
.research-empty { display: grid; justify-items: center; gap: 1em; text-align: center; margin: 4vh auto; }
.research-empty .workshop-art { width: min(20vh, 148px); }
.research-empty h2 { margin: 0; font: 600 1.5em var(--display); color: var(--gold-bright); }
.research-empty p { margin: 0; color: var(--muted); }
@media (max-width: 910px) {
  .catalogue .card-grid { grid-template-columns: repeat(auto-fill, minmax(min(320px, 100%), 1fr)); }
  .research-filters .page-tab { padding-inline: .42em; }
  .filter-bar { gap: .4em .55em; }
  .filter-bar .spell-find[type=search] { width: 12.5em; }
}
@media (max-width: 680px), (max-height: 520px) {
  .catalogue { height: auto; }
  .shelf { padding-right: 0; overflow: visible; }
}
</style>
