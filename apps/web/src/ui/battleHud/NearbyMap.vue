<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { ArtLibrary } from "../../game/artAssets";
import { hud, type HudMapPoi, type HudTerrainMap } from "../hud";
import { nearbyPins, paperTransform } from "./nearbyPins";
import { routeIcon } from "./expeditionInk";
import { paintTerrain } from "./terrainInk";

const props = defineProps<{ terrain: HudTerrainMap; mini?: boolean }>();
const emit = defineEmits<{ track: [poi: HudMapPoi] }>();
const face = ref<HTMLElement>();
const paper = ref<HTMLCanvasElement>();
const side = ref(props.mini ? 136 : 438);
const range = computed(() => props.mini ? 19 : 22);
const paperStyle = computed(() => paperTransform(props.terrain, range.value));
const iconName: Record<string, string> = {
  ore_vein: "ore", arcane_ruin: "ruin", hidden_vault: "vault", elite_nest: "nest",
  boss_lair: "boss", extraction: "exit", spawn: "spawn",
};

const trail=computed(()=>{
  const j=hud.journey;
  if(!j||hud.map.trackedId&&!j.tracker)return "";
  const half=side.value/2,unit=.94*half/range.value;
  return j.path.filter(p=>Math.hypot(p.x-props.terrain.x,p.z-props.terrain.z)<=range.value)
    .map(p=>(half+(p.x-props.terrain.x)*unit)+","+(half+(props.terrain.z-p.z)*unit)).join(" ");
});
const chart = computed(() => {
  // 寻路建议也需要边缘方位，但只有玩家点选的地点能再次点击取消。
  const guidedId = hud.map.trackedId ?? (hud.journey?.targetId ? "obj." + hud.journey.targetId : null);
  const { diameter, pins } = nearbyPins(
    props.terrain, hud.map.pois, guidedId, range.value, side.value, !!props.mini,
  );
  return pins.map(pin => {
    const { poi } = pin;
    const icon = iconName[poi.kind];
    return {
      ...pin,
      pressed: hud.map.trackedId === "obj." + poi.id,
      leader: !pin.offMap && Math.hypot(pin.anchorX - pin.x, pin.anchorY - pin.y) >= .75,
      label: poi.label + " · " + poi.distance + "m" + (poi.done ? " · 已完成" : ""),
      style: {
        left: pin.x / side.value * 100 + "%",
        top: pin.y / side.value * 100 + "%",
        width: diameter + "px",
        height: diameter + "px",
        backgroundImage: routeIcon(poi.kind) ?? (icon ? "url(" + ArtLibrary.poiIconUrl(icon) + ")" : undefined),
      },
    };
  });
});

let observer: ResizeObserver | undefined;
function paint() {
  if (paper.value) paintTerrain(paper.value, props.terrain.layer, hud.biomeLabel);
}
onMounted(() => {
  paint();
  const el = face.value;
  if (!el) return;
  const measure = () => { if (el.clientWidth) side.value = el.clientWidth; };
  measure();
  if (typeof ResizeObserver !== "undefined") {
    observer = new ResizeObserver(measure);
    observer.observe(el);
  }
});
onBeforeUnmount(() => observer?.disconnect());
// 换纸和地貌变化才画底图。朝向、追踪、位置都在上层独立更新。
watch([() => props.terrain.layer, () => hud.biomeLabel], paint, { flush: "post" });
</script>

