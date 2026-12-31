<template>
  <div
    v-if="hud.phase === 'victory' || hud.phase === 'gameover'"
    ref="overlayEl"
    tabindex="-1"
    class="overlay"
    role="dialog"
    aria-modal="true"
    :aria-label="isVictory ? '击败最终Boss' : '阵亡'"
    @keydown="scrollResult"
  >
    <div class="dialog" :class="hud.phase">
      <div ref="resultBody" class="result-body" tabindex="-1" :aria-busy="hub.closing">
        <div class="spread">
          <header class="result-header">
            <RunSeal :hero="caster" :badge="badgeArt" :victory="isVictory" />
            <div>
              <div class="badge-label">
                <span v-if="caster" class="caster" :data-weaver="caster.id">{{ caster.name }}</span>
                <HudMark icon="star" />{{ isVictory ? "遗迹征服者" : "倒下的编织者" }}
              </div>
              <h2>{{ isVictory ? "击败最终Boss" : "阵亡" }}</h2>
              <p class="sub">
                {{ isVictory
                  ? "用时 " + formatTime(hud.elapsedSeconds) + "，遗迹守卫已被击败。"
                  : "坚持了 " + formatTime(hud.elapsedSeconds) + "，生命归零。" }}
              </p>
            </div>
          </header>

          <div class="stats">
            <div class="stat"><HudMark icon="kills" /><span class="stat-label">击杀</span><span class="stat-value">{{ stats.kills }}</span></div>
            <div class="stat"><HudMark icon="xp" /><span class="stat-label">等级</span><span class="stat-value">{{ stats.level }}</span></div>
            <div class="stat"><HudMark icon="timer" /><span class="stat-label">存活</span><span class="stat-value">{{ formatTime(hud.elapsedSeconds) }}</span></div>
          </div>
        </div>
        <VoyageRibbon v-if="report" :report="report" :victory="isVictory" />
        <section v-if="route" class="route-result" aria-label="本局远征">
          <span class="itinerary-line">
            <HudMark icon="compass" />{{ route.itinerary.join("　›　") }}
          </span>
          <div class="trail-totals">
            <span class="seals">
              <svg aria-hidden="true" viewBox="0 0 48 20" fill="none" stroke="currentColor">
                <g v-for="n in REQUIRED" :key="n" :transform="'translate('+((n-1)*16)+' 0)'"
                   :class="{ earned:n <= route.seals }">
                  <path d="M8 1 14 5 13 14 8 19 3 14 2 5Z" fill="currentColor" fill-opacity=".13" />
                  <path v-if="n <= route.seals" d="M8 4 11 9 8 15 5 9Z" fill="currentColor" />
                </g>
              </svg>
              猎印 <b>{{ route.seals }}/{{ hud.journey?.required ?? REQUIRED }}</b>
            </span>
            <span>踏盘 <b>{{ route.trials }}</b></span>
            <span>宝箱 <b>{{ route.opened }}</b></span>
            <span>冒险开箱 <b>{{ route.risks }}</b></span>
          </div>
        </section>
        <CriticalSummary v-if="hud.critical" :stats="hud.critical" />

        <ResultLedger :slots="stats.finalWand" :wand-name="hud.wandName" :wand-id="activeWand?.id"
                      :archetype="activeWand?.archetype" :settlement="hub.lastSettlement" :victory="isVictory" :choice="choice" />
      </div>

      <div v-if="hub.closeError" role="alert" class="settle-error">
        {{ hub.closeError }}
      </div>
      <div v-else-if="hub.closing" class="settle-progress" role="status">正在保存本局成果…</div>
      <div class="footer" :class="{ 'with-practice': choice?.study }">
        <button
          ref="primaryBtn"
          type="button"
          class="btn primary"
          :disabled="busy"
          @click="restart"
        >{{ hub.closeError ? "重试保存本局" : isVictory ? "再次踏入遗迹" : "重新挑战" }}</button>
        <button
          v-if="choice?.study" ref="practiceBtn" type="button"
          class="btn practice" data-result-practice aria-haspopup="dialog"
          :disabled="!canPractice" aria-describedby="study-note" @click="practice"
        >
          <HubIcon name="arcane" :size="19" />带入试法庭
        </button>
        <button
          ref="secondaryBtn"
          aria-keyshortcuts="Escape" title="返回遗迹大厅（Esc）"
          type="button"
          class="btn secondary"
          :disabled="busy || !hub.session.finalized"
          @click="backToHall"
        >返回遗迹大厅</button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from "vue";
