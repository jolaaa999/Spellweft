<template>
  <button type="button" class="item-record" :aria-label="summary"
          @click="openRecordPage(profile, { to: 'records', page: info.page, id: info.id })">
    <span class="heading">
      <strong>{{ info.heading }}</strong>
      <span>查看战绩 <HubIcon name="chevron" :size="14" /></span>
    </span>
    <span class="metrics">
      <span v-for="[label, value] in info.metrics" :key="label">
        <small>{{ label }}</small>
        <b>{{ amount(value) }}</b>
      </span>
    </span>
    <small v-if="career.partial" class="partial">仅统计新版起已记录的明细</small>
  </button>
</template>

<script setup lang="ts">
import { computed } from "vue";
import type { HubProfile, SpellView } from "../../data/content";
import type { WandInstance } from "../../data/wandCollection";
import { recordsOf } from "../../records";
import HubIcon from "../HubIcon.vue";
import { amount, wandRecord } from "./ledger";
import { openRecordPage } from "./links";

const props = defineProps<{ profile: HubProfile; subject: WandInstance | SpellView; serial?: number }>();
const career = computed(() => recordsOf(props.profile));
const info = computed(() => {
  const subject = props.subject;
  if ("instanceId" in subject) {
    const mark = wandRecord(subject, career.value);
    return {
      id: subject.instanceId, page: "wands", heading: "收藏 " + String(props.serial).padStart(2, "0") + " · 本杖实战",
      metrics: [["累计伤害", mark?.damage], ["施法次数", mark?.casts], ["累计击杀", mark?.kills]],
    } as const;
  }
  const mark = career.value.spells[subject.id];
  return {
    id: subject.id, page: "spells", heading: "冒险累计",
    metrics: [["获得", mark?.obtained], ["进阶", mark?.evolutions], ["使用次数", mark?.casts]],
  } as const;
});
const summary = computed(() => [info.value.heading, ...info.value.metrics.map(([label, value]) => label + amount(value)),
  career.value.partial ? "仅含新版记录" : "", "查看战绩"].join(" "));
</script>

<style scoped>
.item-record {
  width: 100%; display: block; margin-block: .84em; text-align: left; cursor: pointer; padding: .66em .32em;
  background: linear-gradient(100deg, #447f7624, transparent); border: 0; border-block: 1px solid var(--seam);
}
.item-record:hover, .item-record:focus-visible { border-color: var(--jade); background-color: #83e8d10e; }
.heading, .heading > span { display: flex; align-items: center; gap: .24em; flex-wrap: wrap; }
.heading { justify-content: space-between; }
.heading strong { color: var(--gold-bright); font: 600 1.08em var(--display); }
.heading > span { color: var(--jade); font-size: .94em; }
.metrics { display: grid; grid-template-columns: repeat(3,minmax(0,1fr)); gap: .36em; margin-top: .38em; }
.metrics b { display: block; font: 500 1.22em var(--serif); margin-top: .24em; overflow-wrap: anywhere; }
.partial { display: block; margin-top: .45em; }
</style>
