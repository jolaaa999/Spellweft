<script setup lang="ts">
import { computed } from "vue";
import { spellIconUrl } from "../game/spellIcons";
import { relicById } from "../game/relics/catalog";
import type { SettlementView } from "../hub/state/hubStore";
import { readableVoyage } from "../hub/components/ascent/voyage";
import WorkshopArt from "../hub/components/WorkshopArt.vue";
import type { HudSlotView } from "./hud";
import WandIcon from "./WandIcon.vue";

const props = defineProps<{
  slots: readonly HudSlotView[];
  wandName: string;
  wandId?: string;
  archetype?: string;
  settlement: SettlementView | null;
  victory: boolean;
}>();

const resources = [
  { key: "mana-crystal", label: "魔晶" },
  { key: "ore", label: "矿石" },
  { key: "special-crystal", label: "结晶" },
] as const;

const study = computed(() => readableVoyage(props.settlement?.voyage)?.study);

// 数量和保留规则由结算层决定，界面不再按胜负自行估算。
const rows = computed(() => {
  const result = props.settlement;
  if (!result) return [];
  return [
    ...resources.map(({ key, label }) => ({ label, value: result.grants[key] })).filter(row => row.value > 0),
    ...resources.map(({ key, label }) => ({ label: label + "遗失", value: -result.lost[key] })).filter(row => row.value < 0),
    { label: "研究点", value: result.researchPoints },
    { label: "账号等级", value: result.accountLevelGained },
    { label: "角色等级", value: result.characterLevelGained },
  ];
});
</script>

<template>
  <div class="ledger">
    <section class="loadout">
      <h3 class="section-title">
        <WandIcon v-if="wandId || archetype" :id="wandId" :archetype="archetype" />
        最终法杖 <small>{{ wandName }}</small>
      </h3>
      <ol v-if="slots.length" class="slots" aria-label="本局最终装配">
        <li v-for="slot in slots" :key="slot.index" class="slot" :class="slot.kind">
          <span class="slot-index">{{ slot.index + 1 }}</span>
          <img v-if="slot.spellId" :src="spellIconUrl(slot.spellId, slot.kind)" alt="" draggable="false" />
          <i v-else aria-hidden="true"></i>
          <span>{{ slot.name || "空槽位" }}</span>
        </li>
      </ol>
      <p v-else class="empty">没有装配法术</p>
      <div v-if="settlement?.battle" class="record-line" aria-label="本局战绩">
        <span>有效伤害 <b>{{ Math.round(settlement.battle.damage).toLocaleString("zh-CN") }}</b></span>
        <span>最高连杀 <b>{{ settlement.battle.bestCombo }}</b></span>
        <span>法术进阶 <b>{{ settlement.battle.evolutions }}</b></span>
        <span v-if="settlement.relic">{{ relicById(settlement.relic.id).name }}触发 <b>{{ settlement.relic.count }} 次</b></span>
      </div>
    </section>

    <section v-if="settlement" class="settlement">
      <h3 class="section-title">
        <WorkshopArt item="leather-pouch" />{{ victory ? "永久收益" : "本次收获" }}
      </h3>
      <dl class="settle-grid">
        <div v-for="entry in rows" :key="entry.label" class="settle-item" :class="{ lost: entry.value < 0 }">
          <dt>{{ entry.label }}</dt><dd><b>{{ entry.value >= 0 ? "+" : "" }}{{ entry.value }}</b></dd>
        </div>
      </dl>
      <p v-if="settlement.readyDailies" class="daily-reward">
        每日委托 · {{ settlement.readyDailies }} 份奖励待领取
      </p>
      <p v-if="settlement.forgeReady?.length" class="collection-reward">
        <WorkshopArt item="purple-furnace" />可锻造 · {{ settlement.forgeReady.join("、") }}
      </p>
      <p v-if="settlement.newWandNames?.length" class="collection-reward">
        <WorkshopArt item="wand-rack" />新入藏 · {{ settlement.newWandNames.join("、") }}
      </p>
    </section>
    <section v-if="study" class="study-breakdown" aria-label="研究点明细">
      <h3>研究点明细</h3>
      <span v-for="entry in study" :key="entry.label">{{ entry.label }} <b>+{{ entry.points }}</b></span>
      <span v-if="!study.length" class="empty">本局未获得研究点</span>
    </section>
    <p v-if="settlement" class="settle-note">
      {{ victory
        ? "材料和剩余药剂已入库。带出的法杖保留已研究且不重复的织式。"
        : "阵亡只带回半数材料（向下取整，3 份只能带回 1 份），特殊结晶全部遗失。本局拾取的法杖未带回，剩余药剂已入库。" }}
    </p>
  </div>
