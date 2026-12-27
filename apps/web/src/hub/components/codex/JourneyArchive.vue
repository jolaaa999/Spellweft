<template>
  <template v-if="mode === 'history'">
    <aside class="ribbon chapter">
      <WorkshopArt item="quill-ink" class="chapter-art" />
      <h3>归途纪要</h3><p>共记录 {{ profile.history.length }} 场冒险</p>
      <p class="spaced jade">星蚀通关 {{ campaign.highest }} / {{ lastTier }} 阶</p>
      <GameButton label="查看星蚀荣誉" icon="achievements" compact @click="go('/journal/achievements')" />
      <p class="spaced">击败遗迹守卫即获胜。阵亡时保留一半矿石和魔晶，特殊结晶全部遗失。主动放弃不会带回本局战利品。实战击杀和时长仍计入终身战绩，每日委托不增加进度。</p>
      <GameButton label="查看终身战绩" icon="clock" compact @click="go('/journal/records')" />
    </aside>
    <section class="leaf">
      <div v-if="!profile.history.length" class="unwritten">
        <WorkshopArt item="sealed-scroll" />
        <h2>故事还未开始</h2><p>第一次从遗迹返回后，你可以在这里查看冒险结果和所获材料。</p>
        <GameButton label="前往准备" icon="start" variant="primary" @click="go('/adventure/prepare')" />
      </div>
      <article v-for="{ record, report, battle } in records" :key="record.runId" class="book-line history-line">
        <div>
          <h3 :class="{ jade: record.outcome === 'victory' }">{{ outcome(record) }} · {{ record.characterName }} {{ record.level }} 级</h3>
          <p>{{ date(record.endedAt) }} · 击杀 {{ record.kills }} · 存活 {{ formatSeconds(record.survivedSeconds) }}</p>
          <p v-if="record.relic && validRelic(record.relic)" class="jade">
            {{ relicById(record.relic.id).name }} · {{ record.relic.rank }} 阶　触发 {{ record.relic.count }} 次
          </p>
          <p v-if="battle">实际伤害 {{ amount(battle.damage) }} · 最高连杀 {{ battle.bestCombo }} · 获得法术 {{ battle.obtained }} 次 · 进阶 {{ battle.evolutions }} 次</p>
        </div>
        <div>
          <b>{{ resources(record.granted) || '未带回材料' }}</b>
          <p v-if="record.researchPoints">研究点 +{{ record.researchPoints }}</p>
          <p v-if="resources(record.lost)">遗失 {{ resources(record.lost) }}</p>
        </div>
        <details v-if="report" class="voyage-record">
          <summary>
            <strong>{{ report.name }}</strong>
            <span v-if="report.pledge" :class="{ jade: report.oathMet }">{{ report.pledge }}</span>
            <span v-if="report.notes">{{ report.notes }}</span>
            <span class="unfold">远征明细</span>
          </summary>
          <p>{{ report.itinerary.join('　›　') }}</p>
          <p>猎印 {{ report.seals }}　踏盘 {{ report.trials }}　宝箱 {{ report.opened }}　冒险开箱 {{ report.risks }}</p>
          <p v-if="report.rewards" class="jade">{{ report.rewards }}</p>
          <p v-if="report.study.length">
            研究点明细　<span v-for="entry in report.study" :key="entry.label">{{ entry.label }} +{{ entry.points }}　</span>
          </p>
        </details>
      </article>
    </section>
  </template>

  <template v-else>
    <aside class="ribbon chapter">
      <WorkshopArt :item="mode === 'quests' ? 'sealed-scroll' : 'rune-chest'" class="chapter-art" />
      <h3>{{ mode === "quests" ? "入门目标" : "成就陈列" }}</h3>
      <p v-if="mode === 'achievements'" class="jade">星蚀荣誉 {{ earned }} / {{ medals.length }}</p>
      <p class="jade">{{ mode === "achievements" ? "常规成就" : "已完成" }} {{ goals.filter(g => g.done).length }} / {{ goals.length }}</p>
      <GameButton v-if="mode === 'achievements'" icon="achievements" compact
                  :label="'计数成就 ' + tally.earned + ' / ' + tally.total" @click="milestones?.reveal()" />
      <GameButton v-else label="查看每日委托" icon="journal" compact @click="go('/journal/daily')" />
      <p class="spaced">{{ mode === 'quests' ? '从想尝试的一项开始。法术研究、仓库和角色成长都能带入后续冒险。' : '成就会记下你的冒险、击杀与成长里程碑。' }}</p>
    </aside>
    <section class="leaf">
      <AscentHonours v-if="mode === 'achievements'" :profile="profile" />
      <article v-for="goal in goals" :key="goal.id" class="book-line goal-line" :class="{ fulfilled: goal.done }">
        <div class="goal">
          <h3><HubIcon :name="goal.done ? 'check' : 'star'" :size="16" /> {{ goal.title }}</h3>
          <p>{{ goal.description }}</p>
          <progress :value="Math.min(goal.progress, goal.target)" :max="goal.target" :aria-label="goal.title" />
          <small :class="{ jade: goal.done }">{{ goal.done ? "已完成" : "进行中" }} · {{ Math.min(goal.progress, goal.target) }}/{{ goal.target }} {{ goal.unit }}</small>
        </div>
        <GameButton v-if="goal.link" compact variant="gold" label="前往" @click="go(goal.link)" />
      </article>
      <MilestoneList v-if="mode === 'achievements'" ref="milestones" :profile="profile"
                     :medals="counters" :partial="career.partial" />
    </section>
  </template>
