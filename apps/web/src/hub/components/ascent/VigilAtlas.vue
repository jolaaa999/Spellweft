<template>
  <section class="vigil-atlas" aria-label="星冕远征战绩" data-vigil-atlas>
    <div class="headline">
      <h3>星冕远征</h3>
      <span v-if="campaign.vigil" class="lit">
        {{ campaign.vigil.wins }} 胜 · 最快 {{ formatSeconds(campaign.vigil.bestSeconds) }}
      </span>
      <span v-else>尚未通关</span>
    </div>
    <p class="rules">选择星蚀 VI，开启星冕远征。每站取得猎印后回到猎场，守住三拍。离阵躲招不会丢进度。</p>
    <p class="rules">三站每拍依次为 {{ durations }} 秒，蓄满即反击。逐光限时 {{ vigilTime() }}。击败守卫后点亮本局三域与出战织者。</p>

    <div class="spread">
      <section class="field" aria-label="六域战果">
        <h4>六域星图 <span>{{ atlas.lit }} / {{ atlas.realms.length }}</span></h4>
        <div class="orbits">
          <CrownDial :realms="atlas.realms" />
          <div v-for="site in atlas.realms" :key="site.id" class="site" :data-vigil-region="site.id"
               :class="{ lit: site.wins }" :style="{ '--star': site.color }">
            <b>{{ site.name }}</b><small>{{ site.wins ? site.wins + " 胜" : "未点亮" }}</small>
          </div>
        </div>
      </section>

      <section class="field" aria-label="三位织者战果">
        <h4>织者 <span>{{ atlas.woven }} / {{ atlas.travellers.length }}</span></h4>
        <div class="travellers">
          <div v-for="{hero,wins} in atlas.travellers" :key="hero.id" :data-vigil-hero="hero.id"
               class="traveller" :class="{ lit: wins }">
            <WeaverCameo :character="hero" />
            <span>{{ hero.name }}</span>
            <small>{{ wins ? wins + " 胜" : "未点亮" }}</small>
          </div>
        </div>
      </section>
    </div>
    <ul class="prizes" aria-label="星冕奖励">
      <li v-for="item in rewards" :key="item.id" :class="{ lit: item.owned }" :data-vigil-goal="item.vigilGoal">
        <GiftSeal v-if="item.gift" :gift="item.gift" />
        <div>
          <div class="prize">
            <b>{{ item.name }}</b>
            <span>{{ item.condition }}</span>
            <em>{{ item.count }} / {{ item.target }}</em>
          </div>
          <p>{{ item.detail }}</p>
        </div>
        <button v-if="picking && item.owned" type="button" :data-vigil-wear="item.id"
                :aria-label="(item.id === carried ? '已携带' : '携带') + item.name" :aria-pressed="item.id === carried"
                @click="emit('choose',item.id)">{{ item.id === carried ? "已携带" : "携带" }}</button>
        <span v-else class="res">{{ item.owned ? "已解锁" : "未解锁" }}</span>
      </li>
    </ul>
  </section>
</template>

<script setup lang="ts">
import { computed } from "vue";
import { gifts } from "../../../game/draft/gifts";
import { beatSeconds } from "../../../game/expedition/vigil/types";
import GiftSeal from "../../../ui/draft/GiftSeal.vue";
import { formatSeconds } from "../../data/content";
import type { Campaign } from "../../growth/campaign";
import WeaverCameo from "../characters/WeaverCameo.vue";
import CrownDial from "./CrownDial.vue";
import { vigilAtlas, vigilTime } from "./vigilAtlas";

const props = defineProps<{ campaign: Campaign; picking?: boolean; carried?: string }>();
const emit = defineEmits<{ choose: [id: string] }>();
const durations = ([1,2,3] as const).map(rank => beatSeconds(rank)).join("、");
const atlas = computed(() => vigilAtlas(props.campaign));
const rewards = computed(() => atlas.value.prizes.map(item => ({ ...item, gift: gifts.get(item.id)?.face })));
</script>

