<template>
  <HubShell>
    <template #backdrop><PageBackdrop /><div class="atelier-light" aria-hidden="true" /></template>
    <div v-if="profile" class="page atelier">
      <header class="page-head">
        <div class="page-head-main">
          <button type="button" class="back-btn" aria-label="返回大厅" @click="goBack"><HubIcon name="back" :size="18" /></button>
          <div class="page-titles"><h1>出发准备</h1></div>
          <span v-if="ascent.vigil" class="objective" title="每站取得猎印后，在猎场守满三拍。离阵保留进度，击败最终守卫才算通关。"><HubIcon name="star" :size="16" />三站守印 · 唤醒守卫</span>
          <span v-else class="objective" title="每站探索宝箱与机关，按 G 挑战精英。任选中继门前往下一站。集齐三枚猎印后在终战祭坛召唤守卫。"><HubIcon name="sword" :size="16" />三域猎印 · 唤醒守卫</span>
        </div>
        <div class="route-options">
          <button type="button" class="gear-trigger" :class="{ worn: !!gear, unlocked: readyRelics > 0 }"
                  :aria-label="gearText + '，进入遗物工坊'" @click="navigateTo('/workshop/relics')">
            <RelicIcon v-if="relic" :id="relic.id" :rank="gear?.rank" />
            <WorkshopArt v-else item="purple-furnace" />
            <span>{{ gearText }}</span>
          </button>
          <div v-if="!gear && !readyRelics" class="journey">
            <span v-if="profile.lastRegion">上次抵达 {{ profile.lastRegion.label }} · {{ biomeLabel(profile.lastRegion.biomeId) }}</span>
            <span v-else>尚未踏入遗迹</span>
            <span>已探索 {{ Object.keys(profile.exploration).length }} 处</span>
          </div>
          <button type="button" class="ascent-trigger" ref="ascentTrigger" aria-haspopup="dialog"
                  :class="{ crowned: ascent.vigil }" :title="choiceLabel(ascent)"
                  :aria-label="'星蚀与誓约，' + choiceLabel(ascent)"
                  :aria-expanded="picking" @click="openAscent">
            <CrownDial v-if="ascent.vigil" :realms="vigilRealms" />
            <MoonSeal v-else :tier="ascent.tier" :lit="campaign.clears[ascent.tier] > 0" />
            <span>星蚀与誓约</span>
            <b>{{ choiceLabel(ascent) }}</b><HubIcon name="chevron" :size="14" />
          </button>
        </div>
      </header>
      <AscentDialog v-if="picking" :profile="profile" :choice="ascent" @confirm="ascent = $event" @close="closeAscent" />

      <div class="bench">
        <WandCollection :profile="profile" :options="options" :selected-id="instance?.instanceId" @choose="chooseWand" />

        <section v-if="instance" class="workbench">
          <div class="wand-card">
            <div class="wand-heading">
              <h2 class="wand-name">{{ wand.name }}</h2>
              <span>{{ instance.source === 'loot' ? '胜利带出' : '初始收藏' }}</span>
              <span class="count">槽位 {{ occupied }} / {{ wand.capacity }}</span>
            </div>
            <div class="wand-meta">
              <span>法力 <b>{{ wand.manaMax }}</b></span><span>回蓝 <b>{{ +wand.manaRegen.toFixed(2) }}/秒</b></span>
              <span>施法 <b>{{ +wand.castDelay.toFixed(3) }} 秒</b></span><span>充能 <b>{{ +wand.rechargeTime.toFixed(3) }} 秒</b></span>
              <span>每次抽 <b>{{ wand.spellsPerCast }} 张</b></span>
            </div>
            <WandCrest :key="instance.instanceId" :glow="selectedSpell?.element.color ?? 'var(--jade)'" />
            <div class="prepare-slots" ref="slotList" :class="{ dense: slots.length > 5 }" role="group" aria-label="法术槽位" @keydown="slotKeys">
              <button v-for="(id, index) in slots" :key="index" type="button" class="prepare-slot"
                      title="左右键选择槽位，Shift 加左右键移动法术，Delete 移除"
                      :class="{ empty: !id, selected: cursor === index, over: dropIndex === index }"
                      :aria-pressed="cursor === index" :data-slot="index + 1"
                      :aria-label="'第 ' + (index + 1) + ' 槽，' + (id ? SPELLS[id]?.name ?? '未知法术' : '空槽位')"
                      :draggable="!!id" @dragstart="drag($event, id)" @dragend="stopDrag"
                      @dragover.prevent="dropIndex = index" @dragleave="dropIndex = -1" @drop.prevent="drop(index)"
                      @click="cursor = index" @keydown.delete.prevent="remove(index)">
                <span class="slot-no">{{ number(index + 1) }}</span>
                <img v-if="id" :src="icon(id)" alt="" draggable="false" />
                <span v-else class="vacant"><HubIcon name="plus" :size="20" /></span>
                <span class="slot-name">{{ id ? SPELLS[id]?.name : '空槽位' }}</span>
              </button>
            </div>
            <div class="slot-tools">
              <p v-if="selectedSpell">{{ SPELL_KIND_NAMES[selectedSpell.kind] }} · {{ manaLabel(selectedSpell.manaCost) }} · {{ usesLabel(SPELLS[selectedSpell.id].maxUses) }}</p>
              <p v-else>从下方法术库选一张装入</p>
              <div>
                <button type="button" aria-label="左移" :disabled="!selectedSpell || cursor === 0" @click="move(-1)"><HubIcon class="left" name="chevron" :size="15" />左移</button>
                <button type="button" aria-label="右移" :disabled="!selectedSpell || cursor >= slots.length - 1" @click="move(1)">右移<HubIcon name="chevron" :size="15" /></button>
                <button type="button" :disabled="!selectedSpell" @click="remove(cursor)">移除</button>
              </div>
            </div>
            <p v-if="always.length" class="always"><HubIcon name="star" :size="14" />常驻 {{ always.join("、") }} · 每次优先施放，不占槽位</p>
          </div>

          <div class="library">
            <div class="section-line">
              <h2><HubIcon name="grimoire" :size="17" />永久法术库 <small>{{ owned.length }} / {{ SPELL_VIEWS.length }}</small></h2>
              <button class="link" type="button" @click="trySpells(slots, wand)">试射装配 <HubIcon name="arcane" :size="13" /></button>
              <button class="link" type="button" @click="navigateTo('/workshop/research')">研究法术 <HubIcon name="chevron" :size="12" /></button>
            </div>
            <p class="hint">选中槽位后点击法术装入或替换，已装入的法术会与它交换。也可直接拖放。</p>
            <input v-if="owned.length > 6" ref="librarySearch" v-model="libraryQuery" type="search" class="spell-find"
                   placeholder="查找已解锁的法术或效果" aria-label="搜索永久法术" />
            <p v-if="owned.length && !visibleLibrary.length" class="hint" role="status">
              没有相符的已解锁法术。
              <button type="button" class="link" @click="libraryQuery = ''; librarySearch?.focus()">清除筛选</button>
            </p>
            <div class="spell-book" role="group" aria-label="装入法术" @keydown="focusChoice($event, '.book-spell')">
              <button v-for="spell in visibleLibrary" :key="spell.id" type="button" class="book-spell"
                      :class="{ mounted: slots.includes(spell.id) }" :data-spell="spell.id"
                      :aria-label="spell.name + '，' + actionText(spell.id)"
                      :title="spell.summary + ' ' + spell.behavior.join(' · ') + ' ' + actionText(spell.id)"
                      :disabled="slots[cursor] === spell.id" draggable="true"
                      @dragstart="drag($event, spell.id)" @dragend="stopDrag" @click="install($event, spell.id)">
                <img :src="icon(spell.id)" alt="" draggable="false" />
                <span>{{ spell.name }}<small>{{ manaLabel(spell.manaCost) }} · {{ usesLabel(SPELLS[spell.id].maxUses) }}</small></span>
                <b v-if="slots.includes(spell.id)">槽 {{ slots.indexOf(spell.id) + 1 }}</b>
                <HubIcon v-else name="plus" :size="15" />
              </button>
            </div>
            <p v-if="!owned.length" class="hint">法术库还没有可装配的织式，请先前往研究台。</p>
            <p v-if="selectedSpell" class="inspection">
              <strong>{{ selectedSpell.name }}</strong><span>{{ selectedSpell.summary }}</span>
              <span v-if="selectedSpell.damage !== null">基础伤害 {{ selectedSpell.damage }}</span>
              <span v-if="selectedSpell.speed !== null">速度 {{ selectedSpell.speed }}</span>
              <span v-if="selectedSpell.lifetime !== null">持续 {{ selectedSpell.lifetime }} 秒</span>
              <span v-for="effect in selectedSpell.behavior" :key="effect">{{ effect }}</span>
            </p>
          </div>
        </section>
        <p v-else class="warning">暂未读取到收藏，请先返回大厅检查档案。</p>
        <CastSequence :preview="preview" />
      </div>

      <footer class="action-bar">
        <div class="supply">
          <WorkshopArt item="potion-vial" />
          <span title="按 H 最多恢复 35 点生命，满血不消耗。剩余药剂结算时入库。">治疗药剂<small>库存 {{ potionStock }} · 最多带 5 瓶</small></span>
          <div class="stepper">
            <button type="button" aria-label="减少药剂" :disabled="carry <= 0" @click="carry--">−</button>
            <b>{{ carry }}</b>
            <button type="button" aria-label="增加药剂" :disabled="carry >= Math.min(5, potionStock)" @click="carry++">＋</button>
          </div>
        </div>
        <p class="feedback" :class="{ warning: error || issue || hub.save.state === 'error' }" role="status">{{ error || issue || feedback }}</p>
        <div class="actions">
          <button class="link" type="button" :disabled="!dirty" @click="reset">还原</button>
          <GameButton label="保存装配" variant="gold" :disabled="hub.recordingReward || (!dirty && hub.save.state !== 'error')" @click="save" />
          <GameButton v-if="needsAdventureIndex()" label="重新读取冒险" icon="continue" variant="gold"
                      :loading="hub.readingAdventureIndex" @click="retryAdventureIndex" />
          <GameButton v-else label="进入遗迹" icon="start" variant="primary" :disabled="hub.recordingReward || !instance || !!issue" @click="start" />
        </div>
      </footer>
    </div>
  </HubShell>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { prepareRenderer } from "../../render/prepare";
