<template>
  <!-- Teleport 到 body：遮罩必须盖住 /game 的 canvas（.game-frame z-index 40）与 HUD，
       而大厅视图自己处在 .hub-shell 的层叠上下文里，留在原地会被压住。 -->
  <Teleport to="body">
    <Transition name="restore-fade">
      <div
        v-if="state.active"
        ref="layerRef"
        class="restore-layer"
        :class="{ 'is-failed': failed }"
        role="dialog"
        aria-modal="true"
        aria-labelledby="restore-title"
        :aria-busy="failed ? 'false' : 'true'"
        tabindex="-1"
        @click.stop
      >
        <div class="restore-card">
          <div class="restore-sigil" aria-hidden="true">
            <span class="sigil-ring" />
            <span class="sigil-ring sigil-ring--inner" />
            <span class="sigil-core" />
          </div>

          <p class="restore-eyebrow">{{ failed ? "Restore Failed" : "Restoring" }}</p>
          <h2 id="restore-title" class="restore-title">{{ title }}</h2>
          <p class="restore-caption" aria-live="polite">{{ caption }}</p>

          <ol v-if="!failed" class="restore-steps">
            <li v-for="step in steps" :key="step.stage" :class="step.state">
              <span class="step-dot" aria-hidden="true" />
              <span class="step-label">{{ step.label }}</span>
            </li>
          </ol>

          <!-- 失败原因用面向玩家的文案：原始 message 里的内部字段名不进 UI（见 hubStore.toPlayerFacingRestoreError），原始内容只进 console.warn -->
          <p v-if="failed" class="restore-reason" role="alert">{{ reason || "存档无法恢复，没有拿到具体原因。" }}</p>

          <div class="restore-actions">
            <template v-if="failed">
              <GameButton :label="state.rechecking ? '正在检查存档' : '重试恢复'" :loading="state.rechecking"
                          variant="primary" compact icon="continue" @click="retry" />
              <GameButton label="返回大厅" variant="ghost" compact @click="dismiss" />
            </template>
            <GameButton v-else-if="stalled" label="停止等待" variant="ghost" compact @click="abort" />
          </div>

          <!-- 只显示真实经过的秒数，不是伪造的进度百分比 -->
          <p v-if="!failed && elapsedSeconds >= 3" class="restore-elapsed">已用 {{ elapsedSeconds }} 秒</p>

          <p class="restore-note" role="status">
            {{ failed ? retryNote : stalled ? `恢复用时较长。可点「停止等待」，或等到当前阶段满 ${Math.round(RESTORE_STALL_MS / 1000)} 秒自动停止。` : "恢复期间界面不可操作，请不要刷新或关闭页面。" }}
          </p>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import GameButton from "./GameButton.vue";
import {
  abortRestore,
  createRestoreKeyGuard,
  dismissRestore,
  hub,
  retryRestore,
  RESTORE_STALL_MS,
  toPlayerFacingRestoreError,
  type RestoreStage,
} from "../state/hubStore";

/**
 * 读档恢复遮罩（ISSUE-058）。
 *
 * 三条硬约束：
 * 1. 阶段文案只能来自 hubStore 的真实状态机，组件不自己猜进度，也不画百分比；
 * 2. 组件不持有任何恢复流程的控制权，只负责展示与把玩家操作转成 store 调用；
 * 3. 失败态必须给真实原因 + 可重试，不允许静默消失（静默消失就是黑屏）。
 */

type ActiveStage = Exclude<RestoreStage, "idle" | "failed">;

// 真实存在、可观测的阶段 → 文案。顺序即推进顺序。
const STEPS: { stage: ActiveStage; label: string; caption: string }[] = [
  { stage: "preparing", label: "准备冒险场景", caption: "正在展开遗迹…" },
  { stage: "reading", label: "读取存档", caption: "正在读取存档记录…" },
  { stage: "restoring", label: "重建世界并恢复进度", caption: "正在重建世界并恢复进度…" },
];

