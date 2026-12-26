<template>
  <dialog
    v-if="nav.modal"
    ref="dialog"
    class="hub-modal-layer"
    aria-modal="true"
    aria-labelledby="hub-modal-title"
    aria-describedby="hub-modal-message"
    @click.self="closeModal"
    @cancel.prevent="closeModal"
    @keydown.tab="wrapActions"
  >
    <div class="hub-modal" :class="nav.modal.kind">
      <div class="hub-modal-ornament" aria-hidden="true">
        <span /><HubIcon :name="nav.modal.kind === 'info' ? 'grimoire' : 'star'" :size="23" /><span />
      </div>
      <h2 id="hub-modal-title">{{ nav.modal.title }}</h2>
      <div id="hub-modal-message" class="hub-modal-message">
        <p v-for="(paragraph, i) in nav.modal.message.split('\n')" :key="i">{{ paragraph }}</p>
      </div>

      <template v-if="nav.modal.kind === 'recovery'">
        <div class="recovery-code">
          <span class="recovery-label">恢复码</span>
          <code>{{ nav.modal.code }}</code>
          <button type="button" class="recovery-copy" @click="copyCode">
            {{ copyState === "copied" ? "已复制" : "复制" }}
          </button>
        </div>
        <p class="recovery-hint" role="status">
          {{ copyState === "failed" ? "无法自动复制，请选中恢复码手动复制。" : copyState === "copied" ? "恢复码已复制" : "" }}
        </p>
      </template>

      <div class="hub-modal-actions">
        <template v-if="nav.modal.kind === 'confirm'">
          <GameButton :label="nav.modal.cancelLabel ?? '取消'" variant="ghost" @click="closeModal" />
          <GameButton
            :label="nav.modal.confirmLabel"
            :variant="nav.modal.tone === 'danger' ? 'danger' : 'primary'"
            @click="confirm"
          />
        </template>
        <GameButton v-else label="知道了" variant="primary" @click="closeModal" />
      </div>
    </div>
  </dialog>
</template>

<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import GameButton from "./GameButton.vue";
import HubIcon from "./HubIcon.vue";
import { closeModal, nav } from "../state/navigation";

const dialog = ref<HTMLDialogElement>();
const copyState = ref<"idle" | "copied" | "failed">("idle");

// 原生对话框令下层不可操作，关闭时把焦点交还触发者。先渲染按钮，再打开。
onMounted(() => {
  watch(() => nav.modal, async (modal) => {
    copyState.value = "idle";
    if (!modal) {
      dialog.value?.close();
      return;
    }
    await nextTick();
    const layer = dialog.value;
    if (!layer?.isConnected || nav.modal !== modal) return;
    if (!layer.open) layer.showModal();
    // 确认类弹窗默认落在取消，防止连按回车执行退出或放弃。
    layer.querySelector("button")?.focus();
  }, { immediate: true });
});
onBeforeUnmount(() => dialog.value?.close());

function wrapActions(event: KeyboardEvent): void {
  const buttons = dialog.value?.querySelectorAll<HTMLButtonElement>("button:enabled");
  if (!buttons?.length) return;
  const first = buttons[0];
  const last = buttons[buttons.length - 1];
  if (document.activeElement === (event.shiftKey ? first : last)) {
    event.preventDefault();
    (event.shiftKey ? last : first).focus();
  }
}

function confirm(): void {
  const modal = nav.modal;
  closeModal();
  if (modal?.kind === "confirm") modal.onConfirm();
}

async function copyCode(): Promise<void> {
  const modal = nav.modal;
  if (modal?.kind !== "recovery") return;
  try {
    await navigator.clipboard.writeText(modal.code);
    if (nav.modal === modal) copyState.value = "copied";
  } catch {
    if (nav.modal === modal) copyState.value = "failed";
  }
}
</script>
