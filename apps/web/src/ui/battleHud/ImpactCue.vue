<script setup lang="ts">
import { computed } from "vue";
import type { ImpactReadout } from "../../game/feedback/impact";

const props = defineProps<{ cue: ImpactReadout; criticalShown: boolean }>();
const fragments = computed(() => {
  const {burst, echoes} = props.cue;
  if (!burst) return [];
  return burst.visible ? [burst,...(echoes ?? [])] : echoes ?? [];
});
const damage = (value: number) => value < .05 ? "<0.1" : String(Math.round(value*10)/10);
</script>

<template>
  <div class="impact-layer" aria-hidden="true">
    <div v-for="item in fragments" :key="item.id" class="shatter"
         :class="{ rare:item.elite, echo:item!==cue.burst, clustered:(item.rank ?? 1)>=3 }"
         :data-defeat="item===cue.burst ? item.count : undefined" :data-fragment="item.id"
         :style="{left:item.x+'px',top:item.y+'px',opacity:Math.min(1,item.life*1.68)*(cue.hit ? .47 : 1),
                  '--spread':Math.sqrt(1-item.life), '--turn':((item.id ?? 0)%9 * 9 - 36)+'deg'}">
      <svg viewBox="-24 -24 48 48" fill="currentColor">
        <g class="shards">
          <path d="M-19 -12 -6 -7 -4 -4 -9 -5Z M19 -12 9 -5 4 -4 6 -7Z M-15 16 -6 5 -4 4 -6 9Z M15 16 6 9 4 4 6 5Z"/>
          <path v-if="item.elite || (item.rank ?? 1) > 1" d="M0 -21 2 -15 0 -11 -2 -15Z M0 21 2 15 0 11 -2 15Z"/>
          <path v-if="item.elite || (item.rank ?? 1) > 2" d="M-23 0 -16 -2 -10 0 -16 2Z M23 0 16 -2 10 0 16 2Z"/>
        </g>
        <path class="spark" d="M0 -10 2 -2 10 0 2 2 0 10 -2 2 -10 0 -2 -2Z" fill="#fffbea"/>
      </svg>
    </div>
    <div v-if="cue.hit" class="wound" :class="{ heavy:cue.hit.heavy, unknown:cue.hit.angle == null }"
         :data-received="cue.hit.damage" :data-bearing="cue.hit.angle"
         :style="{ left:cue.hit.x+'px', top:cue.hit.y+'px', width:cue.hit.radius*2+'px',
                   opacity:Math.min(1,cue.hit.life*2.4), '--phase':1-cue.hit.life }">
      <svg viewBox="-60 -60 120 120" fill="none" aria-hidden="true"
           :style="{ transform:'rotate('+(cue.hit.angle ?? 0)+'deg)' }">
        <g v-if="cue.hit.angle != null">
          <path d="M27 -42 Q68 0 27 42 Q58 0 27 -42Z" fill="#ff4543" stroke="#621323" stroke-width="1.7"/>
          <path d="M35 -29 Q51 0 35 29" stroke="#fff3d5" stroke-width="2.5"/>
          <path d="M52 -12 41 0 52 12 49 0Z" stroke="#761e1e" fill="#fff6de"/>
          <path d="M53 -17 Q59 0 53 17" stroke="#ff5941" stroke-width="1.8"/>
        </g>
        <g v-else stroke="#ff6045" stroke-width="3" stroke-linecap="round">
          <path v-for="n in 4" :key="n" d="M43 -14 48 0 43 14" :transform="'rotate('+n*90+')'"/>
        </g>
      </svg>
      <span v-if="!(cue.hit.critical && criticalShown)" class="cost"
            :class="{ below: cue.hit.y < 165 || (cue.hit.angle != null && cue.hit.angle < -50 && cue.hit.angle > -130) }">
        <i>♥</i>−{{ damage(cue.hit.damage) }}
      </span>
    </div>
  </div>
</template>

<style scoped>
.impact-layer { position:absolute; inset:0; overflow:hidden; pointer-events:none; }
.wound,.shatter { position:absolute; transform:translate(-50%,-50%); }
.wound { aspect-ratio:1; }
.wound svg { display:block; width:100%; filter:drop-shadow(0 1px 2px #380819) drop-shadow(0 0 4px #f22f218c); }
.heavy svg { filter:drop-shadow(0 1px 2px #26010f) drop-shadow(0 0 5px #ff3020); }
.cost {
  position:absolute; bottom:90%; left:50%; display:flex; align-items:center; gap:.18em;
  transform:translateX(-50%); padding:0 .65em .05em; color:#fff1df; white-space:nowrap;
  font:800 clamp(17px,2.7vh,24px)/1.22 var(--serif); font-variant-numeric:tabular-nums;
  text-shadow:0 1px 1px #501023,0 2px 3px #441024;
  background:linear-gradient(100deg,transparent,#8c1529ef 20%,#bd283bef 80%,transparent);
}
.below { top:90%; bottom:auto; }
.cost i { font:.73em/1 system-ui; color:#ffccb6; }
.heavy .cost { font-size:clamp(19px,3.3vh,30px); background:linear-gradient(100deg,transparent,#a30e21 20%,#d82e35 80%,transparent); }
.shatter { width:clamp(29px,4.65vh,44px); color:#ffd96b; }
.shatter.clustered { width:clamp(38px,6.15vh,52px); color:#ffb953; }
.shatter.echo { width:clamp(25px,4.15vh,38px); color:#ffc76c; }
.shatter.rare { width:clamp(48px,7.65vh,70px); color:#ffac53; }
.shatter svg { display:block; width:100%; filter:drop-shadow(0 0 3px #80310e); }
@media(prefers-reduced-motion:no-preference) {
  .shatter svg { transform:rotate(var(--turn)); }
  .shards { transform:scale(calc(.61 + .93 * var(--spread))); }
  .spark { transform:scale(calc(1.22 - .86 * var(--spread))); }
  .cost { transform:translate(-50%,calc(-.64em * var(--phase))); }
  .cost.below { transform:translate(-50%,calc(.5em * var(--phase))); }
}
@media(prefers-reduced-motion:reduce) {
  .shatter.echo { display:none; }
}
</style>
