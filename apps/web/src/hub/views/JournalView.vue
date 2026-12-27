<template>
  <BookPage v-if="profile" title="冒险日志" root="/journal" :mode="mode" :tabs="tabs">
    <template v-if="mode === 'index'">
      <aside class="ribbon" @keydown="focusChoice($event, '.book-item')">
        <h3>遗迹行记</h3>
        <button v-for="(chapter, index) in lessons" :key="chapter.name" class="book-item"
                :aria-pressed="lessonId === index" @click="lessonId = index; revealChapter(guide)">
          <WorkshopArt :item="chapter.art" /><strong>{{ chapter.name }}</strong><HubIcon name="chevron" :size="15" />
        </button>
        <p class="spaced">想知道下个区域有什么敌人？</p>
        <GameButton icon="leaf" compact variant="gold" label="查看区域攻略" @click="go('/journal/exploration')" />
      </aside>
      <article class="leaf" ref="guide" tabindex="-1" aria-label="冒险指南正文">
        <div class="book-lead">
          <WorkshopArt :item="lesson.art" />
          <div><h2 aria-live="polite">{{ lesson.name }}</h2><p>{{ lesson.lead }}</p></div>
        </div>
        <section v-for="([title, body], index) in lesson.notes" :key="title" class="lesson-note spaced">
          <span class="numeral" aria-hidden="true">{{ index + 1 }}</span>
          <div><h3>{{ title }}</h3><p>{{ body }}</p></div>
        </section>
        <GameButton :label="lesson.action" icon="start" variant="primary" @click="go(lesson.path)" />
      </article>
      <aside class="margin-notes">
        <h3>{{ profile.nickname }}的足迹</h3>
        <div class="book-line">冒险次数<b>{{ profile.stats.runs }} 次</b></div>
        <div class="book-line">击败守卫<b>{{ profile.stats.victories }} 次</b></div>
        <div class="book-line">累计击杀<b>{{ profile.stats.totalKills }}</b></div>
        <div class="book-line">最长存活<b>{{ profile.stats.runs ? formatSeconds(profile.stats.bestSurvival) : "暂无记录" }}</b></div>
        <button type="button" class="census" @click="go('/journal/achievements')">
          <MoonSeal class="small-portrait" :tier="campaign.highest" :lit="campaign.highest > 0" />
          <span>
            <strong>星蚀荣誉</strong>
            <small>星蚀 {{ campaign.highest }} / {{ lastTier }} 阶 · 誓约 {{ sworn.progress }} / {{ sworn.target }}</small>
          </span>
          <HubIcon name="chevron" :size="16" />
        </button>
        <button v-if="highlight" type="button" class="census" @click="go('/journal/bestiary')">
          <CreaturePortrait :entry="highlight" class="small-portrait" />
          <span>
            <strong>生灵图鉴</strong>
            <small>已目击 {{ knownCount }} / {{ pages.length }}</small>
          </span>
          <HubIcon name="chevron" :size="16" />
        </button>
        <button type="button" class="census" @click="go('/journal/records')">
          <WorkshopArt item="hourglass" class="small-portrait" />
          <span>
            <strong>终身战绩</strong>
            <small>{{ career.partial ? '已记录' : '实战' }} {{ playTime(career.seconds) }}</small>
          </span>
          <HubIcon name="chevron" :size="16" />
        </button>
        <h3 class="spaced">下一步</h3>
        <p v-if="!profile.stats.runs">先带着学徒法杖进入遗迹。边移动边施法，找到一个可以互动的地点。</p>
        <p v-else>{{ nextQuest?.description ?? '已经完成入门目标。试着挑战不同的法杖组合，收集新的战利品。' }}</p>
        <GameButton :label="!profile.stats.runs ? '开始第一次冒险' : nextQuest?.title ?? '查看组合手记'"
                    variant="gold" compact @click="go(!profile.stats.runs ? '/adventure/prepare' : nextQuest?.link ?? '/grimoire')" />
        <h3 class="spaced">上次冒险</h3>
        <p v-if="recent">{{ outcome(recent) }} · {{ recent.kills }} 击杀 · {{ formatSeconds(recent.survivedSeconds) }}</p>
        <p v-else>结算后会在这里留下记录。</p>
        <p v-if="lastVoyage" class="jade">{{ choiceLabel(lastVoyage) }}</p>
        <GameButton v-if="recent" label="查看远征历史" icon="journal" compact @click="go('/journal/history')" />
      </aside>
    </template>

    <DailyBoard v-else-if="mode === 'daily'" :profile="profile" />
    <CareerBoard v-else-if="mode === 'records'" :profile="profile" />

    <template v-else-if="mode === 'bestiary'">
      <Bestiary :pages="pages" :initial-id="bookmark" @region="openGuide" @forge="showForge(profile, $event)"
                @records="openRecordPage(profile, { to: 'records', page: 'creatures', id: $event })" />
    </template>

    <template v-else-if="mode === 'exploration'">
      <aside class="ribbon region-ribbon">
        <h3>区域攻略</h3>
        <div class="region-list" role="group" aria-label="切换区域" @keydown="focusChoice($event, '.book-item')">
          <button v-for="region in regions" :key="region.id" type="button" class="book-item"
                  :aria-pressed="current.id === region.id" @click="area = region.id; revealChapter(regionGuide)">
            <span>
              <strong>{{ region.name }}</strong>
              <span class="risk" role="img" :aria-label="'危险度 ' + region.tier + ' / 4'">
                <i v-for="n in 4" :key="n" :class="{ lit: n <= region.tier }" />
              </span>
            </span>
            <small v-if="profile.exploration['biome:' + region.id]" class="trailing jade">到访过</small>
          </button>
        </div>
        <GameButton icon="codex" compact label="生灵图鉴" @click="go('/journal/bestiary')" />
      </aside>
      <article class="leaf region-leaf" tabindex="-1" aria-label="区域详情" ref="regionGuide">
        <header class="book-lead">
          <CreatureHabitat :biome="current.id" />
          <div>
            <h2 aria-live="polite">{{ current.name }}</h2>
            <p>危险度 {{ current.tier }} / 4 · 常见敌人 {{ current.enemies.length }} 种</p>
            <p>{{ current.route }}</p>
          </div>
        </header>
        <button v-if="hunt" type="button" class="species-link den hunt"
                :aria-label="(hunt.known ? hunt.name : hunt.trace) + ' · 查看狩猎精英图鉴'"
                @click="openCreature(hunt.id)">
          <CreaturePortrait class="small-portrait" :entry="hunt" />
          <span>
            <strong>{{ hunt.known ? hunt.name : hunt.trace }}</strong>
            <span>{{ hunt.known ? '狩猎精英 · 猎场可得猎印' : '狩猎精英 · 查看猎场线索' }}</span>
          </span>
          <HubIcon name="chevron" :size="16" />
        </button>
        <button v-if="keeper" type="button" class="species-link den" :aria-label="(keeper.known ? keeper.name : keeper.trace) + ' · 查看生灵图鉴'"
                @click="openCreature(keeper.id)">
          <CreaturePortrait class="small-portrait" :entry="keeper" />
          <span>
            <strong>{{ keeper.known ? keeper.name : keeper.trace }}</strong>
            <span>{{ keeper.known ? '巢穴守卫 · 巢穴与宝库' : '巢穴守卫 · 查看目击线索' }}</span>
          </span>
          <HubIcon name="chevron" :size="16" />
        </button>
        <h3 class="roster-title">常见敌人</h3>
        <p class="public-note">目击后可查阅招式与地形应对。实际生命随远征阶段与遭遇变化。</p>
        <button v-for="enemy in current.enemies" :key="enemy.id" type="button" class="species-link" :aria-label="enemy.name + ' · 查看生灵图鉴'"
                @click="openCreature(enemy.id)">
          <CreaturePortrait v-if="encounters[enemy.id]" class="small-portrait" :entry="encounters[enemy.id]" />
          <span>
            <strong>{{ enemy.name }}</strong>
            <span>{{ enemy.tip }}</span>
          </span>
          <span class="life">
            {{ enemy.hp }} 基础生命
            <small>{{ encounters[enemy.id]?.known ? '查看图鉴' : '目击线索' }}</small>
          </span>
          <HubIcon name="chevron" :size="16" />
        </button>
        <GameButton label="准备出发" icon="start" variant="gold" @click="go('/adventure/prepare')" />
      </article>
      <aside class="margin-notes">
        <h3>探索记录 · {{ explorations.length }}</h3>
        <p v-if="!explorations.length" class="spaced">还没有探索记录。第一次进入遗迹后，再来翻看你的足迹。</p>
        <div v-for="entry in explorations" :key="entry.key" class="book-line">
          <div><strong>{{ entry.label }}</strong><p>首次记录 {{ date(entry.firstSeenAt) }}</p></div>
          <b>{{ entry.count }} 次</b>
        </div>
      </aside>
    </template>

    <JourneyArchive v-else :mode="mode" :profile="profile" />
  </BookPage>
