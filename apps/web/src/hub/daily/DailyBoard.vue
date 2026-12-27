<template>
  <section class="daily-board" aria-label="每日委托">
    <header class="dispatch">
      <div class="scroll-emblem" aria-hidden="true">
        <WorkshopArt item="sealed-scroll" />
      </div>
      <h2>{{ archive ? '往日奖励' : '每日委托' }}</h2>
      <time v-if="!archive" :datetime="board.day">{{ board.day }}</time>
      <div v-if="!archive" class="tally" aria-live="polite">
        <span class="stones" aria-hidden="true">
          <i v-for="row in board.rows" :key="row.slot" :class="{ lit: row.ready || row.claimed }" />
        </span>
        已完成 {{ board.completed }} / 3
      </div>
      <div v-else class="tally">还有 {{ board.backlog }} 份可领</div>
      <div class="rules">
        <p v-if="archive">已完成的委托会保留奖励，每份可补领一次。</p>
        <p v-else>可跨局累计，结算后更新。阵亡也算，主动放弃不计。</p>
        <p v-if="board.clockBehind" class="warning">本机日期已回拨，校正后继续累计。</p>
        <p v-else-if="!archive">本地零点刷新，未领奖励保留。</p>
      </div>
      <button ref="archiveButton" type="button" class="archive-button"
              :disabled="!board.backlog && !archive" @click="toggleArchive">
        <HubIcon :name="archive ? 'back' : 'journal'" :size="17" />
        {{ archive ? '回到今日' : '往日待领 · ' + board.backlog }}
      </button>
    </header>

    <div class="ledger">
      <div class="leaves" role="group" :aria-label="archive ? '往日待领' : '今日三项委托'"
           @keydown="focusChoice($event, '.claim', 'column')" ref="list">
        <article v-for="row in visible" :key="keyOf(row)" class="commission"
                 :class="{ ready: row.ready, claimed: row.claimed }" :data-task="row.id">
          <DailySigil :slot="row.slot" />
          <div class="task">
            <h3>{{ row.name }}</h3>
            <p>{{ row.description }}</p>
            <div v-if="archive" class="postmark">
              <time :datetime="row.day">{{ row.day }}</time>{{ row.reserve ? ' 及以前' : ' 完成' }}
            </div>
            <div v-else class="progression">
              <progress :value="row.progress" :max="row.target" :aria-label="row.name + '进度'" />
              <span>{{ row.progress }} / {{ row.target }}</span>
            </div>
          </div>
          <div class="prize">
            <small>{{ row.reward.detail }}</small>
            <button v-if="row.reward.spellId" type="button" class="spell"
                    :aria-label="'查看法术图鉴 · ' + row.reward.name"
                    @click="readSpell(row.reward.spellId)">
              <img :src="spellIconUrl(row.reward.spellId, SPELLS[row.reward.spellId]?.kind)" alt="" />
              <strong>{{ row.reward.name }}</strong>
              <HubIcon name="chevron" :size="14" />
            </button>
            <strong v-else>{{ row.reward.name }}</strong>
          </div>
          <button type="button" class="claim" :disabled="!row.ready" :aria-disabled="!!busy || !row.ready"
                  :aria-label="label(row)" @click="take(row, $event)">
            <HubIcon v-if="row.claimed" name="check" :size="14" />
            {{ action(row) }}
          </button>
        </article>
      </div>
      <footer class="notes">
        <p role="status" :class="{ warning: failed }">{{ feedback || hint }}</p>
        <div v-if="archive && pages > 1" class="pagination">
          <button type="button" :disabled="page === 0" @click="page--">上一页</button>
          <span aria-live="polite">{{ page + 1 }} / {{ pages }}</span>
          <button type="button" :disabled="page + 1 >= pages" @click="page++">下一页</button>
        </div>
        <button v-else ref="workshop" class="workshop" type="button" @click="navigateTo('/workshop/research')">
          前往研究台<HubIcon name="chevron" :size="14" />
        </button>
      </footer>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";
import { SPELLS } from "@spellweft/game-data";
import { spellIconUrl } from "../../game/spellIcons";
import HubIcon from "../components/HubIcon.vue";
import WorkshopArt from "../components/WorkshopArt.vue";
import { focusChoice } from "../components/codex/choiceKeys";
import type { HubProfile } from "../data/content";
import { claimDaily } from "../state/hubStore";
import { navigateTo } from "../state/navigation";
import { readSpell } from "../state/trySpell";
import type { DailyRow } from "./index";
import { useDailyBoard } from "./useDailyBoard";
import DailySigil from "./DailySigil.vue";

const props = defineProps<{ profile: HubProfile }>();
const board = useDailyBoard(() => props.profile);
const archive = ref(false);
const page = ref(0);
const pages = computed(() => Math.max(1, Math.ceil(board.value.pending.length / 3)));
const visible = computed(() => archive.value
  ? board.value.pending.slice(3 * page.value, 3 * page.value + 3)
  : board.value.rows);
const hint = computed(() => {
  if (archive.value) return "法术奖励按领取时的研习目标和永久库更新。";
  if (board.value.rows.every(row => row.claimed)) return "今日奖励已全部领完，明日再来。";
  if (board.value.rows[2].reward.kind === "crystal") return "永久法术已集齐，法术委托改送特殊结晶。";
  return "标记研习目标后，法术委托优先解锁这条路线上的下一项。";
});
const list = ref<HTMLElement>();
const archiveButton = ref<HTMLButtonElement>();
const workshop = ref<HTMLButtonElement>();
const busy = ref("");
const feedback = ref("");
const failed = ref(false);

watch(pages, count => { page.value = Math.min(page.value, count - 1); });
watch(() => board.value.backlog, n => { if (!n) archive.value = false; });
watch(() => board.value.day, () => { feedback.value = ""; failed.value = false; });

function toggleArchive() {
  archive.value = !archive.value;
  page.value = 0;
  feedback.value = "";
  failed.value = false;
}

function keyOf(row: DailyRow) {
  return row.day + "/" + row.id;
}

function action(row: DailyRow) {
  if (busy.value === keyOf(row)) return "保存中";
  if (row.claimed) return "已领取";
  return row.ready ? "领取" : "进行中";
}

function label(row: DailyRow) {
  return [action(row), row.day, row.name, row.reward.name].join(" · ");
}

async function take(row: DailyRow, event: MouseEvent) {
  if (!row.ready || busy.value) return;
  const button = event.currentTarget;
  busy.value = keyOf(row);
  feedback.value = "";
  failed.value = false;
  try {
    const ok = await claimDaily(row.day, row.id);
    if (!ok) failed.value = true;
    else feedback.value = (row.reward.kind === "spell" ? "永久解锁 · " : "已领取 · ") + row.reward.name;
  } catch {
    failed.value = true;
  } finally {
    busy.value = "";
  }
  if (failed.value) feedback.value = "未能领取，请重试。";
  if (event.detail !== 0 || failed.value) return;
  await nextTick();
  if (!list.value || (document.activeElement !== button && document.activeElement !== document.body)) return;
  const next = list.value.querySelector<HTMLButtonElement>(".claim:not(:disabled)");
  (next ?? (archiveButton.value?.disabled ? workshop.value : archiveButton.value))?.focus();
}
</script>

<style scoped src="./board.css"></style>
