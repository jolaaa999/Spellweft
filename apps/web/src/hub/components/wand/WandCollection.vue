<template>
  <aside class="collection" :style="weaverTheme(character)">
    <WeaverRoster :profile="profile" compact />
    <div class="weaver">
      <FolioDial class="sky" />
      <img :key="character.id" :src="character.portrait" :alt="character.name" draggable="false" />
      <div>
        <h2>{{ character.name }} <small>Lv.{{ level }}</small></h2>
        <p>{{ character.role }}</p>
        <button type="button" class="link" @click="navigateTo(characterSkillsPath(character.id))">
          技能树 <HubIcon name="chevron" :size="12" />
        </button>
      </div>
    </div>
    <div class="skills">
      <span v-for="skill in skills" :key="skill.skillId"
            :title="skill.description + ' · 冷却 ' + seconds(skill.cooldown)">
        <i aria-hidden="true" :style="skillIconStyle(skill.skillId)" />
        <kbd>{{ skill.slot }}</kbd>{{ skill.name }}
        <small>{{ seconds(skill.cooldown) }}</small>
      </span>
    </div>
    <div class="vitals" :title="'天赋加成 · 生命 +' + bonuses.maxHealth + ' · 法力 +' + bonuses.maxMana + ' · 回蓝 +' + bonuses.manaRegen">
      生命 {{ PLAYER_DEFAULTS.maxHp + Math.max(0, Math.floor(bonuses.maxHealth)) }} <span>全局天赋 Lv.{{ profile.meta.talents.level }}</span>
    </div>

    <button type="button" class="partner" @click="navigateTo('/characters')">
      <span>{{ companion ? companion.name + ' · ' + companion.level + ' 阶' : '星灵伙伴' }}</span>
      <span>{{ companion?.effect ?? '选择同行星灵' }} ›</span>
    </button>

    <div class="section-line">
      <h2><HubIcon name="storage" :size="16" />法杖收藏</h2>
      <small>共 {{ options.length }} 把</small>
    </div>
    <div class="wand-picker" role="group" aria-label="法杖收藏" @keydown="focusChoice($event, '.wand-option')">
      <button v-for="(option, index) in options" :key="option.item.instanceId" type="button"
              class="wand-option" :class="{ active: option.item.instanceId === selectedId }"
              :aria-pressed="option.item.instanceId === selectedId"
              :data-instance="option.item.instanceId" :title="wandTraitSummary(option.wand).join(' · ')"
              @click="emit('choose', option.item.instanceId)">
        <WandIcon :id="option.wand.id" />
        <span>
          <span class="wand-option-name">{{ option.wand.name }}</span>
          <small>{{ option.item.source === 'loot' ? '带出' : '初始' }} · {{ option.wand.capacity }} 槽 · {{ option.wand.shuffle ? '洗牌' : '顺序' }}</small>
        </span>
        <span class="serial">{{ String(index + 1).padStart(2, "0") }}</span>
      </button>
    </div>
    <p class="loot-note">胜利时可带出法杖，仅保留已解锁且不重复的法术。</p>
  </aside>
</template>

<script setup lang="ts">
import { computed } from "vue";
import { PLAYER_DEFAULTS } from "@spellweft/combat-core";
import { skillIconStyle } from "../../../game/skillArt";
import WandIcon from "../../../ui/WandIcon.vue";
import { permanentBonuses } from "../../adapters/progressionAdapter";
import { characterById, wandTraitSummary, type HubProfile, type wandById } from "../../data/content";
import { activeFamiliar } from "../../data/familiars";
import type { WandInstance } from "../../data/wandCollection";
import { characterSkillsPath, navigateTo } from "../../state/navigation";
import HubIcon from "../HubIcon.vue";
import WeaverRoster from "../characters/WeaverRoster.vue";
import { activeArts, seconds, weaverTheme } from "../characters/weaverTheme";
import { focusChoice } from "../codex/choiceKeys";
import FolioDial from "../codex/FolioDial.vue";

const props = defineProps<{
  profile: HubProfile;
  options: { item: WandInstance; wand: ReturnType<typeof wandById> }[];
  selectedId?: string;
}>();
const emit = defineEmits<{ choose: [id: string] }>();
const companion = computed(() => activeFamiliar(props.profile));
const character = computed(() => characterById(props.profile.selectedCharacterId));
const level = computed(() => props.profile.meta.characters[character.value.id]?.level ?? 1);
const skills = computed(() => activeArts(props.profile, character.value));
const bonuses = computed(() => permanentBonuses(props.profile));
</script>

