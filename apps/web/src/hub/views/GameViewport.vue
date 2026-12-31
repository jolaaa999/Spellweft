<template>
  <div class="game-frame" :class="{ 'is-hidden': !active }">
    <div ref="surfaceRef" class="game-surface"></div>
    <!-- ISSUE-20261105-106：读档恢复遮罩期间不得透出 HUD（实测 597ms 就能看见血条/法杖），
     否则「恢复中」的画面完整感被破坏；遮罩由 RestoreOverlay 负责，这里只把 HUD 延后到恢复结束。 -->
    <WorldCurtain v-if="!hub.restore.active && (!mounted || hud.entering)" :transfer="hud.transfer" :stage="mounted ? hud.arrivalStage : undefined" />
    <Hud v-else-if="!hub.restore.active && !showFinale" @master-volume="updateSettings({ masterVolume: $event })" />
    <!-- 待选牌只有在遮罩退场，且本页真正可交互后才能领取键盘焦点。 -->
    <LevelUpOverlay v-if="active && mounted && !hub.restore.active && !hud.entering && !nav.modal && nav.path==='/game'" />
    <PauseOverlay />
    <FinaleCurtain v-if="showFinale" :kind="showFinale" @skip="bridge.actions?.skipFinale?.()" />
    <ResultOverlay v-else />

    <template v-if="active && !hub.restore.active && !hud.entering && hud.phase === 'playing'">
      <nav class="field-keys" aria-label="冒险菜单" :inert="hud.map.open">
        <button v-if="!hud.map.open" type="button" class="inventory-key" aria-label="暂停并打开背包"
                aria-keyshortcuts="Tab" title="背包与法杖编排 · Tab" @mousedown.prevent @keydown.space.stop @click="openBag">
          <span class="keycap">Tab</span>
          <svg viewBox="0 0 20 20" aria-hidden="true" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round">
            <path d="M7 5V3Q10 .5 13 3V5M4 8C4 3 16 3 16 8L17 16Q17 18 14 18H6Q3 18 3 16Z" />
            <path d="M4 8Q10 13 16 8M9 10H11V13H9Z" />
          </svg>
          <span>背包</span>
        </button>
        <button type="button" class="game-hint" aria-label="暂停并打开菜单" aria-keyshortcuts="Escape"
                @click="bridge.actions?.togglePause()" @mousedown.prevent @keydown.space.stop>
          <span class="keycap">Esc</span><span>暂停</span>
        </button>
      </nav>
      <button v-if="hub.session" type="button" class="potion-chip" :inert="hud.map.open" :disabled="hub.session.potions <= 0"
              :aria-label="'使用治疗药剂，剩余 ' + hub.session.potions + ' 瓶'" aria-keyshortcuts="H"
              :title="hub.session.potions > 0 ? '治疗药剂 · H 使用，最多恢复 35 点生命' : '没有携带治疗药剂'"
              @click="usePotion" @mousedown.prevent @keydown.space.stop>
        <WorkshopArt item="potion-vial" />
        <span class="potion-label">治疗药剂</span>
        <b>×{{ hub.session.potions }}</b>
        <span class="keycap">H</span>
      </button>
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import { nav } from "../state/navigation";
import { trialSession } from "../state/trySpell";
import { GameApp } from "../../game/GameApp";
import { bridge } from "../../game/bridge";
import WorkshopArt from "../components/WorkshopArt.vue";
import { hud } from "../../ui/hud";
import WorldCurtain from "../components/WorldCurtain.vue";
import Hud from "../../ui/Hud.vue";
import LevelUpOverlay from "../../ui/LevelUpOverlay.vue";
import PauseOverlay from "../../ui/PauseOverlay.vue";
import ResultOverlay from "../../ui/ResultOverlay.vue";
import FinaleCurtain from "../../ui/resultsCurtain/FinaleCurtain.vue";
import { flash, handleResumeFailed, hub, mountGameSurface, updateSettings, usePotion } from "../state/hubStore";

const mounted = ref(false);
const surfaceRef = ref<HTMLDivElement | null>(null);
const active = computed(() => hub.gameVisible && hub.phase === "game");
// 结算监听直接消费 hud.phase；演出只决定哪个组件占用画面和键盘焦点。
const showFinale = computed(() => active.value && mounted.value && !hub.restore.active &&
  !hud.entering && !nav.modal && !hub.closeError && hud.phase === hud.finale ? hud.finale : undefined);

