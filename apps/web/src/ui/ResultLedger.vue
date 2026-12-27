<script setup lang="ts">
import { computed } from "vue";
import { spellIconUrl } from "../game/spellIcons";
import { relicById } from "../game/relics/catalog";
import type { SettlementView } from "../hub/state/hubStore";
import { readableVoyage } from "../hub/components/ascent/voyage";
import WorkshopArt from "../hub/components/WorkshopArt.vue";
import HubIcon from "../hub/components/HubIcon.vue";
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
  { key: "mana-crystal", label: "魔晶", icon: "gem" },
  { key: "ore", label: "矿石", icon: "ore" },
  { key: "special-crystal", label: "结晶", icon: "shard" },
] as const;

const study = computed(() => readableVoyage(props.settlement?.voyage)?.study);

// 材料由回执分别列出。失败时同一资源可能既有留存，也有损失，不能合并成净值。
const gains = computed(() => {
  const result = props.settlement;
  if (!result) return [];
  return [
    ...resources.map(row => ({ ...row, value: result.grants[row.key] })).filter(row => row.value > 0),
    { key: "research", label: "研究点", icon: "research", value: result.researchPoints },
    { key: "account", label: "账号等级", icon: "user", value: result.accountLevelGained },
    { key: "character", label: "角色等级", icon: "character", value: result.characterLevelGained },
  ];
});

const losses = computed(() => {
  const result = props.settlement;
  if (!result) return [];
  return resources.map(row => ({ ...row, value: -result.lost[row.key] })).filter(row => row.value < 0);
});
</script>

<template>
  <div class="ledger">
    <section class="loadout">
      <h3 class="section-title">
        <WandIcon v-if="wandId || archetype" :id="wandId" :archetype="archetype" />
        最终法杖 <small>{{ wandName }}</small>
      </h3>
      <ol v-if="slots.length" class="slots" aria-label="本局最终装配"
          :style="{ '--slots': Math.min(8, Math.max(5,slots.length)) }">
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
      <dl class="settle-grid" aria-label="本次到账">
        <div v-for="entry in gains" :key="entry.key" class="settle-item"
             :data-gain="entry.key" :class="{ unchanged: entry.value === 0 }">
          <dt><HubIcon :name="entry.icon" :size="16" />{{ entry.label }}</dt>
          <dd><b>{{ entry.value >= 0 ? "+" : "" }}{{ entry.value }}</b></dd>
        </div>
      </dl>
      <dl v-if="losses.length" class="settle-grid losses" aria-label="遗失材料">
        <div v-for="entry in losses" :key="entry.key" class="settle-item lost" :data-loss="entry.key">
          <dt><HubIcon :name="entry.icon" :size="16" />{{ entry.label }}遗失</dt>
          <dd><b>{{ entry.value }}</b></dd>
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
      <h3><WorkshopArt item="open-grimoire" />研究点明细</h3>
      <span v-for="entry in study" :key="entry.label">{{ entry.label }} <b>+{{ entry.points }}</b></span>
      <span v-if="!study.length" class="empty">本局未获得研究点</span>
    </section>
    <p v-if="settlement" class="settle-note">
      <HubIcon :name="victory ? 'check' : 'info'" :size="16" />
      {{ victory
        ? "材料和剩余药剂已入库。带出的法杖保留已研究且不重复的织式。"
        : "阵亡带回半数材料，向下取整。特殊结晶全部遗失。拾取的法杖未带回，剩余药剂已入库。" }}
    </p>
  </div>
</template>