import WorkshopArt from "../components/WorkshopArt.vue";
import { countItem } from "@spellweft/progression-core";
import { SPELLS } from "@spellweft/game-data";
import { spellIconUrl } from "../../game/spellIcons";
import { copyChoice, ordinary, type AscentChoice } from "../../game/expedition/ascent";
import { campaignOf } from "../growth/campaign";
import { activeRelic, relicShelf } from "../relics/collection";
import { relicById } from "../../game/relics/catalog";
import RelicIcon from "../components/relics/RelicIcon.vue";
import AscentDialog from "../components/ascent/AscentDialog.vue";
import MoonSeal from "../components/ascent/MoonSeal.vue";
import CrownDial from "../components/ascent/CrownDial.vue";
import { vigilAtlas } from "../components/ascent/vigilAtlas";
import { choiceLabel } from "../components/ascent/atlas";
import GameButton from "../components/GameButton.vue";
import HubIcon from "../components/HubIcon.vue";
import HubShell from "../components/HubShell.vue";
import PageBackdrop from "../components/PageBackdrop.vue";
import { focusChoice } from "../components/codex/choiceKeys";
import CastSequence from "../components/wand/CastSequence.vue";
import WandCollection from "../components/wand/WandCollection.vue";
import WandCrest from "../components/wand/WandCrest.vue";
import { departureIssue, openingWand, placeCard, previewLoadout, slotTarget, usesLabel, type Slots } from "../components/wand/loadout";
import { trySpells } from "../state/trySpell";
import { characterById, manaLabel, matchesSpell, SPELL_KIND_NAMES, SPELL_VIEWS, spellView, wandById } from "../data/content";
import { slotsSignature } from "../data/wandCollection";
import { biomeLabel, permanentBonuses } from "../adapters/progressionAdapter";
import { playHubSound } from "../state/hubAudio";
import { confirmAction, goBack, navigateTo, registerDepartureGuard } from "../state/navigation";
import { hub, listWandInstances, needsAdventureIndex, requestStartAdventure, retryAdventureIndex, saveWandLoadout, selectWandInstance } from "../state/hubStore";