function canOpenBag() {
  return active.value && mounted.value && !hub.restore.active && !hub.closing && !hub.session?.suspended &&
    nav.path === "/game" && !nav.modal && !trialSession.value && hud.phase === "playing" &&
    !hud.entering && hud.menu !== "main" && !hud.map.open && !!bridge.actions;
}
function openBag() {
  if (canOpenBag()) bridge.actions?.togglePause("inventory");
}
// 只有正在操控战场时接管裸 Tab。按钮、文字输入、模态和其他页面仍使用正常的键盘导航。
function inventoryKey(event: KeyboardEvent) {
  if (event.key !== "Tab" || event.defaultPrevented || event.isComposing || event.altKey || event.metaKey ||
      event.shiftKey || event.ctrlKey || !canOpenBag()) return;
  const target = event.target;
  if (target instanceof Element && target !== document.body && target !== document.documentElement &&
      !surfaceRef.value?.contains(target) && !target.matches(".inventory-key")) return;
  if (target instanceof HTMLElement && (target.isContentEditable || target.closest("input,textarea,select,[role=dialog]"))) return;
  event.preventDefault();
  if (!event.repeat) openBag();
}
onBeforeUnmount(() => window.removeEventListener("keydown", inventoryKey));

onMounted(() => {
  if (!surfaceRef.value) return;
  window.addEventListener("keydown", inventoryKey);
  try {
    mountGameSurface(surfaceRef.value, GameApp);
    mounted.value = true;
  } catch {
    const message = "无法启动战斗，请检查浏览器是否支持 WebGL，再重试。";
    handleResumeFailed(message);
    flash(message, "error");
  }
});
</script>

<style scoped>
.game-frame {
  position: absolute;
  inset: 0;
  z-index: 40;
  background: var(--sw-ink);
  --field-gutter: clamp(10px, 1.35vw, 20px);
  --field-label: clamp(12px, calc(13px * var(--ui-scale, 1)), 14px);
}
.game-frame.is-hidden {
  visibility: hidden;
  pointer-events: none;
}
.game-surface, .game-surface :deep(.game-canvas) { width: 100%; height: 100%; display: block; outline: none; }
.game-surface :deep(.game-canvas) { touch-action: none; }
.field-keys, .potion-chip { position: absolute; z-index: 12; }
.field-keys {
  top: 9px;
  right: var(--field-gutter);
  display: flex;
  gap: .58em;
  font-size: var(--field-label);
}
.game-hint, .inventory-key, .potion-chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  white-space: nowrap;
  color: var(--sw-paper);
  font: 600 var(--field-label)/1.25 var(--sw-body);
  border: 1px solid #d5ba785e;
  border-radius: 9px 3px;
  box-shadow: 0 2px 9px #030b0b4d, inset 0 1px #fff6ce13;
  background: linear-gradient(125deg, #142e30f2, #061b23e6);
  cursor: pointer;
  transition: border-color .16s, background-color .16s;
}
.game-hint, .inventory-key { min-height: 33px; padding: 3px 10px 3px 6px; }
.inventory-key { gap: 4px; }
.inventory-key svg { color: #edc98a; }
.potion-chip { right: clamp(150px, 14vw, 216px); bottom: var(--field-gutter); padding: 4px 7px; min-height: 42px; }
.game-hint:hover, .inventory-key:hover, .potion-chip:enabled:hover { background: #193b3adb; border-color: #e6ce92; }
.game-hint:focus-visible, .inventory-key:focus-visible, .potion-chip:focus-visible { outline: 2px solid #aaf6f0; outline-offset: 3px; }
.game-hint .keycap, .inventory-key .keycap, .potion-chip .keycap {
  display: inline-grid;
  place-items: center;
  padding: 0 5px;
  min-width: 20px;
  height: 21px;
  border-radius: 4px;
  border: 1px solid #fff2c34d;
  box-sizing: border-box;
  color: #ead29a;
  background: #d9bd7f0f;
  font: 600 12px/1 var(--sw-body);
}
.potion-chip .workshop-art { width: 29px; height: 31px; }
.potion-chip b { font: 600 14px/1 Georgia, serif; font-variant-numeric: tabular-nums; }
.potion-chip:disabled { opacity: .68; cursor: default; filter: saturate(.6); }
.field-keys button:enabled:active, .potion-chip:enabled:active { background: #315249; border-color: var(--sw-jade); }
@media (prefers-reduced-motion: reduce) { .field-keys button, .potion-chip { transition: none; } }
@media (max-width: 1000px), (max-height: 640px) {
  .potion-label { display: none; }
  .potion-chip { min-height: 36px; gap: 4px; }
  .potion-chip .workshop-art { width: 24px; height: 26px; }
  .field-keys { top: 8px; right: 10px; }
  .inventory-key svg { display: none; }
}
@media (max-width: 680px) {
  .potion-chip { right: 12px; bottom: max(9px, env(safe-area-inset-bottom)); }
  .game-hint .keycap, .inventory-key .keycap, .potion-chip .keycap { display: none; }
  .field-keys button { padding-inline: .66em; }
}
</style>
