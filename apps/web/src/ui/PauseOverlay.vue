<template>
  <div v-if="hud.phase === 'paused'" class="overlay" @keydown="dialogKeys" @pointerdown="bagNavigation = false">
    <div class="dialog" :class="{ 'quick-pack': inventoryMode }" ref="panel"
         role="dialog" aria-modal="true" aria-labelledby="pause-title">
      <header class="top" :class="{ 'has-growth': hasGrowth }">
        <WandIcon :id="activeWand?.id" :archetype="activeWand?.archetype" />
        <svg class="orbit" viewBox="0 0 224 96" aria-hidden="true" fill="none" stroke="currentColor">
          <circle cx="64" cy="48" r="44" stroke-dasharray="1 4"/>
          <circle cx="64" cy="48" r="40"/>
          <path d="M64 0 112 48 64 96 16 48ZM3 48h13M112 48h23l5-5 5 5-5 5-5-5m10 0h79"/>
          <path d="M99 21Q149 7 205 28M99 75Q149 89 205 68" opacity=".5"/>
        </svg>
        <div class="title">
          <small>{{ inventoryMode ? '背包与法杖 · 已暂停' : '冒险已暂停' }}</small>
          <h2 id="pause-title">{{ hud.wandName }}</h2>
        </div>
        <div class="stats">
          <span>生命 <b>{{ hud.hp }}</b> / {{ hud.maxHp }}</span>
          <span>法力 <b>{{ Math.floor(hud.mana) }}</b> / {{ hud.manaMax }}</span>
          <span>击杀 <b>{{ hud.kills }}</b></span>
        </div>
        <button v-if="hasGrowth" type="button" class="growth-toggle"
                :aria-expanded="showGrowth" aria-controls="pause-growth"
                :disabled="saveBusy || hub.closing" @click="toggleGrowth">
          <svg viewBox="0 0 32 32" aria-hidden="true" focusable="false">
            <path d="M16 30V13M16 26C13 20 4 23 3 10C15 10 16 17 16 26ZM16 26C19 20 28 23 29 10C17 10 16 17 16 26ZM16 1L21 8L16 14L11 8Z"
                  stroke="currentColor" fill="none" stroke-width="2" stroke-linejoin="round" />
          </svg>
          <span>{{ showGrowth ? "返回编排" : "本局成长" }}</span>
          <b v-if="!showGrowth && hud.traits.length">{{ hud.traits.length }}</b>
        </button>
      </header>
      <div class="columns" :class="{ 'show-growth': showGrowth }" ref="columns">
        <!-- Keep the open ledger next to its toggle in keyboard order. -->
        <RunTraits v-if="hasGrowth" v-show="showGrowth" id="pause-growth" :resonance="hud.resonance"
                   :traits="hud.traits" :slots="hud.slots" :always="hud.alwaysCastSlots" />
        <section class="editor" aria-label="调整法杖">
          <!-- Move the bag in the DOM as well as on screen so keyboard order follows the layout. -->
          <template v-for="pane in inventoryMode ? ['bag', 'wand'] : ['wand', 'bag']" :key="pane">
            <section v-if="pane === 'bag'" class="pack" aria-labelledby="pack-title">
              <div class="section-title">
                <h3 id="pack-title" :tabindex="inventoryMode ? -1 : undefined">
                  <svg v-if="inventoryMode" viewBox="0 0 30 30" aria-hidden="true" fill="none" stroke="currentColor"
                       stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
                    <path d="M10 7V5C10 1 20 1 20 5V7M5 13L3 23Q3 27 7 27H23Q27 27 27 23L25 13"/>
                    <path d="M5 7Q15 4 25 7L26 13Q15 20 4 13Z" fill="#354749"/>
                    <path d="M15 11L19 16L15 21L11 16Z" fill="#825033"/>
                  </svg>
                  背包
                </h3>
                <small v-if="inventoryMode" class="bag-keys">方向键选取 · 回车确认</small>
                <small>未装配 {{ hud.inventory.length }}</small>
              </div>
              <div class="inventory" :class="{ dragOver: dragOver === 'inventory' }"
                @dragover.prevent="dragOver = 'inventory'" @dragleave="onDragLeave('inventory')"
                @drop.prevent="onDropOnInventory" @dragend="onDragEnd">
                <p v-if="!hud.inventory.length" class="empty-hint">
                  {{ inventoryMode ? '背包空着。拖入法术或清空选中的槽位，就能收回法术。' : '把法术拖到这里，就能从法杖上取下。' }}
                </p>
                <button v-for="(spell,i) in hud.inventory" :key="spell.spellId + '-' + i" class="inv-item" draggable="true"
                  :aria-pressed="inventoryMode ? pending?.index === i : undefined"
                  :title="detailFor(spell.spellId)" @dragstart="onInventoryDragStart(spell.spellId, $event)"
                  @click="onInventoryClick(spell.spellId, i)">
                  <img :src="spellIconUrl(spell.spellId, spell.kind)" alt="" draggable="false" />
                  <span>{{ spell.name }}<small>{{ manaLabel(spell.manaCost) }}<EvolutionMark :items="bySpell.get(spell.spellId)" /></small></span>
                </button>
              </div>
            </section>
            <template v-else>
              <nav v-if="hud.wandStash.length > 1" class="wand-switch" aria-label="切换法杖">
                <button v-for="wand in hud.wandStash" :key="wand.id" class="wand-chip" :aria-pressed="wand.equipped"
                  :title="wand.archetype + ' · 已装 ' + wand.slots + ' · 法力 ' + wand.mana" @click="pickWand(wand.id)">
                  <WandIcon :id="wand.id" :archetype="wand.archetype" />
                  <span>{{ wand.name }} <small>{{ wand.slots }}</small></span>
                </button>
              </nav>
              <div class="section-title"><h3>施法槽</h3>
                <button class="ghost" :disabled="selected === null || hud.slots[selected]?.kind === 'empty'" @click="onClear">清空选中槽位</button>
              </div>
              <p class="hint" aria-live="polite">{{ selectionHint }}</p>
              <div class="slots" :class="{ extended: hud.slots.length > 6, six: hud.slots.length === 6 }"
                   :style="{ '--balanced': Math.ceil(hud.slots.length / 2) }" @dragend="onDragEnd">
                <button v-for="slot in hud.slots" :key="slot.index" class="slot" :class="[slot.kind, {
                  selected: selected === slot.index, dragOver: dragOver === 'slot-' + slot.index }]"
                  :aria-pressed="selected === slot.index" :draggable="!!slot.spellId"
                  :title="pending ? '将' + pending.name + '装入第 ' + (slot.index + 1) + ' 槽' : detailFor(slot.spellId)"
                  @click="onSlotClick(slot.index)" @dragstart="onSlotDragStart(slot.index, $event)"
                  @dragover.prevent="dragOver = 'slot-' + slot.index" @dragleave="onDragLeave('slot-' + slot.index)"
                  @drop.prevent="onDropOnSlot(slot.index)">
                  <span class="slot-index">{{ slot.index + 1 }}</span>
                  <span v-if="selected === slot.index" class="slot-flag" aria-hidden="true">✓</span>
                  <img v-if="slot.spellId" :src="spellIconUrl(slot.spellId, slot.kind)" alt="" draggable="false" />
                  <span v-else class="vacant">＋</span>
                  <span>{{ slot.name }}</span>
                  <small v-if="slot.spellId">{{ manaLabel(slot.manaCost) }}<EvolutionMark :items="bySpell.get(slot.spellId)" /></small>
                </button>
              </div>
              <div class="section-title"><h3>常驻施法</h3><small>每次先读，不占抽取额度</small></div>
              <div class="slots always" @dragend="onDragEnd">
                <button v-for="slot in hud.alwaysCastSlots" :key="slot.index"
                  class="slot" :class="[slot.kind, { dragOver: dragOver === 'always-' + slot.index }]"
                  :draggable="!!slot.spellId"
                  :title="pending ? '将' + pending.name + '装入常驻位' : slot.spellId ? detailFor(slot.spellId) + ' · 点击卸下' : '拖入法术，或先选上方槽位再点击这里'"
                  @click="onAlwaysCastClick(slot.index)" @dragstart="onAlwaysDragStart(slot.index, $event)"
                  @dragover.prevent="dragOver = 'always-' + slot.index" @dragleave="onDragLeave('always-' + slot.index)"
                  @drop.prevent="onDropOnAlways(slot.index)">
                  <img v-if="slot.spellId" :src="spellIconUrl(slot.spellId, slot.kind)" alt="" draggable="false" />
                  <span>{{ slot.spellId ? slot.name : '◇ 常驻 ' + (slot.index+1) }}</span>
                  <small v-if="slot.spellId">{{ alwaysMana(slot.index) }}<EvolutionMark :items="bySpell.get(slot.spellId)" /></small>
                </button>
              </div>
              <p class="hint">{{ dragHint }}</p>
            </template>
          </template>
        </section>
        <CastSequence v-show="!showGrowth" :inventory-mode="inventoryMode" />
      </div>
      <footer class="pause-actions">
        <p v-if="saveError || hub.closeError" role="alert">{{ saveError || hub.closeError }}</p>
        <button class="pause-action" :disabled="saveBusy || hub.closing" @click="goSettings">设置</button>
        <button class="pause-action danger" :disabled="saveBusy || hub.closing" @click="abandon">放弃冒险</button>
        <button class="pause-action save" :disabled="saveBusy || hub.closing" @click="saveAndReturn">
          {{ saveBusy ? "正在保存…" : "保存并返回大厅" }}
        </button>
        <button class="primary" ref="resumeButton" :disabled="saveBusy || hub.closing" @click="resume"
                :aria-keyshortcuts="inventoryMode && !bagNavigation ? 'Tab Escape' : 'Escape'">
          <template v-if="inventoryMode && !bagNavigation"><kbd>Tab</kbd> 继续游戏</template>
          <template v-else>继续游戏 <kbd>Esc</kbd></template>
        </button>
      </footer>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";
