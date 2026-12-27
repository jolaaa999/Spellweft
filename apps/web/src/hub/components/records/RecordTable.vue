<template>
  <div class="ledger-page" :class="page">
    <header>
      <h2>{{ copy.title }}</h2>
      <span role="status">{{ results.length }} 项{{ onlyRecorded ? '有记录' : '' }}</span>
      <button v-if="template" class="tag" type="button" @click="template = ''">
        {{ templateName }} <HubIcon name="close" :size="14" /><span class="hub-sr-only">取消杖型筛选</span>
      </button>
    </header>
    <p>{{ copy.hint }}</p>
    <p v-if="career.partial && page !== 'creatures'" class="partial">以下为新版起已记录的明细，旧档缺失的来源未作推算。</p>
    <div class="filters">
      <input ref="search" v-model="query" type="search" :aria-label="'搜索' + copy.title" :placeholder="copy.placeholder"
             @keydown.esc="clearSearch" />
      <label><input type="checkbox" v-model="onlyRecorded" />只看有记录</label>
      <label v-if="page === 'wands'"><input type="checkbox" v-model="grouped" @change="template = ''" />按杖型合并</label>
      <div v-if="last > 1" class="pager">
        <button type="button" aria-label="上一页" :disabled="current <= 1" @click="turn(-1)">
          <HubIcon name="back" :size="16" />
        </button>
        <span aria-live="polite">{{ current }} / {{ last }}</span>
        <button type="button" aria-label="下一页" :disabled="current >= last" @click="turn(1)">
          <HubIcon name="chevron" :size="16" />
        </button>
      </div>
    </div>
    <template v-if="results.length">
      <div class="heading grid" role="group" aria-label="选择排序指标">
        <span>{{ page === 'wands' && grouped ? '杖型' : copy.column }}</span>
        <button v-for="[key, label] in fields" :key="key" type="button" :aria-pressed="key === sort"
                :aria-label="label + (key === sort ? descending ? ' · 从高到低' : ' · 从低到高' : ' · 点击排序')"
                @click="sortBy(key)">
          {{ label }}<span v-if="sort === key" aria-hidden="true">{{ descending ? '↓' : '↑' }}</span>
        </button>
      </div>
      <ul ref="list" class="rankings" @keydown="focusChoice($event, '.entry', 'column')">
        <li v-for="row in visible" :key="row.id">
          <button type="button" class="entry grid" :aria-expanded="active === row.id"
                  :data-instance="row.kind === 'wands' && row.source === 'collection' ? row.id : undefined"
                  @click="toggle(row.id)">
            <span class="identity">
              <WandIcon v-if="row.kind === 'wands'" :id="row.templateId" :archetype="wandArt(row.name)" />
              <img v-else-if="row.kind === 'spells'" :src="spellIconUrl(row.id, row.spell.kind)" alt="" />
              <CreaturePortrait v-else :entry="row.creature" />
              <span><strong>{{ row.name }}</strong><small>{{ row.note }}</small></span>
            </span>
            <span v-for="[key, label] in fields" :key="key" class="metric" :class="{ sorted: sort === key }">
              <span class="metric-name">{{ label }}</span>
              <span>{{ amount(row.stats[key]) }}</span>
              <i v-if="sort === key" aria-hidden="true" :style="{ width: 100 * (row.stats[key] ?? 0) / max + '%' }" />
            </span>
            <HubIcon class="arrow" name="chevron" :size="15" />
          </button>
          <div v-if="active === row.id" class="details">
            <template v-if="row.kind === 'wands'">
              <template v-if="row.item">
                <p>
                  <span v-if="row.item.source === 'loot'">{{ date(row.item.acquiredAt) }} 带出 · </span>
                  当前装配 {{ row.item.slots.map(id => id && spellView(id)?.name).filter(Boolean).join('、') || '空槽' }}
                </p>
                <button type="button" @click="openRecordPage(profile, { to: 'wands', id: row.id })">
                  查看这把法杖 <HubIcon name="chevron" :size="14" />
                </button>
              </template>
              <template v-else-if="row.source === 'template'">
                <p>汇总同款法杖。单局最高取各条目的最高值。</p>
                <button type="button" @click="showTemplate(row.templateId)">逐把查看 <HubIcon name="chevron" :size="14" /></button>
              </template>
              <p v-else-if="row.source === 'legacy'">旧档只留下了杖型，无法确定是哪一把。这份伤害不计入单杖成就。</p>
              <p v-else>冒险中使用过的法杖，即使未带回收藏也会单独记录。</p>
            </template>
            <template v-else-if="row.kind === 'spells'">
              <p>{{ row.unlocked ? '已解锁' : '待研究' }} · {{ row.spell.summary }}</p>
              <button type="button" @click="readSpell(row.id)">查看法术图鉴 <HubIcon name="chevron" :size="14" /></button>
            </template>
            <template v-else>
              <p>{{ row.creature.known ? row.creature.tip : row.creature.clue }}</p>
              <button type="button" @click="openCreature(row.id)">查看生灵图鉴 <HubIcon name="chevron" :size="14" /></button>
            </template>
          </div>
        </li>
      </ul>
    </template>
    <div v-else class="blank">
      <WorkshopArt item="quill-ink" />
      <h3>{{ query.trim() || template ? '没有符合条件的条目' : '还没有相关实战记录' }}</h3>
      <button v-if="query || template || onlyRecorded" type="button" @click="reset">清除筛选</button>
      <button v-else type="button" @click="go('/adventure/prepare')">准备出发</button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from "vue";
