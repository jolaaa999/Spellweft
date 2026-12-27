<script setup lang="ts">
import { computed } from "vue";
import { hud } from "../hud";
import { routeIcon } from "./expeditionInk";

const props = defineProps<{ full?: boolean }>();
const j = computed(() => hud.journey);
const marks = ["一", "二", "三"];
const stops = computed(() => {
  if (!props.full || !j.value) return [];
  const distances = new Map(hud.map.pois.filter(p => p.known).map(p => [p.id, p.distance]));
  return j.value.entries.map(entry => ({ ...entry, distance: distances.get(entry.id) }));
});
function point(id: string) {
  if (!props.full || !hud.map.pois.some(p => p.id === id && p.known)) return;
  hud.map = { ...hud.map, trackRequest: j.value?.tracker === id ? "cancel" : id };
}
</script>

<template>
  <section v-if="j" class="itinerary" :class="{ expanded:full, danger:j.hazard!=null }"
           :data-journey="j.mode" :data-rank="j.rank" :data-seals="j.seals" :data-target="j.targetId"
           :data-angle="j.angle" :data-distance="j.metres" :data-clues="j.count" :data-needed="j.goal"
           :data-hazard="j.hazard" :data-opened="j.opened" :data-trials="j.trials"
           aria-label="猎印远征">
    <header>
      <span>第{{ marks[j.rank-1] }}站</span>
      <span class="dots" aria-hidden="true">
        <svg v-for="n in j.required" :key="n" viewBox="0 0 24 26" :class="{ gained:n<=j.seals, next:n===j.rank }">
          <path d="M12 1 22 8 20 19 12 25 4 19 2 8Z"/>
          <path d="M5 6 8 11 12 14 16 11 19 6 M9 12 12 7 15 12 12 20Z"/>
        </svg>
      </span>
      <span>猎印 {{ j.seals }}/{{ j.required }}</span>
    </header>
    <p v-if="full && hud.voyage?.vigil">星冕远征　守印 {{ hud.voyage.vigilBeats }}/9 拍。各站夺印后回到猎场，留在青金阵圈蓄满三拍。离开可躲招，进度保留。</p>
    <div v-if="j.mode==='trail'" class="trail-charge">
      <span>寻踪</span>
      <span class="track"><i :style="{width:100*j.count/j.goal+'%'}"></i></span>
      <b>{{ j.count }}/{{ j.goal }}</b>
    </div>
    <div v-if="!full && j.mode!=='boss'" class="goal"
         :aria-label="j.title+'，距目标 '+j.metres+' 米，行进方位 '+j.angle+' 度'">
      <svg aria-hidden="true" viewBox="0 0 28 28" :style="{ transform:'rotate('+j.angle+'deg)' }">
        <circle cx="14" cy="14" r="13" stroke="#c6a468" stroke-opacity=".6" fill="#071c23"/>
        <path d="M14 3 21 20 14 16 7 20Z" fill="#ffda7e"/><path d="M14 3v13L7 20Z" fill="#f8f4cb"/>
      </svg>
      <strong>{{ j.title }}</strong><b>{{ j.metres }}m</b>
    </div>
    <p v-if="!full && !j.choosing && !j.hazard && j.hint!==j.prompt" class="hint">{{ j.hint }}</p>
    <template v-if="full">
      <p>{{ j.itinerary.join("　→　") }}</p>
      <p v-if="j.mode==='trail'">清群、踏盘和宝箱会加快寻踪。踪迹集齐后，在猎场按 G 挑战{{ j.foe }}。</p>
      <p v-else-if="j.mode==='travel' && hud.voyage?.vigil">罗盘优先指向未点亮的地域。选择中继门可以改道，过门后无法折返。</p>
      <p v-else-if="j.mode==='travel'">从两扇中继门里选一扇，走近按 G。进入下一站后无法返回，先拿好想带走的宝物。</p>
      <p v-else>{{ j.hint }}</p>
      <ul class="stops">
        <li v-for="entry in stops" :key="entry.id">
          <button type="button" :data-stop="entry.id" :data-state="entry.state" :data-star="entry.star" :aria-pressed="entry.id === j.tracker"
                  :class="{ auto: j.targetId === entry.id && !j.tracker && !hud.map.trackedId }"
                  :title="(entry.id === j.tracker ? '取消追踪' : '追踪') + entry.label"
                  :disabled="entry.distance == null" @click="point(entry.id)">
            <i aria-hidden="true" :style="{backgroundImage:routeIcon('exp_'+entry.kind)}"></i>
            <span><b>{{ entry.label }}</b><small>{{ entry.info }}</small></span>
            <span class="metres">
              <span v-if="entry.id === j.tracker" class="pinned">
                <svg aria-hidden="true" viewBox="0 0 16 20" fill="currentColor">
                  <path d="M8 0 15 7 8 14 1 7zM7 14h2v6H7z"/>
                  <path d="m8 4 3 3-3 3-3-3z" fill="var(--sw-ink)"/>
                </svg>
                追踪中
              </span>
              {{ entry.state === "cleared" ? "✓" : entry.distance == null ? "—" : entry.distance + "m" }}
            </span>
          </button>
        </li>
      </ul>
      <p class="recap">踏盘 {{ j.trials }}　宝箱 {{ j.opened }}　冒险开箱 {{ j.risks }}</p>
    </template>
  </section>