import { SPELLS } from "@spellweft/game-data";
import { spellIconUrl } from "../game/spellIcons";
import { manaLabel } from "../game/spellReadout";
import WandIcon from "./WandIcon.vue";
import { bridge } from "../game/bridge";
import { dialogActions, wrapDialogTab } from "./dialogFocus";
import { hud, type HudRunTrait } from "./hud";
import CastSequence from "./CastSequence.vue";
import RunTraits from "./draft/RunTraits.vue";
import EvolutionMark from "./draft/EvolutionMark.vue";
import { hub, requestAbandon, returnToHub, saveActiveRun } from "../hub/state/hubStore";
import { nav, navigateTo } from "../hub/state/navigation";

const activeWand = computed(() => hud.wandStash.find(wand => wand.equipped));
const panel = ref<HTMLDivElement>();
const resumeButton = ref<HTMLButtonElement>();
let priorFocus: HTMLElement | null = null;

const columns = ref<HTMLDivElement>();
const growthOpen = ref(false);
const hasGrowth = computed(() => !!(hud.traits.length || hud.resonance?.links.length || hud.resonance?.next.length));
const showGrowth = computed(() => growthOpen.value && hasGrowth.value);
const inventoryMode = computed(() => hud.pauseTarget === "inventory" && hud.phase === "paused");
const bagNavigation = ref(false);
let editorScroll = 0;