</template>

<script setup lang="ts">
import { computed, ref } from "vue";
import WorkshopArt from "../components/WorkshopArt.vue";
import GameButton from "../components/GameButton.vue";
import HubIcon from "../components/HubIcon.vue";
import { date, outcome } from "../components/codex/journeyText";
import { focusChoice, revealChapter } from "../components/codex/choiceKeys";
import { choiceLabel, honours, lastTier } from "../components/ascent/atlas";
import { readableVoyage } from "../components/ascent/voyage";
import MoonSeal from "../components/ascent/MoonSeal.vue";
import { campaignOf } from "../growth/campaign";
import JourneyArchive from "../components/codex/JourneyArchive.vue";
import DailyBoard from "../daily/DailyBoard.vue";
import CareerBoard from "../components/records/CareerBoard.vue";
import { recordsOf } from "../records";
import { showForge } from "../relics/navigation";
import { playTime } from "../components/records/ledger";
import { openRecordPage } from "../components/records/links";
import BookPage from "../components/codex/BookPage.vue";
import Bestiary from "../components/codex/Bestiary.vue";
import CreaturePortrait from "../components/codex/CreaturePortrait.vue";
import CreatureHabitat from "../components/codex/CreatureHabitat.vue";
import { formatSeconds } from "../data/content";
import { lessons, regions, journalQuests, creaturePages, bookmarkJournal, takeJournalBookmark } from "../data/codex";
import { explorationEntries } from "../adapters/progressionAdapter";
import { navigateTo as go } from "../state/navigation";
import { hub } from "../state/hubStore";