const state = computed(() => hub.restore);
const failed = computed(() => state.value.stage === "failed");
const title = computed(() => (failed.value ? "存档恢复失败" : "正在恢复冒险"));
const retryNote = computed(() => {
  if (state.value.rechecking) return "正在重新检查这次冒险的存档…";
  const count = state.value.checks ?? 0;
  const label = count ? "已重新检查 " + count + " 次。" : "";
  return label + "本次恢复不会删除存档。重试时会先检查原冒险是否可用。";
});
const caption = computed(() => {
  if (failed.value) return "第 " + state.value.attempt + " 次恢复未完成。";
  return STEPS.find((step) => step.stage === state.value.stage)?.caption ?? "正在恢复冒险…";
});

const steps = computed(() => {
  const current = STEPS.findIndex((step) => step.stage === state.value.stage);
  return STEPS.map((step, index) => ({
    stage: step.stage,
    label: step.label,
    state: index < current ? "done" : index === current ? "current" : "pending",
  }));
});

// 真实计时：只用来显示已用秒数，以及「多久没有新的真实阶段」这一停机判据。
const now = ref(Date.now());
const stageChangedAt = ref(Date.now());
let ticker: ReturnType<typeof setInterval> | null = null;

const elapsedSeconds = computed(() =>
  state.value.active ? Math.max(0, Math.floor((now.value - state.value.startedAt) / 1000)) : 0,
);
/**
 * 手动出口的判据：同一个阶段卡住 8 秒就先把「停止等待」按钮给出来。
 *
 * 25 秒的自动收口由 hubStore 的卡死定时器负责（真实的 setTimeout，见 RESTORE_STALL_MS），
 * 这里只是把人工出口提前，让玩家不用干等自动收口；
 * 两条路最终都走 abortRestore → handleResumeFailed 的真实收口，存档不会被改写。
 */
const stalled = computed(() => !failed.value && now.value - stageChangedAt.value >= 8000);

watch(
  () => state.value.stage,
  () => {
    stageChangedAt.value = Date.now();
  },
  { flush: "sync" },
);

watch(
  () => state.value.active,
  (active) => {
    if (ticker !== null) {
      clearInterval(ticker);
      ticker = null;
    }
    if (!active) return;
    now.value = Date.now();
    stageChangedAt.value = Date.now();
    ticker = setInterval(() => {
      now.value = Date.now();
    }, 250);
  },
  { immediate: true },
);

/**
 * 键盘闸门（ISSUE-058 P1）。
 *
 * 游戏输入（src/game/input.ts）在 window 的**冒泡**阶段监听 keydown/keyup，
 * 这里挂 **capture** 阶段，才能抢在它前面把事件掐掉：恢复期间游戏不该收到任何按键。
 * 判定规则本身是 hubStore 里的纯函数（resolveRestoreKeyGuard），组件只负责接线。
 */
const layerRef = ref<HTMLElement | null>(null);
/** 打开遮罩前的焦点，关闭后要还给它（触发「继续冒险」的那个按钮） */
const previouslyFocused = ref<HTMLElement | null>(null);

const FOCUSABLE_SELECTOR =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** 遮罩内可聚焦元素，顺序即 Tab 顺序 */
function focusableInside(): HTMLElement[] {
  const root = layerRef.value;
  if (!root || typeof root.querySelectorAll !== "function") return [];
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR));
}

/** 事件目标是不是遮罩内的可交互控件：只有这类控件上的 Enter/Space 才放行（键盘可达性） */
function isOverlayControl(target: unknown): boolean {
  const root = layerRef.value;
  if (!root || !(target instanceof Element) || target === root) return false;
  if (!root.contains(target)) return false;
  return target.closest(FOCUSABLE_SELECTOR) !== null;
}

/** Tab / Shift+Tab 在遮罩内循环，不跑回大厅或游戏画布 */
function trapTab(backwards: boolean): void {
  const items = focusableInside();
  if (items.length === 0) {
    layerRef.value?.focus();
    return;
  }
  const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const index = active ? items.indexOf(active) : -1;
  if (index === -1) {
    items[backwards ? items.length - 1 : 0]?.focus();
    return;
  }
  const next = backwards ? (index - 1 + items.length) % items.length : (index + 1) % items.length;
  items[next]?.focus();
}

