<template>
  <section class="honours" aria-label="星蚀荣誉">
    <header>
      <h2>星蚀荣誉</h2>
      <span>星蚀通关 {{ campaign.highest }} / {{ lastTier }} 阶</span>
      <button type="button" @click="go('/adventure/prepare')">前往准备 <HubIcon name="chevron" :size="15" /></button>
    </header>
    <ul class="medals">
      <li v-for="(honour, i) in medals" :key="honour.id" :class="{ earned: honour.progress === honour.target }">
        <div class="ribbon-seal" aria-hidden="true">
          <MoonSeal :tier="[6, 2, 0][i]" :lit="honour.progress === honour.target" :locked="honour.progress < honour.target" />
        </div>
        <div>
          <h3>{{ honour.title }}</h3>
          <span>{{ honour.description }}</span>
          <strong>{{ honour.progress === honour.target ? "已点亮" : "进度" }} {{ honour.progress }} / {{ honour.target }}</strong>
        </div>
      </li>
    </ul>
    <div class="vows">
      <span v-for="item in OATHS" :key="item.id">
        <WorkshopArt :item="oathArt[item.id]" />
        {{ item.name }} <b>{{ campaign.oaths[item.id] }} 次</b>
      </span>
    </div>
    <h3 class="records-heading">阶位战绩 <small>选中星辰查看各织者胜场</small></h3>
    <EclipseChart v-model="tier" :open="open" :clears="campaign.clears" />
    <div class="records" aria-live="polite" aria-atomic="true">
      <div class="record-title">
        <h3>{{ TIERS[tier].name }}</h3>
        <strong v-if="tier > open">通关{{ TIERS[tier - 1].name }}后开放</strong>
        <strong v-else>{{ tierRecord(campaign, tier) }}</strong>
        <span v-if="reward">{{ hasSigil(profile, reward.id) ? "已获得星印" : "首通星印" }} · {{ reward.name }}</span>
      </div>
      <div v-if="tier >= DUAL_TIER" class="duo-tally">
        <span>单猎 <b>{{ campaign.clears[tier] - dualWins }} 胜</b></span>
        <span>双猎 <b>{{ dualWins }} 胜</b></span>
        <span v-if="dualBest">双猎最快 <b>{{ formatSeconds(dualBest) }}</b></span>
      </div>
      <div class="heroes">
        <span v-for="hero in CHARACTERS" :key="hero.id">
          <WeaverCameo :character="hero" />
          {{ hero.name }} <b>{{ campaign.heroes[hero.id]?.[tier] ? campaign.heroes[hero.id][tier] + " 胜" : "暂无记录" }}</b>
        </span>
      </div>
    </div>
    <VigilAtlas v-if="campaign.clears[lastTier]" :campaign="campaign" />
    <p v-else class="vigil-lock"><HubIcon name="lock" :size="14" />通关星蚀 VI 后开放星冕远征与六域星图。</p>
  </section>
</template>

<script setup lang="ts">
import { computed, ref } from "vue";
import { DUAL_TIER, OATHS, SIGILS, TIERS } from "../../../game/expedition/ascent";
import { CHARACTERS, formatSeconds, type HubProfile } from "../../data/content";
import { campaignOf, hasSigil, unlockedTier } from "../../growth/campaign";
import { navigateTo as go } from "../../state/navigation";
import HubIcon from "../HubIcon.vue";
import WorkshopArt from "../WorkshopArt.vue";
import WeaverCameo from "../characters/WeaverCameo.vue";
import EclipseChart from "./EclipseChart.vue";
import MoonSeal from "./MoonSeal.vue";
import VigilAtlas from "./VigilAtlas.vue";
import { honours, lastTier, oathArt, tierRecord } from "./atlas";

