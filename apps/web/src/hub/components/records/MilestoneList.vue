<template>
  <section ref="section" class="milestones" tabindex="-1" aria-label="计数成就">
    <header>
      <h2>计数成就</h2>
      <span>已达成 {{ tally.earned }} / {{ tally.total }} 阶</span>
      <button type="button" @click="openRecordPage(profile, { to: 'records', page: 'overview' })">
        终身战绩 <HubIcon name="chevron" :size="15" />
      </button>
    </header>
    <p>每项有四阶。选择任一成就，查看对应战绩。{{ partial ? '旧档缺少部分明细，只计算已记录的进度。' : '' }}</p>
    <ol>
      <li v-for="item in medals" :key="item.id">
        <button type="button" class="milestone" :data-medal="item.id"
                @click="inspect(item)">
          <RecordSeal :icon="item.icon" :level="item.earned" />
          <span class="goal-copy">
            <strong>{{ item.title }}</strong>
            <small>{{ item.goal }} {{ medalAmount(item, item.value) }}</small>
          </span>
          <span class="steps">
            <span v-for="(value, index) in item.steps" :key="value"
                  :class="{ earned: index < item.earned, next: index === item.earned }">
              <span class="hub-sr-only">{{ index < item.earned ? '已达成' : '未达成' }}</span>
              {{ medalAmount(item, value) }}
            </span>
          </span>
          <span class="status">
            <span>{{ item.earned === item.steps.length ? '全部达成' : '还差 ' + remaining(item) }}</span>
            <progress :max="item.target" :value="Math.min(item.value, item.target)" :aria-label="item.title" />
          </span>
          <HubIcon class="detail" name="chevron" :size="15" />
        </button>
      </li>
    </ol>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import type { HubProfile } from "../../data/content";
import { medalTally, type RecordMedal } from "../../records/medals";
import HubIcon from "../HubIcon.vue";
import RecordSeal from "./RecordSeal.vue";
import { medalAmount } from "./ledger";
import { openRecordPage, takeRecordPage } from "./links";

const props = defineProps<{ profile: HubProfile; medals: RecordMedal[]; partial: boolean }>();
const tally = computed(() => medalTally(props.medals));
const section = ref<HTMLElement>();
function inspect(item: RecordMedal) {
  const sort = item.id === "evolve" ? "evolutions" : item.id === "spell" ? "casts" : undefined;
  openRecordPage(props.profile, { to: "records", page: item.page, id: item.subject, sort });
}
function remaining(item: RecordMedal) {
  const gap = item.target - item.value;
  return medalAmount(item, item.unit === "秒" ? Math.ceil(gap) : gap);
}
function reveal() {
  section.value?.focus({ preventScroll: true });
  section.value?.scrollIntoView({ block: "start", inline: "nearest" });
}
onMounted(() => {
  if (takeRecordPage(props.profile, "achievements")) reveal();
});
defineExpose({ reveal });
</script>

<style scoped>
.milestones { margin-block: 1.35em; scroll-margin-block-start: .5em; }
.milestones:focus-visible { outline: 1px solid var(--jade); outline-offset: 3px; }
.milestones header, .milestones header button { display: flex; align-items: center; gap: .38em 1em; flex-wrap: wrap; }
.milestones header span { color: var(--jade); }
.milestones button { border: 0; cursor: pointer; background: transparent; }
.milestones button:hover { background-color: #8ce1c50b; }
.milestones header button { margin-left: auto; gap: .32em; color: var(--gold-bright); padding: .45em; }
.milestones > p { font-size: .92em; margin-block: .25em .66em; }
.milestones ol { list-style: none; margin: 0; padding: 0; border-block: 1px solid var(--line-gold); }
.milestones li + li { border-top: 1px solid var(--seam); }
.milestone {
  width: 100%; padding: .8em .5em; display: grid; align-items: center;
  grid-template-columns: auto minmax(0, 1.45fr) minmax(0, 2.45fr) minmax(0, 1fr) auto;
  gap: 1em; text-align: left; overflow-wrap: anywhere;
}
.goal-copy strong { display: block; font: 600 1.2em var(--display); color: var(--gold-bright); letter-spacing: .05em; }
.goal-copy small { display: block; margin-top: .25em; }
.steps { display: flex; align-self: center; font-size: max(12px, .88em); color: var(--dim); }
.steps > span { text-align: center; flex: 1 1 25%; position: relative; padding-top: 1.15em; }
.steps > span::before {
  content: ""; position: absolute; top: .34em; left: 0; right: 0; height: 1px; background: var(--line);
}
.steps > span:first-child::before { left: 50%; }
.steps > span:last-child::before { right: 50%; }
.steps > span::after {
  content: ""; width: .56em; height: .56em; border: 1px solid currentColor; background: #102832;
  transform: translate(-50%, -50%) rotate(45deg); position: absolute; left: 50%; top: .34em;
}
.steps .earned { color: var(--jade); }
.steps .earned::after { background: currentColor; }
.steps .next { color: var(--gold-bright); }
.status { text-align: right; font-size: .96em; color: var(--jade); }
.status progress {
  display: block; width: 100%; margin-block-start: .56em; height: 4px; border: none; appearance: none; background: #35545a;
}
.status progress::-webkit-progress-bar { background: #35545a; }
.status progress::-webkit-progress-value { background: var(--jade); }
.status progress::-moz-progress-bar { background: var(--jade); }
.detail { color: var(--gold); }
@media (max-width: 1140px) {
  .milestone { grid-template-columns: auto minmax(0,1fr) minmax(0,1fr) auto; gap: .64em; }
  .steps { grid-row: 2; grid-column: 2 / 4; }
  .record-seal, .detail { grid-row: 1 / 3; }
  .detail { grid-column: 4; }
}
@media (max-width: 560px) {
  .milestone { grid-template-columns: auto minmax(0, 1fr) minmax(0, .74fr); }
  .milestone .record-seal { width: 3em; grid-row: 1; }
  .steps { grid-column: 1 / 4; }
  .detail { display: none; }
}
</style>
