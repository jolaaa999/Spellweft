<template>
  <button type="button" class="research-bookmark" :aria-pressed="active" :aria-label="label + ' · ' + project.name"
          :title="active ? '取消研习目标，已完成的研究会保留' : '记下前置和材料缺口，不会消耗资源'" @click="toggle">
    <svg viewBox="0 0 18 22" aria-hidden="true" fill="none" stroke="currentColor" stroke-linejoin="round">
      <path d="M3 2h12v18l-6-4-6 4Z" :fill="active ? 'currentColor' : 'none'" />
      <path d="m9 5 1.1 3 2.9 1-2.9 1L9 13l-1.1-3L5 9l2.9-1Z" stroke="none"
            :fill="active ? '#143c3d' : 'currentColor'" />
    </svg>
    {{ label }}
  </button>
</template>

<script setup lang="ts">
import { computed } from "vue";
import { setResearchTarget } from "../../state/hubStore";
import type { ResearchProject } from "../../data/content";

const props = defineProps<{ project: ResearchProject; target?: string }>();
const active = computed(() => props.project.id === props.target);
const label = computed(() => active.value ? "取消目标" : props.target ? "换为目标" : "设为目标");

function toggle() {
  setResearchTarget(active.value ? null : props.project.id);
}
</script>

<style scoped>
.research-bookmark {
  display: inline-flex; align-items: center; gap: .3em; padding: .35em .15em;
  min-height: 31px; white-space: nowrap; background: none; border: 0; cursor: pointer; color: var(--gold);
}
.research-bookmark svg { width: 1.12em; flex: none; }
.research-bookmark:is(:hover, [aria-pressed=true]) { color: var(--sw-jade, #8ce1c5); }
.research-bookmark:focus-visible { outline: 2px solid var(--sw-jade, #8ce1c5); outline-offset: 1px; }
</style>