const keyGuard = createRestoreKeyGuard({
  isActive: () => state.value.active,
  isOverlayControl,
  onTrapTab: trapTab,
});

function onKeyDownCapture(event: KeyboardEvent): void {
  keyGuard(event);
}

function onKeyUpCapture(event: KeyboardEvent): void {
  keyGuard(event);
}

onMounted(() => {
  // capture: true 是这里的关键：冒泡阶段挂监听（input.ts）会先收到事件。
  window.addEventListener("keydown", onKeyDownCapture, { capture: true });
  window.addEventListener("keyup", onKeyUpCapture, { capture: true });
});

// 焦点陷阱：打开时把焦点移进遮罩容器（role="dialog" aria-modal="true"），
// 关闭时还给触发按钮；恢复流程结束或被中断都必须还，否则键盘用户会落到 body 上。
watch(
  () => state.value.active,
  async (active) => {
    if (active) {
      previouslyFocused.value = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      await nextTick();
      layerRef.value?.focus();
      return;
    }
    const back = previouslyFocused.value;
    previouslyFocused.value = null;
    if (back && document.contains(back)) back.focus();
  },
);

// 展示层翻译：玩家看到人话，原始 message（含内部字段名）只进 console.warn，证据不丢。
const reason = computed(() => toPlayerFacingRestoreError(state.value.error ?? ""));

watch(
  () => state.value.error,
  (raw) => {
    if (!raw) return;
    if (toPlayerFacingRestoreError(raw) !== raw) {
      console.warn("[restore] 原始失败原因（技术细节，仅供排查）:", raw);
    }
  },
  { immediate: true },
);

onBeforeUnmount(() => {
  if (ticker !== null) clearInterval(ticker);
  ticker = null;
  window.removeEventListener("keydown", onKeyDownCapture, { capture: true });
  window.removeEventListener("keyup", onKeyUpCapture, { capture: true });
});

function retry(): void {
  retryRestore();
}

function dismiss(): void {
  dismissRestore();
}

function abort(): void {
  abortRestore();
}
</script>

