<template>
  <aside class="ribbon career-nav">
    <h3>终身战绩</h3>
    <div role="group" aria-label="战绩分类" @keydown="focusChoice($event, '.book-item')">
      <button v-for="entry in chapters" :key="entry.id" class="book-item" type="button"
              :aria-pressed="page === entry.id" @click="select(entry.id)">
        <WorkshopArt :item="entry.art" />
        <strong>{{ entry.name }}</strong>
        <HubIcon name="chevron" :size="14" />
      </button>
    </div>
    <button type="button" class="medal-link" @click="openRecordPage(profile, { to: 'achievements' })">
      <HubIcon name="achievements" :size="18" />
      <span>计数成就 <small>{{ tally.earned }} / {{ tally.total }} 阶</small></span>
    </button>
    <p class="spaced">仅在冒险结算后更新，试法庭的练习不计入战绩。</p>
  </aside>
  <section ref="panel" class="leaf career-page" tabindex="-1"
           :aria-label="chapters.find(entry => entry.id === page)?.name">
    <CareerSummary v-if="page === 'overview'" :profile="profile" :career="career" :medals="medals" />
    <RecordTable v-else :key="page" :page="page" :profile="profile" :career="career"
                 :initial-id="mark?.id" :initial-sort="mark?.sort" />
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import type { HubProfile } from "../../data/content";
import { recordsOf } from "../../records";
import { medalTally, recordMedals, type RecordChapter } from "../../records/medals";
import WorkshopArt from "../WorkshopArt.vue";
import HubIcon from "../HubIcon.vue";
import { focusChoice, revealChapter } from "../codex/choiceKeys";
import CareerSummary from "./CareerSummary.vue";
import RecordTable from "./RecordTable.vue";
import { openRecordPage, takeRecordPage } from "./links";

const props = defineProps<{ profile: HubProfile }>();
const chapters = [
  { id: "overview", name: "战绩总览", art: "astrolabe-large" },
  { id: "wands", name: "法杖", art: "wand-rack" },
  { id: "spells", name: "法术", art: "magic-cards" },
  { id: "creatures", name: "生灵", art: "quill-ink" },
] as const;
const career = computed(() => recordsOf(props.profile));
const medals = computed(() => recordMedals(props.profile, career.value));
const tally = computed(() => medalTally(medals.value));
const mark = ref(takeRecordPage(props.profile, "records"));
const page = ref<RecordChapter>(mark.value?.page ?? "overview");
const panel = ref<HTMLElement>();
function select(value: RecordChapter) {
  if (value === page.value) return;
  page.value = value;
  mark.value = undefined;
  void revealChapter(panel.value);
}
onMounted(() => {
  if (mark.value && !mark.value.id) {
    panel.value?.focus({ preventScroll: true });
    void revealChapter(panel.value);
  }
});
</script>

<style scoped>
.career-nav .medal-link {
  display: flex; align-items: center; gap: .8em; width: 100%; text-align: left;
  margin-top: 1em; padding: .82em .75em; cursor: pointer; border: 0; border-block: 1px solid var(--line-gold);
  color: var(--gold-bright); background: linear-gradient(100deg, #e9bb6321, transparent);
}
.medal-link .hub-icon { flex: none; }
.medal-link small { display: block; color: var(--jade); }
.career-nav .medal-link:hover { background-color: #f4b33b13; }
.career-nav p { font-size: .94em; }
@media (max-height: 640px), (max-width: 980px) {
  .career-nav .book-item { padding-block: .45em; }
  .career-nav .medal-link { margin-top: .55em; padding-block: .45em; }
}
@media (max-width: 760px) {
  .career-nav { display: flex; align-items: center; flex-wrap: wrap; gap: .36em; }
  .career-nav h3, .career-nav p, .career-nav .book-item :is(.workshop-art, .hub-icon) { display: none; }
  .career-nav > div { display: flex; flex-wrap: wrap; gap: .2em; }
  .career-nav .book-item, .career-nav .medal-link { width: auto; margin: 0; padding: .46em .58em; }
  .career-nav .medal-link { gap: .32em; }
  .medal-link small { display: inline; }
}
</style>