type Mode = "index" | "quests" | "achievements" | "history" | "exploration" | "bestiary" | "daily" | "records";
const props = defineProps<{ mode: Mode }>();
const tabs = [
  ["index", "冒险指南"], ["quests", "任务"], ["daily", "每日委托"], ["achievements", "成就"],
  ["records", "终身战绩"], ["history", "历史"], ["exploration", "区域与敌人"], ["bestiary", "生灵图鉴"],
];
const profile = computed(() => hub.profile!);
const career = computed(() => recordsOf(profile.value));
const campaign = computed(() => campaignOf(profile.value));
const sworn = computed(() => honours(campaign.value)[1]);
const guide = ref<HTMLElement>();
const regionGuide = ref<HTMLElement>();
const lessonId = ref(0);
const lesson = computed(() => lessons[lessonId.value]);
const bookmark = hub.profile ? takeJournalBookmark(hub.profile, props.mode) : undefined;
const pages = computed(() => creaturePages(profile.value));
const knownCount = computed(() => pages.value.filter(page => page.known).length);
const highlight = computed(() => pages.value.find(page => page.known) ?? pages.value[0]);
const encounters = computed(() => Object.fromEntries(pages.value.map(page => [page.id, page])));
const area = ref(bookmark ?? hub.profile?.lastRegion?.biomeId ?? "");
const current = computed(() => regions.find(region => region.id === area.value) ?? regions[0]);
const hunt = computed(() => current.value.huntId ? encounters.value[current.value.huntId] : undefined);
const keeper = computed(() => current.value.keeperId ? encounters.value[current.value.keeperId] : undefined);
function openCreature(id: string) {
  bookmarkJournal(profile.value, "bestiary", id);
  go("/journal/bestiary");
}
function openGuide(id: string) {
  bookmarkJournal(profile.value, "exploration", id);
  go("/journal/exploration");
}

