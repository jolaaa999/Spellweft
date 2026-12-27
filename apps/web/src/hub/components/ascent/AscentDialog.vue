<template>
  <dialog ref="layer" class="ascent-layer" aria-modal="true" aria-labelledby="ascent-heading"
          @keydown.tab="wrap" @keydown.esc.stop.prevent="dismiss" @click.self="dismiss" @cancel.prevent="dismiss">
    <div class="star-book">
      <header class="sky-title">
        <h2 id="ascent-heading">星蚀与誓约</h2>
        <span v-if="open">星蚀通关 {{ campaign.highest }} / {{ lastTier }} · 已开放至 {{ TIERS[open].name }}</span>
        <span v-else>普通远征首胜后开放星蚀</span>
        <button v-if="hasVigil" class="map-switch" data-vigil-map type="button" :aria-expanded="mapOpen"
                :aria-controls="bodyId" @click="toggleMap">
          <HubIcon :name="mapOpen ? 'back' : 'star'" :size="16" />
          {{ mapOpen ? "返回选择" : "六域星图" }}
        </button>
        <button type="button" aria-label="取消选择" class="close" @click="dismiss"><HubIcon name="close" /></button>
      </header>
      <div class="sky-scroll" ref="scroller" :id="bodyId">
        <VigilAtlas v-if="mapOpen && hasVigil" :campaign="campaign" :carried="carried?.id" picking @choose="wearFromMap" />
        <template v-else>
          <EclipseChart v-model="tier" :open="open" :clears="campaign.clears" />
          <section class="tier-note" aria-live="polite" aria-atomic="true">
            <div>
              <h3>{{ selected.name }}</h3>
              <span v-if="locked" class="condition"><HubIcon name="lock" :size="14" />通关{{ TIERS[tier - 1].name }}后开放</span>
              <span v-else>{{ tierRecord(campaign, tier) }}</span>
              <b v-if="selected.bonus">胜利额外研究点 +{{ selected.bonus }}</b>
              <span v-if="reward && !hasSigil(profile, reward.id)">首通星印 · {{ reward.name }}</span>
            </div>
            <p>{{ selected.detail }}<span v-if="tier >= 4"> {{ enduranceNote(selected.tier) }}</span></p>
          </section>

          <div class="challenges">
            <button type="button" class="dual-choice" data-dual-choice
                    :disabled="locked || tier < DUAL_TIER" :aria-pressed="!!draft.dual"
                    aria-label="双猎 · 第二、三站同时挑战本域精英与上域残影" @click="toggleDuo">
              <svg viewBox="0 0 54 42" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.5">
                <g transform="rotate(-24 18 20)">
                  <path d="M18 1L30 16 18 36 6 16Z M18 6V29 M8 16H28 M10 12L18 21 26 12" />
                  <path d="M18 9 23 16 18 24 13 16Z" fill="currentColor" opacity=".52" />
                </g>
                <g transform="rotate(24 36 20)" class="other-seal">
                  <path d="M36 1L48 16 36 36 24 16Z M36 6V29 M26 16H46 M28 12L36 21 44 12" />
                  <path d="M36 9 41 16 36 24 31 16Z" fill="currentColor" opacity=".52" />
                </g>
                <path d="M27 27L29 32 34 34 29 35 27 41 25 35 20 34 25 32Z" fill="currentColor"/>
              </svg>
              <strong>双猎</strong>
              <span>
                <b>第二、三站击破本体与上域残影，获得猎印。</b>
                每对额外掉落 3 魔晶、2 特殊结晶。
              </span>
              <em v-if="tier < DUAL_TIER || locked"><HubIcon name="lock" :size="13" />{{ tier < DUAL_TIER ? "星蚀 III 起" : "尚未开放" }}</em>
              <em v-else><i aria-hidden="true"></i>{{ draft.dual ? "已开启" : "未开启" }}</em>
            </button>
            <button type="button" class="dual-choice vigil-choice" data-vigil-choice
                    :disabled="!canVigil" :aria-pressed="!!draft.vigil" @click="toggleVigil">
              <CrownDial :realms="atlas.realms" />
              <strong>星冕远征</strong>
              <span>
                <b>每站取得猎印后，在猎场守满三拍。</b>
                离阵躲招保留进度。{{ hasVigil ? "通关点亮本局三域。" : "通关星蚀 VI 后开放。" }}
              </span>
              <em v-if="!canVigil"><HubIcon name="lock" :size="13" />{{ hasVigil ? "选择 VI" : "未开放" }}</em>
              <em v-else><i aria-hidden="true"></i>{{ draft.vigil ? "已开启" : "未开启" }}</em>
            </button>
          </div>

          <div class="pledges">
            <section>
              <div class="section-heading"><h3>誓约</h3><span>履约并获胜可多得研究点</span></div>
              <div role="group" aria-label="选择一项誓约" @keydown="focusChoice($event, 'button')">
                <button type="button" class="pledge-row" data-oath="none" :aria-pressed="!oath" @click="pickOath(null)">
                  <WorkshopArt item="quill-ink" /><b>不立誓</b><span>自由探索</span>
                </button>
                <button v-for="item in OATHS" :key="item.id" type="button" class="pledge-row"
                        :data-oath="item.id" :aria-pressed="oath === item.id" @click="pickOath(item.id)">
                  <WorkshopArt :item="oathArt[item.id]" />
                  <b>{{ item.name }}</b><span>{{ draft.vigil && item.id === "haste" ? hasteHint : item.detail }}</span><em>+{{ item.bonus }}</em>
                </button>
              </div>
            </section>
            <section>
              <div class="section-heading"><h3>星印</h3><span>开局携带一枚 · {{ carried?.name ?? "未携带" }}</span></div>
              <div class="sigils" role="group" aria-label="选择或预览星印" @keydown="sigilKeys"
                   :style="{ '--columns': columns }">
                <button type="button" data-sigil="none" :aria-pressed="!sigil" @click="pickSigil()">
                  <HubIcon name="close" class="blank" /><span>不携带</span>
                </button>
                <button v-for="item in sigils" :key="item.id" type="button" :data-sigil="item.id"
                        :aria-pressed="sigil === item.id" :aria-label="item.name + (item.owned ? '，携带' : '，尚未解锁，可预览')"
                        :class="{ sealed: !item.owned, previewing: !item.owned && preview?.id === item.id, crown: !!item.vigilGoal }"
                        :data-vigil-sigil="item.vigilGoal"
                        @click="pickSigil(item.id)">
                  <GiftSeal v-if="item.gift" :gift="item.gift" /><HubIcon v-else name="star" class="blank" />
                  <HubIcon v-if="!item.owned" name="lock" class="lock" :size="15" />
                  <span>{{ item.name }}</span>
                </button>
              </div>
              <p class="sigil-description" aria-live="polite" aria-atomic="true">
                <template v-if="preview">
                  <b>{{ preview.name }}</b>
                  <span v-if="previewGoal"> · {{ previewGoal.condition }} {{ previewGoal.count }}/{{ previewGoal.target }}</span>
                  <span v-else-if="!preview.owned"> · 通关{{ TIERS[preview.tier].name }}后可用</span>
                  {{ preview.detail }}
                  <template v-if="preview.gift?.family === 'wand'">需要法杖能发射投射物。</template>
                </template>
                <template v-else>{{ hasVigil ? "末排三枚星印来自星冕远征。打开六域星图查看进度。" : "每阶首胜解锁一枚星印。点选锁定的星印可查看效果。" }}</template>
              </p>
            </section>
          </div>
        </template>
      </div>
      <footer class="decision">
        <button type="button" class="plain" @click="reset">恢复普通</button>
        <span role="status">{{ locked ? '预览中 · 请选择已开放阶位' : choiceLabel(draft) }}</span>
        <GameButton variant="primary" label="应用选择" :sound="false" :disabled="locked" @click="apply" />
      </footer>
    </div>
  </dialog>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useId } from "vue";
