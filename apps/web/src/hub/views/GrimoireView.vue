<template>
  <BookPage v-if="profile" title="法术图鉴" root="/grimoire" :mode="mode" :tabs="tabs">
    <template v-if="mode === 'index'">
      <aside class="ribbon" @keydown="focusChoice($event, '.book-item')">
        <h3>组合手记</h3>
        <button v-for="(entry, i) in patterns" :key="entry.title" class="book-item"
                :aria-pressed="choice === i" @click="choice = i; revealChapter(chapter)">
          <img :src="icon(entry.ids[0])" alt="" />
          <span><strong>{{ entry.title }}</strong><small>{{ entry.ids.length }} 槽 · {{ entry.practice ? '进阶试射' : entry.ids.every(known) ? '可装配' : '待研究' }}</small></span>
          <HubIcon name="chevron" :size="14" />
        </button>
        <p class="spaced">永久法术库 <b class="jade">{{ library.length }} / {{ SPELL_VIEWS.length }}</b></p>
        <p>法杖收藏 <b class="jade">{{ wands.length }} 把</b></p>
      </aside>
      <section class="leaf" ref="chapter" tabindex="-1" aria-label="组合详情">
        <div class="book-lead">
          <WorkshopArt item="open-grimoire" />
          <div><h2 aria-live="polite">{{ pattern.title }}</h2><p>{{ pattern.text }}</p></div>
        </div>
        <h3>{{ combo.wand.name }} · 从左往右装入</h3>
        <div class="sequence">
          <button v-for="(id, i) in pattern.ids" :key="i" :title="'查看' + SPELLS[id].name" @click="readSpell(id)">
            <span>{{ i + 1 }}</span>
            <img :src="icon(id)" alt="" />
            <strong>{{ SPELLS[id].name }}</strong>
            <small :class="{ jade: known(id) }">{{ known(id) ? '已解锁' : '待研究' }}</small>
          </button>
        </div>
        <p v-if="pattern.practice">此处使用试法庭专用法杖。带入冒险时，请选用至少 {{ pattern.ids.length }} 槽的顺序法杖，检查法力和实际施放顺序。</p>
        <p v-if="combo.missing.length">还需研究 {{ combo.missing.join('、') }}。可点击上方织式查看属性和研究条件。</p>
        <p v-else-if="!pattern.practice">法术已集齐。前往出发准备，选择学徒法杖，按上面的顺序装配。</p>
        <GameButton label="试射这组法术" icon="arcane" @click="trySpells(pattern.ids, combo.wand)" />
        <GameButton v-if="combo.missing.length" variant="gold" label="前往研究台" icon="research" @click="go('/workshop/research')" />
        <GameButton v-else variant="primary" label="前往装配" icon="start" @click="go('/adventure/prepare')" />
      </section>
      <CastSequence :key="choice" class="margin-notes" :preview="combo.preview" />
    </template>

    <template v-else-if="mode === 'wands'">
      <aside class="ribbon" ref="collection" @keydown="focusChoice($event, '.book-item')">
        <h3>我的收藏 · {{ wands.length }}</h3>
        <button v-for="entry in wands" :key="entry.item.instanceId" class="book-item" :data-instance="entry.item.instanceId"
                :aria-pressed="entry.item.instanceId === active?.item.instanceId" @click="wandId = entry.item.instanceId; revealChapter(chapter)">
          <WandIcon :id="entry.wand.id" :archetype="wandArt(entry.wand.name)" class="wand-small" />
          <span><strong>{{ entry.serial }} · {{ entry.wand.name }}</strong>
            <small>{{ entry.item.source === 'loot' ? '胜利带出' : '常备' }} · {{ entry.wand.capacity }} 槽</small>
          </span>
          <small v-if="entry.item.instanceId === profile.selectedWandInstanceId" class="trailing jade">出战</small>
        </button>
        <p class="spaced">胜利后可以带出本局拾取的法杖。仅保留你已研究且不重复的法术。</p>
      </aside>
      <section v-if="active" class="leaf" ref="chapter" tabindex="-1" aria-label="法杖详情">
        <div class="book-lead">
          <WandIcon :id="active.wand.id" :archetype="wandArt(active.wand.name)" class="book-wand" />
          <div>
            <h2 aria-live="polite">{{ active.wand.name }}</h2>
            <p>{{ active.wand.shuffle ? "装填时洗牌" : "按槽位顺序施法" }} · 每次抽 {{ active.wand.spellsPerCast }} 张</p>
            <p>常驻 · {{ alwaysCastLabel }}</p>
          </div>
        </div>
        <div class="book-line">
          <span>法力 <b>{{ active.wand.manaMax }}</b></span><span>每秒回复 <b>{{ +active.wand.manaRegen.toFixed(2) }}</b></span>
          <span>施法 <b>{{ +active.wand.castDelay.toFixed(3) }} 秒</b></span><span>充能 <b>{{ +active.wand.rechargeTime.toFixed(3) }} 秒</b></span>
        </div>
        <ItemRecord :profile="profile" :subject="active.item" :serial="active.serial" />
        <h3 class="spaced">当前装配 · {{ active.item.slots.length }} 槽</h3>
        <div class="sequence">
          <button v-for="(id, i) in active.item.slots" :key="i" :disabled="!id" @click="id && readSpell(id)">
            <span>{{ i+1 }}</span><img v-if="id" :src="icon(id)" alt="" /><HubIcon v-else name="plus" :size="22" />
            <strong>{{ id ? SPELLS[id]?.name : "空槽" }}</strong>
          </button>
        </div>
        <p>法力与回蓝包含天赋加成。要换杖或调整槽位，请在出发准备中操作。</p>
        <GameButton label="试射这把法杖" icon="arcane" @click="trySpells(active.item.slots, active.wand)" />
        <GameButton label="前往装配" variant="gold" icon="start" @click="go('/adventure/prepare')" />
      </section>
      <CastSequence v-if="active" :key="active.item.instanceId" class="margin-notes" :preview="previewLoadout(active.wand, active.item.slots)" />
      <section v-else class="leaf">
        <WorkshopArt item="wand-rack" class="chapter-art" />
        <h2>收藏中暂无可用的法杖。</h2>
        <GameButton label="返回大厅" icon="back" @click="go('/menu')" />
      </section>
    </template>

    <SpellIndex v-else :profile="profile" :mode="mode" :title="tabs.find(t => t[0] === mode)?.[1] ?? '织式'" />
  </BookPage>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import WorkshopArt from "../components/WorkshopArt.vue";
