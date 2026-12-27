<template>
  <div class="overview">
    <header class="frontispiece">
      <div class="time">
        <div class="glass" aria-hidden="true">
          <FolioDial />
          <WorkshopArt item="hourglass" />
        </div>
        <div>
          <span>{{ career.partial ? '已记录游玩时长' : '累计游玩时长' }}</span>
          <h2>{{ playTime(career.seconds) }}</h2>
          <small>只计冒险实战，不计暂停、大厅和试法庭。</small>
        </div>
      </div>
      <button class="next" type="button" @click="openRecordPage(profile, { to: 'achievements' })">
        <RecordSeal :level="next?.earned ?? 4" :icon="next?.icon ?? 'achievements'" />
        <span>
          <small>计数成就 · {{ tally.earned }} / {{ tally.total }} 阶</small>
          <strong>{{ next ? next.title : '全部达成' }}</strong>
          <span v-if="next">{{ next.goal }} · {{ medalAmount(next, next.value) }} / {{ medalAmount(next, next.target) }}</span>
          <span v-else>查看成就陈列</span>
        </span>
        <HubIcon name="chevron" :size="16" />
      </button>
    </header>
    <p v-if="career.partial" class="notice">旧档只显示有记录的时长与织者战绩。伤害、法杖和法术明细从新版起累计，旧战绩不会分摊到具体条目。</p>
    <p v-else-if="!profile.stats.runs && !career.seconds" class="notice">完成第一次冒险后，来这里查看每把法杖、每张法术和每种生灵的战绩。</p>
    <dl class="numbers">
      <div v-for="stat in totals" :key="stat.label">
        <dt>{{ stat.label }}</dt>
        <dd>{{ amount(stat.value) }}</dd>
      </div>
    </dl>
    <section class="weavers">
      <header>
        <h3>织者足迹</h3>
        <button type="button" @click="go('/journal/history')">查看远征历史 <HubIcon name="chevron" :size="14" /></button>
      </header>
      <table>
        <thead>
          <tr><th scope="col">织者</th><th scope="col">实战时长</th><th scope="col">伤害</th>
            <th scope="col">击杀</th><th scope="col">实战局数</th><th scope="col">通关</th></tr>
        </thead>
        <tbody>
          <tr v-for="hero in CHARACTERS" :key="hero.id">
            <th scope="row"><span><WeaverCameo :character="hero" />{{ hero.name }}</span></th>
            <template v-if="career.heroes[hero.id]">
              <td>{{ playTime(career.heroes[hero.id].seconds) }}</td>
              <td>{{ amount(career.heroes[hero.id].damage) }}</td>
              <td>{{ amount(career.heroes[hero.id].kills) }}</td>
              <td>{{ amount(career.heroes[hero.id].runs) }}</td>
              <td>{{ amount(career.heroes[hero.id].victories) }}</td>
            </template>
            <td v-else colspan="5" class="unseen">暂无实战明细</td>
          </tr>
        </tbody>
      </table>
    </section>
    <RelicLedger :profile="profile" />
    <p class="footnote">结算后更新。伤害只计敌人实际损失的生命。主动放弃仍记录时长与实战战绩，不计入档案完成局数和每日委托。</p>
  </div>
</template>

<script setup lang="ts">
import { computed } from "vue";
import { CHARACTERS, type HubProfile } from "../../data/content";
import type { Career } from "../../records";
import { medalTally, nextMedal, type RecordMedal } from "../../records/medals";
import { navigateTo as go } from "../../state/navigation";
import FolioDial from "../codex/FolioDial.vue";
import WeaverCameo from "../characters/WeaverCameo.vue";
import WorkshopArt from "../WorkshopArt.vue";
import HubIcon from "../HubIcon.vue";
import RecordSeal from "./RecordSeal.vue";
import { amount, medalAmount, playTime } from "./ledger";
import { openRecordPage } from "./links";
import RelicLedger from "../../relics/RelicLedger.vue";

const props = defineProps<{ profile: HubProfile; career: Career; medals: RecordMedal[] }>();
const next = computed(() => nextMedal(props.medals));
const tally = computed(() => medalTally(props.medals));
const totals = computed(() => [
  { label: "累计伤害", value: props.career.damage },
  { label: "累计击杀", value: props.profile.stats.totalKills },
  { label: "获得法术", value: props.career.obtained },
  { label: "法术进阶", value: props.career.evolutions },
  { label: "累计通关", value: props.profile.stats.victories },
  { label: "施法次数", value: props.career.casts },
  { label: "命中次数", value: props.career.hits },
  { label: "暴击次数", value: props.career.criticals },
  { label: "最高连杀", value: props.career.bestCombo },
  { label: "获得经验", value: props.career.xp },
]);
</script>