import HubIcon from "../hub/components/HubIcon.vue";
import { studyFromResult } from "../hub/trial/resultStudy";
import { trialSession, trySpells } from "../hub/state/trySpell";
import ResultLedger from "./ResultLedger.vue";
import RunSeal from "./results/RunSeal.vue";
import { CHARACTERS } from "../hub/data/content";
import VoyageRibbon from "./results/VoyageRibbon.vue";
import { readableVoyage, voyageReport } from "../hub/components/ascent/voyage";
import { REQUIRED } from "../game/expedition/progress";
import HudMark from "./battleHud/HudMark.vue";
import { ArtLibrary } from "../game/artAssets";
import { nav } from "../hub/state/navigation";
import { canReturnFromResult } from "./resultEscape";
import { resolveResultTab, type ResultTabDecision } from "./resultFocus";
import { formatTime, hud } from "./hud";
import CriticalSummary from "./battleHud/CriticalSummary.vue";
import { hub, retrySettlement, returnToHub, startNewRunFromResult } from "../hub/state/hubStore";

// 继续冒险前，玩家可能在大厅另选过角色。只认这局真正上场的织者。
const caster = computed(() => CHARACTERS.find(hero => hero.id === hub.session.characterId));
const activeWand = computed(() => hud.wandStash.find(wand => wand.equipped));
const isVictory = computed(() => hud.phase === "victory");
const report = computed(() => {
  const voyage = readableVoyage(hub.lastSettlement?.voyage);
  return voyage && voyageReport(voyage, isVictory.value, hud.elapsedSeconds);
});
const route = computed(() => report.value ?? hud.journey);

const badgeArt = computed(() => ArtLibrary.uiUrl(isVictory.value ? "victory-badge" : "defeat-badge"));

const stats = computed(() => hud.stats ?? { kills: hud.kills, level: hud.level, finalWand: hud.slots });

const leaving = ref(false);
const busy = computed(() => leaving.value || hub.closing || (!hub.closeError && !hub.session.finalized));
// 只认已完成保存并封存的本局战果，旧档缺少最终杖快照时保留原来的两个去向。
const choice = computed(() => {
  if (!hud.stats?.wand || !hub.session.active || !hub.session.finalized || hub.session.suspended ||
      hub.closing || hub.closeError || hub.lastSettlement?.outcome !== hud.phase) return;
  // 和 commitAdventure 同一个结算键。读档时磁盘槽名与原冒险 ID 可能不同。
  const runId = hub.session.summary?.adventureRunId ?? hub.session.runId;
  const receipt = hub.profile?.meta.resources.receipts[runId];
  if (!runId || receipt?.runId !== runId || receipt.outcome !== (isVictory.value ? "extracted" : "death")) return;
  return studyFromResult(hud.stats, hub.session.characterId, hud.traits);
});
const canPractice = computed(() => !!choice.value?.study && !busy.value && !!hub.profile &&
  hub.gameVisible && hub.phase === "game" && nav.path === "/game" && !nav.modal && !trialSession.value &&
  !hub.restore.active && !hud.entering && !hud.finale && (hud.phase === "victory" || hud.phase === "gameover"));

const primaryBtn = ref<HTMLButtonElement | null>(null);
const practiceBtn = ref<HTMLButtonElement | null>(null);
const secondaryBtn = ref<HTMLButtonElement | null>(null);
const overlayEl = ref<HTMLElement | null>(null);
const resultBody = ref<HTMLElement>();

// 矮窗口的正文独立滚动，Tab 只停靠当前可用的页脚操作。
function scrollResult(event: KeyboardEvent): void {
  const body = resultBody.value;
  if (!body || event.altKey || event.ctrlKey || event.metaKey || event.isComposing) return;
  const distance = Math.max(1, body.clientHeight - 40);
  switch (event.key) {
    case "PageUp": body.scrollTop -= distance; break;
    case "PageDown": body.scrollTop += distance; break;
    case "ArrowUp": body.scrollTop -= 44; break;
    case "ArrowDown": body.scrollTop += 44; break;
    case "Home": body.scrollTop = 0; break;
    case "End": body.scrollTop = body.scrollHeight; break;
    default: return;
  }
  event.preventDefault();
  event.stopPropagation();
}

const isOpen = computed(() => hud.phase === "victory" || hud.phase === "gameover");

/** 面板内可聚焦控件的视觉顺序（主操作在左）。禁用态要跳过，否则焦点会卡在按不动的按钮上。 */
function dialogButtons(): HTMLButtonElement[] {
  return [primaryBtn.value, practiceBtn.value, secondaryBtn.value].filter(
    (button): button is HTMLButtonElement => !!button && !button.disabled,
  );
}

/**
 * 按判定结果移动焦点。
 * 容器兜底用于「提交中双按钮 disabled」这段窗口：此时没有任何按钮可聚焦，焦点必须落在
 * 面板容器上（容器 tabindex=-1），否则 Tab 会直接跑到背景 canvas，之后还收不回来。
 */
function focusResultTarget(decision: ResultTabDecision): void {
  if (decision.target.kind === "container") {
    overlayEl.value?.focus({ preventScroll: true });
    return;
  }
  if (decision.target.kind !== "button") return;
  dialogButtons()[decision.target.index]?.focus({ preventScroll: true });
}