const explorations = computed(() => explorationEntries(profile.value).sort((a, b) => b.firstSeenAt - a.firstSeenAt));
const recent = computed(() => profile.value.history[0]);
const lastVoyage = computed(() => readableVoyage(recent.value?.voyage));
const quests = computed(() => journalQuests(profile.value));
const nextQuest = computed(() => quests.value.find(goal => goal.progress < goal.target));

</script>

<style scoped>
.lesson-note { display: grid; grid-template-columns: 2em minmax(0, 1fr); gap: 1em; position: relative; }
.lesson-note .numeral {
  color: var(--gold); text-align: center; font: italic 1.12em/1.8 var(--serif);
  height: 1.8em; background: #112a36; border: 1px solid var(--line-gold); border-radius: 50%;
}
.lesson-note h3 { margin-bottom: .25em; font-size: 1.18em; }
.lesson-note p { max-width: 37em; text-wrap: pretty; }

.region-list { display: grid; }
.region-ribbon .book-item { padding-block: .74em; }
.region-ribbon .gbtn { width: 100%; }
.risk { display: flex; gap: 6px; margin: .54em 0 .16em 2px; }
.risk i { display: block; width: 6px; height: 6px; border: 1px solid #8a979f8e; transform: rotate(45deg); }
.risk .lit { border-color: #f5cc8d; background: #d4a65b; box-shadow: 0 0 4px #fac36040; }
.region-leaf .book-lead { gap: 1.1em; }
.region-leaf .habitat { flex: 0 0 30%; max-width: 180px; }
.region-leaf .book-lead p { margin-top: .32em; }
.region-leaf .roster-title { margin: 1.25em 0 .33em; }
.region-leaf .public-note { color: #aabecd; font-size: .93em; }
.region-leaf .species-link {
  display: flex;
  align-items: center;
  gap: .85em;
  padding: .95em .26em;
  width: 100%;
  color: var(--mist);
  text-align: left;
  border: 1px solid transparent;
  border-bottom-color: var(--seam);
  background: transparent;
  cursor: pointer;
  transition: background-color .16s ease;
}
.region-leaf .small-portrait { flex: 0 0 3.5em; }
.species-link span > span, .species-link small { display: block; margin-top: .22em; }
.species-link strong { color: var(--text); font: 600 1.16em var(--display); }
.species-link .life { color: var(--jade); text-align: right; margin-left: auto; flex: none; }
.species-link .hub-icon { flex: none; }
.region-leaf .den {
  padding: .68em 1em;
  background: linear-gradient(100deg, #ae85e62b, transparent);
  border-block-color: #ad88db4f;
}
.region-leaf .hunt {
  background: linear-gradient(100deg, #78ceac26, transparent);
  border-block-color: #90dbbd55;
}
.den .hub-icon { margin-left: auto; }
.den strong { color: var(--gold-bright); }
.species-link:hover { background-color: #9cdcd913; }
.region-list button:focus-visible, .species-link:focus-visible { outline: 2px solid var(--gold-bright); outline-offset: -2px; }
.census {
  display: flex;
  align-items: center;
  width: 100%;
  gap: .58em;
  padding: 1em 0;
  background: transparent;
  border: 0;
  border-bottom: 1px solid var(--line-gold);
  cursor: pointer;
  text-align: left;
}
.census .small-portrait { flex: none; width: 3.6em; }
.census > span { flex: 1; }
.census strong, .census small { display: block; }
.census strong { color: var(--gold-bright); letter-spacing: .06em; }
.census small { margin-block-start: .3em; }
.census:hover, .census:focus-visible { background: #73daca12; }
.census:focus-visible { outline: 2px solid var(--gold-bright); }
@media (max-width: 1070px) {
  .region-leaf .book-lead { flex-wrap: nowrap; }
  .region-leaf .habitat { flex-basis: 24%; }
  .region-leaf .small-portrait { flex-basis: 2.9em; }
}
@media (max-width: 645px) {
  .region-list { display: flex; overflow-x: auto; }
  .region-ribbon .book-item { flex: none; width: auto; }
  .region-ribbon .gbtn { width: auto; margin-top: .36em; }
  .region-leaf .habitat { min-width: 4em; }
  .species-link:not(.den) .small-portrait { flex-basis: 2.3em; }
  .species-link .life { font-size: .9em; }
  .region-leaf .species-link { gap: .56em; }
}
</style>
