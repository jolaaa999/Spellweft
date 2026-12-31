<template>
  <div class="wand-context" v-if="hud.slots.length" :class="{ modified: targets.modified }"
       :style="{ '--focus': offer?.style['--ink'] }">
    <div class="caption">
      <strong>{{ hud.wandName }}</strong>
      <span>{{ targets.caption }}</span>
    </div>
    <div v-if="constant.length" class="sequence constant" role="list" aria-label="已装常驻">
      <span v-for="spell in constant" :key="spell.index" role="listitem"
            class="bead" :class="{ evolves: targets.equipped(spell) }"
            :aria-label="title(spell,true)" :title="title(spell,true)">
        <img v-if="spell.spellId" alt="" :src="spellIconUrl(spell.spellId,spell.kind)" />
      </span>
    </div>
    <div class="sequence rack" role="list" aria-label="法杖槽位预览">
      <span v-for="spell in hud.slots" :key="spell.index" role="listitem"
            class="bead" :data-slot="spell.index"
            :class="{ empty: !spell.spellId, evolves: targets.equipped(spell), incoming: spell.index === targets.target }"
            :aria-label="title(spell,false)" :title="title(spell,false)">
        <img v-if="spell.spellId" alt="" :src="spellIconUrl(spell.spellId,spell.kind)" />
        <img v-else-if="spell.index === targets.target && offer" alt="" :src="offer.icon" />
        <span v-else>{{ spell.index + 1 }}</span>
      </span>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from "vue";
import type { describeReward } from "../../game/rewards";
import { spellIconUrl } from "../../game/spellIcons";
import { hud, type HudSlotView } from "../hud";
import { wandTargets } from "./choice";

const props = defineProps<{ offer?: ReturnType<typeof describeReward> }>();
const constant = computed(() => hud.alwaysCastSlots.filter(slot => slot.spellId));
const targets = computed(() => wandTargets(props.offer, hud.slots, constant.value));
function title(item: HudSlotView, fixed: boolean) {
  const label = fixed ? "常驻 " + (item.index + 1) : "第 " + (item.index + 1) + " 槽";
  if (!fixed && item.index === targets.value.target && props.offer) return label + "将装入" + props.offer.name;
  return label + " · " + item.name + (targets.value.equipped(item) ? "，本次进化目标" : "");
}
</script>

<style scoped>
.wand-context, .sequence { display: flex; align-items: center; }
.wand-context {
  --diameter: clamp(27px,3.18cqi,35px);
  --thread: #dbc47d63;
  gap: .95em;
  color: #d6e4df;
  font: 500 clamp(13px,1.3cqi,15px)/1.45 var(--sw-body);
}
.caption { display: grid; text-align: right; }
.caption strong {
  color: var(--sw-paper);
  font: 700 1.2em/1.42 var(--sw-display);
  letter-spacing: .055em;
}
.caption span { font-variant-numeric: tabular-nums; }
.modified .caption span { color: var(--focus); }
.sequence {
  position: relative;
  gap: clamp(4px,.57cqi,7px);
  isolation: isolate;
}
.sequence::before {
  content: "";
  position: absolute;
  height: 1px;
  inset-inline: .5em;
  background: var(--thread);
  z-index: -1;
}
.constant { --thread: #8be5dd8c; }
.bead {
  width: var(--diameter);
  height: var(--diameter);
  position: relative;
  display: grid;
  place-items: center;
  background: #071624;
  border: 1px solid var(--thread);
  border-radius: 31% 11%;
  color: #bacfcf;
  font: 600 1em Georgia, serif;
}
.constant .bead { border-radius: 50%; background: #082426; }
.bead img { width: 93%; height: 93%; object-fit: contain; }
.empty { border-style: dashed; color: #b4c8c5; }
.evolves, .incoming {
  background: color-mix(in srgb, var(--focus) 23%, #09171f);
  border-color: var(--focus);
}
.evolves::after, .incoming::after {
  content: "";
  position: absolute;
  left: 50%;
  bottom: -5px;
  width: 6px;
  height: 6px;
  background: var(--focus);
  border: 1px solid #08191c;
  transform: translateX(-50%) rotate(45deg);
}
@container rewards (max-width: 887px) {
  .wand-context { --diameter: 26px; gap: .67em; }
  .caption strong { display:none; }
  .caption { font-size: 12px; }
}
@container rewards (max-width: 770px) {
  .wand-context { --diameter: 22px; }
  .caption { display:none; }
  .sequence { gap: 3px; }
}
@container rewards (max-width: 533px) {
  .wand-context { flex-wrap:wrap; justify-content:center; }
}
@media (max-height: 530px) {
  .wand-context { --diameter: 22px; }
  .caption strong { display:none; }
}
</style>