async function toggleGrowth() {
  const opening = !showGrowth.value;
  if (opening) editorScroll = columns.value?.scrollTop ?? 0;
  growthOpen.value = opening;
  await nextTick();
  // On narrow screens both views use the same scrolling column.
  if (columns.value) columns.value.scrollTop = opening ? 0 : editorScroll;
}

const bySpell = computed(() => {
  const index = new Map<string, HudRunTrait[]>();
  for (const item of hud.traits) {
    const { family, spellId } = item.trait;
    if (family !== "evolution" || !spellId) continue;
    const entries = index.get(spellId);
    if (entries) entries.push(item);
    else index.set(spellId, [item]);
  }
  return index;
});

function alwaysMana(index: number): string {
  const entry = hud.preview?.casts[0]?.bill.find(item => item.slotIndex === -(index + 1));
  return !entry ? "待施法" : entry.manaCost === 0 ? "免法力" : manaLabel(entry.manaCost);
}

function detailFor(id: string | null): string {
  if (!id) return "选中这个槽位后，从背包点选法术";
  const base = SPELLS[id]?.description ?? SPELLS[id]?.name ?? "";
  const changes = bySpell.value.get(id);
  if (!changes) return base;
  return [base, ...changes.map(item => "进化 · " + item.name + "　" + item.description)].join("\n");
}