</template>

<style scoped>
.itinerary{--sun:var(--sw-gold);--foam:var(--sw-jade);--silk:var(--sw-paper);color:var(--silk);margin:5px 0 12px;text-align:left;font-size:max(12px,.96em);font-variant-numeric:tabular-nums;line-height:1.45}
header, .dots, .goal, .trail-charge { display: flex; align-items: center; }
header {
  justify-content: space-between;
  gap: .32em;
  padding: .32em 0;
  border-top: 1px solid #e9cc8544;
  color: var(--sun);
  letter-spacing: .035em;
  white-space: nowrap;
}
.dots { gap: 3px; }
.dots svg {
  width: 1.35em;
  height: 1.43em;
  stroke: #78918d;
  fill: #183134;
  stroke-width: 1.65;
  stroke-linejoin: round;
}
.dots .next { stroke: var(--sun); fill: #4e3a1e; }
.dots .gained { stroke: #fff5ce; fill: #c8792a; filter: drop-shadow(0 0 3px #eab95799); }
.goal { margin-top: .25em; gap: .38em; white-space: nowrap; }
.goal svg { width: 1.9em; height: 1.9em; flex: none; }
.goal strong { min-width: 0; overflow: hidden; text-overflow: ellipsis; font-size: 1.1em; }
.goal b, .trail-charge b { margin-left: auto; color: var(--sun); font-weight: 600; }
p { margin: .32em 0 0; }
.hint, .trail-charge { color: var(--foam); }
.trail-charge { gap: .6em; }
.track {
  display: block;
  flex: 1;
  height: 7px;
  background: #020b10;
  border: 1px solid #a5945a88;
  border-radius: 5px;
  overflow: hidden;
}
.track i { display: block; height: 100%; background: linear-gradient(90deg, #39998e, #aeefb5 86%, #ffdfa0); }
.danger .hint { color: #ffbda7; background: #56191fea; padding: .24em .42em; border-left: 2px solid var(--sw-warn); }
.expanded { font-size: 1em; text-shadow: none; }
.expanded header { font-size: 1.05em; border-top: none; }
.expanded p { margin: .4em 0 .56em; color: #e4dbc0; }
.stops { list-style: none; margin: 0; padding: 0; }
.stops button {
  display: flex;
  align-items: center;
  width: 100%;
  gap: .65em;
  padding: .46em .52em;
  border: none;
  border-bottom: 1px solid #d8bb7330;
  border-left: 3px solid transparent;
  color: var(--silk);
  background: transparent;
  text-align: left;
  cursor: pointer;
  font: inherit;
}
.stops button.auto { border-left-color: var(--foam); }
.stops button:enabled:hover { color: var(--foam); background-color: #7ed8ba13; }
.stops button[aria-pressed=true] {
  border-left-color: var(--sun);
  color: #ffdf96;
  background: linear-gradient(90deg,#76502880,#80623625);
}
.stops button:focus-visible { outline: 2px solid var(--foam); outline-offset: -2px; }
.stops button:disabled { opacity: .68; cursor: default; }
.stops i { height: 2.3em; width: 2.3em; flex: none; background-size: cover; border: 1px solid #ffe5a38a; border-radius: 24%; }
.stops b, .stops small { display: block; }
.stops small { color: var(--sw-muted); font-size: max(12px,.89em); }
.stops .metres { flex: none; text-align: right; color: var(--sun); margin-left: auto; }
.stops .pinned { display: flex; align-items: center; gap: .26em; color: #ffe294; font-size: max(12px,.9em); font-weight: 700; }
.pinned svg { width: .88em; height: 1.1em; }
.stops [data-state=cleared] i { filter: saturate(.2); }
.recap{font-size:.95em}.itinerary .recap{color:var(--foam)}
@media(max-width:900px),(max-height:630px){.itinerary:not(.expanded){font-size:11px}.itinerary:not(.expanded) header{padding:2px 0}.dots{gap:1px}}
@media(max-width:590px),(max-height:470px){.itinerary:not(.expanded) .hint{display:none}.itinerary .goal strong{font-size:1em}}
.stops button[data-star="unlit"] small { color:var(--foam); font-weight:600; }
.stops button[data-star="unlit"] b::before { content:"✧ "; color:var(--sun); }
</style>
