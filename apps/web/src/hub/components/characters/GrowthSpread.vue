<template>
  <div class="page-body growth-body">
    <div class="detail-layout">
      <section class="growth-tree" :aria-label="label" tabindex="0" ref="tree">
        <slot :reveal="reveal" />
      </section>
      <aside ref="detail" :id="panel" tabindex="0" class="detail-panel" aria-live="polite" :aria-label="label + '详情'">
        <button type="button" class="return" @click="returnToTree">
          <HubIcon name="back" :size="15" />返回节点
        </button>
        <slot name="detail" />
      </aside>
    </div>
  </div>
</template>

<script setup lang="ts">
import { nextTick, ref } from "vue";
import HubIcon from "../HubIcon.vue";

defineProps<{ label: string; panel: string }>();
const tree = ref<HTMLElement>();
const detail = ref<HTMLElement>();

async function reveal() {
  await nextTick();
  const panel = detail.value;
  if (!panel || !tree.value) return;
  panel.scrollTop = 0;
  if (panel.getBoundingClientRect().top >= tree.value.getBoundingClientRect().bottom) {
    panel.focus({ preventScroll: true });
    panel.scrollIntoView({ block: "start" });
  }
}
function returnToTree() {
  const active = tree.value?.querySelector<HTMLElement>('[aria-pressed="true"]');
  if (!active) return;
  active.focus({ preventScroll: true });
  active.scrollIntoView({ block: "center" });
}
</script>

<style scoped>
.growth-body { padding-bottom: 0; overflow: hidden; }
.growth-body .detail-layout {
  display: grid; grid-template-columns: minmax(0, 1fr) clamp(272px, 25%, 425px);
  height: 100%; align-items: stretch; gap: clamp(12px, 1.4vw, 26px); min-height: 0;
}
.growth-tree, .detail-panel {
  overflow: auto; min-width: 0; min-height: 0; padding: 0 3px .55em 0;
  font-variant-numeric: tabular-nums;
}
.detail-panel { display: flex; flex-direction: column; gap: .8em; background: #06192273; }
.detail-panel :deep(.gpanel) { flex: none; }
.return {
  display: none; align-items: center; gap: .4em; color: var(--gold-bright);
  border: 0; background: transparent; cursor: pointer; padding: .7em 1em; width: fit-content;
}
.growth-tree:focus-visible, .detail-panel:focus-visible { outline: 1px solid var(--gold); outline-offset: -2px; }
@media (max-width: 760px) {
  .growth-body { overflow: auto; }
  .growth-body .detail-layout { grid-template-columns: minmax(0, 1fr); height: auto; }
  .growth-tree, .detail-panel { overflow: visible; padding-right: 0; }
  .return { display: flex; }
}
</style>