function dialogKeys(event: KeyboardEvent): void {
  if (event.key === "Escape" && !saveBusy.value) return;
  if (event.key === "F3" || event.code === "KeyH") return;
  // 防止点按空格操作按钮时，同时在战斗里排队一次冲刺。
  event.stopPropagation();
  const arrow = inventoryMode.value && event.key.startsWith("Arrow");
  if (!panel.value || (event.key !== "Tab" && !arrow)) return;
  if (inventoryMode.value) {
    if (event.defaultPrevented || event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
    const target = event.target;
    if (target instanceof HTMLElement &&
        (target.isContentEditable || target.closest("input,textarea,select,[role=textbox]"))) return;
    if (saveBusy.value || hub.closing || hud.menuBusy || hub.restore.active || nav.modal ||
        hud.entering || nav.path !== "/game" || hub.session?.suspended || (event.key === "Tab" && event.repeat)) {
      event.preventDefault();
      return;
    }
    // A second bare Tab closes the quick bag. Once the player deliberately starts
    // keyboard navigation, Tab belongs to focus traversal until the next pointer press.
    if (!arrow && !event.shiftKey && !bagNavigation.value) {
      event.preventDefault();
      resume();
      return;
    }
    bagNavigation.value = true;
  }
  const items = dialogActions(panel.value);
  if (!items.length) return;
  if (arrow) {
    const first = items[0];
    const index = items.indexOf(document.activeElement as HTMLElement);
    event.preventDefault();
    const back = event.key === "ArrowLeft" || event.key === "ArrowUp";
    const entry = items.find(item => item.classList.contains("inv-item")) ??
      items.find(item => item.classList.contains("slot")) ?? first;
    (index < 0 ? entry : items[(index + items.length + (back ? -1 : 1)) % items.length]).focus();
    return;
  }
  wrapDialogTab(event, items);
}

const selected = ref<number | null>(null);
const pending = ref<{ index: number; spellId: string; name: string } | null>(null);
const selectionHint = computed(() => {
  if (pending.value) return "已选「" + pending.value.name + "」，点施法槽或常驻位装入，再点法术取消。";
  if (selected.value !== null) return "已选第 " + (selected.value + 1) + " 槽，选择另一槽位交换，再点一次取消。";
  if (inventoryMode.value && hud.inventory.length) return "拖动法术换位，或选中背包法术再点槽位装入。";
  if (inventoryMode.value) return "拖动法术换位，或依次点选两个槽位交换。";
  return "拖动法术换位，或先选槽位，再点背包中的法术。";
});

function clearSelection() {
  selected.value = null;
  pending.value = null;
}

// A wand change from the bridge may be reflected a frame after the click.
watch(() => activeWand.value?.id, clearSelection);

function placePending(index: number, always: boolean): boolean {
  const chosen = pending.value;
  if (!chosen) return false;
  clearSelection();
  if (inventoryMode.value && hud.inventory[chosen.index]?.spellId === chosen.spellId) {
    if (always) bridge.actions?.setAlwaysCast(index, chosen.spellId);
    else bridge.actions?.equipSpell(chosen.spellId, index);
  }
  return true;
}

function focusSlot(index: number) {
  if (!inventoryMode.value || !bagNavigation.value) return;
  const slots = panel.value?.querySelectorAll<HTMLButtonElement>(".slots:not(.always) .slot");
  (slots?.[index] ?? slots?.[0])?.focus();
}

/**
 * 切换装备的法杖。
 * 只把 id 交给 GameApp；「冷却不重置 / 不复制法术 / 法力不回满」由 combat-core 的
 * equipWandFromStash 在实例层面保证，UI 不做任何数值搬运。
 */
function pickWand(wandId: string): void {
  const target = hud.wandStash.find((item) => item.id === wandId);
  if (!target || target.equipped) return;
  clearSelection();
  onDragEnd();
  bridge.actions?.equipWand(wandId);
}

function onSlotClick(index: number): void {
  if (placePending(index, false)) return;
  if (selected.value === null) {
    selected.value = index;
    return;
  }
  if (selected.value === index) {
    selected.value = null;
    return;
  }
  bridge.actions?.swapSlots(selected.value, index);
  selected.value = null;
}

function onInventoryClick(spellId: string, index: number): void {
  if (inventoryMode.value && selected.value === null) {
    const spell = hud.inventory[index];
    if (spell?.spellId !== spellId) return;
    pending.value = pending.value?.index === index ? null : { index, spellId, name: spell.name };
    if (pending.value) focusSlot(hud.slots.findIndex(s => !s.spellId));
    return;
  }
  if (selected.value === null) {
    bridge.notify("先点击一个槽位，再选择背包里的法术");
    return;
  }
  bridge.actions?.equipSpell(spellId, selected.value);
  focusSlot(selected.value);
  selected.value = null;
}

function onClear(): void {
  if (selected.value === null) return;
  bridge.actions?.clearSlot(selected.value);
  focusSlot(selected.value);
  selected.value = null;
}

// ---------------------------------------------------------------------------
// 拖放编辑（Spell Gamut 0.1 新增）
// ---------------------------------------------------------------------------
/**
 * 拖放来源。只允许三种起点：槽位、背包、常驻槽。
 * 校验规则**不在这里**：全部交给 combat-core 的 equipSpell / swapSlots /
 * moveSlotToAlwaysCast 判定，失败时由 GameApp 用 notify 显示原因，
 * 这样「能不能这么摆」永远只有一份实现。
 */
type DragSource =
  | { from: "slot"; index: number }
  | { from: "inventory"; spellId: string }
  | { from: "always"; index: number };

const dragSource = ref<DragSource | null>(null);
const dragOver = ref<string | null>(null);

/** 底部提示：告诉玩家「现在拖的是什么、能放哪里」 */
const dragHint = computed(() => {
  const src = dragSource.value;
  if (!src) return "拖入法术，或选中施法槽后点击常驻位。单击已装入的常驻法术可取下。";
  if (src.from === "slot") return "拖到其他槽位交换，拖到背包取下。";
  if (src.from === "inventory") return "拖到施法槽或常驻位装入法术。";
  return "拖回施法槽取消常驻，拖到背包取下。";
});

function beginDrag(source: DragSource, event: DragEvent): void {
  clearSelection();
  dragSource.value = source;
  dragOver.value = null;
  // 原生拖放需要附加数据。仅接受当前编辑器发起的拖动。
  if (event.dataTransfer) {
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("application/x-spellweft-card", "1");
  }
}

function onSlotDragStart(index: number, event: DragEvent): void {
  if (hud.slots[index]?.kind === "empty") return;
  beginDrag({ from: "slot", index }, event);
}

function onInventoryDragStart(spellId: string, event: DragEvent): void {
  beginDrag({ from: "inventory", spellId }, event);
}

function onAlwaysDragStart(index: number, event: DragEvent): void {
  if (hud.alwaysCastSlots[index]?.kind === "empty") return;
  beginDrag({ from: "always", index }, event);
}

function onDragEnd(): void {
  dragSource.value = null;
  dragOver.value = null;
}

function onDragLeave(key: string): void {
  if (dragOver.value === key) dragOver.value = null;
}

function onDropOnSlot(index: number): void {
  const src = dragSource.value;
  onDragEnd();
  if (!src) return;
  if (src.from === "slot") {
    if (src.index === index) return;
    bridge.actions?.swapSlots(src.index, index);
    return;
  }
  if (src.from === "inventory") {
    bridge.actions?.equipSpell(src.spellId, index);
    return;
  }
  bridge.actions?.moveAlwaysToSlot(src.index, index);
}

function onDropOnAlways(index: number): void {
  const src = dragSource.value;
  onDragEnd();
  if (!src) return;
  if (src.from === "slot") {
    bridge.actions?.moveSlotToAlways(src.index, index);
    return;
  }
  if (src.from === "inventory") {
    bridge.actions?.setAlwaysCast(index, src.spellId);
    return;
  }
  if (src.from === "always" && src.index !== index) {
    bridge.notify("常驻槽之间不能直接交换：先拖回槽位再拖进来");
  }
}

/** 拖回背包 = 卸下这张卡（常驻槽则清空常驻） */
function onDropOnInventory(): void {
  const src = dragSource.value;
  onDragEnd();
  if (!src) return;
  if (src.from === "slot") {
    bridge.actions?.clearSlot(src.index);
    return;
  }
  if (src.from === "always") {
    bridge.actions?.setAlwaysCast(src.index, null);
  }
}

function onAlwaysCastClick(index: number): void {
  if (placePending(index, true)) return;
  if (selected.value !== null) {
    if (hud.slots[selected.value]?.spellId) bridge.actions?.moveSlotToAlways(selected.value, index);
    else if (hud.alwaysCastSlots[index]?.spellId) bridge.actions?.moveAlwaysToSlot(index, selected.value);
    selected.value = null;
    return;
  }
  if (!hud.alwaysCastSlots[index]?.spellId) return;
  bridge.actions?.setAlwaysCast(index, null);
}

function resume(): void {
  bridge.actions?.togglePause();
}

function goSettings(): void {
  // 离开 /game 会挂起本局（模拟与渲染都停），不会结束冒险
  returnToHub();
  navigateTo("/settings");
}

// 保存失败必须留在游戏里：先落盘、再离开，绝不能反过来
const saveBusy = ref(false);
const saveError = ref("");

// 点击空白、清空槽位或禁用保存按钮时，焦点可能暂时落回页面。
function panelBackgroundKey(event: KeyboardEvent): void {
  if (event.target !== document.body && event.target !== document.documentElement) return;
  if (!inventoryMode.value && event.key !== "Tab") return;
  dialogKeys(event);
}

watch(
  () => hud.phase === "paused" && hub.gameVisible && hub.phase === "game" && !nav.modal,
  async (open, _previous, onCleanup) => {
    clearSelection();
    onDragEnd();
    if (open) {
      growthOpen.value = false;
      bagNavigation.value = false;
      document.addEventListener("keydown", panelBackgroundKey);
      onCleanup(() => document.removeEventListener("keydown", panelBackgroundKey));
      priorFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      saveError.value = "";
      await nextTick();
      const bag = inventoryMode.value && panel.value?.querySelector<HTMLElement>("#pack-title");
      if (bag) {
        if (columns.value) columns.value.scrollTop = 0;
        const editor = bag.closest<HTMLElement>(".editor");
        if (editor) editor.scrollTop = 0;
        bag.focus({ preventScroll: true });
      } else resumeButton.value?.focus({ preventScroll: true });
    } else if (priorFocus) {
      const previous = priorFocus;
      priorFocus = null;
      await nextTick();
      if (!nav.modal && previous.isConnected && hub.gameVisible) previous.focus({ preventScroll: true });
    }
  },
  { immediate: true },
);

async function saveAndReturn(): Promise<void> {
  if (saveBusy.value) return;
  saveBusy.value = true;
  saveError.value = "";
  try {
    const result = await saveActiveRun();
    if (!result.ok) {
      saveError.value = "保存失败：" + (result.message ?? "未知原因") + "（冒险仍在，可重试）";
      return;
    }
    returnToHub();
  } finally {
    saveBusy.value = false;
  }
}

function abandon(): void {
  if (hub.closing) return;
  requestAbandon();
}

</script>

<style scoped src="./pause.css"></style>
<style scoped>
.hint + .pack { margin-top: 1.05em; }
.quick-pack .pack {
  margin-bottom: 1em;
  padding-bottom: 1em;
  border-bottom: 1px solid var(--edge);
}
.quick-pack #pack-title { display: flex; align-items: center; gap: .45em; color: var(--warm); }
.quick-pack #pack-title:focus-visible { outline: 1px solid var(--warm); outline-offset: 3px; border-radius: 4px; }
.quick-pack #pack-title svg { width: 1.35em; height: 1.35em; }
.quick-pack .bag-keys { color: var(--mint); }
.quick-pack .inventory {
  max-height: clamp(96px, 24vh, 198px);
  overflow-y: auto;
  scrollbar-width: thin;
  scrollbar-color: #b7d7d669 transparent;
  scroll-padding: 6px;
}
.quick-pack .inventory .inv-item { background-image: linear-gradient(160deg, #2864674f, transparent); }
.quick-pack .inventory .inv-item[aria-pressed="true"] {
  border-color: var(--warm);
  background-color: #543624;
  box-shadow: inset 0 0 0 1px #edc580;
}
.quick-pack .pause-actions .primary kbd:first-child { display: inline; margin: 0 .35em 0 0; }
.dialog .growth-toggle {
  display: inline-flex;
  flex: none;
  align-items: center;
  gap: .45em;
  padding: .53em .8em;
  color: var(--warm);
  border-color: var(--edge);
  border-radius: 10px 4px;
  background: linear-gradient(105deg, #76502a66, #32454852);
  font: 600 1.04em/1.35 var(--serif-heading);
  white-space: nowrap;
}
.growth-toggle svg { width: 1.44em; height: 1.44em; }
.growth-toggle b {
  min-width: 1.45em;
  padding-inline: .21em;
  color: #1e1923;
  background: linear-gradient(#ffdfa3, #d1a556);
  border-radius: 50%;
  font: 700 .93em/1.46 Georgia, serif;
}
.dialog .growth-toggle[aria-expanded="true"] {
  color: var(--mint);
  border-color: #93e8ce9e;
  background: #11373e;
}
@media (max-width: 1000px), (max-height: 680px) {
  .top.has-growth { gap: 10px; }
  .dialog .growth-toggle { padding: .5em .62em; }
}
@media (max-width: 780px) {
  .columns.show-growth .editor { display: none; }
  .columns.show-growth { scroll-padding-block: 7.6em 1em; }
}
@media (max-width: 640px) {
  .top.has-growth {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) auto;
    gap: 4px 9px;
  }
  .top.has-growth .stats {
    grid-row: 2;
    grid-column: 1 / -1;
    display: flex;
    justify-content: space-between;
    flex-wrap: wrap;
    margin-left: 0;
    gap: 3px 8px;
  }
  .top.has-growth h2 { overflow-wrap: anywhere; }
  .dialog .growth-toggle { font-size: 13px; }
}
@media (max-width: 395px) {
  .quick-pack .bag-keys { display: none; }
}
</style>
