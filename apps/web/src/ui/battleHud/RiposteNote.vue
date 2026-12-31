<script setup lang="ts">
import { computed } from "vue";
import { hud } from "../hud";
import { dyes } from "../draft/ink";
const profile=computed(()=>hud.dash?.plan);
const styles={fire:"火焰爆裂",ice:"冰锥穿透",lightning:"闪电连锁",poison:"毒弹追踪",arcane:"奥术回旋"};
const paths=computed(()=>{
  const p=profile.value;
  if (!p) return [];
  const wing=p.outer ? [p.outer,p.flank,p.element,p.flank,p.outer] : [p.flank,p.element,p.flank];
  return wing.map((element,i)=>({
    ink:dyes[element][3], rotation:(i-(wing.length-1)/2)*20
  }));
});
</script>

<template>
  <details class="riposte">
    <summary :data-counter-size="paths.length">
      <svg viewBox="-38 -40 76 48" fill="none" aria-hidden="true">
        <path d="M-29 -19Q0 -43 29 -19" stroke="#846f53" stroke-width="1.2" stroke-dasharray="1 4"/>
        <g v-for="(p,i) in paths" :key="i" :transform="'rotate('+p.rotation+')'" :fill="p.ink">
          <path d="M0 -38 3 -30 0 -23 -3 -30ZM0 -5 -1 -20 1 -20Z"/>
        </g>
        <path d="M-4 0 0 -5 4 0 0 5Z" fill="#ffe3a4"/>
      </svg>
      <b>掠影反击</b>
      <span v-if="profile">{{ styles[profile.element] }} · {{ paths.length }} 枚</span>
      <span v-else>待装填</span>
      <svg class="more" viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <path d="m3 6 5 5 5-5" stroke="currentColor" stroke-width="2" />
      </svg>
    </summary>
    <p>方向键或 WASD 移动，按 Shift 或空格冲刺。在敌人出手前冲出圈，或横闪让来弹、冲锋掠过原位。冲刺不免伤。</p>
    <p v-if="profile">
      中路随本杖可用弹型，进化优先。两翼为{{ styles[profile.flank] }}，初鸣后随角色属性。
      <template v-if="profile.outer">外侧再射两枚{{ styles[profile.outer] }}。</template>
      <template v-else>达到和鸣后再加两枚外翼。</template>
    </p>
    <p v-else>装入能实际施放的投射法术，才能在脱险时回击。</p>
  </details>
</template>

<style scoped>
.riposte{padding:.44em 0;border-bottom:1px solid var(--line);font-size:max(13px,.95em)}
summary{display:flex;align-items:center;gap:.6em;cursor:pointer;list-style:none;min-height:34px}
summary::-webkit-details-marker{display:none}
summary:focus-visible{outline:2px solid var(--warm);outline-offset:3px}
svg{width:3.04em;flex:none}
b{font:600 1.13em/1.3 var(--serif-heading);color:var(--warm)}
span{color:var(--mint);margin-left:auto}
.more{width:1em;color:var(--sub)}
[open] .more{transform:rotate(180deg)}
p{font-size:1em;line-height:1.6;color:var(--sub);margin:.45em 0}
@media(max-width:760px){summary{gap:.32em}svg{width:2.4em}b{font-size:1em}}
</style>
