<script setup lang="ts">
import { resonanceNames } from "../../ui/draft/ink";
import EnemyGuard from "../../ui/battleHud/EnemyGuard.vue";
import { SURFACE_NOTES } from "../../game/surfaceNotes";
import { coolingText, fillPercent } from "../../ui/hudGauge";
import { trialDamageText, type FloatingText } from "./damageLabels";
import type { Arrangement, TrialAction, TrialHunt, TrialReadout } from "./trial";

defineProps<{
  stats?: TrialReadout;
  text: readonly FloatingText[];
  mode: Arrangement;
  hunt?: TrialHunt;
  manaMax: number;
  paused: boolean;
  ready: boolean;
  fault: boolean;
}>();
const emit = defineEmits<{ action: [value: TrialAction]; revive: []; retry: []; hunts: []; resume: [] }>();
const lessons=[
  {id:"line",name:"直箭",path:"M7 19 20 9M13 8l8 .2-2 8M10 15l-3-1M13 17l-1 4"},
  {id:"area",name:"落圈",path:"M7 14a7 7 0 1 0 14 0 7 7 0 1 0-14 0M11 14h6M14 11v6"},
  {id:"fan",name:"扇射",path:"M10 20 6 11M14 18V7M18 20l4-9"},
] as const;
const moves = [
  {id:"dash",key:"Shift",label:"冲刺"}, {id:"E",key:"E",label:"技能"}, {id:"Q",key:"Q",label:"绝技"},
] as const;
</script>