<template>
  <div ref="face" class="terrain-dial" :class="{ small: mini }" :aria-hidden="mini || undefined"
       :role="mini ? undefined : 'group'" :aria-label="mini ? undefined : '附近地形与地点'">
    <div class="terrain-crop">
      <canvas ref="paper" :style="paperStyle" aria-hidden="true" />
      <div class="lens"></div>
    </div>
    <svg class="rim" viewBox="0 0 200 200" fill="none" aria-hidden="true">
      <circle cx="100" cy="100" r="98.4" stroke="#ddbc74" stroke-width="1"/>
      <circle cx="100" cy="100" r="96.2" stroke="#ffe4a2" stroke-width="2.2" stroke-dasharray=".68 5.616"/>
      <circle cx="100" cy="100" r="94" stroke="#e4cc89" stroke-width=".8"/>
      <circle cx="100" cy="100" r="88" stroke="#fff2ba" opacity=".32" stroke-width=".42"/>
      <g v-for="n in 4" :key="n" :transform="'rotate(' + (n-1)*90 + ' 100 100)'">
        <path d="M86 4.3Q100 -1 114 4.3L105 6L100 12L95 6Z" fill="#102827" stroke="#f1cd89" stroke-width=".8"/>
        <path d="M100 .4L104 5L100 10L96 5Z" :fill="n === 1 ? '#ffe192' : '#79cdb9'"/>
        <path d="M100 .4L104 5L100 10Z" :fill="n === 1 ? '#ca8547' : '#277c75'"/>
      </g>
    </svg>
    <svg class="guides" :viewBox="'0 0 ' + side + ' ' + side" aria-hidden="true">
      <g v-if="trail" stroke-linecap="round" stroke-linejoin="round" fill="none">
        <polyline :points="trail" stroke="#061a20" stroke-opacity=".86" :stroke-width="mini ? 3.4:5.2"/>
        <polyline :points="trail" stroke="#ffe090" :stroke-width="mini ? 1.6:3" :stroke-dasharray="mini?'1 2.6':'2.5 5'"/>
      </g>
      <template v-for="pin in chart" :key="pin.poi.id">
        <g v-if="pin.leader">
          <path :d="'M' + pin.anchorX + ' ' + pin.anchorY + 'L' + pin.x + ' ' + pin.y" stroke="#042226" stroke-width="2.4"/>
          <path :d="'M' + pin.anchorX + ' ' + pin.anchorY + 'L' + pin.x + ' ' + pin.y" stroke="#ffe5a9" stroke-width="1.1"/>
          <circle :cx="pin.anchorX" :cy="pin.anchorY" :r="mini ? 1.7 : 2.9" stroke="#082829" fill="#ffe298"/>
        </g>
      </template>
    </svg>
    <template v-for="pin in chart" :key="pin.poi.id">
      <span v-if="mini" :data-poi="pin.poi.id" class="map-seal" :style="pin.style" :class="{ cleared: pin.poi.done, selected: pin.pressed, suggested: pin.tracked && !pin.pressed }"></span>
      <button v-else type="button" :data-poi="pin.poi.id" class="map-seal" :style="pin.style" :class="{ cleared: pin.poi.done, selected: pin.pressed, suggested: pin.tracked && !pin.pressed }"
              :aria-label="(pin.pressed ? '取消追踪' : '追踪') + pin.label" :aria-pressed="pin.pressed" :title="pin.label"
              @click.stop="emit('track', pin.poi)"></button>
      <div v-if="pin.offMap" class="bearing" :style="{ transform: 'rotate(' + pin.angle + 'rad)' }" aria-hidden="true">
        <svg viewBox="0 0 20 14">
          <path d="M10 1 19 13 10 10 1 13Z" fill="#ffdc6c" stroke="#31261d" stroke-width="1.6" stroke-linejoin="round" />
        </svg>
      </div>
    </template>
    <div class="hero-needle" :style="{ transform: 'translate(-50%, -50%) rotate(' + terrain.yaw + 'rad)' }" aria-hidden="true">
      <svg viewBox="0 0 32 32">
        <circle cx="16" cy="16" r="13" fill="#043331" stroke="#9affdc" stroke-width="1.45"/>
        <path d="M16 1 26 26 16 21 6 26Z" fill="#f9fff0" stroke="#0b3331" stroke-width="1.8" stroke-linejoin="round"/>
        <path d="M16 4.5 24 24 16 20Z" fill="#59f1cf"/>
      </svg>
    </div>
  </div>
</template>

<style scoped>
.terrain-dial {
  position: relative;
  aspect-ratio: 1;
  width: 100%;
  isolation: isolate;
  border-radius: 50%;
  background: radial-gradient(circle, #1e4e49 62%, #091f20 69%, #b08046 70%, #092324 71%);
  box-shadow: 0 0 0 1px #0e2423, 0 4px 16px #0313179e, inset 0 6px 12px #233b36;
}
.terrain-crop, .lens, .rim, .guides, .bearing {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  pointer-events: none;
}
.terrain-crop { clip-path: circle(47%); background: #0c2029; }
.terrain-crop canvas { position: absolute; left: 0; top: 0; display: block; }
.lens {
  background: radial-gradient(ellipse at 50% 50%, #f6d17812 0, transparent 45%, #0c283c28 57%, #071b29b8 66%);
}
.rim { filter: drop-shadow(0 1px 1px #15231b); }
.map-seal {
  position: absolute;
  transform: translate(-50%, -50%);
  margin: 0;
  padding: 0;
  border-radius: 30%;
  border: 1px solid #ffdea4;
  background: #11282a center/cover no-repeat;
  box-shadow: 0 0 0 1px #0c2928, 0 1px 4px #081822cf;
}
button.map-seal { pointer-events: auto; cursor: pointer; }
.map-seal.cleared { filter: saturate(.52); }
.map-seal.cleared::after {
  content: "";
  position: absolute;
  bottom: -12%;
  right: -12%;
  width: 53%;
  height: 53%;
  border-radius: 50%;
  background: #0b3335;
  box-shadow: 0 0 0 1px #b6ede7;
}
.map-seal.cleared::before {
  content: "";
  z-index: 1;
  position: absolute;
  bottom: 4%;
  right: -1%;
  width: 26%;
  height: 14%;
  transform: rotate(-45deg);
  border-left: 2px solid #a0f9dc;
  border-bottom: 2px solid #a0f9dc;
}
.map-seal.suggested {
  outline: 1px dashed #ffe393;
  outline-offset: 2px;
  box-shadow: 0 0 7px #f3b44e;
}
.map-seal.selected {
  z-index: 1;
  filter: none;
  outline: 2px solid #ffdd71;
  outline-offset: 1px;
  box-shadow: 0 0 0 3px #573817, 0 0 12px #f3b44e;
}
button.map-seal:hover { z-index: 2; filter: brightness(1.2); }
button.map-seal:focus-visible { z-index: 2; outline: 2px solid var(--mint); outline-offset: 4px; }
.hero-needle {
  position: absolute;
  top: 50%;
  left: 50%;
  width: clamp(26px, 8%, 36px);
  pointer-events: none;
  filter: drop-shadow(0 1px 2px #0a3029) drop-shadow(0 0 4px #70f6cf66);
}
.small .hero-needle { width: clamp(15px, 14.5%, 23px); }
.hero-needle svg { display: block; width: 100%; }
.bearing { z-index: 2; }
.bearing svg {
  position: absolute;
  left: 50%;
  top: -1%;
  width: clamp(18px, 7%, 27px);
  transform: translateX(-50%);
}
.small .bearing svg { top: -2.5%; width: 14px; }
</style>
