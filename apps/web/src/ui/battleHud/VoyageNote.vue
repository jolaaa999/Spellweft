<script setup lang="ts">
import { computed } from "vue";
import { hud } from "../hud";
import { TIERS, OATHS, ALL_SIGILS, oathProgress } from "../../game/expedition/ascent";
import { enduranceNote } from "../../game/expedition/endurance";
import { studyEntries, studyTotal } from "../../hub/growth/study";
const rules = computed(() => hud.voyage && TIERS[hud.voyage.tier]);
const sigil = computed(() => ALL_SIGILS.find(s => s.id === hud.voyage?.sigil));
const pledge = computed(() => OATHS.find(s => s.id === hud.voyage?.oath));
const study = computed(() => studyEntries(hud.kills, "gameover", hud.voyage, false));
</script>

<template>
  <section v-if="hud.voyage && rules" class="voyage-note" aria-label="本局挑战与研究">
    <div class="title">
      <span class="orbit" aria-hidden="true">✧</span>
      <b>{{ rules.name }}</b>
      <span v-if="sigil" class="sigil">星印 · {{ sigil.name }}</span>
    </div>
    <p v-if="hud.voyage.tier" class="effect">{{ rules.detail }} {{ enduranceNote(rules.tier) }}</p>
    <p v-if="hud.voyage.dual" class="pledge"><b>双猎 {{ hud.voyage.duets }}/2</b>
      第二、三站各有一道上域残影。击败两名精英获得一枚猎印和额外材料。
    </p>
    <p v-if="hud.voyage.vigil" class="pledge"><b>星冕远征 · 守印 {{ hud.voyage.vigilBeats }}/9</b>
      每站击败精英后，回到猎场的青金阵圈。守满三拍后开门，离阵可躲招，已蓄进度保留。
    </p>
    <p v-if="pledge" class="pledge"><b>{{ pledge.name }}</b>
      {{ oathProgress(hud.voyage, hud.elapsedSeconds) }}　{{ hud.voyage.vigil && pledge.id === "haste" ? "在 7 分 30 秒内通关，暂停与选牌不计时。" : pledge.detail }}
    </p>
    <div class="study"><span>已积累研究点</span>
      <strong>{{ studyTotal(study) }}</strong>
      <small>通关另得 {{ 2 + rules.bonus }} 点{{ pledge ? "，履约再加 1 点" : "" }}</small>
    </div>
    <div v-if="study.length" class="list">
      <span v-for="row in study" :key="row.label">{{ row.label }} +{{ row.points }}</span>
    </div>
    <small class="warning">阵亡保留研究进度。放弃只记实战数据，不推进每日委托。</small>
  </section>
</template>

<style scoped>
.voyage-note {
  padding: .66em .85em; margin-bottom: .75em;
  color: var(--sw-paper); background: linear-gradient(109deg,#3b33546b,transparent);
  border-block: 1px solid #d8b47544;
}
.title,.study,.list { display:flex; flex-wrap:wrap; align-items:baseline; gap:.2em .65em; }
.title { font: 700 1.1em/1.5 var(--sw-display); color:var(--sw-gold); }
.orbit { color:#ffee9f; }
.sigil { font-size: .88em; color:#dbceff; }
p { margin: .25em 0 .4em; line-height: 1.55; }
.effect, .warning, small { color:var(--sw-muted); }
.pledge b { color:var(--sw-jade); padding-right: .45em; }
.study { margin-top:.4em; }
.study strong { color:var(--sw-jade); font-size:1.25em; }
small { font-size:max(.89em,12px); }
.list { font-size:max(.91em,12px); color:#edd6ae; margin-block:.3em; }
</style>
