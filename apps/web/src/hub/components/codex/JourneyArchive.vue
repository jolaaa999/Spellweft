<template>
  <template v-if="mode === 'history'">
    <aside class="ribbon chapter">
      <WorkshopArt item="quill-ink" class="chapter-art" />
      <h3>归途纪要</h3><p>共记录 {{ profile.history.length }} 场冒险</p>
      <p class="spaced">击败遗迹守卫即获胜。阵亡时保留一半矿石和魔晶，特殊结晶全部遗失。主动放弃不会带回本局战利品。</p>
    </aside>
    <section class="leaf">
      <div v-if="!profile.history.length" class="unwritten">
        <WorkshopArt item="sealed-scroll" />
        <h2>故事还未开始</h2><p>第一次从遗迹返回后，你可以在这里查看冒险结果和所获材料。</p>
        <GameButton label="前往准备" icon="start" variant="primary" @click="go('/adventure/prepare')" />
      </div>
      <article v-for="record in profile.history" :key="record.runId" class="book-line history-line">
        <div>
          <h3 :class="{ jade: record.outcome === 'victory' }">{{ outcome(record) }} · {{ record.characterName }} {{ record.level }} 级</h3>
          <p>{{ date(record.endedAt) }} · 击杀 {{ record.kills }} · 存活 {{ formatSeconds(record.survivedSeconds) }}</p>
        </div>
        <div>
          <b>{{ resources(record.granted) || '未带回材料' }}</b>
          <p v-if="record.researchPoints">研究点 +{{ record.researchPoints }}</p>
          <p v-if="resources(record.lost)">遗失 {{ resources(record.lost) }}</p>
        </div>
      </article>
    </section>
  </template>

  <template v-else>
    <aside class="ribbon chapter">
      <WorkshopArt :item="mode === 'quests' ? 'sealed-scroll' : 'rune-chest'" class="chapter-art" />
      <h3>{{ mode === "quests" ? "入门目标" : "成就陈列" }}</h3>
      <p class="jade">已完成 {{ goals.filter(g => g.done).length }} / {{ goals.length }}</p>
      <p class="spaced">{{ mode === 'quests' ? '从想尝试的一项开始。法术研究、仓库和角色成长都能带入后续冒险。' : '成就会记下你的冒险、击杀与成长里程碑。' }}</p>
    </aside>
    <section class="leaf">
      <article v-for="goal in goals" :key="goal.id" class="book-line goal-line" :class="{ fulfilled: goal.done }">
        <div class="goal">
          <h3><HubIcon :name="goal.done ? 'check' : 'star'" :size="16" /> {{ goal.title }}</h3>
          <p>{{ goal.description }}</p>
          <progress :value="Math.min(goal.progress, goal.target)" :max="goal.target" :aria-label="goal.title" />
          <small :class="{ jade: goal.done }">{{ goal.done ? "已完成" : "进行中" }} · {{ Math.min(goal.progress, goal.target) }}/{{ goal.target }} {{ goal.unit }}</small>
        </div>
        <GameButton v-if="goal.link" compact variant="gold" label="前往" @click="go(goal.link)" />
      </article>
    </section>
  </template>
</template>

<script setup lang="ts">
import { computed } from "vue";
import { ACHIEVEMENTS, RESOURCE_META, formatSeconds, type AdventureRecord, type HubProfile } from "../../data/content";
import { journalQuests } from "../../data/codex";
import { navigateTo as go } from "../../state/navigation";
import GameButton from "../GameButton.vue";
import HubIcon from "../HubIcon.vue";
import WorkshopArt from "../WorkshopArt.vue";
import { date, outcome } from "./journeyText";

const props = defineProps<{ mode: "history" | "quests" | "achievements"; profile: HubProfile }>();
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
.history-line > div:last-child { max-width: 28em; }
@media (max-width: 760px) {
  .chapter .chapter-art { float: left; width: 21%; height: 6.5em; margin: 0 1em 0 0; }
}
</style>