<style scoped>
.collection { border-right: 1px solid var(--seam); }
.collection p, .collection h2 { margin: 0; }
.collection h2 { font: 600 1.34em var(--display); color: var(--gold-bright); letter-spacing: .075em; }
.collection small { color: var(--mist); font: 400 .91em/1.45 var(--sans); letter-spacing: normal; }
.collection button { cursor: pointer; }
.collection button:focus-visible { outline: 2px solid var(--jade); outline-offset: -2px; }
.section-line, .section-line h2, .weaver, .weaver h2, .vitals, .skills, .skills span, .link, .partner {
  display: flex; align-items: center; gap: 8px;
}
.weaver {
  position: relative; isolation: isolate; min-height: clamp(100px, 13vh, 170px);
  justify-content: end; margin-top: .56em;
  background: radial-gradient(ellipse at 20% 56%, var(--weaver-shade), transparent 64%);
}
.weaver .sky {
  position: absolute; left: -4%; height: 99%; width: 54%; z-index: -2; color: var(--weaver); opacity: .4;
}
.weaver img {
  position: absolute; left: -8%; height: 100%; width: 53%; object-fit: cover; object-position: center top; z-index: -1;
  mask-image: linear-gradient(black 71%, transparent);
}
.weaver div { padding: 5px 0 0; width: 54%; text-shadow: 0 2px 7px #051321; }
.weaver h2 { font-size: 1.48em; flex-wrap: wrap; gap: .24em; }
.weaver h2 small { font: 400 .68em var(--serif); color: var(--jade); }
.weaver p { margin: 4px 0; color: var(--weaver); }
.link { padding: 6px 0; background: transparent; border: 0; font-size: .96em; color: var(--gold); gap: 4px; }
.link:hover { color: var(--gold-bright); text-decoration: underline; text-underline-offset: 4px; }
.skills, .vitals, .section-line, .partner { justify-content: space-between; }
.skills { flex-direction: column; margin-top: 8px; gap: 6px; }
.skills span { width: 100%; font-size: .96em; gap: 7px; }
.skills i { flex: none; width: 26px; aspect-ratio: 1; }
.skills span small { margin-left: auto; white-space: nowrap; font-variant-numeric: tabular-nums; }
.skills kbd { color: var(--weaver); font: bold 1em var(--serif); min-width: 1em; text-align: center; }
.vitals { color: var(--mist); padding: .68em 0; font-size: .94em; }
.partner {
  width: 100%; color: var(--jade); padding: .7em .54em;
  background: linear-gradient(100deg, #285a6159, transparent); border: 0; border-block: 1px solid var(--seam);
}
.partner:hover { background-color: #79ddc215; }
.section-line { padding: 1em 0 .65em; flex-wrap: wrap; }
.wand-option {
  width: 100%; display: grid; grid-template-columns: 2.5em 1fr auto; align-items: center; gap: .65em;
  padding: .64em; border: 0; border-left: 2px solid transparent; background: transparent; text-align: left;
}
.wand-option small, .wand-option-name { display: block; }
.wand-option-name { font-size: 1.11em; margin-bottom: 3px; }
.wand-option .wand-art { width: 100%; }
.wand-option:hover { background: #83d5de15; }
.wand-option.active {
  background: linear-gradient(110deg, #23505b95, #122a3480);
  border-color: var(--jade); color: var(--jade);
}
.serial { font: italic 1.25em var(--serif); color: var(--mist); }
.wand-option.active .serial { color: var(--jade); }
.collection .loot-note { margin-top: .8em; font-size: max(12px, .9em); color: var(--mist); line-height: 1.7; }
@media (max-width: 1190px) {
  .wand-option { padding: 8px 5px; gap: 6px; grid-template-columns: 29px 1fr auto; }
}
@media (max-width: 680px) {
  .collection { border-bottom: 1px solid var(--seam); border-right: none; }
  .weaver img { left: 1%; width: 42%; object-fit: contain; }
  .wand-picker { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(154px, 100%), 1fr)); }
}
</style>