<style scoped>
.overview { overflow-wrap: anywhere; }
.overview button { border: 0; cursor: pointer; background: transparent; color: var(--gold-bright); }
.overview button:hover { background-color: #99f4e20e; }
.frontispiece, .time, .next, .weavers header, .weavers button, .weavers th span { display: flex; align-items: center; }
.frontispiece {
  justify-content: space-between; min-height: clamp(108px, 18vh, 184px); padding-block: .35em .95em;
  background: radial-gradient(ellipse at 10% 48%, #76d6be24, transparent 53%);
}
.time { gap: 1.25em; flex: 1; }
.time h2 { margin-block: .16em; font: 600 clamp(1.65em, 2.55vw, 2.6em)/1.26 var(--display); letter-spacing: .025em; }
.time span { color: var(--jade); letter-spacing: .16em; }
.glass { flex: none; width: clamp(5em, 11vw, 11em); aspect-ratio: 1; position: relative; }
.glass .folio-dial { position: absolute; width: 100%; color: var(--jade); opacity: .65; }
.glass .workshop-art { position: absolute; width: 81%; inset: 9.5%; filter: drop-shadow(0 .55em .43em #06151e); }
.frontispiece .next {
  gap: .85em; padding: .8em .4em .8em 1.25em; text-align: left; width: 42%; border-left: 1px solid var(--line-gold);
}
.next > span:nth-child(2) { flex: 1; }
.next strong { display: block; font: 600 1.35em var(--display); margin-block: .15em; letter-spacing: .06em; }
.next span > span { color: var(--jade); font-size: .95em; }
.next .hub-icon { flex: none; }
.overview .notice { padding-block: .6em; color: var(--gold-bright); border-top: 1px solid var(--seam); }
.numbers {
  display: grid; grid-template-columns: repeat(5, minmax(0,1fr)); padding-block: 1.2em; row-gap: 1.25em;
  border-block: 1px solid var(--line-gold); margin: 0;
  background: linear-gradient(100deg, #09192575, #16353a73 70%, #18211f2a);
}
.numbers div { padding-inline: 1.15em .5em; }
.numbers div:not(:nth-child(5n + 1)) { border-left: 1px solid var(--seam); }
.numbers dt { font-size: .94em; color: var(--mist); }
.numbers dd { margin: .17em 0 0; color: var(--text); font: 500 1.38em var(--serif); }
.numbers div:nth-child(-n+5) dd { color: var(--jade); font-size: 1.64em; }
.weavers header { justify-content: space-between; margin: 1.3em 0 .5em; }
.weavers button { padding: .4em .5em; gap: .35em; }
.weavers table { width: 100%; border-collapse: collapse; text-align: right; }
.weavers th { font-weight: 400; }
.weavers thead th, .unseen { font-size: .92em; color: var(--dim); }
.weavers th:first-child { text-align: left; }
.weavers th span { gap: .7em; }
.weavers .cameo { width: 2.3em; }
.weavers :is(th, td) { border-bottom: 1px solid var(--seam); padding: .5em .52em; }
.weavers td:not(.unseen):nth-child(2) { color: var(--jade); }
.overview .footnote { font-size: .91em; margin-top: 1em; }
@media (max-width: 1100px), (max-height: 620px) {
  .frontispiece { min-height: 0; padding-block: .05em .72em; }
  .glass { width: 5.45em; }
  .time { gap: .64em; }
  .frontispiece .next { gap: .48em; padding: .4em .25em .4em .75em; }
  .next .record-seal { width: 3.25em; }
  .numbers { padding-block: .88em; row-gap: .85em; }
  .numbers div { padding-inline: .65em .22em; }
  .numbers div:nth-child(-n+5) dd { font-size: 1.42em; }
  .weavers header { margin-top: .77em; }
}
@media (max-width: 650px) {
  .frontispiece { display: block; }
  .frontispiece .next { width: 100%; margin-top: .6em; border: 0; border-top: 1px solid var(--seam); }
  .numbers { grid-template-columns: repeat(auto-fit, minmax(min(7em, 100%), 1fr)); }
  .numbers div:not(:nth-child(5n + 1)) { border-left: none; }
  .weavers .cameo { display: none; }
  .weavers :is(th, td) { padding-inline: .23em; font-size: .94em; }
}
</style>