import { gifts } from "../../../game/draft/gifts";
import { enduranceNote } from "../../../game/expedition/endurance";
import { ALL_SIGILS, DUAL_TIER, OATHS, SIGILS, TIERS, type AscentChoice, type OathId } from "../../../game/expedition/ascent";
import GiftSeal from "../../../ui/draft/GiftSeal.vue";
import { dialogActions, wrapDialogTab } from "../../../ui/dialogFocus";
import type { HubProfile } from "../../data/content";
import { campaignOf, hasSigil, unlockedTier } from "../../growth/campaign";
import { playHubSound } from "../../state/hubAudio";
import { focusChoice } from "../codex/choiceKeys";
import GameButton from "../GameButton.vue";
import HubIcon from "../HubIcon.vue";
import WorkshopArt from "../WorkshopArt.vue";
import EclipseChart from "./EclipseChart.vue";
import CrownDial from "./CrownDial.vue";
import VigilAtlas from "./VigilAtlas.vue";
import { vigilAtlas, vigilTime } from "./vigilAtlas";
import { choiceLabel, lastTier, oathArt, tierRecord } from "./atlas";

const props = defineProps<{ profile: HubProfile; choice: AscentChoice }>();
const emit = defineEmits<{ confirm: [choice: AscentChoice]; close: [] }>();
const layer = ref<HTMLDialogElement>();
const scroller = ref<HTMLDivElement>();
const bodyId = "star-book-" + useId();
const mapOpen = ref(false);
const campaign = computed(() => campaignOf(props.profile));
const open = computed(() => unlockedTier(props.profile));
const selectedTier = ref(props.choice.tier);
const oath = ref(props.choice.oath);
const sigil = ref(props.choice.sigil && hasSigil(props.profile, props.choice.sigil) ? props.choice.sigil : undefined);
const dual = ref(props.choice.dual === true);
const hasVigil = computed(() => campaign.value.clears[lastTier] > 0);
const vigil = ref(props.choice.vigil === true && props.choice.tier === lastTier && hasVigil.value);
const atlas = computed(() => vigilAtlas(campaign.value));
const hasteHint = "在 " + vigilTime() + "内通关，暂停与选牌不计时。";
// 变更阶位与清空不再适用的开关是同一个动作。不依赖视图的渲染时机。
const tier = computed<AscentChoice["tier"]>({
  get: () => selectedTier.value,
  set(value) {
    if (value < DUAL_TIER) dual.value = false;
    if (value !== lastTier) vigil.value = false;
    selectedTier.value = value;
  },
});
const inspect = ref(props.choice.sigil);
const selected = computed(() => TIERS[tier.value]);
const locked = computed(() => tier.value > open.value);
const reward = computed(() => SIGILS.find(item => item.tier === tier.value));
const canVigil = computed(() => hasVigil.value && tier.value === lastTier && !locked.value);
const sigils = computed(() => ALL_SIGILS.filter(item => !item.vigilGoal || hasVigil.value).map(item => ({
  ...item, owned: hasSigil(props.profile, item.id), gift: gifts.get(item.id)?.face,
})));
const preview = computed(() => sigils.value.find(item => item.id === inspect.value));
const previewGoal = computed(() => atlas.value.prizes.find(item => item.vigilGoal === preview.value?.vigilGoal));
const carried = computed(() => sigils.value.find(item => item.owned && item.id === sigil.value));
const columns = Math.ceil((SIGILS.length + 1) / 2);
const draft = computed<AscentChoice>(() => ({
  tier: tier.value, oath: oath.value, ...(carried.value && { sigil: carried.value.id }),
  ...(tier.value >= DUAL_TIER && !locked.value && dual.value && { dual: true as const }),
  ...(canVigil.value && vigil.value && { vigil: true as const }),
}));

