<template>
  <div v-if="facilities" class="facility-grid">
    <article v-for="facility in stations" :key="facility.name" class="facility-card">
      <WorkshopArt :item="facility.art" />
      <div class="facility-head">
        <h2>{{ facility.name }} <small>{{ facility.status }}</small></h2>
        <p>{{ facility.description }}</p>
      </div>
      <div class="facility-stats">
        <span>{{ facility.source }}</span>
        <strong>{{ facility.value }}</strong>
      </div>
      <GameButton v-if="facility.path" :label="facility.action" icon="chevron" variant="gold"
                  @click="navigateTo(facility.path)" />
      <GameButton v-else :label="facility.action" icon="plus" :sound="false" variant="primary"
                  :disabled="!canExpand" @click="expand" />
    </article>
  </div>
  <div v-else class="storage-layout">
    <section class="storage-main">
      <header>
        <div class="chest">
          <FolioDial />
          <WorkshopArt item="arcane-chest" />
        </div>
        <div class="capacity">
          <h2>仓库 <small>Lv.{{ profile.facilityUpgrades + 1 }}</small></h2>
          <p>已用 {{ used }}/{{ stash.capacity }} 格</p>
          <progress :value="used" :max="Math.max(stash.capacity, 1)" aria-label="仓库占用" />
        </div>
        <div class="expand">
          <GameButton label="扩建 +4 格" icon="plus" variant="primary" :disabled="!canExpand" :sound="false" @click="expand" />
          <span :class="{ lack: !canExpand }">消耗 {{ expandCost }} 矿石{{ canExpand ? "" : " · 还差 " + (expandCost - wallet.ore) }}</span>
        </div>
      </header>

      <div v-if="stash.slots.length" class="list">
        <div v-for="(slot, i) in stash.slots" :key="i" class="list-row">
          <WorkshopArt :item="itemArt[slot.itemId] ?? 'leather-pouch'" />
          <span class="row-main">
            <strong>{{ ITEM_CATALOG[slot.itemId]?.name ?? slot.itemId }}</strong>
            <small>{{ category(slot.itemId) }}</small>
            <span class="row-desc">{{ ITEM_CATALOG[slot.itemId]?.description ?? "未知物品" }}</span>
          </span>
          <b>×{{ slot.count }}</b>
        </div>
      </div>
      <div v-else class="empty-state">
        <WorkshopArt item="leather-pouch" />
        <h3>仓库是空的</h3>
        <p>冒险中带回的物品会在这里结算并堆叠。</p>
        <GameButton label="准备出发" icon="start" variant="gold" @click="navigateTo('/adventure/prepare')" />
      </div>
    </section>

    <aside class="storage-side">
      <h2>资源 <small>结算后入账</small></h2>
      <div v-for="(resource, id) in RESOURCE_META" :key="id" class="resource-row">
        <WorkshopArt :item="itemArt['item.' + id]" />
        <span>
          <strong>{{ resource.name }}</strong>
          <span class="row-desc">{{ resource.description }}</span>
        </span>
        <b>{{ wallet[id] ?? 0 }}</b>
      </div>
      <h2>结算规则</h2>
      <p>击败守卫可带回全部材料。阵亡保留半数魔晶和矿石，特殊结晶全部遗失。未使用的治疗药剂会放回仓库。</p>
      <div class="kv"><span>已结算冒险</span><b>{{ Object.keys(profile.meta.resources.receipts).length }} 次</b></div>
    </aside>
  </div>
</template>

<script setup lang="ts">
import { computed } from "vue";
import { usedSlots } from "@spellweft/progression-core";
import { stashExpandCost } from "../../adapters/progressionAdapter";
import { ITEM_CATALOG, RESOURCE_META, SPELL_VIEWS, RESEARCH_PROJECTS, type HubProfile } from "../../data/content";
import { flash, upgradeStash } from "../../state/hubStore";
import { navigateTo } from "../../state/navigation";
import GameButton from "../GameButton.vue";
import WorkshopArt from "../WorkshopArt.vue";
import FolioDial from "../codex/FolioDial.vue";
import type { AtelierItem } from "../atelier";

const props = defineProps<{ profile: HubProfile; facilities: boolean }>();
const stash = computed(() => props.profile.meta.stash);
const wallet = computed(() => props.profile.meta.resources.wallet);
const used = computed(() => usedSlots(stash.value));
const expandCost = computed(() => stashExpandCost(props.profile).ore ?? 0);
const canExpand = computed(() => wallet.value.ore >= expandCost.value);
const itemArt: Record<string, AtelierItem> = {
  "item.heal-potion": "potion-vial", "item.relic-case": "rune-chest", "item.ore": "gold-ore",
  "item.mana-crystal": "mana-shard", "item.special-crystal": "celestial-model",
};
const categories: Record<string, string> = {
  consumable: "消耗品", material: "材料", "relic-container": "遗物容器", relic: "遗物",
};
function category(item: string) {
  return categories[ITEM_CATALOG[item]?.category] ?? "物品";
}
function expand() {
  if (canExpand.value && upgradeStash()) flash("仓库扩建完成，容量 +4", "success");
}

