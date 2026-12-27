<template>
  <div ref="root" class="hud" :class="{ 'has-goals': tracked || visibleObjectives.length, frozen: hud.phase !== 'playing' }">
    <div class="hurt-flash" :style="{ opacity: hurtOpacity }"></div>
    <CriticalHud />
    <ImpactCue v-if="impact" :cue="impact" :critical-shown="!!hud.critical?.labels.some(row => row.incoming)" />

    <div class="panel panel-left">
      <HudBar art="hp" :value="hud.hp" :max="hud.maxHp" label="生命" :value-text="hud.hp + ' / ' + hud.maxHp" />
      <HudBar art="mp" :value="hud.mana" :max="hud.manaMax" label="法力" :value-text="hud.mana + ' / ' + hud.manaMax" />
      <HudBar art="xp" :value="hud.xp" :max="hud.xpToNext" :label="'等级 ' + hud.level"
              :value-text="Math.floor(hud.xp) + ' / ' + hud.xpToNext" />
      <RunRhythm />
      <RelicCharge v-if="hud.relic && !hud.entering" :item="hud.relic" />
    </div>

    <div class="upper">
      <div class="timer-wrap">
        <span class="timer-text"><HudMark icon="timer" />{{ formatTime(hud.elapsedSeconds) }}</span>
        <HudMark icon="star" />
        <span class="kill-counter" :class="{ credited: !!impact?.burst }">
          <HudMark icon="kills" />击杀 {{ hud.kills }}
          <i v-if="impact?.burst" aria-hidden="true" class="kill-pulse"
             :data-clear-count="impact.burst.count" :class="{ pack:impact.burst.count >= 3 || impact.burst.elite }"
             :style="{ opacity:impact.burst.life }"></i>
        </span>
      </div>
      <DuetStrip v-if="hud.journey?.duelPair && !hud.boss" />
      <EncounterBar v-else-if="hud.boss || hud.keeper" />
      <VigilMeter v-if="hud.journey?.vigil && !hud.entering && hud.phase==='playing'" :frame="hud.journey.vigil" />
      <EclipseTell v-else-if="hud.eclipse && !hud.entering && hud.phase==='playing'" />
      <div v-if="hud.saveStatus && ((!hud.eclipse && !hud.journey?.vigil) || hud.saveStatus.includes('失败'))" class="save-status" role="status" aria-live="polite">
        {{ hud.perfVisible ? hud.saveStatus : hud.saveStatus.replace(/\s*·\s*Tick\s*\d+$/, '') }}
      </div>
      <div v-if="hud.toast && !hud.eclipse && !hud.journey?.vigil?.omens.length" class="toast" role="status">{{ hud.toast }}</div>
    </div>

    <div class="hud-right-col">
      <div class="hud-region-info">
        <div class="region-name">
          <small v-if="hud.voyage?.tier" class="eclipse-tier" :data-eclipse-tier="hud.voyage.tier">
            {{ hud.voyage.vigil ? "星冕 VI" : TIERS[hud.voyage.tier].name }}
          </small>
          <HudMark icon="compass" /> {{ hud.regionLabel }}
        </div>
        <div v-if="hud.voyage?.dual" class="pledge"><span>双猎</span> 完成 {{ hud.voyage.duets }}/2</div>
        <div v-if="hud.voyage?.oath" class="pledge">
          <span>{{ oathLabel }}</span> {{ oathProgress(hud.voyage, hud.elapsedSeconds) }}
        </div>
        <ExpeditionCompass v-if="hud.journey && !hud.boss && !hud.map.open" />
        <div v-else-if="hud.nearestLocation && hud.nearestLocation !== '-'" class="nearest">
          <span>最近</span>{{ hud.nearestLocation }}
        </div>
        <div v-if="harvest.length && !hud.journey" class="harvest" aria-label="本局采集">
          <span v-for="item in harvest" :key="item.label">{{ item.label }} <b>{{ item.count }}</b></span>
        </div>
      </div>
      <div v-if="hud.perfVisible" class="panel panel-right" aria-label="性能统计" tabindex="0">
        <div class="row"><span class="label">击杀</span><span class="value">{{ hud.kills }}</span></div>
        <div class="row"><span class="label">敌人</span><span class="value">{{ hud.enemies }}</span></div>
        <div class="row"><span class="label">投射物</span><span class="value">{{ hud.projectiles }}</span></div>
        <div class="row"><span class="label">经验球</span><span class="value">{{ hud.orbs }}</span></div>
        <div class="row"><span class="label">视角</span><span class="value">{{ hud.cameraLabel }}</span></div>
        <div class="row"><span class="label">地形区块</span><span class="value">{{ hud.terrainChunks }}</span></div>
        <div class="row"><span class="label">最近地点</span><span class="value">{{ hud.nearestLocation }}</span></div>
        <div class="row"><span class="label">当前区域</span><span class="value">{{ hud.regionLabel }}</span></div>
        <div class="row"><span class="label">已探索区域</span><span class="value">{{ hud.visitedRegions }}</span></div>
        <div class="row"><span class="label">攻击</span><span class="value">{{ hud.attackMode }}</span></div>
        <div class="row"><span class="label">瞄准</span><span class="value">{{ hud.aimSource }}</span></div>
        <div class="perf">
          <div class="row"><span class="label">FPS</span><span class="value">{{ hud.fps }}</span></div>
          <div class="row">
            <span class="label">帧间隔 avg/p95</span>
            <span class="value">{{ hud.frameAvg.toFixed(1) }} / {{ hud.frameP95.toFixed(1) }} ms</span>
          </div>
          <div class="row">
            <span class="label">模拟 avg/p95</span>
            <span class="value">{{ hud.simAvg.toFixed(2) }} / {{ hud.simP95.toFixed(2) }} ms</span>
          </div>
          <div class="row">
            <span class="label">渲染提交 avg/p95</span>
            <span class="value">{{ hud.renderAvg.toFixed(2) }} / {{ hud.renderP95.toFixed(2) }} ms</span>
          </div>
          <div class="row">
            <span class="label">敌人/特效峰值</span>
            <span class="value">{{ hud.enemiesMax }} / {{ hud.effectsMax }}</span>
          </div>
          <div class="row">
            <span class="label">活动网格</span>
            <span class="value">{{ hud.activeMeshes }}</span>
          </div>
          <div class="perf-note">渲染提交是 CPU 侧时间，不等于 GPU 耗时</div>
        </div>
      </div>
    </div>

    <div v-if="!hud.boss && (tracked || visibleObjectives.length)" class="hud-objectives">
      <div v-if="tracked" class="objective-row">
        <span class="objective-title">{{ tracked.title }}</span>
        <button type="button" class="objective-cancel" aria-label="取消追踪" aria-keyshortcuts="T" @click="cancelTrack">T 取消</button>
        <span v-if="tracked.state === 'done'" class="objective-done">已完成</span>
        <span v-else-if="tracked.distance !== null" class="objective-nav">
          <template v-if="direction">
            <span class="objective-arrow" :style="{ transform: 'rotate(' + direction.angle + 'deg)' }"><HudMark icon="north" /></span>
            {{ direction.label }}方
          </template>
          {{ tracked.distance }}m
        </span>
      </div>
      <div v-if="visibleObjectives.length" class="objective-list">
        <div v-for="item in visibleObjectives" :key="item.id" class="objective-item" :class="{ done: item.state === 'done' }">
          <span v-if="item.action" class="objective-kind">{{ item.action }}</span>
          <span class="objective-name" :title="item.title">{{ item.title.slice(item.action?.length ?? 0) }}</span>
        </div>
      </div>
      <div v-if="hiddenObjectiveCount > 0" class="objective-more">另有 {{ hiddenObjectiveCount }} 条目标 · M 查看</div>
    </div>

    <button v-if="hud.boss && hud.nearbyTerrain && hud.phase==='playing' && !hud.map.open && !hud.entering" type="button"
            class="battle-map" aria-label="打开地图" aria-keyshortcuts="M" aria-haspopup="dialog"
            @pointerdown.stop @mousedown.prevent @keydown.space.stop @click.stop="openNearby">
      <HudMark icon="map" />地图 <kbd>M</kbd>
    </button>
    <div v-if="!hud.boss && (hud.regionMap.length || hud.nearbyTerrain)" class="hud-minimap"
         :class="{ 'has-compass': hud.nearbyTerrain }">
      <div class="region-map-title"><HudMark icon="map" />地图 <kbd>M</kbd><span>{{ hud.map.discoveredCount }} 地点</span></div>
      <div v-if="hud.nearbyTerrain" class="compass-seat">
        <NearbyMap :terrain="hud.nearbyTerrain" mini />
        <button v-if="hud.phase === 'playing' && !hud.entering" type="button" class="open-nearby"
                :tabindex="hud.map.open ? -1 : 0"
                aria-label="放大附近地形" title="放大附近地形 · M 查看区域全图" aria-haspopup="dialog"
                @pointerdown.stop @mousedown.prevent @keydown.space.stop @click.stop="openNearby"></button>
      </div>
      <RegionGrid v-else mini />
      <div v-if="hud.regionStats.discovered" class="region-progress">
        区域 {{ hud.regionStats.done }} / {{ hud.regionStats.discovered }}
        <span v-if="hud.regionStats.openObjectives">{{ hud.regionStats.openObjectives }} 待做</span>
      </div>
    </div>

    <WandStrip />

    <div class="lower">
      <div v-if="hud.tip && !hud.altarPrompt && !hud.wandOffer && !hud.journey?.prompt" class="tip">
        <div class="tip-head">
          <span class="tip-title">{{ hud.tip.title }}</span>
          <button type="button" class="tip-close" @click="dismissTip">关闭</button>
          <button type="button" class="tip-mute" @click="muteTips">跳过教学</button>
        </div>
        <div class="tip-text">{{ hud.tip.text }}</div>
      </div>
      <div v-if="hud.interactPrompt && !hud.altarPrompt && !hud.wandOffer && !hud.journey?.choosing" class="interact-prompt" :class="{ hazard:hud.journey?.hazard!=null }">
        <HudMark icon="star" />{{ hud.interactPrompt }}
      </div>
      <div class="panel panel-controls">
        <div v-if="hud.perfVisible" class="control-volume">
          <label for="game-volume">主音量</label>
          <input id="game-volume" class="volume" type="range" min="0" max="100"
                 :value="Math.round(hud.volume * 100)" :aria-valuetext="Math.round(hud.volume * 100) + '%'" @input="onVolume" />
          <span>{{ Math.round(hud.volume * 100) }}</span>
        </div>
        <div class="skills">
          <SkillOrb :skill="hud.skillE" />
          <DashMeter />
          <SkillOrb :skill="hud.skillQ" />
        </div>
      </div>
    </div>

    <FieldPrompts v-if="hud.phase === 'playing' && !hud.map.open" />

    <div v-if="hud.cursorVisible" class="crosshair" :class="{ firing: hud.aimSource === '鼠标' }"
         :style="{ left: hud.cursorX + 'px', top: hud.cursorY + 'px' }">
      <span class="crosshair-ring"></span>
      <svg v-if="hud.reticle && (hud.attackMode==='手动瞄准'||hud.aimSource==='鼠标')" class="aim-beat"
           :class="{burst:hud.reticle.flash,gold:hud.reticle.gold}" aria-hidden="true" viewBox="0 0 40 40" fill="none" stroke="currentColor">
        <circle cx="20" cy="20" r="14" pathLength="100" stroke-width="2" transform="rotate(-90 20 20)"
                :stroke-dasharray="hud.reticle.gauge+' 100'" stroke-linecap="round"/>
        <path v-if="hud.reticle.impact" d="m10 10 6 6m8 0 6-6M10 30l6-6m8 0 6 6" stroke-width="2" stroke-linecap="round"/>
        <path v-else-if="hud.reticle.ready" d="M20 1v4m0 30v4M1 20h4m30 0h4" stroke-width="2"/>
      </svg>
      <span class="crosshair-dot"></span>
    </div>

    <MapOverlay v-if="hud.map.open && hud.phase === 'playing'" :start-nearby="fromCompass" @close="closeMap" @track="requestTrack" />
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from "vue";
import { bridge } from "../game/bridge";
import HudBar from "./HudBar.vue";
import { formatTime, hud, type HudMapPoi } from "./hud";
const oathLabel = computed(() => OATHS.find(o => o.id === hud.voyage?.oath)?.name);
import EncounterBar from "./battleHud/EncounterBar.vue";
import EclipseTell from "./battleHud/EclipseTell.vue";
import VigilMeter from "./battleHud/VigilMeter.vue";
import RelicCharge from "./battleHud/RelicCharge.vue";
import DuetStrip from "./battleHud/DuetStrip.vue";
import { TIERS, OATHS, oathProgress } from "../game/expedition/ascent";
import FieldPrompts from "./battleHud/FieldPrompts.vue";
import { screenBearing } from "./battleHud/cartography";
import CriticalHud from "./battleHud/CriticalHud.vue";
import ImpactCue from "./battleHud/ImpactCue.vue";
import { watchHeader } from "./battleHud/labelSpace";
import { reflowLabels } from "../game/critical/header";
import HudMark from "./battleHud/HudMark.vue";
import RunRhythm from "./battleHud/RunRhythm.vue";
import RegionGrid from "./battleHud/RegionGrid.vue";
import MapOverlay from "./battleHud/MapOverlay.vue";
import DashMeter from "./battleHud/DashMeter.vue";
import ExpeditionCompass from "./battleHud/ExpeditionCompass.vue";
import NearbyMap from "./battleHud/NearbyMap.vue";
import SkillOrb from "./battleHud/SkillOrb.vue";
import WandStrip from "./battleHud/WandStrip.vue";