const profile = computed(() => hub.profile!);
const character = computed(() => characterById(profile.value.selectedCharacterId));
const gear = computed(() => activeRelic(profile.value));
const relic = computed(() => gear.value && relicById(gear.value.id));
const readyRelics = computed(() => relicShelf(profile.value).filter(r => r.ready).length);
const gearText = computed(() => relic.value ? relic.value.name + " · " + gear.value!.rank + " 阶"
  : readyRelics.value ? "可锻造 " + readyRelics.value + " 件" : "遗物工坊");
const bonuses = computed(() => permanentBonuses(profile.value));
const potionStock = computed(() => countItem(profile.value.meta.stash, "item.heal-potion"));
const carry = ref(Math.min(2, hub.profile ? potionStock.value : 0));
const campaign = computed(() => campaignOf(profile.value));
const vigilRealms = computed(() => vigilAtlas(campaign.value).realms);
const ascent = ref<AscentChoice>(ordinary());
const picking = ref(false);
const ascentTrigger = ref<HTMLButtonElement>();
function openAscent() {
  playHubSound("click");
  picking.value = true;
}
async function closeAscent() {
  picking.value = false;
  await nextTick();
  if (!picking.value) ascentTrigger.value?.focus({ preventScroll: true });
}
const owned = computed(() => SPELL_VIEWS.filter(spell => profile.value.meta.library.unlocked.includes(spell.id)));
const libraryQuery = ref("");
const librarySearch = ref<HTMLInputElement>();
const slotList = ref<HTMLElement>();
const visibleLibrary = computed(() => owned.value.filter(spell => matchesSpell(spell, libraryQuery.value)));
const options = computed(() => listWandInstances().map(item => {
  const wand = wandById(item.templateId, profile.value);
  return { item, wand };
}));
const selection = computed(() => options.value.find(({ item }) => item.instanceId === profile.value?.selectedWandInstanceId)
  ?? options.value[0]);
