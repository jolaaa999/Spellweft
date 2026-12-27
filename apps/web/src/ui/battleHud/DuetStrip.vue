<script setup lang="ts">
import { computed } from "vue";
import { hud } from "../hud";
import { coolingText, fillPercent } from "../hudGauge";
import type { GuardReadout } from "../../game/expedition/wards/types";

const pair = computed(() => hud.journey?.duelPair);

function wardLabel(g: GuardReadout) {
  switch (g.phase) {
    case "windup": return "蓄势";
    case "active": return "盾 " + g.shield;
    case "healed": return "恢复 +" + g.healed;
    case "broken": return "破防";
    case "faded": return "盾散";
  }
}
</script>

<template>
  <section v-if="pair" class="duet-strip" aria-label="双猎，击败本体和残影取得一枚猎印">
    <div class="opponents">
      <article v-for="foe in pair" :key="foe.id" :data-duet="foe.role" :data-enemy="foe.id"
               :data-beaten="foe.beaten" :data-duet-focus="foe.focus" :aria-label="foe.name">
        <header>
          <svg class="crest" viewBox="0 0 22 24" aria-hidden="true" stroke="currentColor"
               stroke-linejoin="round" stroke-linecap="round" fill="none" stroke-width="1.6">
            <path v-if="foe.beaten" d="M2 12 9 19 20 5" stroke-width="3" />
            <g v-else-if="foe.role === 'primary'">
              <path d="M2 3 7 9 11 4 15 9 20 3 17 16 11 22 5 16Z" fill="currentColor" fill-opacity=".18" />
              <path d="m5 12 6 5 6-5m-6-3v4" />
            </g>
            <g v-else>
              <path d="M11 2A10 10 0 1 0 20 17Q5 17 11 2Z" fill="currentColor" fill-opacity=".22" />
              <path d="m16 3 1 4 3 1-3 1-1 4-1-4-3-1 3-1Z" />
            </g>
          </svg>
          <strong>{{ foe.name }}</strong>
          <span v-if="foe.beaten" class="down">已击破</span>
          <span v-else class="numbers">{{ foe.hp }}<span class="max"> / {{ foe.maxHp }}</span></span>
        </header>
        <template v-if="!foe.beaten">
          <div class="track" role="progressbar" :aria-label="foe.name + '生命'" aria-valuemin="0"
               :aria-valuemax="foe.maxHp" :aria-valuenow="foe.hp">
            <i :style="{ transform: 'scaleX(' + fillPercent(foe.hp, foe.maxHp) / 100 + ')' }" />
            <b v-if="foe.preparing" :style="{ transform: 'scaleX(' + foe.charge + ')' }" />
          </div>
          <div class="intent" :class="{ tell: foe.preparing }">
            <span>{{ foe.signal }}</span>
            <span v-if="!foe.preparing" class="distance">{{ foe.focus ? '追踪 ' : '' }}{{ foe.distance }}m</span>
          </div>
          <div v-if="foe.guard" class="enemy-guard" :data-guard="foe.guard.kind"
               :data-guard-phase="foe.guard.phase" :data-shield="foe.guard.shield">
            <span class="form">{{ foe.guard.name }} · {{ wardLabel(foe.guard) }}</span>
            <time v-if="foe.guard.remaining > 0">{{ coolingText(foe.guard.remaining) }}</time>
            <div v-if="foe.guard.phase === 'active'" class="barrier" role="progressbar"
                 :aria-label="foe.name + '护盾'" aria-valuemin="0" :aria-valuenow="foe.guard.shield"
                 :aria-valuemax="foe.guard.maxShield">
              <i :style="{ transform: 'scaleX(' + fillPercent(foe.guard.shield, foe.guard.maxShield) / 100 + ')' }" />
            </div>
            <small v-if="foe.guard.phase !== 'faded'">{{ foe.guard.hint }}</small>
          </div>
        </template>
        <span v-else class="after">击败另一方取得猎印</span>
      </article>
      <svg class="knot" viewBox="0 0 18 40" fill="none" stroke="currentColor" aria-hidden="true">
        <path d="M9 0v11l7 9-7 9v11M9 11l-7 9 7 9" />
        <path d="m9 16 3 4-3 4-3-4z" fill="currentColor" />
      </svg>
    </div>
  </section>
</template>

<style scoped>
.duet-strip {
  width: min(100%, 36em);
  container: duet / inline-size;
  pointer-events: none;
  font-variant-numeric: tabular-nums;
  text-shadow: 0 1px 3px #030615;
}
.opponents {
  display: grid;
  position: relative;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 1.5em;
  padding: .24em .86em .36em;
  background: linear-gradient(90deg, transparent, #0e141ff0 6%, #182332ed 54%, #0a1c28eb 94%, transparent);
}
.knot { position: absolute; width: 1.3em; left: 50%; top: .6em; transform: translateX(-50%); color: #e1c68a; }
article { --light: #ffd891; --edge: #bd5047; min-width: 0; }
[data-duet="echo"] { --light: #a3f3ff; --edge: #7366cb; }
header, .intent, .enemy-guard { display: flex; align-items: center; gap: .1em .34em; }
header { line-height: 1.4; color: var(--light); }
.crest { flex: none; width: 1.22em; height: 1.3em; }
strong { font: 700 1.09em/1.4 var(--display); }
.numbers, .down, time, .distance { margin-left: auto; white-space: nowrap; }
.numbers { color: #fff7de; }
.max, .distance, .after { color: #c1d4d5; }
.track, .barrier { position: relative; background: #090e1e; }
.track { height: .41em; margin: .25em 0 .42em; box-shadow: 0 0 0 1px #f1deb550; }
.track i, .track b, .barrier i { display: block; height: 100%; transform-origin: left; }
.track i { background: linear-gradient(90deg, var(--edge), var(--light)); }
.track b { margin-top: .12em; height: .16em; background: #ff9651; }
.intent { line-height: 1.24; color: #e2e6dc; text-wrap: balance; }
.tell { color: #ffd19e; font-weight: 700; }
.tell::before { content: ""; width: .41em; height: .41em; transform: rotate(45deg); background: #ff8354; }
.enemy-guard { color: #99eaff; flex-wrap: wrap; margin-top: .16em; line-height: 1.3; }
.form { font-weight: 600; }
[data-guard-phase="windup"] { color: #ffce84; }
[data-guard-phase="broken"], .down { color: #a4f8d8; }
[data-guard-phase="healed"] { color: #ffb3a5; }
.barrier, small { flex: 0 0 100%; }
.barrier { height: 3px; margin-block: .12em; }
.barrier i { background: currentColor; }
small { color: #fff1c9; font-size: inherit; }
[data-beaten="true"] { --light: #abd5c4; }
.after { display: block; margin-top: .5em; border-top: 1px solid #a2bec240; padding-top: .36em; }
@container duet (max-width: 420px) {
  .opponents { font-size: 12px; padding-inline: .58em; gap: 1.24em; }
  .max { display: none; }
  .crest { width: 1em; }
}
@container duet (max-width: 310px) {
  .opponents { gap: .24em; padding-inline: .2em; }
  .knot, .crest { display: none; }
  header, .intent { flex-wrap: wrap; }
  strong { font-size: 1em; }
}
</style>