onMounted(() => {
  const dialog = layer.value;
  if (!dialog) return;
  dialog.showModal();
  dialog.querySelector<HTMLButtonElement>('[data-tier][aria-pressed="true"]')?.focus({ preventScroll: true });
});
onBeforeUnmount(() => layer.value?.close());
function wrap(event: KeyboardEvent) {
  if (layer.value) wrapDialogTab(event, dialogActions(layer.value));
}
function dismiss() {
  playHubSound("back");
  emit("close");
}
function pickOath(id: OathId | null) {
  playHubSound("click");
  oath.value = id;
}
function sigilKeys(event: KeyboardEvent) {
  if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return focusChoice(event, "button", "row");
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.defaultPrevented) return;
  const grid = event.currentTarget as HTMLElement;
  const buttons = Array.from(grid.querySelectorAll<HTMLButtonElement>("button"));
  const from = buttons.indexOf(event.target as HTMLButtonElement);
  if (from < 0) return;
  // 第三行只有三枚星冕奖励。同列上下循环，末列仍只在前两行间切换。
  const first = from % columns;
  const last = first + Math.floor((buttons.length - 1 - first) / columns) * columns;
  const next = event.key === "ArrowDown" ? (from === last ? first : from + columns)
    : from === first ? last : from - columns;
  const other = buttons[next];
  if (!other) return;
  event.preventDefault();
  other.focus({ preventScroll: true });
  other.scrollIntoView({ block: "nearest", inline: "nearest" });
}
function pickSigil(id?: string) {
  playHubSound("click");
  inspect.value = id;
  if (!id || hasSigil(props.profile, id)) sigil.value = id;
}
function toggleDuo() {
  if (locked.value || tier.value < DUAL_TIER) return;
  playHubSound("click");
  dual.value = !dual.value;
}
function toggleVigil() {
  if (!canVigil.value) return;
  playHubSound("click");
  vigil.value = !vigil.value;
}
async function toggleMap() {
  if (!hasVigil.value) return;
  playHubSound("click");
  mapOpen.value = !mapOpen.value;
  await nextTick();
  if (scroller.value) scroller.value.scrollTop = 0;
}
async function wearFromMap(id: string) {
  if (!mapOpen.value || !atlas.value.prizes.some(item => item.id === id && item.owned)) return;
  pickSigil(id);
  mapOpen.value = false;
  await nextTick();
  const button = layer.value?.querySelector<HTMLButtonElement>('[data-sigil][aria-pressed="true"]');
  button?.focus({ preventScroll: true });
  button?.scrollIntoView({ block: "nearest" });
}
function reset() {
  mapOpen.value = false;
  if (scroller.value) scroller.value.scrollTop = 0;
  vigil.value = false;
  dual.value = false;
  tier.value = 0;
  oath.value = null;
  pickSigil();
}
function apply() {
  if (locked.value) return;
  playHubSound("confirm");
  emit("confirm", draft.value);
  emit("close");
}
</script>

<style scoped src="./ascent-dialog.css"></style>