const instance = computed(() => selection.value?.item);
const wand = computed(() => openingWand(selection.value?.wand ?? wandById(undefined, profile.value), bonuses.value));
const slots = ref<Slots>([]);
const cursor = ref(0);
const dirty = computed(() => !!instance.value &&
  slotsSignature(instance.value.templateId, slots.value) !== slotsSignature(instance.value.templateId, instance.value.slots));
const selectedSpell = computed(() => spellView(slots.value[cursor.value] ?? ""));
const occupied = computed(() => slots.value.filter(Boolean).length);
const always = computed(() => (wand.value.alwaysCast ?? []).flatMap(id => id ? [SPELLS[id]?.name ?? id] : []));
const preview = computed(() => previewLoadout(wand.value, slots.value));
const issue = computed(() => departureIssue(preview.value));
const error = ref("");
const feedback = computed(() => {
  if (hub.save.state === "error") return "档案写入失败，请重新保存";
  if (dirty.value) return "装配未保存，出发时自动保存";
  if (hub.save.state === "saving") return "正在保存装配…";
  return "当前装配 · " + occupied.value + " 张法术";
});
const number = (i: number) => String(i).padStart(2, "0");
const icon = (id: string) => spellIconUrl(id, SPELLS[id]?.kind);

function reset(): void {
  slots.value = [...(instance.value?.slots ?? [])];
  cursor.value = 0;
  error.value = "";
  stopDrag();
}

function leave(action: () => void): void {
  if (!dirty.value) return action();
  confirmAction("装配还未保存", "离开后将丢失本次调整。要舍弃更改吗？", "舍弃更改", action, "danger");
}

let releaseGuard: (() => void) | undefined;
let stopPreparing: (() => void) | undefined;
onMounted(() => {
  releaseGuard = registerDepartureGuard(leave);
  stopPreparing = prepareRenderer();
});
let left = false;
onBeforeUnmount(() => {
  left = true;
  stopPreparing?.();
  releaseGuard?.();
});

