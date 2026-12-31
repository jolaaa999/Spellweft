<script setup lang="ts">
import { manaLabel } from "../game/spellReadout";
import CriticalSummary from "./battleHud/CriticalSummary.vue";
import RiposteNote from "./battleHud/RiposteNote.vue";
import PreviewTree from "./PreviewTree.vue";
import { hud } from "./hud";
import VoyageNote from "./battleHud/VoyageNote.vue";
import FieldNotes from "./battleHud/FieldNotes.vue";
import RelicCharge from "./battleHud/RelicCharge.vue";
import { hub } from "../hub/state/hubStore";

defineProps<{ inventoryMode: boolean }>();
</script>

<template>
  <section class="sequence" aria-label="施法预览">
    <section v-if="hud.journey && !inventoryMode" class="hunt-note">
      <b>猎印 {{ hud.journey.seals }}/{{ hud.journey.required }}　·　{{ hud.journey.itinerary.join(" › ") }}</b>
      <span>{{ hud.journey.hint }}</span>
      <small>按 M 查看踏盘、宝箱和猎场，靠近后按 G。猎印集齐，前往祭坛唤醒最终守卫。</small>
    </section>
    <VoyageNote v-if="!inventoryMode && hud.voyage" />
    <FieldNotes v-if="hud.battle && hub.profile" :record="hud.battle.record" />
    <RelicCharge v-if="hud.relic" :item="hud.relic" expanded />
    <CriticalSummary v-if="hud.critical" :stats="hud.critical" rates />
    <RiposteNote v-if="hud.dash && !inventoryMode" />
    <div class="section-title"><h3>施法顺序</h3><small>按当前装配展开</small></div>
    <div v-if="hud.preview" class="preview">
      <div class="preview-summary">
        <span>每轮 <b>{{ hud.preview.cycleSeconds.toFixed(2) }}</b> 秒</span>
        <span><b>{{ manaLabel(hud.preview.manaPerCycle) }}</b></span>
        <span>施法 <b>{{ hud.preview.casts.length }}</b> 次</span>
      </div>
      <p v-if="hud.alwaysCast.length" class="always-note">常驻先读　{{ hud.alwaysCast.map(s => s.name).join("、") }}</p>
      <div v-for="cast in hud.preview.casts" :key="cast.index" class="cast">
        <div class="cast-head">
          <b>第 {{ cast.index }} 次</b><span>{{ manaLabel(cast.manaCost) }}</span>
          <span>抽取 {{ cast.drawTotal }} 发</span><span>间隔 {{ cast.castDelay }} 秒</span>
        </div>
        <p v-for="(multi, i) in cast.multicasts" :key="i" class="multi">{{ multi }}</p>
        <p v-if="!cast.projectiles.length" class="empty-hint">没有投射物</p>
        <PreviewTree :projectiles="cast.projectiles" />
        <details v-if="cast.bill.length" class="cast-bill">
          <summary>法力明细</summary>
          <div v-for="(item, index) in cast.bill" :key="index">
            <span>{{ item.slotLabel }}　{{ item.name }}<template v-if="item.depth > 0"> · 第 {{ item.depth }} 层</template></span>
            <span>{{ manaLabel(item.manaCost) }}</span>
          </div>
        </details>
        <p v-for="(skipped,i) in cast.skipped" :key="'s-'+i" class="warn">跳过 {{ skipped }}</p>
        <p v-for="(note,i) in cast.notes" :key="'n-'+i" class="warn">{{ note }}</p>
        <p v-if="cast.budget" class="warn">{{ cast.budget }}</p>
      </div>
      <p v-for="(warning,i) in hud.preview.warnings" :key="i" class="warn">{{ warning }}</p>
    </div>
    <p v-else class="empty-hint">预览暂不可用</p>
    <div v-if="hud.previewDiff.length" class="diff">
      <b>本次调整</b>
      <p v-for="(line,i) in hud.previewDiff" :key="i">{{ line }}</p>
    </div>
  </section>
</template>

<style scoped>
.sequence { border-left: 1px solid var(--line); background: linear-gradient(100deg,#071923c7,#06131d40); }
.sequence :is(p,h3) { margin: 0; }
.section-title, .cast-head, .preview-summary, .cast-bill div { display: flex; align-items: center; }
.section-title, .preview-summary, .cast-bill div { justify-content: space-between; }
.section-title { margin: .8em 0 .4em; gap: .5em; }
.section-title h3 { font: 600 1.3em/1.4 var(--serif-heading); letter-spacing: .06em; }
.section-title small { font-size: max(12px,.9em); color: var(--sub); }
.empty-hint { padding-block: .4em; color: var(--sub); font-size: max(12px,.92em); }
.hunt-note {
  display: grid;
  gap: .3em;
  margin-bottom: .8em;
  font-size: max(13px,.94em);
  line-height: 1.5;
  padding: .2em 0 .8em;
  border-bottom: 1px solid var(--line);
}
.hunt-note b { color: var(--warm); }
.hunt-note span { color: var(--mint); }
.hunt-note small { font-size: max(12px,.95em); color: var(--sub); }
.preview-summary {
  margin: .6em 0 .2em;
  padding: .62em .8em;
  background: linear-gradient(90deg,#20595688,#20595622);
  border-left: 2px solid var(--mint);
  flex-wrap: wrap;
  gap: .35em;
}
.preview-summary span { white-space: nowrap; }
.preview-summary b, .multi, .always-note { color: var(--mint); }
.cast { position: relative; padding: .95em 0 .95em 1.55em; }
.cast::before {
  content: "";
  position: absolute;
  left: .38em;
  top: 0;
  bottom: 0;
  width: 1px;
  background: var(--edge);
}
.preview-summary + .cast::before, .always-note + .cast::before { top: 1.7em; }
.cast:not(:has(~ .cast))::before { bottom: calc(100% - 1.7em); }
.cast::after {
  content: "";
  position: absolute;
  left: .1em;
  top: 1.32em;
  width: .52em;
  aspect-ratio: 1;
  transform: rotate(45deg);
  border: 1px solid var(--warm);
  background: var(--sw-slate);
  box-shadow: 0 0 0 3px #102a32;
}
.cast-head { gap: .15em .75em; flex-wrap: wrap; margin-bottom: .35em; color: var(--sub); font-size: max(12px,.9em); }
.cast-head b { color: var(--warm); font-size: 1.15em; margin-right: auto; }
.cast-bill { font-size: max(12px,.9em); margin-top: 5px; color: var(--sub); }
.cast-bill summary { cursor: pointer; width: fit-content; color: #bcd6dd; }
.cast-bill summary:hover { color: var(--warm); }
.cast-bill summary:focus-visible { outline: 2px solid var(--mint); outline-offset: 2px; }
.cast-bill div { gap: 5px; margin: 4px 0 0 12px; }
.preview .warn { color: #ffc392; margin-top: 7px; line-height: 1.5; }
.diff { margin-top: 12px; color: #b7cfd4; }
.diff b { color: var(--mint); }
@media (max-width: 780px) {
  .sequence { border-left: none; border-top: 1px solid var(--line); }
}
</style>