/**
 * 键盘焦点陷阱。
 *
 * 为什么要自己兜：面板是 `aria-modal`，但背景的游戏 canvas 和隐藏 input 仍在 Tab
 * 序列里，实测 Tab 从「返回遗迹大厅」会直接跑到 body/canvas（第 42 轮 B3 真机记录）。
 * 键盘用户一旦掉出面板就只剩一片黑，必须先收回面板再谈操作。
 * 监听挂在 document 上：焦点已经跑到背景时，只有 document 级监听还能收到 keydown。
 */
function handleTabTrap(event: KeyboardEvent): void {
  if (!isOpen.value || nav.modal) return;
  if (event.key === "Escape") {
    const ready = !busy.value && !hub.closeError && hub.session.active && hub.session.finalized &&
      !hub.session.suspended && hub.gameVisible && hub.phase === "game" && nav.path === "/game" && !hub.restore.active &&
      !hud.entering && !hud.finale && secondaryBtn.value?.disabled === false &&
      !document.querySelector?.("dialog[open]");
    if (!canReturnFromResult(event, ready)) return;
    event.preventDefault();
    event.stopPropagation();
    backToHall();
    return;
  }
  // 长按跳过时焦点会交到主按钮，同一次按压不能再触发一次重开。
  if (event.repeat && (event.key === "Enter" || event.key === " " || event.code === "Space")) {
    event.preventDefault();
    event.stopPropagation();
    return;
  }
  if (event.key !== "Tab") return;
  const buttons = dialogButtons();
  const current = buttons.indexOf(document.activeElement as HTMLButtonElement);
  const decision = resolveResultTab(current, buttons.length, event.shiftKey);
  // 中间位置不接管，交给浏览器默认顺序；只有边界 / 面板外 / 无按钮时才接管
  if (!decision.trap) return;
  event.preventDefault();
  focusResultTarget(decision);
}

/** 背景元素（游戏隐藏 input / canvas）抢到焦点时把焦点拉回面板内。 */
function handleFocusIn(event: FocusEvent): void {
  const target = event.target as Node | null;
  if (nav.modal || !target || !overlayEl.value) return;
  if (overlayEl.value.contains(target)) return;
  (dialogButtons()[0] ?? overlayEl.value)?.focus({ preventScroll: true });
}

function attachFocusGuard(): void {
  document.addEventListener("keydown", handleTabTrap, true);
  document.addEventListener("focusin", handleFocusIn, true);
}

function detachFocusGuard(): void {
  document.removeEventListener("keydown", handleTabTrap, true);
  document.removeEventListener("focusin", handleFocusIn, true);
}

// 等 DOM 更新后再查询 disabled。保存完成或失败重试时，都应能直接按 Enter。
function focusResult(): void {
  if (!isOpen.value || nav.modal || !overlayEl.value) return;
  (dialogButtons()[0] ?? overlayEl.value).focus({ preventScroll: true });
}

let leaveTimer: number | undefined;
function resetLeaving(): void {
  window.clearTimeout(leaveTimer);
  leaveTimer = undefined;
  leaving.value = false;
}
function syncDialog(open: boolean): void {
  resetLeaving();
  if (!open) return detachFocusGuard();
  attachFocusGuard();
  focusResult();
}
watch(isOpen, syncDialog, { flush: "post" });
watch(busy, focusResult, { flush: "post" });
onMounted(() => { if (isOpen.value) syncDialog(true); });
onUnmounted(() => {
  resetLeaving();
  detachFocusGuard();
});

function restart(): void {
  // 防重入：连续点击/连按 Enter 只开一局
  if (busy.value) return;
  if (hub.closeError) { void retrySettlement(); return; }
  leaving.value = true;
  void startNewRunFromResult();
  // 新局是异步建起来的；若守卫把请求拦下（比如 session 已不是结算态），
  // 这里兜底解锁，避免按钮永久停在禁用态。
  leaveTimer = window.setTimeout(resetLeaving, 1500);
}

async function practice(): Promise<void> {
  const snapshot = choice.value?.study;
  if (!snapshot || !canPractice.value || document.querySelector?.("dialog[open]")) return;
  const session = hub.session, runId = session.runId, owner = hub.profile;
  leaving.value = true;
  returnToHub();
  if (hub.gameVisible || hub.session.active) {
    resetLeaving();
    return;
  }
  // 等游戏画布、Tab 守卫和路由清理全部释放，再打开独立试演。
  await nextTick();
  if (hub.session !== session || hub.session.runId !== runId || hub.profile !== owner ||
      hub.gameVisible || hub.session.active || hub.phase !== "menu" || nav.path !== "/menu" ||
      hub.restore.active || nav.modal || trialSession.value) return;
  trySpells(snapshot.slots, snapshot.wand, snapshot.origin);
}

function backToHall(): void {
  if (busy.value) return;
  if (!hub.session.finalized) return;
  leaving.value = true;
  returnToHub();
  leaveTimer = window.setTimeout(resetLeaving, 1500);
}
</script>

<style scoped src="./result.css"></style>
