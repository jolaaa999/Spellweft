<template>
  <section class="voyage-ribbon" aria-label="挑战结果" role="status">
    <MoonSeal :tier="report.tier" :lit="victory" />
    <div class="inscription">
      <div class="line">
        <strong>{{ report.name }} · {{ victory ? "通关" : "未通关" }}</strong>
        <span v-if="report.pledge" :class="report.oathMet ? 'kept' : 'missed'">
          {{ report.pledge }}<template v-if="report.missed">（{{ report.missed }}）</template>
        </span>
        <span v-if="report.notes" class="notes">{{ report.notes }}</span>
      </div>
      <div v-if="victory && report.rewards" class="line unlock">
        <span class="kept"><HudMark icon="star" />{{ report.rewards }}</span>
        <small>回大厅后可在出发准备中选择</small>
      </div>
      <div v-else-if="!victory" class="line reminder" aria-label="下一局提示">
        <span><HudMark icon="compass" />{{ advice }}</span>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed } from "vue";
import { REQUIRED } from "../../game/expedition/progress";
import { VIGIL_BEATS } from "../../game/expedition/vigil/types";
import MoonSeal from "../../hub/components/ascent/MoonSeal.vue";
import type { voyageReport } from "../../hub/components/ascent/voyage";
import HudMark from "../battleHud/HudMark.vue";

const props = defineProps<{ report: ReturnType<typeof voyageReport>; victory: boolean }>();

// 仅根据已写入的远征明细给下一局提示，不用结算时仍在场的敌人推断死因。
const advice = computed(() => {
  const { vigil, vigilBeats, seals, route, dual } = props.report;
  if (vigil && vigilBeats !== undefined && vigilBeats < seals * VIGIL_BEATS) {
    return "守印遇到红纹时可以离阵，回到青金圈会接着蓄力。";
  }
  if (seals === REQUIRED) return "终战前可以先补给。守卫会借用沿途精英的招式。";
  if (dual && route.length > 1 && seals < route.length) return "双猎时可以先击破残影，再集中对付本域精英。";
  return "解开踏盘可以补充生命，也能加快追踪精英。";
});
</script>

<style scoped>
.voyage-ribbon,.line { display:flex; align-items:center; gap:.2em 1.1em; }
.voyage-ribbon {
  padding:.5em .78em;
  border-bottom:1px solid var(--sw-rule);
  line-height:1.48;
  background:linear-gradient(90deg,#72cbc313,transparent 70%);
}
.moon-seal { width:3.38em; flex:none; }
.inscription { min-width:0; }
.line { flex-wrap:wrap; }
.line strong { font:700 1.17em/1.4 var(--sw-display); color:var(--accent,var(--sw-gold)); }
.line small { font-size:max(12px,.93em); color:var(--sw-muted); }
.line + .line { margin-top:.2em; }
.line .rune { display:inline-block; vertical-align:-.16em; width:1.2em; height:1.2em; margin-right:.4em; }
.notes { color:#dbdfd7; }
.unlock .kept { font-weight:600; }
.unlock .rune { color:var(--sw-gold); }
.kept { color:var(--sw-jade); }
.missed { color:#ffb898; }
.reminder { color:var(--sw-muted); }
.reminder .rune { color:var(--accent); }
@media (max-height:650px) {
  .voyage-ribbon { padding-block:.33em; }
  .moon-seal { width:2.9em; }
}
@media (max-width:685px) {
  .voyage-ribbon { align-items:flex-start; gap:.58em; padding-inline:0; }
  .line { gap:.18em .7em; }
  .moon-seal { width:2.55em; }
  .notes { font-size:max(12px,.95em); text-wrap:pretty; }
}
</style>
