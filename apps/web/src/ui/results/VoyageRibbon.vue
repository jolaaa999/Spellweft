<template>
  <section class="voyage-ribbon" aria-label="挑战结果" role="status">
    <MoonSeal :tier="report.tier" :lit="victory" />
    <div>
      <div class="line">
        <strong>{{ report.name }} · {{ victory ? "通关" : "未通关" }}</strong>
        <span v-if="report.pledge" :class="report.oathMet ? 'kept' : 'missed'">
          {{ report.pledge }}<template v-if="report.missed">（{{ report.missed }}）</template>
        </span>
        <span v-if="report.notes">{{ report.notes }}</span>
      </div>
      <div v-if="report.rewards" class="line">
        <span class="kept">{{ report.rewards }}</span>
        <small>回大厅后可在出发准备中选择</small>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import MoonSeal from "../../hub/components/ascent/MoonSeal.vue";
import type { voyageReport } from "../../hub/components/ascent/voyage";
defineProps<{ report: ReturnType<typeof voyageReport>; victory: boolean }>();
</script>

<style scoped>
.voyage-ribbon, .line { display: flex; align-items: center; gap: .14em 1em; }
.voyage-ribbon {
  justify-content: center;
  padding-top: .55em;
  background: radial-gradient(ellipse at 48% 28%, #529f9321, transparent 73%);
  line-height: 1.58;
}
.moon-seal { width: 3.45em; flex: none; }
.line { flex-wrap: wrap; }
.line strong { font: 600 1.14em/1.5 var(--sw-display); color: var(--sw-gold); }
.line small { font-size: .95em; color: var(--sw-muted); }
.kept { color: var(--sw-jade); }
.missed { color: #ffb898; }
@media (max-width: 480px) {
  .voyage-ribbon { gap: .6em; }
  .moon-seal { width: 2.85em; }
}
</style>
