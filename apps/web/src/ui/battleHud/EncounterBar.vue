<script setup lang="ts">
import { computed } from "vue";
import { hud } from "../hud";
import { fillPercent } from "../hudGauge";
import { screenBearing } from "./cartography";
import EnemyGuard from "./EnemyGuard.vue";
import HudMark from "./HudMark.vue";

const bossWay = computed(() => hud.boss?.bearing && hud.phase === "playing" && !hud.entering && !hud.map.open
  ? screenBearing(hud.boss.bearing.degrees) : null);
</script>

<template>
  <div v-if="hud.boss" class="boss-wrap" :class="{ enraged: hud.boss.phase >= 2 }">
    <div class="boss-row">
      <HudMark icon="danger" />
      <span class="boss-name">{{ hud.boss.name }}</span>
      <span class="boss-phase">阶段 {{ hud.boss.phase }}</span>
      <span class="boss-numbers">{{ Math.ceil(hud.boss.hp) }} / {{ hud.boss.maxHp }}</span>
    </div>
    <div class="boss-bar" role="progressbar" :aria-label="hud.boss.name"
         aria-valuemin="0" :aria-valuemax="hud.boss.maxHp" :aria-valuenow="hud.boss.hp">
      <div class="boss-fill" :style="{ width: fillPercent(hud.boss.hp, hud.boss.maxHp) + '%' }"></div>
    </div>
    <EnemyGuard v-if="hud.enemyGuard" :guard="hud.enemyGuard" />
    <div v-if="bossWay && hud.boss.bearing" class="boss-way" aria-label="屏外守卫方位">
      <span class="boss-needle" aria-hidden="true" :style="{ transform: 'rotate(' + bossWay.angle + 'deg)' }" />
      {{ bossWay.label }} · {{ hud.boss.bearing.distance }} 米
    </div>
  </div>
  <div v-else-if="hud.keeper" class="keeper" :style="{ '--keeper': hud.keeper.tint }">
    <div class="keeper-meta">
      <strong>{{ hud.keeper.name }}</strong>
      <span :class="{ tell: hud.keeper.charge > 0 }">{{ hud.keeper.signal }}</span>
      <span>{{ hud.keeper.hp }} / {{ hud.keeper.maxHp }}</span>
    </div>
    <div class="keeper-track" role="progressbar" :aria-label="hud.keeper.name"
         aria-valuemin="0" :aria-valuemax="hud.keeper.maxHp" :aria-valuenow="hud.keeper.hp">
      <i :style="{ width: fillPercent(hud.keeper.hp, hud.keeper.maxHp) + '%' }"></i>
      <b v-if="hud.keeper.charge" :style="{ width: 100 * hud.keeper.charge + '%' }"></b>
    </div>
    <EnemyGuard v-if="hud.enemyGuard?.enemyId === hud.keeper.id" :guard="hud.enemyGuard" />
  </div>
</template>

<style scoped>
.keeper { width: min(100%, 33em); padding: .3em .85em .56em; box-sizing: border-box;
  background: linear-gradient(90deg, transparent, #0a101ee3 9% 91%, transparent); }
.keeper-meta { display: flex; justify-content: space-between; align-items: center; gap: .4em; }
.keeper-meta strong { color: var(--keeper); font: 700 1.16em/1.32 var(--display); }
.keeper-meta .tell { color: #ffd196; font-weight: 700; }
.keeper-meta > :last-child { color: #f8ecdb; white-space: nowrap; }
.keeper-track { position: relative; margin: .25em .25em .12em; background: #160f21; box-shadow: 0 0 0 1px #e7cc956b; }
.keeper-track::before, .keeper-track::after { content: ""; position: absolute; top: 50%; width: .5em; height: .5em;
  background: var(--keeper); border: 1px solid #644361; transform: translateY(-50%) rotate(45deg); }
.keeper-track::before { left: -.3em; }
.keeper-track::after { right: -.3em; }
.keeper-track i { display: block; height: .4em; background: linear-gradient(90deg, #a463b2, var(--keeper)); }
.keeper-track b { display: block; height: .13em; position: absolute; top: 130%; background: #ffad59; }

.boss-wrap {
  --phase: #d1adff;
  --phase-dark: #8533c2;
  width: min(94%, 416px);
  background: linear-gradient(90deg, transparent, #0f141ee8 10% 90%, transparent);
  text-shadow: 0 1px 3px #000;
  padding: 4px 0;
}
.boss-wrap.enraged { --phase: #ff9f94; --phase-dark: #cc2544; }
.boss-row {
  display: flex;
  justify-content: center;
  gap: .7em;
  align-items: center;
  color: var(--phase);
  padding: 0 5%;
}
.boss-name {
  color: var(--ivory);
  font: 600 1.36em/1.4 var(--display);
  min-width: 0;
  text-overflow: ellipsis;
  overflow: hidden;
  white-space: nowrap;
}
.boss-phase, .boss-numbers { flex: none; }
.boss-row .rune { font-size: 1.45em; }
.boss-way {
  display: flex;
  justify-content: center;
  align-items: center;
  gap: .55em;
  padding: .17em 0;
  font-size: 1.05em;
  font-variant-numeric: tabular-nums;
  color: #ffebc7;
}
.boss-needle {
  width: 1.1em;
  height: 1.1em;
  background: linear-gradient(90deg, var(--phase) 50%, #fff3ce 50%);
  clip-path: polygon(50% 0, 96% 94%, 50% 72%, 4% 94%);
}
.boss-bar {
  position: relative;
  margin: 4px 0;
  height: 10px;
  background: #170e23;
  border: 1px solid var(--brass);
}
.boss-bar::before, .boss-bar::after {
  position: absolute;
  content: "";
  inset: -2px auto auto -4px;
  width: 10px;
  height: 10px;
  transform: rotate(45deg);
  background: var(--phase);
  border: 2px solid #8d6c3e;
}
.boss-bar::after { left: auto; right: -4px; }
.boss-fill { height: 100%; background: linear-gradient(90deg, var(--phase-dark), var(--phase)); }

@media (max-width: 780px) {
  .keeper { font-size: 11px; padding-inline: .35em; }
  .boss-row { font-size: 11px; padding: 0; gap: .4em; }
  .boss-row .rune { display: none; }
  .boss-wrap { width: 98%; }
}
@media (max-width: 640px) {
  .keeper-meta { flex-wrap: wrap; }
  .keeper-meta > :nth-child(2) { order: 1; flex-basis: 100%; text-align: center; }
}
</style>