<style scoped>
.restore-layer {
  /* 同一套变量也挂载在 Teleport 的根节点。 */
  position: fixed;
  inset: 0;
  z-index: 3000;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: clamp(12px, 3vh, 24px);
  background: radial-gradient(ellipse at 50% 40%, #143848f7, #04121bfd 72%);
  color: var(--text);
  font-family: var(--sans);
  /* 不可交互：整层吃掉指针事件，重复点击「继续冒险」落不到下面的按钮上 */
  cursor: progress;
  touch-action: pan-y;
  user-select: none;
  -webkit-user-select: none;
}

.restore-card {
  position: relative;
  width: min(440px, 100%);
  max-height: 100%;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: clamp(16px, 3vh, 30px) 26px;
  border: 1px solid var(--line);
  background: linear-gradient(155deg, #112e3cfa, #071b25fa);
  box-shadow: 0 24px 60px rgba(0, 0, 0, 0.6), inset 0 0 0 1px rgba(255, 255, 255, 0.03);
  text-align: center;
}

.restore-card::before,
.restore-card::after {
  content: "";
  position: absolute;
  width: 16px;
  height: 16px;
  border: 1px solid var(--line);
  pointer-events: none;
}
.restore-card::before { top: 6px; left: 6px; border-right: 0; border-bottom: 0; }
.restore-card::after { bottom: 6px; right: 6px; border-left: 0; border-top: 0; }

.restore-sigil {
  position: relative;
  width: 64px;
  height: 64px;
  margin: 0 auto 16px;
}

.sigil-ring {
  position: absolute;
  inset: 0;
  border: 1px solid rgba(214, 181, 116, 0.5);
  border-top-color: var(--gold-bright);
  border-radius: 50%;
  animation: restore-spin 1.6s linear infinite;
}

.sigil-ring--inner {
  inset: 10px;
  border-color: rgba(178, 149, 255, 0.35);
  border-bottom-color: #b295ff;
  animation-duration: 2.4s;
  animation-direction: reverse;
}

.sigil-core {
  position: absolute;
  inset: 24px;
  border-radius: 50%;
  background: radial-gradient(circle, rgba(243, 221, 168, 0.9), rgba(143, 109, 54, 0.15) 70%);
  animation: restore-pulse 1.8s ease-in-out infinite;
}

.restore-layer.is-failed .sigil-ring {
  border-color: rgba(226, 119, 140, 0.45);
  border-top-color: var(--danger);
  animation: none;
}
.restore-layer.is-failed .sigil-ring--inner { animation: none; border-color: rgba(226, 119, 140, 0.25); }
.restore-layer.is-failed .sigil-core {
  background: radial-gradient(circle, rgba(226, 119, 140, 0.75), rgba(80, 24, 40, 0.2) 70%);
  animation: none;
}

.restore-eyebrow {
  margin: 0 0 6px;
  font-size: 10px;
  letter-spacing: 0.28em;
  text-transform: uppercase;
  color: var(--dim);
}

.restore-title {
  margin: 0 0 8px;
  font-family: var(--display);
  font-size: 22px;
  font-weight: 600;
  letter-spacing: 0.06em;
  color: var(--gold-bright);
}
.restore-layer.is-failed .restore-title { color: var(--danger); }

.restore-caption {
  margin: 0 0 16px;
  font-size: 12px;
  line-height: 1.7;
  color: var(--muted);
}

.restore-steps {
  display: flex;
  flex-direction: column;
  gap: 7px;
  margin: 0 0 14px;
  padding: 12px 14px;
  list-style: none;
  text-align: left;
  border: 1px solid var(--line-soft);
  background: #051621b3;
}

.restore-steps li {
  display: flex;
  align-items: center;
  gap: 9px;
  font-size: 13px;
  letter-spacing: 0.04em;
  color: var(--dim);
}

.step-dot {
  width: 6px;
  height: 6px;
  flex: 0 0 auto;
  border: 1px solid currentColor;
  border-radius: 50%;
}

.restore-steps li.done { color: var(--success); }
.restore-steps li.done .step-dot { background: currentColor; }
.restore-steps li.current { color: var(--gold-bright); }
.restore-steps li.current .step-dot {
  background: currentColor;
  box-shadow: 0 0 0 3px rgba(243, 221, 168, 0.16);
  animation: restore-blink 1.2s ease-in-out infinite;
}

.restore-reason {
  margin: 0 0 14px;
  padding: 10px 12px;
  border: 1px solid rgba(226, 119, 140, 0.34);
  background: rgba(58, 18, 30, 0.4);
  color: var(--danger);
  font-size: 13px;
  line-height: 1.7;
  text-align: left;
  word-break: break-word;
}

.restore-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 10px;
  min-height: 0;
}

.restore-elapsed {
  margin: 10px 0 0;
  font-size: 12px;
  letter-spacing: 0.12em;
  color: var(--dim);
}

.restore-note {
  margin: 14px 0 0;
  font-size: 12px;
  line-height: 1.7;
  letter-spacing: 0.06em;
  color: var(--dim);
}

@keyframes restore-spin {
  to { transform: rotate(360deg); }
}
@keyframes restore-pulse {
  0%, 100% { opacity: 0.55; transform: scale(0.92); }
  50% { opacity: 1; transform: scale(1.04); }
}
@keyframes restore-blink {
  0%, 100% { opacity: 1; }
  50% { opacity: 0.35; }
}

.restore-fade-enter-active { transition: opacity 150ms ease-out; }
.restore-fade-leave-active { transition: opacity 180ms ease-in; }
.restore-fade-enter-from,
.restore-fade-leave-to { opacity: 0; }

@media (max-height: 555px) {
  .restore-sigil { width: 42px; height: 42px; margin-bottom: 8px; }
  .sigil-core { inset: 15px; }
  .restore-eyebrow { display: none; }
  .restore-caption { margin-bottom: 9px; }
  .restore-steps { margin-bottom: 8px; gap: 5px; }
  .restore-note, .restore-elapsed { margin-top: 7px; }
}

@media (prefers-reduced-motion: reduce) {
  .sigil-ring,
  .sigil-core,
  .restore-steps li.current .step-dot { animation: none; }
  .restore-fade-enter-active,
  .restore-fade-leave-active { transition: none; }
}
</style>