const emit = defineEmits<{ masterVolume: [value: number] }>();
const root = ref<HTMLElement>();
const fromCompass = ref(false);
const harvest = computed(() => hud.harvest.filter(item => item.count > 0));
const impact = computed(() => hud.phase === "playing" && hud.menu === "none" && !hud.map.open &&
  !hud.entering ? hud.impact : undefined);
const hurtOpacity = computed(() => String(Math.min(.4, hud.hurtFlash * (impact.value?.hit?.heavy ? .4 : .27))));
const OBJECTIVE_PANEL_LIMIT = 4;
// 允许追踪出生区和撤离点。它们没有任务条目，仍应能看见距离、取消追踪。
// 方位只使用战斗层提供的角度，不能通过地图点和区域编号反推坐标。
const tracked = computed(() => {
  if (hud.tracked) return hud.tracked;
  const id = hud.map.trackedId;
  if (!id) return null;
  const poi = hud.map.pois.find(p => p.known && "obj." + p.id === id);
  if (!poi) return null;
  return { id, title: poi.label, distance: poi.distance, degrees: null, state: poi.done ? "done" : "open" };
});
const direction = computed(() => tracked.value?.degrees == null ? null : screenBearing(tracked.value.degrees));
const remaining = computed(() => hud.objectives.filter(item => item.id !== tracked.value?.id));
const visibleObjectives = computed(() => remaining.value.slice(0, OBJECTIVE_PANEL_LIMIT));
const hiddenObjectiveCount = computed(() => Math.max(0, remaining.value.length - OBJECTIVE_PANEL_LIMIT));