</template>

<script setup lang="ts">
import { computed, ref } from "vue";
import { ACHIEVEMENTS, RESOURCE_META, formatSeconds, type AdventureRecord, type HubProfile } from "../../data/content";
import { journalQuests } from "../../data/codex";
import { navigateTo as go } from "../../state/navigation";
import { campaignOf } from "../../growth/campaign";
import AscentHonours from "../ascent/AscentHonours.vue";
import { honours, lastTier } from "../ascent/atlas";
import { readableVoyage, voyageReport } from "../ascent/voyage";
import { recordsOf, totalsOf } from "../../records";
import { relicById, validRelic } from "../../../game/relics/catalog";
import { amount } from "../records/ledger";
import { medalTally, recordMedals } from "../../records/medals";
import MilestoneList from "../records/MilestoneList.vue";
import GameButton from "../GameButton.vue";
import HubIcon from "../HubIcon.vue";
import WorkshopArt from "../WorkshopArt.vue";
import { date, outcome } from "./journeyText";

const props = defineProps<{ mode: "history" | "quests" | "achievements"; profile: HubProfile }>();
const campaign = computed(() => campaignOf(props.profile));
const medals = computed(() => honours(campaign.value));
const earned = computed(() => medals.value.filter(medal => medal.progress === medal.target).length);
const career = computed(() => recordsOf(props.profile));
const counters = computed(() => recordMedals(props.profile, career.value));
const tally = computed(() => medalTally(counters.value));
const milestones = ref<InstanceType<typeof MilestoneList>>();
const records = computed(() => props.profile.history.map(record => {
  const voyage = readableVoyage(record.voyage);
  return { record, battle: record.battle && totalsOf(record.battle),
    report: voyage && voyageReport(voyage, record.outcome === "victory", record.survivedSeconds) };
}));
const goals = computed(() => props.mode === "quests"
  ? journalQuests(props.profile).map(goal => ({ ...goal, done: goal.progress >= goal.target }))
  : ACHIEVEMENTS.map(goal => ({
      ...goal, description: goal.id === "achievement.victory" ? "击败一次遗迹守卫。" : goal.description,
      progress: goal.progress(props.profile), done: props.profile.achievements[goal.id] !== undefined, link: "",
    })));
function resources(wallet: AdventureRecord["granted"]): string {
  return Object.entries(wallet).filter(([, count]) => count > 0)
    .map(([id, count]) => (RESOURCE_META[id as keyof typeof RESOURCE_META]?.name ?? id) + " ×" + count).join(" · ");
}
</script>

<style scoped>
.goal { min-width: 0; flex: 1 1 260px; }
.goal progress {
  appearance: none; width: min(45%, 245px); margin-right: 10px; height: 5px; border: 0;
  background: #34515a; vertical-align: middle;
}
.goal progress::-webkit-progress-bar { background: #34515a; }
.goal progress::-webkit-progress-value { background: linear-gradient(90deg, #608e9d, var(--jade)); }
.goal progress::-moz-progress-bar { background: var(--jade); }

.chapter .chapter-art { filter: drop-shadow(0 .6em .6em #020d1c91); }
.chapter .gbtn { max-width: 100%; }
.chapter .gbtn :deep(.gbtn-label) { white-space: normal; }
.unwritten {
  display: grid; justify-items: center; text-align: center; align-content: center;
  min-height: 87%; gap: .65em; padding: 1em;
}
.unwritten .workshop-art { width: min(35%, 200px); margin-bottom: .6em; }
.unwritten p { max-width: 24em; }
.goal-line .goal h3 { display: flex; gap: .55em; align-items: center; }
.fulfilled .goal h3 { color: var(--jade); }
.goal p { margin-block: .32em; }
.goal-line small { white-space: nowrap; }
.history-line p { font-size: .95em; }
.history-line > div:nth-child(2) { max-width: 28em; }
.voyage-record { flex-basis: 100%; min-width: 0; }
.voyage-record summary {
  cursor: pointer; padding: .42em .7em; color: var(--muted);
  background: linear-gradient(100deg, #73ceb415, transparent);
}
.voyage-record summary:focus-visible { outline: 2px solid var(--jade); outline-offset: -2px; }
.voyage-record summary strong { color: var(--gold-bright); }
.voyage-record summary span { margin-left: 1em; }
.voyage-record .unfold { font-size: .92em; color: var(--gold); }
.voyage-record p { padding-left: 1.7em; }
@media (max-width: 760px) {
  .chapter .chapter-art { float: left; width: 21%; height: 6.5em; margin: 0 1em 0 0; }
}
</style>
