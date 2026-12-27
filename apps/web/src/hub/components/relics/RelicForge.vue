<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, useId } from "vue";
import type { RelicKey } from "../../../game/relics/catalog";
import type { HubProfile } from "../../data/content";
import { relicShelf, type RelicCard } from "../../relics/collection";
import { playHubSound } from "../../state/hubAudio";
import { craftRelic, hub, wearRelic } from "../../state/hubStore";
import { confirmAction, navigateTo } from "../../state/navigation";
import { focusChoice } from "../codex/choiceKeys";
import GameButton from "../GameButton.vue";
import HubIcon from "../HubIcon.vue";
import ForgePrice from "./ForgePrice.vue";
import RelicDais from "./RelicDais.vue";
import RelicIcon from "./RelicIcon.vue";

const props = defineProps<{ profile: HubProfile; initial?: RelicKey }>();
const uid = "forge-" + useId();
const shelf = computed(() => relicShelf(props.profile));
const worn = computed(() => shelf.value.find(item => item.worn));
const owned = computed(() => shelf.value.filter(item => item.rank).length);
const selected = ref<RelicKey>(props.initial ?? worn.value?.id ?? shelf.value.find(c => c.ready)?.id ??
  shelf.value.find(c => c.rank)?.id ?? shelf.value[0].id);
const card = computed(() => shelf.value.find(item => item.id === selected.value) ?? shelf.value[0]);
const labels = ["未锻造", "一阶", "二阶", "三阶"];
const details = ref<HTMLElement>();
const actions = ref<HTMLElement>();
const saving = ref<"forge" | "wear">();
const busy = computed(() => !!saving.value || hub.closing || hub.recordingReward);
const failed = ref<RelicKey>();
let closed = false;
let request = 0;
onBeforeUnmount(() => { closed = true; });

function shelfNote(item: RelicCard) {
  const offer = item.rank ? "可升阶" : "可锻造";
  if (item.worn) return item.ready ? "佩戴中 · 可升阶" : "佩戴中";
  return item.ready ? offer : item.rank ? labels[item.rank] : item.biome;
}

function describe(item: RelicCard) {
  return [...new Set([item.name, labels[item.rank], shelfNote(item)])].join("，");
}

const hint = computed(() => {
  if (saving.value) return "正在记录档案…";
  if (failed.value === card.value.id) return "未能保存，材料和佩戴状态不变";
  if (card.value.worn) return "已佩戴，升阶或卸下从下次冒险生效";
  if (card.value.rank && worn.value) return "佩戴后将替换「" + worn.value.name + "」";
  return card.value.rank ? "下次冒险生效，同一时间可佩戴一件" : "锻造后可佩戴，不消耗研究点";
});

function select(id: RelicKey) {
  if (selected.value === id) return;
  request++;
  selected.value = id;
  failed.value = undefined;
  if (details.value) details.value.scrollTop = 0;
}

/** 禁用按钮写入时可能失焦。仅在仍停留在这件遗物上时恢复原操作。 */
async function save(kind: "forge" | "wear", item: RelicCard) {
  if (closed || busy.value || card.value.id !== item.id) return;
  if (kind === "wear" && !item.rank) return;
  if (kind === "forge" && (!item.ready || !item.goal)) return;
  saving.value = kind;
  failed.value = undefined;
  let success = false;
  try {
    if (kind === "wear") success = await wearRelic(item.worn ? null : item.id);
    else if (item.goal) success = await craftRelic(item.id, item.goal.rank);
  } finally {
    saving.value = undefined;
    if (!success) failed.value = item.id;
    await nextTick();
    if (actions.value && !closed && card.value.id === item.id && document.activeElement === document.body) {
      const requested = kind === "forge" && !success ? "forge" : "wear";
      const next = actions.value.querySelector<HTMLButtonElement>("[data-" + requested + "]:enabled")
        ?? actions.value.querySelector<HTMLButtonElement>("button:enabled");
      next?.focus({ preventScroll: true });
    }
  }
}

function ask() {
  const item = card.value;
  const goal = item.goal;
  if (!goal || !item.ready || busy.value || closed) return;
  const title = item.rank ? "升至" + labels[goal.rank] : "锻造遗物";
  const message = "消耗 " + goal.mana + " 魔晶和 " + goal.shard + " 特殊结晶，" +
    (item.rank ? "将「" + item.name + "」升至" + labels[goal.rank] : "锻造「" + item.name + "」") +
    "。\n" + labels[goal.rank] + "效果　" + item.steps[goal.rank - 1];
  const source = props.profile;
  const ticket = ++request;
  confirmAction(title, message, item.rank ? "确认升阶" : "确认锻造", () => {
    if (closed || ticket !== request || source !== props.profile || selected.value !== item.id) return;
    request++;
    void save("forge", item);
  });
}
</script>