<style scoped>
.ledger {
  display:grid;
  grid-template-columns:minmax(0,1.06fr) minmax(0,1fr);
  gap:.72em 1.45em;
  padding:.78em .72em .61em;
  text-align:left;
  overflow-wrap:anywhere;
}
.loadout:only-child { grid-column:1/-1; }
.section-title {
  margin:0 0 .54em;
  display:flex;
  align-items:center;
  gap:.52em;
  min-width:0;
  color:var(--sw-gold);
  font:700 1.27em/1.28 var(--sw-display);
  text-wrap:balance;
}
.section-title::after { content:""; flex:1; height:1px; background:linear-gradient(90deg,var(--sw-rule),transparent); }
.section-title small {
  order:1;
  max-width:58%;
  color:var(--sw-paper);
  font:500 .8em/1.38 var(--sw-body);
  text-align:right;
}
.section-title .wand-art, .section-title .workshop-art { width:1.85em; }
.slots {
  display:grid;
  grid-template-columns:repeat(var(--slots),minmax(0,1fr));
  gap:.46em .35em;
  margin:0;
  padding:0;
  list-style:none;
}
.slot {
  --rune:#84d5d8;
  position:relative;
  display:grid;
  justify-items:center;
  align-content:start;
  gap:.23em;
  padding:.35em .06em .38em;
  background:radial-gradient(ellipse at 50% 33%,color-mix(in srgb,var(--rune) 18%,transparent),transparent 78%);
  font-size:max(12px,.93em);
  line-height:1.36;
  text-wrap:balance;
  text-align:center;
  isolation:isolate;
}
.slot::before {
  content:"";
  position:absolute;
  z-index:-1;
  inset:0;
  border-block:1px solid color-mix(in srgb,var(--rune) 32%,transparent);
  background:linear-gradient(180deg,#ffffff06,#0002);
  border-radius:12px 2px;
}
.slot.modifier { --rune:#c08ff7; }
.slot.multicast { --rune:#e78ba6; }
.slot.trigger { --rune:#e6b462; }
.slot.empty { background:none; --rune:#789594; }
.slot.empty::before { border-style:dashed; background:none; }
.slot-index { position:absolute; top:.27em; left:.41em; color:var(--sw-gold); font:600 .94em/1 Georgia,serif; }
.slot img,.slot i { width:min(3.1em,74%); aspect-ratio:1; }
.slot i { border:1px dashed #a9cbc25b; border-radius:10px 3px; transform:scale(.65); }
.empty { color:var(--sw-muted); }
.record-line {
  display:flex; flex-wrap:wrap;
  justify-content:space-between;
  gap:.26em 1em;
  margin-top:.72em;
  color:var(--sw-muted);
  font-size:max(12px,.96em);
}
.record-line b { color:var(--sw-jade); font-weight:600; font-variant-numeric:tabular-nums; }
.settlement { padding-left:1.45em; border-left:1px solid var(--sw-rule); }
.settle-grid {
  display:grid;
  grid-template-columns:repeat(2,minmax(0,1fr));
  gap:.27em 1.45em;
  margin:0;
}
.settle-item { display:flex; align-items:baseline; gap:.45em; padding:.16em 0; color:#dce6df; }
.settle-item::before { content:""; flex:1; order:1; border-bottom:1px dotted #90a8ae57; }
.settle-item dt { display:flex; align-items:center; gap:.38em; min-width:0; }
.settle-item .hub-icon { color:var(--coin,var(--sw-gold)); flex:none; }
.settle-item[data-gain="mana-crystal"] { --coin:#81d8ff; }
.settle-item[data-gain="special-crystal"] { --coin:#d9aeff; }
.settle-item[data-gain="research"] { --coin:var(--sw-jade); }
.settle-item dd { order:2; margin:0; }
.settle-item b { color:var(--sw-jade); font:700 1.2em/1.2 var(--sw-display); letter-spacing:.02em; }
.settle-item.unchanged, .unchanged b { color:var(--sw-muted); font-weight:400; }
.losses {
  border-top:1px solid #fb977e33;
  margin-top:.3em;
  padding:.27em 0;
  background:linear-gradient(90deg,transparent,#b3384414,transparent);
}
.lost .hub-icon, .lost b { color:var(--sw-warn); }
.daily-reward { color:var(--sw-gold); margin:.54em 0 0; font-weight:600; }
.collection-reward {
  display:flex;
  align-items:center;
  gap:.72em;
  padding-inline:.36em;
  color:var(--sw-gold);
  background:linear-gradient(90deg,#dba5551a,transparent);
  margin:.42em 0 0;
}
.collection-reward .workshop-art { width:2.3em; }
.study-breakdown {
  grid-column:1/-1;
  display:flex; flex-wrap:wrap; align-items:center;
  justify-content:center; text-align:center;
  gap:.27em 1.2em;
  padding:.42em 0;
  font-size:max(12px,.95em);
  border-block:1px solid var(--sw-rule);
  color:#cbdddc;
}
.study-breakdown h3 {
  margin:0;
  display:flex; align-items:center; gap:.35em;
  color:var(--sw-gold); font:600 1.12em var(--sw-display);
}
.study-breakdown .workshop-art { width:1.76em; }
.study-breakdown b { color:var(--sw-jade); font-weight:600; }
.settle-note {
  grid-column:1/-1;
  text-align:center;
  text-wrap:pretty;
  margin:0;
  color:var(--sw-muted);
  font-size:max(12px,.96em);
  line-height:1.5;
}
.settle-note .hub-icon { vertical-align:-.22em; margin-right:.32em; color:var(--accent); }
@media (max-height:650px) {
  .ledger { gap:.42em 1.15em; padding-block:.43em; }
  .section-title { font-size:1.13em; margin-bottom:.32em; }
  .record-line { margin-top:.36em; }
  .slot img,.slot i { width:min(2.5em,72%); }
  .study-breakdown { padding:.31em 0; gap:.25em .88em; }
}
@media (max-width:850px) {
  .ledger { padding-inline:.25em; column-gap:.95em; }
  .settlement { padding-left:.9em; }
  .settle-grid { column-gap:.9em; }
  .slots { grid-template-columns:repeat(5,minmax(0,1fr)); }
  .settle-item .hub-icon { display:none; }
}
@media (max-width:685px) {
  .ledger { grid-template-columns:minmax(0,1fr); }
  .settlement { padding:0; border:none; }
  .settle-item .hub-icon { display:block; }
  .slots { grid-template-columns:repeat(auto-fit,minmax(56px,1fr)); }
}
@media (max-width:415px) {
  .slots { grid-template-columns:repeat(5,minmax(0,1fr)); }
  .settle-item { gap:.26em; }
  .settle-grid { column-gap:.6em; }
  .slot-index { top:.24em; left:.21em; }
  .section-title small { max-width:50%; }
}
@media (max-width:365px) {
  .settle-item .hub-icon { display:none; }
}
</style>