<template>
  <div v-if="stats?.opponent" class="rival-bar" :data-duel-stage="stats.opponent.phase"
       :data-training="hunt?.biome" :data-strength="hunt?.rank">
    <div><b>{{ stats.opponent.name }}</b><span>{{ stats.opponent.phase===2?"变招":"初式" }}</span>
      <b>{{ stats.opponent.hp }} / {{ stats.opponent.maxHp }}</b></div>
    <i role="progressbar" :aria-label="stats.opponent.name" aria-valuemin="0"
       :aria-valuenow="stats.opponent.hp" :aria-valuemax="stats.opponent.maxHp"
       :style="{'--vital': fillPercent(stats.opponent.hp, stats.opponent.maxHp)+'%'}"></i>
    <strong v-if="stats.opponent.signal" :class="{danger:stats.opponent.critical}">
      {{ stats.opponent.critical?"暴击 · ":"" }}{{ stats.opponent.signal }}
    </strong>
    <EnemyGuard v-if="stats.opponent.guard && !stats.defeated && !stats.opponent.cleared" :guard="stats.opponent.guard" />
  </div>
  <div v-if="stats?.resonance?.tier" class="court-link" :data-tier="stats.resonance.tier"
       :data-cue="stats.resonance.last?.id">
    <div><span>{{ resonanceNames[stats.resonance.tier] }}</span>
      <b>{{ stats.resonance.last?.name || ("已点亮 " + stats.resonance.links.length + " 项") }}</b>
    </div>
    <div v-if="stats.resonance.goal" role="progressbar" class="beats" aria-label="盛放进度" aria-valuemin="0"
        :aria-valuenow="stats.resonance.beat" :aria-valuemax="stats.resonance.goal">
      <i v-for="n in stats.resonance.goal" :key="n" :class="{ on: n<=stats.resonance.beat }"></i>
    </div>
  </div>
  <div v-if="stats?.drill" class="drill-score" :data-evade="stats.drill.signal"
       :data-returned="stats.drill.returned||undefined" :data-count="stats.drill.count">
    <div class="drill-seals">
      <span v-for="form in lessons" :key="form.id"
            :class="{marked:stats.drill.marked.includes(form.id),active:stats.drill.active===form.id}"
            :aria-current="stats.drill.active===form.id?'step':undefined">
        <svg viewBox="0 0 28 28" aria-hidden="true">
          <path d="M14 1 26 8v12l-12 7L2 20V8Z" />
          <path v-if="stats.drill.marked.includes(form.id)" d="m7.5 14 4.5 4.5L21 9" stroke-width="2.7"/>
          <path v-else :d="form.path" fill="none"/>
        </svg>
        {{ form.name }}
      </span>
      <b>集印 {{ stats.drill.marked.length }}/{{ stats.drill.total }}</b>
    </div>
    <p role="status">{{ stats.drill.message }}<template v-if="stats.drill.signal"> · Shift</template></p>
  </div>
  <div v-else-if="stats" class="counters">
    <span>实伤 <b data-readout="damage">{{ Math.round(stats.damage) }}</b></span>
    <span>出手 <b data-readout="casts">{{ stats.casts }}</b></span>
    <span>触发 <b data-readout="triggers">{{ stats.triggers }}</b></span>
    <span>反应 <b data-readout="reactions">{{ stats.reactions }}</b></span>
    <span v-if="mode==='tide'">击败 <b data-readout="kills">{{ stats.kills }}</b></span>
  </div>
  <div v-if="stats?.critical" class="trial-critical" data-critical-summary>
    <span title="我方本轮的暴击伤害段">暴击 <b data-critical-out>{{ stats.critical.outgoing }}</b></span>
    <span class="chance" title="我方即时暴击率">{{ Math.round(stats.critical.chance*100) }}%</span>
    <span v-if="mode==='tide'" class="against">受暴击 <b data-critical-in>{{ stats.critical.incoming }}</b></span>
  </div>
  <span v-if="stats?.surface" class="surface-note" :data-surface="stats.surface"
        :style="{ '--tone': SURFACE_NOTES[stats.surface].tone }">{{ SURFACE_NOTES[stats.surface].name }}</span>
  <div v-if="stats" class="meters">
    <span :style="{ '--ratio': fillPercent(stats.hp, stats.maxHp) + '%' }">
      生命 {{ stats.hp>0 ? Math.max(.1,Math.round(stats.hp*10)/10) : 0 }}</span>
    <span :style="{ '--ratio': fillPercent(stats.mana, manaMax) + '%' }">
      法力 {{ Math.floor(stats.mana) }} / {{ manaMax }}</span>
  </div>
  <i v-for="line in text" :key="line.key" class="number" :class="{ gilded:line.critical, incoming:line.incoming }" aria-hidden="true"
     :style="{ color: line.colour, left: line.x + 'px', top: line.y + 'px', opacity: Math.min(1, (0.65 - line.age)*4) }">{{ line.critical ? (line.incoming ? "⚠ −" : "✦ ") : "" }}{{ trialDamageText(line) }}</i>
  <div v-if="stats && ready && !paused && !fault && !stats.defeated && !stats.opponent?.cleared" class="live-tools">
    <p class="action-hint">{{ stats.drill ? "提示亮起时按 W 或 S，再按 Shift" : mode==="tide" ? "自动对敌　按住左键改向" : "WASD 移动　左键或空格连射" }}</p>
    <button v-for="item in moves" :key="item.id" type="button" :data-trial-action="item.id"
            :class="{'evade-ready':item.id==='dash' && stats.riposte?.signal, 'evade-done':item.id==='dash' && stats.riposte?.count}"
            :aria-keyshortcuts="item.key" :disabled="stats.cooldowns[item.id]>0"
            :title="item.label" :aria-label="item.label + (stats.cooldowns[item.id] > 0 ? ' 冷却 ' + coolingText(stats.cooldowns[item.id]) : '')"
            @click="emit('action', item.id)">
      <kbd>{{ item.key }}</kbd>
      <span v-if="item.id==='dash' && stats.riposte?.signal">{{ stats.riposte.signal==='side'?'横闪':'离圈' }}</span>
      <span v-else-if="item.id==='dash' && stats.riposte?.count">反击×{{ stats.riposte.count }}</span>
      <span v-else>{{ stats.cooldowns[item.id]>0 ? coolingText(stats.cooldowns[item.id]) : item.label }}</span>
    </button>
  </div>
  <div v-if="fault" role="alert" class="message">场景未能加载，请检查 WebGL 是否可用。<button @click="emit('retry')">重试</button></div>
  <div v-else-if="!ready" class="message" role="status">正在点亮试法庭…</div>
  <div v-else-if="stats?.opponent?.cleared" class="message fallen" role="status">
    <b>击败{{ stats.opponent.name }}</b> {{ stats.opponent.seconds.toFixed(1) }} 秒 · 暴击 {{ stats.critical?.outgoing??0 }} 次
    <button @click="emit('revive')">再战</button><button @click="emit('hunts')">更换对手</button>
  </div>
  <div v-else-if="stats?.defeated" class="message fallen" role="status">
    <template v-if="stats.drill"><b>本轮反击 {{ stats.drill.count }} 次</b> 已收集 {{ stats.drill.marked.length }} 枚印记</template>
    <template v-else-if="stats.opponent">
      <b>对练落败</b>
      <span>{{ stats.opponent.name }} 剩余生命 {{ stats.opponent.hp }} / {{ stats.opponent.maxHp }}</span>
    </template>
    <span v-else>本次试演击败 {{ stats.kills }} 名幻影</span>
    <button @click="emit('revive')">再次试演</button>
    <button v-if="stats.opponent" @click="emit('hunts')">更换对手</button>
  </div>
  <button v-else-if="paused" class="resume" @click="emit('resume')">继续试射</button>
</template>

<style scoped src="./trialArena.css"></style>