import { spellIconUrl } from "../../../game/spellIcons";
import WandIcon from "../../../ui/WandIcon.vue";
import { spellView, type HubProfile } from "../../data/content";
import { bookmarkJournal } from "../../data/codex";
import type { Career } from "../../records";
import { navigateTo as go } from "../../state/navigation";
import { readSpell } from "../../state/trySpell";
import HubIcon from "../HubIcon.vue";
import WorkshopArt from "../WorkshopArt.vue";
import CreaturePortrait from "../codex/CreaturePortrait.vue";
import { focusChoice } from "../codex/choiceKeys";
import { date } from "../codex/journeyText";
import { amount, columns, creatureEntries, groupWands, rankEntries, spellEntries, wandArt, wandEntries,
  type Metric, type Shelf } from "./ledger";
import { openRecordPage } from "./links";

const props = defineProps<{ page: Shelf; profile: HubProfile; career: Career; initialId?: string; initialSort?: Metric }>();
const copy = computed(() => ({
  wands: { title: "法杖战绩", column: "法杖", placeholder: "杖名、收藏序号或来源",
    hint: "逐把记录实际伤害，不含角色技能、被动和过量伤害。选择列名排序，选择法杖查看详情。" },
  spells: { title: "法术战绩", column: "法术", placeholder: "名称、元素或效果",
    hint: "获得只计选牌和拾取法杖时取得的法术。进阶只计选中的进化。使用次数按成功施法时实际读到的牌计算。" },
  creatures: { title: "生灵战绩", column: "生灵", placeholder: "名称、图录编号或区域",
    hint: "同种生灵一局只记一次相遇，击杀逐个累加。旧档中没有物种记录的击杀只计入总数。" },
})[props.page]);
const fields = computed(() => Object.entries(columns[props.page]) as [Metric, string][]);
const search = ref<HTMLInputElement>();
const list = ref<HTMLElement>();
const query = ref("");
const grouped = ref(false);
const template = ref("");
const onlyRecorded = ref(false);
const sort = ref<Metric>(fields.value.find(([key]) => key === props.initialSort)?.[0] ?? fields.value[0][0]);
const descending = ref(true);
const active = ref(props.initialId);
const wands = computed(() => wandEntries(props.profile, props.career));
const templateName = computed(() => wands.value.find(item => item.templateId === template.value)?.name);
const rows = computed(() => {
  if (props.page === "spells") return spellEntries(props.profile, props.career);
  if (props.page === "creatures") return creatureEntries(props.profile);
  if (grouped.value) return groupWands(wands.value);
  return template.value ? wands.value.filter(row => row.templateId === template.value) : wands.value;
});
const results = computed(() => rankEntries(rows.value, query.value, sort.value, onlyRecorded.value, descending.value));
const max = computed(() => Math.max(1, results.value[descending.value ? 0 : results.value.length - 1]?.stats[sort.value] ?? 0));
const size = 10;
const current = ref(1 + Math.floor(Math.max(0, results.value.findIndex(item => item.id === active.value)) / size));
const last = computed(() => Math.max(1, Math.ceil(results.value.length / size)));
const visible = computed(() => results.value.slice((current.value - 1) * size, current.value * size));

function openCreature(id: string) {
  bookmarkJournal(props.profile, "bestiary", id);
  go("/journal/bestiary");
}
function showTemplate(id: string) {
  template.value = id;
  grouped.value = false;
  query.value = "";
  onlyRecorded.value = false;
  search.value?.focus();
}
function clearSearch(event: KeyboardEvent) {
  if (event.isComposing || !query.value) return;
  event.preventDefault();
  query.value = "";
}
function reset() {
  onlyRecorded.value = false;
  query.value = "";
  template.value = "";
  search.value?.focus();
}
function sortBy(key: Metric) {
  descending.value = sort.value !== key || !descending.value;
  sort.value = key;
}
function turn(delta: number) {
  current.value = Math.min(last.value, Math.max(1, current.value + delta));
  active.value = undefined;
  void nextTick(() => list.value?.querySelector<HTMLButtonElement>(".entry")?.focus());
}
function reveal(focus: boolean) {
  const entry = list.value?.querySelector<HTMLButtonElement>('[aria-expanded="true"]');
  if (!entry) return;
  if (focus) entry.focus({ preventScroll: true });
  entry.parentElement?.scrollIntoView({ block: "nearest", inline: "nearest" });
}
function toggle(id: string) {
  active.value = active.value === id ? undefined : id;
  void nextTick(() => reveal(false));
}
watch([query, onlyRecorded, grouped, template, sort, descending], () => {
  current.value = 1;
  active.value = undefined;
});
watch(last, pages => { current.value = Math.min(current.value, pages); });
onMounted(() => {
  if (props.initialId) reveal(true);
});
</script>

<style scoped src="./ledger.css"></style>