function onTrackKey(event: KeyboardEvent): void {
  if (event.code !== "KeyT" || event.repeat || event.isComposing || event.defaultPrevented) return;
  if (event.ctrlKey || event.altKey || event.metaKey || hud.altarPrompt || hud.phase !== "playing") return;
  if (hud.map.open) return;
  if (!tracked.value || !root.value || getComputedStyle(root.value).visibility !== "visible") return;
  cancelTrack();
}
let detachHeader: (() => void) | undefined;
onMounted(() => {
  window.addEventListener("keydown", onTrackKey);
  if (!root.value) return;
  let owned = bridge.headerZones;
  const stop = watchHeader(root.value, (boxes,width,height) => {
    bridge.headerZones = owned = boxes;
    const current = hud.critical;
    if (current?.labels.length)
      current.labels = reflowLabels(current.labels,boxes,width,height);
  });
  detachHeader = () => {
    stop();
    if (bridge.headerZones === owned) bridge.headerZones = undefined;
  };
});
onUnmounted(() => {
  window.removeEventListener("keydown", onTrackKey);
  detachHeader?.();
});

// 只发送一次性请求，目标合法性和记录仍由 GameApp 判断。
function requestTrack(poi: HudMapPoi): void {
  if (!poi.known) return;
  if (hud.map.trackedId === "obj." + poi.id) return cancelTrack();
  hud.map = { ...hud.map, trackRequest: poi.id };
}
function cancelTrack(): void {
  hud.map = { ...hud.map, trackRequest: "cancel" };
}
function openNearby(): void {
  if (hud.map.open || !hud.nearbyTerrain || hud.phase !== "playing" || hud.entering) return;
  fromCompass.value = true;
  hud.map = { ...hud.map, open: true };
}
function closeMap(): void {
  hud.map = { ...hud.map, open: false };
}
// M 键由游戏层直接切换。上次点罗盘进入附近图，不能改变下次 M 的区域默认页。
watch(() => hud.map.open, open => {
  if (!open) fromCompass.value = false;
});
// M 在战斗中不暂停，打开地图时仍可能阵亡。防止交互层挡住结算或残留到下一局。
watch(() => hud.phase !== "playing" && hud.map.open, blocked => {
  if (blocked) closeMap();
});