const props = defineProps<{ profile: HubProfile }>();
const campaign = computed(() => campaignOf(props.profile));
const open = computed(() => unlockedTier(props.profile));
const medals = computed(() => honours(campaign.value));
const tier = ref(campaign.value.highest);
const dualWins = computed(() => campaign.value.dual?.clears[tier.value] ?? 0);
const dualBest = computed(() => campaign.value.dual?.bestSeconds[tier.value] ?? 0);
const reward = computed(() => SIGILS.find(item => item.tier === tier.value));
</script>

<style scoped>
.honours { padding-bottom: 1.1em; border-bottom: 1px solid var(--line-gold); margin-bottom: .5em; }
.honours header, .vows, .heroes, .record-title, .heroes span, .vows span, .honours header button {
  display: flex; flex-wrap: wrap; align-items: center; gap: .4em 1em;
}
.honours header span { color: var(--jade); }
.honours header button {
  margin-left: auto; gap: .35em; padding: .4em .55em;
  background: transparent; border: 0; cursor: pointer; color: var(--gold-bright);
}
.honours header button:hover { background: #ffe4a817; }
.medals, .vows, .heroes {
  display: grid; grid-template-columns: repeat(3, minmax(0,1fr));
  list-style: none; padding: 0; gap: .6em;
}
.medals {
  margin: .8em 0 .45em; padding-block: .78em;
  border-block: 1px solid var(--seam);
  background: radial-gradient(ellipse at 50% 93%, #77dac71a, transparent 78%);
}
.medals li { display: flex; align-items: center; gap: .5em; }
.medals h3 { font-size: 1.18em; }
.medals span, .medals strong { display: block; font-size: .92em; font-weight: 400; color: var(--mist); }
.medals .earned strong { color: var(--jade); }
.ribbon-seal { width: clamp(42px, 5.1vw, 88px); padding-bottom: 1em; position: relative; flex: none; }
.ribbon-seal::before {
  content: ""; position: absolute; inset: 41% 19% 0;
  background: linear-gradient(90deg, #664c3c, #dfb476 7% 12%, #933d33 12% 48%, #56282d 54%, #ac4d3b 87%, #dcb780 87% 94%, #583834);
  clip-path: polygon(0 0, 100% 0, 93% 100%, 50% 77%, 7% 100%);
}
.medals li:not(.earned) .ribbon-seal::before { filter: grayscale(.8); opacity: .75; }
.moon-seal { width: 100%; position: relative; }
.vows span, .heroes span { gap: .26em .48em; font-size: .96em; }
.vows .workshop-art, .heroes .cameo { width: 2.6em; }
.vows b, .heroes b, .record-title strong { color: var(--jade); font-weight: 500; }
.honours .records-heading { margin: 1em 0 .2em; font-size: 1.2em; }
.records-heading small { font: 400 .8em var(--sans); margin-left: .5em; letter-spacing: normal; }
.honours .vigil-atlas, .honours .vigil-lock { margin-top: 1em; border-top: 1px solid var(--seam); }
.honours .vigil-lock { display: flex; align-items: center; gap: .48em; font-size: .92em; color: var(--mist); padding-top: .76em; }
.records { padding: .76em 0 0; }
.record-title h3 { font-size: 1.19em; }
.record-title span { color: var(--muted); }
.heroes { padding-top: .74em; }
.duo-tally { display: flex; flex-wrap: wrap; align-items: baseline; gap: .32em 1.2em; padding-block: .42em;
  color: var(--muted); border-block-end: 1px solid var(--sw-rule); }
.duo-tally b { color: var(--jade); font-variant-numeric: tabular-nums; }
@media (max-width: 1060px) {
  .medals li { flex-direction: column; text-align: center; }
  .medals h3 { margin-bottom: .16em; }
  .vows .workshop-art, .heroes .cameo { width: 2em; }
}
@media (max-width: 570px) {
  .medals, .vows, .heroes { grid-template-columns: minmax(0, 1fr); }
  .medals li { flex-direction: row; text-align: left; gap: 1em; }
  .medals span, .medals strong { display: inline; margin-right: .45em; }
}
</style>