</template>

<style scoped>
.ledger {
  display: grid;
  grid-template-columns: minmax(0, 1.07fr) minmax(0, 1fr);
  gap: 1em 1.6em;
  padding-block: .85em .65em;
  text-align: left;
}
.loadout:only-child { grid-column: 1 / -1; }
.section-title {
  margin: 0 0 .55em;
  min-height: 2em;
  display: flex;
  align-items: center;
  gap: .5em;
  color: var(--sw-gold);
  font: 700 1.3em/1.25 var(--sw-display);
}
.section-title small { margin-left: auto; color: var(--sw-muted); font: 500 .74em var(--sw-body); }
.section-title .wand-art, .section-title .workshop-art { width: 1.9em; }
.slots {
  display: grid;
  grid-template-columns: repeat(5, minmax(0,1fr));
  gap: .55em .32em;
  padding: 0;
  margin: 0;
  list-style: none;
}
.slot {
  position: relative;
  display: grid;
  justify-items: center;
  align-content: start;
  gap: .4em;
  padding-top: .55em;
  font-size: max(12px,.91em);
  line-height: 1.4;
  text-align: center;
  text-wrap: balance;
  background: radial-gradient(ellipse at 50% 31%, #22626088, transparent 70%);
}
.slot.modifier { background: radial-gradient(ellipse at 50% 31%, #7d589d54, transparent 70%); }
.slot-index { position: absolute; top: 0; left: 0; color: var(--sw-gold); font: 600 1em/1 Georgia, serif; }
.slot img, .slot i { width: min(3.2em, 75%); aspect-ratio: 1; }
.slot.empty { color: var(--sw-muted); background: none; }
.slot i { border: 1px dashed #a9cbc258; border-radius: 10px 3px; transform: scale(.76); }
.empty { color: var(--sw-muted); }
.settlement { padding-left: 1.4em; border-left: 1px solid var(--sw-rule); }
.settle-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: .25em 1.5em; margin: 0; }
.settle-item { display: flex; align-items: baseline; gap: .55em; padding-block: .18em; color: #cbdddc; }
.settle-item::before { content: ""; flex: 1; order: 1; border-bottom: 1px dotted #90a8ae57; }
.settle-item dd { order: 2; margin: 0; }
.settle-item b { color: var(--sw-jade); font: 600 1.14em var(--sw-body); }
.settle-item.lost b { color: var(--sw-warn); }
.record-line { display: flex; flex-wrap: wrap; justify-content: space-between; gap: .3em .75em; margin-top: .85em; color: var(--sw-muted); }
.record-line b { font-weight: 600; color: var(--sw-jade); font-variant-numeric: tabular-nums; }
.daily-reward { color: var(--sw-gold); margin: .65em 0 0; font-weight: 600; }
.collection-reward {
  display: flex;
  align-items: center;
  gap: .72em;
  padding-inline: .35em;
  color: var(--sw-gold);
  background: linear-gradient(90deg, #dba5551a, transparent);
  margin: .6em 0 0;
}
.collection-reward .workshop-art { width: 2.85em; }
.study-breakdown {
  grid-column: 1 / -1; display: flex; flex-wrap: wrap; align-items: center; justify-content: center;
  gap: .34em 1.03em; padding: .56em 0; border-block: 1px solid var(--sw-rule); color: #cbdddc;
}
.study-breakdown h3 { margin: 0; color: var(--sw-gold); font: 600 1.1em var(--sw-display); }
.study-breakdown b { color: var(--sw-jade); font-weight: 500; }
.settle-note { grid-column: 1 / -1; margin: 0; color: var(--sw-muted); line-height: 1.65; text-align: center; text-wrap: pretty; }
@media (max-width: 790px) {
  .ledger { grid-template-columns: 1fr; }
  .settlement { padding: 0; border: none; }
  .slots { grid-template-columns: repeat(auto-fit, minmax(60px,1fr)); }
}
@media (max-width: 480px) {
  .slots { grid-template-columns: repeat(5, minmax(0,1fr)); }
  .settle-grid { column-gap: .75em; }
  .slot-index { top: -.3em; }
}
</style>