<template>
  <section class="relic-forge" aria-label="六域遗物" :style="{ '--aether': card.color }">
    <aside class="cabinet">
      <header><h2>遗物架</h2><span>已铸成 {{ owned }} / {{ shelf.length }}</span></header>
      <div class="catalogue-tabs" role="tablist" aria-label="选择遗物" aria-orientation="vertical"
           @keydown="focusChoice($event, '[data-relic]')">
        <button v-for="item in shelf" :id="uid + '-' + item.id" :key="item.id" :data-relic="item.id"
                type="button" role="tab" :tabindex="item.id === card.id ? 0 : -1"
                :aria-selected="item.id === card.id" :aria-controls="uid + '-page'"
                :aria-label="describe(item)" :title="describe(item)"
                :class="{ ready: item.ready, equipped: item.worn }" :style="{ '--tint': item.color }"
                @focus="select(item.id)" @click="select(item.id); playHubSound('click')">
          <RelicIcon :id="item.id" :rank="item.rank" />
          <span class="tag">
            <strong>{{ item.name }}</strong><small>{{ shelfNote(item) }}</small>
          </span>
          <HubIcon v-if="item.worn" name="check" :size="17" />
          <HubIcon v-else-if="item.ready" name="plus" :size="16" />
        </button>
      </div>
    </aside>

    <div :id="uid + '-page'" class="exhibit" role="tabpanel" :aria-labelledby="uid + '-' + card.id">
      <RelicDais :card="card" />
      <section class="folio" :aria-label="card.name" :aria-busy="busy || undefined">
        <div ref="details" class="folio-scroll" tabindex="0" role="region" :aria-label="card.name + '的效果和锻造条件'">
          <header class="summary">
            <div class="headline">
              <h2>{{ card.name }}</h2>
              <span>{{ card.worn ? '佩戴中 · ' : '' }}{{ labels[card.rank] }}</span>
            </div>
            <div class="trigger">
              <span><HubIcon name="star" :size="15" />{{ card.trigger }}</span>
              <span><HubIcon name="clock" :size="15" />冷却 {{ card.rhythm }} 秒</span>
            </div>
          </header>
          <ol class="tempering" aria-label="逐阶叠加效果">
            <li v-for="(text, i) in card.steps" :key="i" :class="{ earned: i < card.rank, next: i === card.rank }">
              <span class="mark" aria-hidden="true">{{ ['Ⅰ','Ⅱ','Ⅲ'][i] }}</span>
              <span class="hub-sr-only">{{ labels[i+1] }}{{ i < card.rank ? '已获得' : i === card.rank ? '下一阶' : '未获得' }}</span>
              <p>{{ text }}</p>
              <HubIcon v-if="i < card.rank" name="check" :size="16" />
            </li>
          </ol>
          <ForgePrice :card="card" :profile="profile" />
        </div>
        <footer ref="actions" class="forge-actions">
          <div class="buttons">
            <GameButton v-if="card.rank" :data-wear="card.id" :variant="card.ready || card.worn ? 'gold' : 'primary'"
                        :label="card.worn ? '卸下' : worn ? '更换佩戴' : '佩戴'"
                        :icon="card.worn ? 'close' : 'star'" :disabled="busy" :aria-disabled="busy" :sound="false"
                        :loading="saving === 'wear'" @click="save('wear', card)" />
            <GameButton v-else-if="!card.ready" label="出发准备" variant="gold" icon="start"
                        :disabled="busy" @click="navigateTo('/adventure/prepare')" />
            <GameButton v-if="card.goal" :data-forge="card.id" :aria-describedby="uid + '-needs'"
                        :title="card.missing.join('，') || undefined" aria-haspopup="dialog"
                        :label="card.rank ? '升至' + labels[card.goal.rank] : '锻造'" variant="primary"
                        :icon="card.ready ? 'flame' : 'lock'" :disabled="busy || !card.ready" :aria-disabled="busy || !card.ready"
                        :loading="saving === 'forge'" @click="ask" />
          </div>
          <span class="hub-sr-only" :id="uid + '-needs'">{{ card.missing.join('，') || '条件已满足' }}</span>
          <small class="forge-feedback" :role="hub.notice?.tone === 'error' ? 'alert' : 'status'" aria-atomic="true"
                 :class="{ failed: hub.notice?.tone === 'error' || failed === card.id, confirmed: !saving && hub.notice?.tone === 'success' }">
            {{ saving ? hint : hub.notice?.text || hint }}
          </small>
        </footer>
      </section>
    </div>
  </section>
</template>

<style scoped src="./forge.css"></style>