function chooseWand(id: string): void {
  if (id === instance.value?.instanceId) return;
  leave(() => {
    playHubSound("click");
    selectWandInstance(id);
  });
}

function actionText(id: string): string {
  const source = slots.value.indexOf(id);
  const target = "第 " + (cursor.value + 1) + " 槽";
  if (source === cursor.value) return "已装入" + target;
  if (source < 0) return slots.value[cursor.value] ? "替换" + target : "装入" + target;
  return slots.value[cursor.value] ? "与" + target + "交换" : "移到" + target;
}

function put(index: number, id: string | null): void {
  if (index < 0 || index >= slots.value.length) return;
  if (id && !owned.value.some(spell => spell.id === id)) return;
  slots.value = placeCard(slots.value, index, id);
  cursor.value = index;
  error.value = "";
  playHubSound("click");
}
function move(by: number): void { if (selectedSpell.value) put(cursor.value + by, selectedSpell.value.id); }
function remove(index: number): void { put(index, null); }

async function install(event: MouseEvent, id: string) {
  put(cursor.value, id);
  // 刚装入的按钮会变为 disabled。键盘装配时返回当前槽位，便于继续选槽。
  if (event.detail === 0) {
    await nextTick();
    slotList.value?.querySelector<HTMLButtonElement>('[aria-pressed="true"]')?.focus();
  }
}

function slotKeys(event: KeyboardEvent) {
  if (event.altKey || event.ctrlKey || event.metaKey) return;
  const buttons = (event.currentTarget as HTMLElement).querySelectorAll<HTMLButtonElement>(".prepare-slot");
  const from = Array.from(buttons).indexOf(event.target as HTMLButtonElement);
  const to = slotTarget(slots.value, from, event.key, event.shiftKey);
  if (to === undefined) return;
  event.preventDefault();
  if (from === to) return;
  if (event.shiftKey) put(to, slots.value[from]);
  else cursor.value = to;
  buttons[to].focus();
}
const dragging = ref<string | null>(null);
const dropIndex = ref(-1);
function drag(event: DragEvent, id: string | null): void {
  if (!id || !event.dataTransfer) return;
  dragging.value = id;
  event.dataTransfer.setData("text/plain", id);
  event.dataTransfer.effectAllowed = "move";
}
function stopDrag(): void { dragging.value = null; dropIndex.value = -1; }
function drop(index: number): void {
  if (dragging.value) put(index, dragging.value);
  stopDrag();
}
watch(() => instance.value?.instanceId, reset, { immediate: true });

const explanations = {
  "storage": "写入失败，装配草稿已保留，请确认档案状态后再试",
  "unknown-instance": "法杖已不在收藏中，请重新选择",
  "bad-length": "槽位数与法杖容量不符，请还原后重试",
  "spell-not-owned": "请先研究尚未解锁的法术",
  "duplicate-spell": "同一张法术只能装入一次",
};
async function save(): Promise<boolean> {
  if (!instance.value || hub.recordingReward) return false;
  const id = instance.value.instanceId;
  const result = await saveWandLoadout(id, [...slots.value]);
  if (!result.ok) {
    error.value = explanations[result.reason];
    return false;
  }
  error.value = "";
  return id === instance.value?.instanceId && !dirty.value;
}

async function start(): Promise<void> {
  if (issue.value || !instance.value || !await save() || left || issue.value) return;
  playHubSound("confirm");
  const choice = ascent.value;
  requestStartAdventure({
    characterId: character.value.id,
    wandInstanceId: instance.value.instanceId,
    wandId: instance.value.templateId,
    slots: [...slots.value],
    potions: carry.value,
    ...(choice.tier || choice.oath || choice.sigil ? { ascent: copyChoice(choice) } : {}),
  });
}
</script>