<style scoped>
.vigil-atlas {
  container-type: inline-size;
  padding: .96em 0 .4em;
  color: var(--mist);
  font-size: 1em;
  font-variant-numeric: tabular-nums;
}
.headline, .prize, .field h4, .traveller {
  display: flex;
  align-items: center;
  gap: .1em .68em;
}
.headline, .prize { flex-wrap: wrap; }
.headline h3 {
  color: var(--gold-bright);
  font: 600 1.36em/1.45 var(--display);
  letter-spacing: .1em;
  margin: 0;
}
.headline .lit, .traveller.lit small, .prize em, .lit .res { color: var(--jade); }
.rules, .prizes p { font-size: .96em; margin: .2em 0 0; line-height: 1.55; color: var(--mist); }
.spread {
  display: grid;
  grid-template-columns: minmax(0,1.56fr) minmax(0,1fr);
  padding-block: .55em;
  margin-top: .72em;
  border-block: 1px solid var(--seam);
  background: radial-gradient(ellipse at 30% 60%,#325d665e,transparent 65%),
    linear-gradient(100deg,#0925379c,#1529404d);
}
.field { padding: .28em .85em; }
.field + .field { border-inline-start: 1px solid var(--seam); }
.field h4 { font: 600 1.08em var(--display); color: var(--gold-bright); margin: 0 0 .25em; }
.field h4 span { color: var(--jade); font: 500 .95em var(--sans); }
.orbits {
  display: grid;
  grid-template-columns: minmax(0,1fr) min(38%,11.8em) minmax(0,1fr);
  grid-template-rows: repeat(3, minmax(3em, 1fr));
  grid-auto-flow: column;
  align-items: center;
}
.crown-dial { grid-area: 1/2/4/3; }
.site { display: grid; text-align: left; line-height: 1.42; }
.site:nth-of-type(-n+3) { text-align: right; }
.site:not(:nth-child(3n)) { padding-inline: .62em; }
.site b { font-weight: 500; }
.site.lit b { color: var(--star); }
.site small, .traveller small { font-size: .91em; color: var(--mist); }
.site.lit small { color: var(--text); }
.travellers { display: grid; min-height: 9em; }
.traveller { padding-block: .26em; }
.traveller + .traveller { border-block-start: 1px solid var(--seam); }
.traveller .cameo { width: 2.65em; }
.traveller:not(.lit) .cameo { filter: grayscale(.88); opacity: .72; }
.traveller.lit { color: var(--text); }
.traveller small { margin-inline-start: auto; }
.prizes { list-style: none; padding: 0; margin: .3em 0 0; }
.prizes li {
  display: grid;
  grid-template-columns: 3em minmax(0,1fr) auto;
  gap: .15em .8em;
  align-items: center;
  padding: .65em .3em;
}
.prizes li + li { border-top: 1px solid var(--seam); }
.prizes li:not(.lit) .gift-seal { filter: grayscale(.65); opacity: .67; }
.gift-seal { width: 100%; }
.prize b { font: 600 1.08em/1.3 var(--display); color: var(--text); }
.prize span, .res { font-size: .92em; }
.prize em { font-style: normal; }
.lit .prize b { color: var(--gold-bright); }
.prizes button {
  border: 1px solid var(--line-gold);
  background: #90753222;
  padding: .4em .62em;
  color: var(--gold-bright);
  font: inherit;
  cursor: pointer;
}
.prizes button:focus-visible { outline: 2px solid var(--jade); outline-offset: 1px; }
.prizes button:hover, .prizes button[aria-pressed=true] { background: #25776952; color: var(--jade); }
@container (max-width: 38em) {
  .spread { grid-template-columns: minmax(0,1fr); }
  .field + .field { border-inline-start: 0; border-block-start: 1px solid var(--seam); padding-top: .65em; }
  .travellers { grid-template-columns: repeat(3,minmax(0,1fr)); min-height: unset; }
  .traveller { flex-direction: column; gap: .26em; }
  .traveller + .traveller { border-block-start: 0; }
  .traveller small { margin-inline-start: 0; }
}
@container (max-width: 26em) {
  .field { padding-inline: .2em; }
  .site:not(:nth-child(3n)) { padding-inline: 0; }
  .prizes li { grid-template-columns: 2.55em minmax(0,1fr); padding-inline: 0; gap: .34em .6em; }
  .prize { gap: .12em .5em; }
  .prize span { order: 1; width: 100%; }
  .prizes button, .res { grid-column: 2; justify-self: start; }
}
</style>