import { SPELLS } from "@spellweft/game-data";
import { spellIconUrl } from "../../game/spellIcons";
import WandIcon from "../../ui/WandIcon.vue";
import GameButton from "../components/GameButton.vue";
import HubIcon from "../components/HubIcon.vue";
import { focusChoice, revealChapter } from "../components/codex/choiceKeys";
import SpellIndex from "../components/codex/SpellIndex.vue";
import BookPage from "../components/codex/BookPage.vue";
import ItemRecord from "../components/records/ItemRecord.vue";
import { takeRecordPage } from "../components/records/links";
import { wandArt } from "../components/records/ledger";
import CastSequence from "../components/wand/CastSequence.vue";
import { openingWand, previewLoadout } from "../components/wand/loadout";
import { SPELL_VIEWS, wandById } from "../data/content";
import { patterns, readPattern } from "../data/codex";
import { permanentBonuses } from "../adapters/progressionAdapter";
import { navigateTo as go } from "../state/navigation";
import { readSpell, trySpells } from "../state/trySpell";
import { hub } from "../state/hubStore";

type Mode = "index" | "spells" | "modifiers" | "triggers" | "wands";
const props = defineProps<{ mode: Mode }>();
const tabs = [["index", "组合手记"], ["spells", "投射物"], ["modifiers", "修正与多重"], ["triggers", "触发器"], ["wands", "法杖收藏"]];
const profile = computed(() => hub.profile!);
const library = computed(() => profile.value.meta.library.unlocked);
const known = (id: string) => library.value.includes(id);
const icon = (id: string) => spellIconUrl(id, SPELLS[id]?.kind);
const choice = ref(0);
const pattern = computed(() => patterns[choice.value]);
const combo = computed(() => readPattern(profile.value, pattern.value));
const bookmark = props.mode === "wands" && hub.profile ? takeRecordPage(hub.profile, "wands") : undefined;
const wandId = ref(bookmark?.id ?? "");
const wands = computed(() => (profile.value.wandCollection?.instances ?? []).map((item, index) => ({
  item, serial: index + 1, wand: openingWand(wandById(item.templateId, profile.value), permanentBonuses(profile.value)),
})));
const active = computed(() => wands.value.find(({ item }) => item.instanceId === (wandId.value || profile.value.selectedWandInstanceId)) ?? wands.value[0]);

const alwaysCastLabel = computed(() => {
  const cards = active.value?.wand.alwaysCast ?? [];
  return cards.flatMap(id => id ? [SPELLS[id]?.name] : []).join("、") || "无";
});

const chapter = ref<HTMLElement>();
const collection = ref<HTMLElement>();
onMounted(() => {
  if (!bookmark) return;
  const selected = collection.value?.querySelector<HTMLButtonElement>('[aria-pressed="true"]');
  selected?.focus({ preventScroll: true });
  selected?.scrollIntoView({ block: "nearest", inline: "nearest" });
  void revealChapter(chapter.value);
});
</script>

<style scoped>
.wand-small { width: 2.2em; flex: none; }
.book-lead .book-wand { width: clamp(60px, 8vw, 112px); }
.sequence { display: flex; flex-wrap: wrap; gap: 10px; margin: 16px 0; }
.sequence button {
  cursor: pointer; min-width: 84px; padding: 8px 13px 13px; display: grid; place-items: center; gap: 5px;
  border: 0; border-top: 1px solid var(--line-gold); border-bottom: 2px solid var(--line);
  background: radial-gradient(ellipse at 50% 20%, #38575a85, #0b212c); flex: 1; max-width: 148px;
}
.sequence button:enabled:hover { border-color: var(--jade); color: var(--jade); }
.sequence button:disabled { cursor: default; opacity: .58; }
.sequence span { justify-self: start; font: italic 1.12em var(--serif); color: var(--gold); }
.sequence img { width: clamp(40px, 6vh, 64px); aspect-ratio: 1; object-fit: contain; }
@media (max-width: 1000px) {
  .sequence { gap: .5em; }
  .sequence button { min-width: min(5.2em, 100%); padding: .5em; }
}
</style>