function onVolume(event: Event): void {
  const amount = (event.target as HTMLInputElement).valueAsNumber;
  if (Number.isFinite(amount)) emit("masterVolume", amount / 100);
}
function dismissTip(): void {
  bridge.actions?.dismissTip();
}
function muteTips(): void {
  bridge.actions?.muteTips();
}
</script>

<style scoped>
/* 各操作控件单独恢复命中。其余纹章、槽位、提示均让鼠标穿透到战场。 */
.hud {
  --brass: var(--sw-gold);
  --display: var(--sw-display);
  --ivory: var(--sw-paper);
  --mint: var(--sw-jade);
  --ash: #c2d7d2;
  --slate: linear-gradient(130deg, #123337f5, #07191df5 80%);
  --gutter: clamp(10px, 1.35vw, 20px);
  --hud-small: clamp(12px, calc(13px * var(--ui-scale, 1)), 14.3px);
  --map-side: clamp(124px, min(11vw, 18.5vh), 172px);
  --hud-map-size: calc(var(--map-side) + 38px);
  --tasks: 0px;
  --mid-width: min(46vw, calc(100vw - 454px), 510px);
  position: absolute;
  inset: 0;
  pointer-events: none;
  color: var(--ivory);
  font: var(--hud-small)/1.4 var(--sw-body);
  font-variant-numeric: tabular-nums;
}
.hud.has-goals { --tasks: 189px; }
.hud.frozen :deep(*) { animation-play-state: paused; }
.hud button:hover { border-color: var(--mint); }
.hud button:focus-visible {
  outline: 2px solid var(--mint);
  outline-offset: 2px;
}
.hud button { cursor: pointer; font: inherit; color: inherit; }
.hud kbd {
  padding: 1px 4px;
  border: 1px solid #e6cf9d77;
  border-radius: 3px;
  color: var(--ivory);
  font: 600 1em/1.1 var(--serif);
}
.hurt-flash {
  position: absolute;
  inset: 0;
  background: radial-gradient(ellipse, transparent 40%, #d32939df 100%);
}
.panel-left {
  position: absolute;
  top: var(--gutter);
  left: var(--gutter);
  width: clamp(190px, 22vw, calc(270px * var(--ui-scale, 1)));
  isolation: isolate;
}
.panel-left::before {
  position: absolute;
  content: "";
  z-index: -1;
  inset: calc(-1 * var(--gutter)) -12% -24% calc(-1 * var(--gutter));
  background: radial-gradient(ellipse at left top, #041219dc 0%, #03181b9e 52%, transparent 74%);
}

/* 顶部的串珠依次铺开。存档提示和战况通知进入同一文档流，避免覆盖守卫血条。 */
.upper, .lower {
  position: absolute;
  left: 50%;
  transform: translateX(-50%);
  display: flex;
  align-items: center;
  flex-direction: column;
  width: var(--mid-width);
  gap: 7px;
}
.upper { top: var(--gutter); }
.timer-wrap {
  position: relative;
  white-space: nowrap;
  display: flex;
  align-items: center;
  gap: .86em;
  font-size: 1.1em;
  line-height: 1;
  padding: .4em 1.8em;
  color: var(--brass);
  background:
    linear-gradient(90deg, transparent, #091c20ec 14% 86%, transparent),
    radial-gradient(ellipse, #0c2728, transparent 76%);
  text-shadow: 0 1px 3px #000;
}
.timer-wrap::before,
.timer-wrap::after {
  position: absolute;
  content: "";
  left: 0;
  right: 0;
  top: 0;
  height: 1px;
  background: linear-gradient(90deg, transparent, #d8b166af 18% 82%, transparent);
}
.timer-wrap::after { top: auto; bottom: 0; opacity: .68; }
.timer-wrap > .rune { font-size: .8em; }
.timer-text, .kill-counter { display: flex; align-items: center; gap: .48em; color: var(--ivory); }
.timer-text { font: 700 1.6em/1 var(--serif); letter-spacing: .03em; gap: .32em; }
.timer-text .rune { font-size: .76em; color: var(--brass); }
.kill-counter .rune { font-size: 1.16em; color: var(--brass); }
.kill-counter { position:relative; }
.kill-counter.credited { color:#ffe7a2; }
.kill-counter.credited .rune { color:#ffcd67; }
.kill-pulse {
  position:absolute; inset:auto 0 -.37em; height:.18em;
  background:linear-gradient(90deg,transparent,#ffc45d 18%,#fff1ae 50%,#ffc45d 82%,transparent);
}
.kill-pulse.pack { height:.25em; box-shadow:0 0 .58em #f7ab40a1; }
@media(prefers-reduced-motion:reduce) {
  .hurt-flash { display:none; }
  .kill-pulse { box-shadow:none; }
}
.save-status, .toast, .interact-prompt {
  text-align: center;
  text-shadow: 0 1px 4px #020d16;
  max-width: 100%;
  overflow-wrap: anywhere;
  padding: .37em 1.8em;
  background: linear-gradient(90deg, transparent, #061b20e8 11% 89%, transparent);
}
.save-status { color: #d6f9ef; font-size: max(12px, .94em); }
.toast { color: var(--mint); font-weight: 600; font-size: 1.08em; }
.interact-prompt.hazard { color:#fff6da; background:linear-gradient(90deg,transparent,#851928ed 18%,#851928ed 82%,transparent); }
.hud-right-col .hud-region-info:has(.itinerary){background:linear-gradient(255deg,#08171df2,#071e23d6 73%,transparent);padding-left:1.6em}
@media (max-height:620px) { .hud-right-col .hud-region-info:has(.itinerary){padding-left:.9em} }
/* 右列沿用原有 46px 顶部、86px 位置标记与 189px 最大目标区的布局预算。 */
.hud-right-col {
  position: fixed;
  display: flex;
  flex-direction: column;
  top: 46px;
  bottom: calc(var(--hud-map-size, 224px) + 12px + var(--tasks) + 24px);
  right: var(--gutter);
  width: clamp(194px, 20vw, 258px);
}
.hud-right-col > .hud-region-info,
.hud-right-col > .panel-right {
  position: static;
  top: auto;
  flex: 0 0 auto;
}
.hud-right-col > .hud-region-info {
  min-height: 86px;
  text-align: right;
  padding: .54em .72em 0 .8em;
  color: var(--ash);
  background: linear-gradient(260deg, #07191de6, #07191d96 65%, transparent);
  mask-image: linear-gradient(to bottom, black, black calc(100% - 14px), transparent);
  text-shadow: 0 1px 3px #000;
}
.region-name {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: .45em;
  color: var(--ivory);
  font: 700 1.42em/1.42 var(--display);
  letter-spacing: .05em;
}
.region-name .rune { color: var(--brass); font-size: 1.28em; }
.eclipse-tier {
  font: 700 max(12px,.75em)/1.55 var(--display); color:#efd3ff; white-space:nowrap;
  margin-right:auto; letter-spacing:.035em;
}
.pledge { font-size:max(11px,.9em); line-height:1.5; color:var(--mint); }
.pledge span { color:var(--brass); margin-right:.36em; }
@media(max-height:620px),(max-width:930px){
  .region-name:has(.eclipse-tier) { font-size:1.12em; letter-spacing:0; gap:.26em; }
  .region-name:has(.eclipse-tier) .rune { display:none; }
}
.nearest { margin-top: .26em; white-space: nowrap; text-overflow: ellipsis; overflow: hidden; }
.nearest span { margin-right: .7em; color: #abc1bb; }
.harvest { margin: .37em 0 .9em; display: flex; flex-wrap: wrap; gap: .24em .74em; justify-content: flex-end; }
.harvest b { color: var(--brass); }
.hud-right-col > .panel-right {
  pointer-events: auto;
  flex: 0 1 auto;
  min-height: min(120px, calc(100vh - 46px - var(--hud-map-size, 224px) - 12px - 189px - 24px - 86px));
  max-height: none;
  overflow: auto;
  padding: .6em .75em;
  color: var(--ash);
  font-size: max(11px, .94em);
  background: var(--slate);
  border: 1px solid #c6bd895e;
  scrollbar-width: thin;
}
.row { display: flex; gap: 6px; justify-content: space-between; margin: 2px 0; }
.row .value { color: var(--ivory); text-align: right; }
.perf { border-top: 1px solid #e3be794d; margin-top: 6px; padding-top: 5px; }
.perf-note, .objective-more { color: var(--ash); margin-top: 5px; }

.hud-objectives {
  position: fixed;
  font-size: max(12px,.95em);
  bottom: calc(var(--gutter) + var(--hud-map-size, 224px) + 12px);
  right: var(--gutter);
  width: clamp(194px, 20vw, 258px);
  padding: .56em .76em .62em;
  background: linear-gradient(90deg, #092226d6, #061b21ed);
  border-right: 2px solid var(--brass);
  border-radius: 8px 0 0 2px;
}
.objective-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: .2em .5em;
  align-items: center;
  margin-bottom: .16em;
}
.objective-title {
  font-weight: 600;
  grid-column: 1 / -1;
  color: var(--ivory);
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.objective-nav { color: var(--brass); display: flex; align-items: center; gap: .25em; }
.objective-arrow { display: inline-flex; font-size: 1.18em; }
.objective-done { color: var(--mint); }
.objective-cancel {
  grid-area: 2 / 2;
  pointer-events: auto;
  min-height: 26px;
  padding: 0 .65em;
  border: 1px solid #eed49c5c;
  border-radius: 3px;
  background: #f9e8c910;
}
.objective-list { display: grid; gap: .25em; }
.objective-list:not(:first-child) { padding-top: .36em; margin-top: .32em; border-top: 1px solid #f1d78d40; }
.objective-item { display: flex; gap: .6em; color: #e0e9e6; min-width: 0; }
.objective-item.done { text-decoration: line-through; color: #95ada4; }
.objective-kind { color: var(--mint); flex: none; }
.objective-name { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.battle-map {
  position:fixed; bottom:var(--gutter); right:var(--gutter); pointer-events:auto;
  display:flex; align-items:center; gap:.46em; padding:.5em .74em;
  border:1px solid #cec28c77; border-radius:6px 10px;
  color:#ffe5aa; font:600 12px var(--serif); background:#061c22ba;
}
.battle-map .rune { height:1.2em; width:1.2em; }
.hud-minimap {
  position: fixed;
  right: var(--gutter);
  bottom: var(--gutter);
  width: var(--map-side);
  height: var(--hud-map-size);
  display: flex;
  align-items: stretch;
  flex-direction: column;
  justify-content: space-between;
  padding: 7px 12px;
  background: var(--slate);
  border: 1px solid #d3b57394;
  border-radius: 2px 14px;
  box-shadow: inset 0 0 0 3px #0a1a20, inset 0 0 0 4px #a0b98c36, 0 4px 12px #05151270;
}
.hud-minimap::before, .hud-minimap::after {
  content: "";
  position: absolute;
  top: -3px;
  left: -3px;
  width: 8px;
  height: 8px;
  transform: rotate(45deg);
  background: #589f95;
  border: 1px solid var(--brass);
  box-shadow: 0 0 0 1px #102729;
}
.hud-minimap::after { top: auto; left: auto; bottom: -3px; right: -3px; }
.region-map-title, .region-progress {
  display: flex;
  align-items: center;
  gap: .36em;
  font-size: max(10px, .94em);
  white-space: nowrap;
  color: var(--ash);
  line-height: 1.4;
}
.region-map-title .rune { color: var(--brass); font-size: 1.22em; }
.region-map-title span, .region-progress span { margin-left: auto; color: var(--brass); }
.region-progress { padding-top: 2px; }

/* 罗盘沿用原有右下角预算。相机正 Z 朝上，圆面直径 38 米，玩家常居圆心。 */
.hud-minimap.has-compass {
  padding: 0;
  border: none;
  box-shadow: none;
  background: none;
  display: grid;
  grid-template-columns: minmax(0,1fr);
  grid-template-rows: 20px minmax(0, 1fr) 18px;
  justify-items: center;
  align-items: center;
}
.has-compass::before, .has-compass::after { display: none; }
.has-compass .region-map-title, .has-compass .region-progress {
  background: linear-gradient(90deg, transparent, #061e23df 12%, #062529f2 50%, #061e23df 88%, transparent);
  border-bottom: 1px solid #ceb77b80;
  padding: 1px 7px;
  border-radius: 4px;
  color: #f6ebd1;
  width: 100%;
  box-sizing: border-box;
  line-height: 1.15;
  z-index: 1;
  font-size: clamp(10px, var(--hud-small), 12px);
  pointer-events: none;
}
.has-compass .region-map-title span, .has-compass .region-progress span { color: #ffda8b; }
.has-compass .region-map-title kbd { padding: 0 3px; }
.compass-seat {
  position: relative;
  width: min(100%, calc(var(--hud-map-size) - 38px));
  aspect-ratio: 1;
}
.open-nearby {
  position: absolute;
  inset: 0;
  width: 100%;
  padding: 0;
  border: none;
  border-radius: 50%;
  background: transparent;
  pointer-events: auto;
}
.open-nearby:is(:hover, :focus-visible) { box-shadow: inset 0 0 14px #ffdb73aa; }
@media (max-height: 580px), (max-width: 680px) {
  .has-compass .region-map-title, .has-compass .region-progress {
    font-size: 11px;
    padding-inline: 2px;
    gap: .25em;
  }
}

.lower { bottom: var(--gutter); }
.skills {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: .65em;
  padding: .12em 1.25em .25em;
  background: linear-gradient(90deg, transparent, #071719e0 12%, #09181c70 50%, #071719e0 88%, transparent);
}
.control-volume {
  display: flex;
  align-items: center;
  gap: .45em;
  justify-content: center;
  padding: .3em;
  background: var(--slate);
  pointer-events: auto;
}
.volume { width: 8em; accent-color: var(--mint); }
.tip {
  width: 100%;
  pointer-events: auto;
  padding: .63em 1em .76em;
  background: var(--slate);
  border: 1px solid #cbb47782;
  border-radius: 4px 13px;
  color: #dfede6;
}
.tip-head { display: flex; align-items: center; gap: .7em; }
.tip-title { flex: 1; font-weight: 700; color: var(--brass); }
.tip-close, .tip-mute {
  background: #193638;
  border: 1px solid #a8cbbe69;
  padding: .2em .67em;
  border-radius: 3px;
  min-height: 26px;
}
.tip-text { margin-top: .38em; line-height: 1.65; }
.interact-prompt { color: var(--brass); font-weight: 700; font-size: 1.08em; }
.interact-prompt .rune { margin-right: .45em; }
.crosshair {
  position: fixed;
  width: 26px;
  height: 26px;
  margin: -13px;
  pointer-events: none;
  z-index: 15;
  color: var(--mint);
  filter: drop-shadow(0 1px 2px #052327);
}
.crosshair.firing { color: var(--brass); }
.aim-beat { position:absolute; inset:-7px; width:40px; height:40px; color:#c6ffde; }
.aim-beat.gold { color:#ffdb78;filter:drop-shadow(0 0 3px #ff8c1b); }
@media (prefers-reduced-motion:no-preference) {
  .aim-beat { transition:transform .1s ease-out }
  .aim-beat.burst { transform:scale(1.18);transition-duration:.035s }
}
.crosshair-ring { position: absolute; inset: 0; border: 1px solid currentColor; border-radius: 50%; }
.crosshair-dot { position: absolute; inset: 11px; border-radius: 50%; background: currentColor; }

@media (min-width: 1600px) {
  .hud { --hud-small: calc(13px * var(--ui-scale, 1)); }
}
@media (max-width: 980px), (max-height: 660px) {
  .hud { --hud-small: clamp(11.5px, calc(12px * var(--ui-scale, 1)), 13px); --gutter: 10px; }
  .timer-wrap { gap: .6em; }
  .region-name { font-size: 1.28em; }
  .upper, .lower { gap: 4px; }
  .skills { padding: .28em .5em; }
  .hud-minimap { padding: 7px 10px; }
  .region-map-title, .region-progress { font-size: 10px; }
}
@media (max-width: 780px) {
  .hud { --mid-width: min(41vw, calc(100vw - 375px)); }
  .hud-right-col, .hud-objectives { width: 174px; }
  .panel-left { width: 178px; }
  .timer-wrap { padding-inline: .8em; }
  .timer-wrap > .rune, .kill-counter .rune { display: none; }
}
@media (max-height: 580px) {
  .hud { --map-side: 112px; }
  .timer-wrap { padding-block: .25em; }
  .toast, .save-status { padding: .2em .72em; line-height: 1.22; }
  .hud.has-goals { --tasks: 156px; }
  .hud-objectives { font-size: 11px; }
  .region-map-title .rune { display: none; }
}
/* 窄窗口中药剂会停靠到右下角，地图整体上移，给药剂与安全区留空。 */
@media (max-width: 680px) {
  .hud {
    --mid-width: clamp(168px, calc(100vw - 388px), 292px);
    --map-side: 112px;
    --hud-map-size: 140px;
    --map-bottom: calc(54px + env(safe-area-inset-bottom, 0px));
  }
  .battle-map { bottom: var(--map-bottom); }
  .hud-minimap { bottom: var(--map-bottom); padding-inline: 8px; }
  .hud-objectives { bottom: calc(var(--map-bottom) + var(--hud-map-size) + 10px); }
  .hud-right-col { bottom: calc(var(--map-bottom) + var(--hud-map-size) + var(--tasks) + 22px); }
  .region-map-title .rune { display: none; }
  .hud-right-col, .hud-objectives { width: min(42vw, 174px); }
  .timer-text { font-size: 1.38em; }
  .tip { width: min(88vw, 350px); }
}
@media (max-width: 560px) {
  .hud { --mid-width: min(47vw, 200px); }
  .panel-left { width: min(48vw, 175px); }
  .upper { top: 98px; left: var(--gutter); transform: none; align-items: flex-start; }
  .lower { left: var(--gutter); transform: none; align-items: flex-start; width: calc(100vw - 2 * var(--gutter)); }
  .region-name { font-size: 1.15em; }
  .save-status, .toast { padding-inline: .8em; }
}
@media (max-height: 478px) and (min-width: 561px) {
  .hud.has-goals { --tasks: 0px; }
  .hud-objectives { inset: 106px auto auto var(--gutter); width: 176px; }
  .hud:has(.wand-offer,.altar-prompt) .hud-objectives { display: none; }
  .hud-objectives .objective-list { max-height: 42px; overflow: hidden; }
  .hud-objectives .objective-more { display: none; }
  .hud { --map-side: 108px; --hud-map-size: 140px; }
}
@media (prefers-reduced-motion: no-preference) {
  .toast, .interact-prompt { animation: unveil 220ms ease-out; }
  @keyframes unveil { from { opacity: .2; transform: translateY(-4px); } }
}
</style>