const stations = computed(() => {
  const { research, facilityUpgrades, meta, wandCollection } = props.profile;
  const known = meta.library.unlocked.length;
  return [
    {
      name: "研究台", art: "astrolabe-large", status: "运转中",
      description: "用材料和研究点解锁新织式。完成研究后，法术会永久收入法术库。",
      value: research.completed.length + " / " + RESEARCH_PROJECTS.length + " 项", source: "已完成研究",
      action: "前往研究台", path: "/workshop/research",
    },
    {
      name: "法术库", art: "open-grimoire", status: "Lv." + (1 + Math.floor(known / 4)),
      description: "每解锁 4 张织式，法术库提升一级。",
      value: known + " / " + SPELL_VIEWS.length + " 张", source: "已收藏织式",
      action: "查看法术库", path: "/workshop/spells",
    },
    {
      name: "仓库", art: "arcane-chest", status: "Lv." + (facilityUpgrades + 1),
      description: "消耗矿石扩建仓库，每次增加 4 格。",
      value: used.value + " / " + stash.value.capacity + " 格", source: "已用容量",
      action: canExpand.value ? "扩建 +4 格（" + expandCost.value + " 矿石）" : "矿石不足（需 " + expandCost.value + "）", path: "",
    },
    {
      name: "编杖台", art: "wand-rack", status: "可装配",
      description: "选择已收藏的法杖，调整织式顺序，试算首轮法力和耗时。",
      value: (wandCollection?.instances.length ?? 0) + " 根法杖", source: "法杖收藏",
      action: "前往装配", path: "/adventure/prepare",
    },
  ] as const;
});
</script>

<style scoped>
h2 { color: var(--gold-bright); font: 600 1.55em/1.35 var(--display); margin: 0; letter-spacing: .08em; }
small { color: var(--sea); font: 500 max(12px, .64em) var(--sans); letter-spacing: .03em; margin-left: .5em; }
p { color: var(--muted); line-height: 1.7; margin: .4em 0 0; max-width: 38em; }
.facility-grid, .storage-layout {
  min-height: 100%; border-block: 1px solid var(--edge);
  background: radial-gradient(ellipse at 3% 35%, #34746b4a, transparent 47%), linear-gradient(105deg, #122b32bd, #081821de);
}
.facility-grid { display: grid; grid-template-rows: repeat(4, 1fr); }
.facility-card {
  display: grid; grid-template-columns: 14% minmax(0, 1fr) 16% minmax(13.5em, 18%); align-items: center;
  gap: var(--inset); padding: .64em clamp(12px, 3.2vw, 56px);
}
.facility-card + .facility-card { border-top: 1px solid var(--edge); }
.facility-card:is(:hover, :focus-within) { background-color: #cae5db07; }
.facility-card .workshop-art { width: 100%; height: clamp(70px, 12vh, 144px); filter: drop-shadow(0 6px 6px #05112795); }
.facility-stats { display: grid; gap: .4em; color: var(--muted); }
.facility-stats strong, .storage-layout b { color: var(--sea); font: 600 1.3em var(--serif); }
.facility-card .gbtn { justify-content: center; }
.storage-layout { display: grid; grid-template-columns: minmax(0, 1.7fr) minmax(320px, 1fr); }
.storage-main, .storage-side { min-width: 0; padding: var(--inset); }
.storage-side { border-left: 1px solid var(--edge); background: #08182175; }
.storage-main header {
  display: grid; align-items: center; gap: var(--inset); grid-template-columns: 23% minmax(0, 1fr) auto;
  padding-bottom: var(--inset); border-bottom: 1px solid var(--edge);
}
.chest { display: grid; place-items: center; position: relative; }
.chest .folio-dial { width: 100%; color: #efc98875; }
.chest .workshop-art { position: absolute; width: 85%; }
.capacity progress { width: 95%; height: 7px; accent-color: var(--gold); }
.expand { display: grid; justify-items: center; gap: .6em; }
.expand span { color: var(--muted); font-size: .93em; }
.expand .lack { color: var(--sw-warn, #ff9a80); }
.storage-main .list-row, .resource-row {
  display: grid; grid-template-columns: 3.6em minmax(0, 1fr) auto; align-items: center; gap: 1em;
  border-bottom: 1px solid var(--edge); padding: 1.2em .3em;
}
.storage-main .list-row .workshop-art, .resource-row .workshop-art { width: 100%; }
.storage-main .row-main { display: block; }
.storage-main strong, .resource-row strong { font: 600 1.17em var(--display); }
.storage-main small { font-size: .92em; }
.storage-layout .row-desc { display: block; font-size: max(12px, .95em); line-height: 1.55; color: var(--muted); margin-top: .3em; }
.storage-side h2:not(:first-child) { margin-top: 1.4em; }
.storage-side .kv { margin-top: 1em; }
.empty-state .workshop-art { width: 6em; }
@media (max-width: 920px) {
  .facility-card { grid-template-columns: 12% minmax(0, 1fr) 15% 13.5em; padding-inline: 12px; gap: .8em; }
  .storage-layout { grid-template-columns: minmax(0, 1fr); }
  .storage-side { border: 0; }
}
@media (max-width: 700px) {
  .facility-card, .storage-main header { grid-template-columns: 21% minmax(0, 1fr); padding-block: 1em; }
  .facility-card .facility-stats, .facility-card .gbtn { grid-column: 2; }
  .facility-stats { display: flex; align-items: center; flex-wrap: wrap; }
  .expand { grid-column: 1 / -1; }
}
</style>
