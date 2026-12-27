<script setup lang="ts">
import { computed } from "vue";
import { PLAY_SPELLS } from "../../game/draft/pacedSpells";
import { advanceDailies, dayKey } from "../../hub/daily";
import { useDailyBoard } from "../../hub/daily/useDailyBoard";
import type { BattleRecord } from "../../hub/records";
import { hub } from "../../hub/state/hubStore";

const props = defineProps<{ record: BattleRecord }>();
const leader = computed(() => Object.values(props.record.spells)
  .filter(s => s.damage > 0).sort((a,b) => b.damage - a.damage)[0]);
// 暂停时只做投影。切回游戏、保存或重新打开不会把暂存进度写进档案。
const board = useDailyBoard(() => {
  let profile = hub.profile!;
  const today = dayKey();
  for (const date of Object.keys(props.record.days).sort()) {
    profile = advanceDailies(profile, date, props.record.days[date], today);
  }
  return profile;
});
const display = (n: number) => Math.round(n).toLocaleString("zh-CN");
</script>

<template>
  <details class="field-notes">
    <summary><span>本局战绩</span><b>{{ display(record.damage) }} 伤害</b>
      <span v-if="board">委托 {{ board.completed }}/3</span>
    </summary>
    <div class="figures">
      <span>施法 <b>{{ record.casts }}</b></span>
      <span>最高连杀 <b>{{ record.bestCombo }}</b></span>
      <span>进阶 <b>{{ record.evolutions }}</b></span>
    </div>
    <p v-if="leader" class="best">主力法术　{{ PLAY_SPELLS[leader.id]?.name }} · {{ display(leader.damage) }} 伤害</p>
    <template v-if="board">
      <div v-for="row in board.rows" :key="row.id" class="task" :class="{ ready: row.ready || row.claimed }">
        <span>{{ row.description }}</span>
        <b>{{ row.claimed ? "已领取" : row.ready ? "已达成" : row.progress + "/" + row.target }}</b>
        <progress :max="row.target" :value="row.progress" :aria-label="row.name" />
      </div>
      <small>胜利或阵亡后可回大厅领奖。主动放弃只保留战绩。</small>
    </template>
  </details>
</template>

<style scoped>
.field-notes { margin: .55em 0 .9em; border-block: 1px solid var(--line); color: var(--sub); }
summary { display: flex; align-items: center; justify-content: space-between; gap: .35em; flex-wrap: wrap;
  cursor: pointer; list-style: none; padding: .65em .25em; color: var(--warm); }
summary::-webkit-details-marker { display: none; }
summary:focus-visible { outline: 2px solid var(--mint); outline-offset: 2px; }
summary span:first-child::before { content: "›"; display: inline-block; margin-right: .34em; }
[open] summary span:first-child::before { transform: rotate(90deg); }
.figures, .task { display: flex; flex-wrap: wrap; gap: .14em .65em; justify-content: space-between; }
b { color: var(--mint); font-variant-numeric: tabular-nums; }
.best { margin: .38em 0; color: var(--warm); }
.task { padding-top: .44em; }
progress { display: block; appearance: none; width: 100%; height: 3px; border: 0; background: #a3becc2b; }
progress::-webkit-progress-bar { background: #a3becc2b; }
progress::-webkit-progress-value { background: var(--mint); }
.ready progress::-webkit-progress-value { background: var(--warm); }
.ready b { color: var(--warm); }
small { display: block; margin: .72em 0; line-height: 1.5; font-size: max(12px,.92em); }
</style>
