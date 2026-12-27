<script setup lang="ts">
import { computed } from "vue";
import { TIERS } from "../../../game/expedition/ascent";
import type { HubProfile } from "../../data/content";
import { campaignOf } from "../../growth/campaign";
import type { RelicCard } from "../../relics/collection";
import HubIcon from "../HubIcon.vue";

const props = defineProps<{ card: RelicCard; profile: HubProfile }>();
const tier = computed(() => campaignOf(props.profile).highest);

function costs() {
  const goal = props.card.goal;
  if (!goal) return [];
  const wallet = props.profile.meta.resources.wallet;
  return [
    { id: "mana-crystal" as const, icon: "gem", name: "魔晶", cost: goal.mana },
    { id: "special-crystal" as const, icon: "shard", name: "特殊结晶", cost: goal.shard },
  ].map(entry => {
    const value = wallet[entry.id];
    const owned = Number.isSafeInteger(value) && value >= 0 ? value : 0;
    return { ...entry, owned, short: Math.max(0, entry.cost - owned) };
  });
}
const price = computed(costs);
</script>

<template>
  <section v-if="card.goal" class="requirements" :aria-label="card.rank ? '升阶条件' : '锻造条件'">
    <div class="proofs">
      <span :class="{ met: card.kills >= card.goal.kills }">
        <HubIcon :name="card.kills >= card.goal.kills ? 'check' : 'sword'" :size="16" />
        击败{{ card.guardian }} <b>{{ card.kills }} / {{ card.goal.kills }}</b>
      </span>
      <span v-if="card.goal.tier" :class="{ met: tier >= card.goal.tier }">
        <HubIcon :name="tier >= card.goal.tier ? 'check' : 'lock'" :size="15" />
        通关{{ TIERS[card.goal.tier].name }}
      </span>
    </div>
    <div class="costs">
      <div v-for="item in price" :key="item.id" class="material" :class="[item.icon, { short: item.short }]"
           :title="item.name + '持有 ' + item.owned + '，需要 ' + item.cost">
        <HubIcon :name="item.icon" :size="17" />
        <span>{{ item.name }}</span>
        <span class="quantity"><span class="hub-sr-only">持有</span><b>{{ item.owned }}</b>
          <span aria-hidden="true"> / </span><span class="hub-sr-only">，需要</span>{{ item.cost }}</span>
        <small v-if="item.short">缺 {{ item.short }}</small>
        <HubIcon v-else name="check" :size="14" class="met" />
      </div>
    </div>
  </section>
  <section v-else class="requirements complete" aria-label="已达最高阶">
    <HubIcon name="achievements" :size="23" />
    <span>三阶已铸成</span>
    <small>击败{{ card.guardian }} {{ card.kills }} 次</small>
  </section>
</template>

<style scoped>
.requirements {
  display: grid;
  gap: .68em;
  border-block: 1px solid var(--line);
  padding: .93em 0;
  color: var(--muted);
}
.proofs, .costs, .proofs span, .material { display: flex; align-items: center; }
.proofs, .costs { justify-content: space-between; flex-wrap: wrap; gap: .41em .65em; }
.proofs span, .material { gap: .42em; }
.proofs span { color: var(--gold-bright); }
.proofs b, .quantity b { font-weight: 600; }
.material { min-width: 0; flex-wrap: wrap; gap: .13em .37em; }
.material > .hub-icon:first-child { color: var(--purple); flex-shrink: 0; }
.material.shard > .hub-icon:first-child { color: #89d9f4; }
.quantity { white-space: nowrap; }
.quantity b, .proofs .met, .material .met { color: var(--success); }
.material small { font-size: max(.9em, 12px); }
.short .quantity b, .short small { color: var(--danger); }
.complete { display: flex; align-items: center; flex-wrap: wrap; color: var(--gold-bright); }
.complete small { color: var(--muted); font-size: 1em; margin-inline-start: auto; }
@media (max-height: 640px), (max-width: 1080px) {
  .requirements { gap: .4em; padding: .58em 0; }
  .proofs span { gap: .24em; }
  .material { column-gap: .23em; }
}
@media (max-height: 525px) {
  .requirements { gap: .18em; padding: .45em 0; }
}
</style>