<style scoped>
.atelier-light {
  position: absolute; inset: 0; pointer-events: none;
  background: radial-gradient(ellipse at 52% 34%, #235d5583, #091b23a6 54%, #060f1bf5);
}
.atelier {
  --jade: var(--sw-jade, #8ce1c5);
  --mist: var(--sw-muted, #b0c3c6);
  --seam: var(--sw-rule, #cbbc913b);
  --pad: clamp(14px, 1.6vw, 30px);
  font-size: calc(clamp(13px, 1vw, 16px) * var(--ui-scale));
  font-variant-numeric: tabular-nums;
}
.atelier p, .atelier h2 { margin: 0; }
.atelier h2 { font: 600 1.34em var(--display); color: var(--gold-bright); letter-spacing: .075em; }
.atelier small { color: var(--mist); font: 400 .91em/1.45 var(--sans); letter-spacing: normal; }
.atelier button { cursor: pointer; }
.atelier button:disabled { cursor: default; }
.atelier button:focus-visible { outline: 2px solid var(--jade); outline-offset: 2px; }
.atelier .page-head, .objective, .journey, .section-line, .section-line h2,
.wand-heading, .wand-meta, .slot-tools, .slot-tools div, .slot-tools button, .always, .action-bar, .actions, .supply, .stepper, .link {
  display: flex; align-items: center; gap: 8px;
}
.atelier .page-head { padding-bottom: 12px; border: 0; }
.atelier .page-titles h1 { font-size: 1.85em; }
.atelier .back-btn { width: 34px; height: 34px; color: var(--gold); }
.objective { color: var(--gold); }
.route-options, .ascent-trigger { display: flex; align-items: center; }
.route-options { gap: 1.2em; min-width: 0; }
.journey { gap: 1em; color: var(--mist); font-size: .95em; min-width: 0; white-space: nowrap; }
.journey span:first-child { text-overflow: ellipsis; overflow: hidden; }
.gear-trigger {
  display: inline-flex; gap: .48em; align-items: center; flex: none;
  padding: .18em .75em .18em .32em; background: #152c35c9; border: 1px solid var(--edge);
  border-radius: 1.5em .2em; color: var(--mist); white-space: nowrap;
}
.gear-trigger :is(.relic-icon,.workshop-art) { width: 2.15em; height: 2.15em; }
.gear-trigger.unlocked, .gear-trigger:hover { color: var(--gold-bright); border-color: var(--line-gold); }
.gear-trigger.worn { color: var(--jade); border-color: #72c4b084; background: #0d342fba; }
.ascent-trigger {
  min-width: 0; flex: 0 1 auto; gap: .64em; padding: .16em .72em .16em .36em;
  color: var(--gold-bright); border: 1px solid var(--line-gold); border-radius: 19px 4px;
  background: linear-gradient(105deg, #254e54, #092033);
}
.ascent-trigger :is(.moon-seal,.crown-dial) { width: 2.16em; flex: none; }
.ascent-trigger.crowned { border-color: var(--jade); background: linear-gradient(105deg,#17484c,#10243a); }
.ascent-trigger .crown-dial { width: 2.44em; }
.ascent-trigger :is(.hub-icon, span) { flex: none; }
.ascent-trigger b { min-width: 0; line-height: 1.35; text-align: start; text-wrap: pretty; }
.ascent-trigger span { font: 600 1.1em var(--display); letter-spacing: .06em; }
.ascent-trigger b { color: var(--jade); font-weight: 500; }
.ascent-trigger:hover, .ascent-trigger:focus-visible { border-color: var(--gold); background: #1b4750; }
@media (max-width: 1350px) {
  .route-options .journey { display: none; }
}
@media (max-width: 1030px) {
  .route-options { gap: .55em; }
  .page-head-main .objective { display: none; }
}
@media (max-width: 790px) {
  .gear-trigger span { display: none; }
  .gear-trigger { padding: .22em; border-radius: 50%; }
  .ascent-trigger span { font-size: 1em; }
}
@media (max-width: 560px) {
  .route-options { width: 100%; }
  .ascent-trigger { flex: 1; min-width: 0; gap: .35em; }
  .ascent-trigger span { flex: none; }
  .ascent-trigger.crowned span { display: none; }
  .ascent-trigger b { margin-left: auto; }
}
.bench {
  display: grid; flex: 1; min-height: 0;
  grid-template-columns: minmax(224px, 22fr) minmax(0, 51fr) minmax(268px, 27fr);
  border-block: 1px solid var(--line-gold);
  background: linear-gradient(100deg, #091a21eb, #133236d4 47%, #071922ed);
}
.bench > * { min-width: 0; overflow: auto; padding: clamp(13px, 2vh, 25px) var(--pad); }
.link {
  padding: 5px 0; background: transparent; border: none; font-size: .96em; color: var(--gold); gap: 4px;
}
.link:not(:disabled):hover { color: var(--gold-bright); text-decoration: underline; text-underline-offset: 4px; }
.link:disabled, .slot-tools button:disabled, .stepper button:disabled { opacity: .48; }
.section-line, .slot-tools { justify-content: space-between; }
.section-line { flex-wrap: wrap; }
.book-spell small, .supply small { display: block; }
.book-spell:hover, .slot-tools button:enabled:hover, .stepper button:enabled:hover { background: #83d5de15; }
.workbench {
  border-right: 1px solid var(--seam);
  background:
    radial-gradient(ellipse at 50% 23%, #3d85784d, transparent 62%),
    repeating-linear-gradient(135deg, #ced5a806 0 1px, transparent 1px 14px);
}
.wand-heading { gap: .6em 1em; flex-wrap: wrap; color: var(--mist); }
.wand-heading h2 { font-size: 1.7em; }
.wand-heading .count { margin-left: auto; color: var(--jade); }
.wand-meta { margin-top: 10px; gap: 5px 3%; font-size: .94em; color: var(--mist); flex-wrap: wrap; }
.wand-meta b { font-weight: 500; color: var(--text); }
.prepare-slots {
  display: flex; flex-wrap: wrap; justify-content: center; gap: clamp(7px, 1.04vw, 18px);
  padding: 2px 0; position: relative;
}
.prepare-slots::before {
  content: ""; position: absolute; width: 94%; top: 50%; height: 1px;
  background: linear-gradient(90deg, transparent, var(--gold) 25% 75%, transparent);
}
.prepare-slot {
  position: relative; padding: 12px 3px 8px;
  flex: 1 1 68px; max-width: 109px; min-width: 0;
  display: flex; flex-direction: column; align-items: center; gap: 6px;
  font-size: .94em; background: linear-gradient(#223f45, #0c202e); border: 1px solid var(--line-gold);
  border-radius: 22% 22% 5px 5px / 15% 15% 5px 5px;
  transition: border-color .15s ease-out, background-color .15s ease-out;
}
.prepare-slot.empty { color: var(--mist); border: 1px dashed var(--seam); background: #0b202d; }
.prepare-slot:hover, .prepare-slot.over { border-color: var(--jade); }
.prepare-slot.selected {
  color: var(--jade); border: 1px solid var(--jade);
  background: radial-gradient(ellipse at 50% 0%, #38776f, #11333d 80%);
  box-shadow: 0 4px 14px #031b2470, inset 0 0 0 3px #a5ecc913;
}
.prepare-slot.selected::after {
  content: ""; position: absolute; width: 8px; height: 8px; background: var(--jade);
  top: -5px; transform: rotate(45deg); outline: 3px solid #183847;
}
.slot-no { position: absolute; top: 4px; left: 6px; font: 500 .94em var(--serif); color: var(--gold-bright); }
.prepare-slot img, .vacant {
  display: grid; place-items: center; width: clamp(36px, 5.9vh, 64px); aspect-ratio: 1; margin-top: 6px;
}
.vacant { border: 1px solid var(--seam); border-radius: 50%; }
.prepare-slot img { object-fit: contain; height: clamp(36px, 5.9vh, 64px); }
.prepare-slot.selected img { animation: awaken .32s cubic-bezier(.2,.8,.25,1); }
@keyframes awaken { from { transform: translateY(4px) scale(.92); filter: brightness(1.8); } }
@media (prefers-reduced-motion: reduce) { .prepare-slot.selected img { animation: none; } }
.slot-name { font-weight: 500; line-height: 1.4; overflow-wrap: anywhere; }
.slot-tools { margin-top: 11px; font-size: .96em; flex-wrap: wrap; }
.slot-tools p { color: var(--mist); }
.slot-tools div { flex-shrink: 0; gap: 4px; }
.slot-tools button { gap: 2px; }
.slot-tools button, .stepper button {
  color: var(--gold-bright); background: transparent; border: 1px solid var(--seam); min-height: 31px;
  min-width: 32px; justify-content: center; padding: 4px 8px;
}
.left { transform: rotate(180deg); }
.atelier .always { margin: 8px 0; color: var(--jade); }
.library { margin-top: 14px; border-top: 1px solid var(--seam); }
.library .section-line { padding: 10px 0 4px; }
.library h2 small { font-size: .72em; margin-left: 4px; }
.hint { color: var(--mist); font-size: .95em; }
.hint .link { display: inline-flex; }
.spell-book {
  display: grid; grid-template-columns: repeat(auto-fit, minmax(160px, 1fr)); gap: 7px 10px; margin-top: 12px;
}
.book-spell {
  display: flex; align-items: center; gap: 8px; padding: 7px 4px; text-align: left; border: 0;
  border-bottom: 1px solid var(--seam); background: transparent;
}
.book-spell img { width: 36px; height: 36px; object-fit: contain; }
.atelier .inspection { display: flex; gap: 6px 15px; flex-wrap: wrap; margin-top: 15px; color: var(--mist); font-size: .95em; }
.inspection strong { color: var(--gold-bright); font-weight: 500; }
.book-spell b, .book-spell .hub-icon { margin-left: auto; color: var(--jade); white-space: nowrap; font-weight: 400; font-size: .9em; }
.book-spell:disabled { color: var(--jade); }
.book-spell.mounted { background: linear-gradient(90deg, #64c4b918, transparent); }
.book-spell:focus-visible { outline-offset: -2px; }
.book-spell small, .supply small { font-size: .86em; }
.action-bar { padding-top: .75em; justify-content: space-between; gap: 14px; background: linear-gradient(105deg, #102a332b, transparent); }
.supply { gap: 12px; }
.supply .workshop-art { width: 34px; height: 36px; }
.supply .stepper { gap: 7px; }
@media (min-height: 840px) {
  .prepare-slot { padding-block: 17px 11px; }
  .slot-tools { margin-top: 17px; }
  .library { margin-top: 16px; }
  .library .section-line { padding: 12px 0 6px; }
  .spell-book { margin-top: 16px; }
}
.stepper b { min-width: 18px; text-align: center; color: var(--jade); }
.actions { gap: 12px; flex-shrink: 0; }
.actions .gbtn { min-height: 42px; }
.actions .gbtn.primary { min-width: clamp(160px, 17vw, 270px); }
.feedback { color: var(--jade); text-align: right; flex: 1; }
.warning { color: var(--sw-warn, #ff9a80); }
@media (max-width: 1190px) {
  .atelier { --pad: 13px; }
  .prepare-slots { gap: 7px; }
  .wand-meta { gap: 3px 12px; }
  .dense .prepare-slot { flex-basis: 20%; }
}
@media (max-width: 940px) {
  .bench { grid-template-columns: 212px minmax(0, 1fr); overflow: auto; }
  .bench > * { overflow: visible; }
  .bench .cast-sequence { grid-column: 1 / -1; border-top: 1px solid var(--seam); }
  .journey { display: none; }
  .action-bar { flex-wrap: wrap; }
  .feedback { flex-basis: 100%; order: -1; text-align: left; }
  .actions .gbtn.primary { min-width: auto; }
}
@media (min-width: 681px) and (max-height: 560px) {
  .bench > * { padding-block: 10px; }
  .action-bar { gap: 6px 12px; }
  .feedback { order: 0; flex: 1; text-align: right; }
  .actions { gap: 6px; }
  .actions .gbtn { padding-inline: 10px; }
  .supply { gap: 6px; }
  .actions .gbtn.primary { min-width: auto; }
}
@media (max-width: 680px) {
  .atelier { overflow: auto; }
  .bench { display: block; overflow: visible; flex: auto; }
  .action-bar, .actions { justify-content: center; gap: 8px; }
  .action-bar .actions { flex-wrap: wrap; flex-shrink: 1; }
  .actions .gbtn { padding: 8px; }
  .objective { display: none; }
  .slot-tools, .wand-heading { flex-wrap: wrap; }
  .prepare-slot { max-width: 95px; }
  .feedback { text-align: center; }
}
</style>
