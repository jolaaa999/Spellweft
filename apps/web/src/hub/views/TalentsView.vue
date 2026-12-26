<template>
  <HubShell>
    <template #backdrop><PageBackdrop /></template>

    <div v-if="profile" class="page talents">
      <header class="page-head">
        <div class="page-head-main">
          <button type="button" class="back-btn" title="返回大厅" aria-label="返回大厅" @click="goBack()"><HubIcon name="back" :size="18" /></button>
          <div class="page-titles">
            <h1>全局天赋</h1>
            <p>账号升级可获得天赋点，所有角色共享加成。</p>
          </div>
        </div>
        <div class="page-head-side">
          <div class="page-tabs">
            <button type="button" class="page-tab" @click="goSkills">角色技能树</button>
            <span class="page-tab active" aria-current="page">全局天赋</span>
          </div>
          <div class="point-pill" aria-live="polite"><span>可用天赋点</span><b>{{ availablePoints }}</b></div>
        </div>
      </header>

      <GrowthSpread label="全局天赋" panel="talent-details">
        <template #default="{ reveal }">
            <div class="tree-toolbar">
              <span class="tag gold">账号 Lv.{{ accountLevel }}</span>
              <span class="tag">已点亮 {{ totalRanks }}/{{ totalMaxRanks }} 级</span>
              <span class="tag">共 {{ nodes.length }} 个节点</span>
            </div>

            <div class="talent-branches">
              <section v-for="branch in branches" :key="branch.id" class="talent-branch" :class="branch.id">
                <header class="branch-head">
                  <WorkshopArt :item="branch.id === 'survival' ? 'potion-vial' : branch.id === 'magic' ? 'open-grimoire' : 'rune-slab'" />
                  <div>
                    <h2>{{ branch.name }}</h2>
                    <p>{{ branch.description }}</p>
                  </div>
                </header>
                <div class="branch-nodes" role="group" :aria-label="branch.name" @keydown="focusChoice($event, '.talent-node', 'column')">
                  <button
                    v-for="node in branch.items"
                    :key="node.id"
                    type="button"
                    class="talent-node"
                    :class="{ owned: rankOf(node.id) > 0, maxed: rankOf(node.id) >= node.maxRank, selected: selectedId === node.id }"
                    :aria-pressed="selectedId === node.id" aria-controls="talent-details"
                    @click="selectedId = node.id; reveal()"
                  >
                    <span class="talent-node-top">
                      <img :src="nodeArt(node.id)" alt="" />
                      <span class="talent-name">{{ node.name }}</span>
                      <span class="talent-rank">{{ rankOf(node.id) }}/{{ node.maxRank }}</span>
                    </span>
                    <span class="talent-desc">{{ reserved(node) ? "封印中 · 已有等级保留" : node.description }}</span>
                    <span class="talent-foot">
                      <span class="talent-cost">{{ node.costPerRank }} 点 / 级</span>
                      <span class="talent-req" :class="{ met: levelMet(node) }">需要 Lv.{{ node.requiresLevel }}</span>
                    </span>
                    <span class="talent-bar" aria-hidden="true">
                      <i v-for="rank in node.maxRank" :key="rank" :class="{ lit: rank <= rankOf(node.id) }" />
                    </span>
                  </button>
                </div>
              </section>
            </div>

            <div class="note-box">
              <HubIcon class="note-icon" name="info" :size="14" />
              <span>点亮后自动保存，从下一次新冒险开始生效。每条分支独立，前置按等级累计。</span>
            </div>
        </template>

        <template #detail>
            <GamePanel v-if="selected" :title="branchName(selected.branch) + '天赋'" sigil="talents">
              <div class="detail-hero">
                <img :src="nodeArt(selected.id)" alt="" />
                <div>
                  <h3>{{ selected.name }}</h3>
                  <p>{{ rankOf(selected.id) }} / {{ selected.maxRank }} 级</p>
                </div>
              </div>
              <p class="detail-desc">{{ reserved(selected) ? "此天赋暂不生效。已点亮的等级将保留。" : selected.description }}</p>

              <div class="divider" />
              <div class="detail-section-label">下一级</div>
              <div class="kv"><span>花费</span><b>{{ selected.costPerRank }} 天赋点</b></div>
              <div class="kv"><span>账号等级要求</span><b :class="levelMet(selected) ? 'met' : 'blocked'">Lv.{{ selected.requiresLevel }}</b></div>
              <div v-for="req in selected.requires" :key="req.nodeId" class="kv">
                <span>前置 · {{ nodeName(req.nodeId) }}</span>
                <b :class="rankOf(req.nodeId) >= req.rank ? 'met' : 'blocked'">
                  {{ rankOf(req.nodeId) }}/{{ req.rank }} 级
                </b>
              </div>

              <div class="divider" />
              <GameButton class="allocate"
                :label="reserved(selected) ? '封印中' : rankOf(selected.id) >= selected.maxRank ? '已点满' : '点亮一级'"
                :icon="rankOf(selected.id) >= selected.maxRank ? 'check' : 'plus'"
                :variant="rankOf(selected.id) >= selected.maxRank ? 'ghost' : 'primary'"
                :disabled="!canAllocate(selected)"
                @click="allocate(selected)"
              />
              <p v-if="!canAllocate(selected) && rankOf(selected.id) < selected.maxRank" class="lock-hint">
                {{ lockReason(selected) }}
              </p>
            </GamePanel>

            <GamePanel title="永久加成" sigil="arcane" subtitle="下一局生效" :framed="false">
              <div class="kv"><span>最大生命</span><b>{{ bonuses.maxHealth > 0 ? "+" : "" }}{{ bonuses.maxHealth }}</b></div>
              <div class="kv"><span>最大法力</span><b>{{ bonuses.maxMana > 0 ? "+" : "" }}{{ bonuses.maxMana }}</b></div>
              <div class="kv"><span>法力回复</span><b>{{ bonuses.manaRegen > 0 ? "+" : "" }}{{ bonuses.manaRegen }}/s</b></div>
              <div class="kv"><span>法术伤害</span><b>{{ percent(mods.damageMultiplier) }}</b></div>
              <div class="kv"><span>受到伤害</span><b>{{ percent(mods.damageTakenMultiplier) }}</b></div>
              <div class="kv"><span>移动速度</span><b>{{ percent(mods.moveSpeedMultiplier) }}</b></div>
              <div class="kv"><span>拾取半径</span><b>+{{ mods.pickupRadiusBonus }}</b></div>
            </GamePanel>
        </template>
      </GrowthSpread>
    </div>
  </HubShell>
</template>

<script setup lang="ts">
import { computed, ref } from "vue";
import { focusChoice } from "../components/codex/choiceKeys";
import GrowthSpread from "../components/characters/GrowthSpread.vue";
import { nodeArt } from "../components/characters/nodeArt";
import WorkshopArt from "../components/WorkshopArt.vue";
import GameButton from "../components/GameButton.vue";
import GamePanel from "../components/GamePanel.vue";
import HubIcon from "../components/HubIcon.vue";
import HubShell from "../components/HubShell.vue";
import PageBackdrop from "../components/PageBackdrop.vue";
import { TALENT_TREE, characterById } from "../data/content";
import { combatModifiers, permanentBonuses } from "../adapters/progressionAdapter";
import { availableTalentPoints } from "@spellweft/progression-core";
import { characterSkillsPath, goBack, navigateTo } from "../state/navigation";
import { allocateTalent, flash, hub } from "../state/hubStore";

type TalentNode = (typeof TALENT_TREE)["nodes"][number];

const profile = computed(() => hub.profile!);
const character = computed(() => characterById(profile.value.selectedCharacterId));
const nodes = TALENT_TREE.nodes;
const branches = TALENT_TREE.branches.map(branch => ({
  ...branch, items: nodes.filter(node => node.branch === branch.id).sort((a, b) => a.order - b.order),
}));
const accountLevel = computed(() => profile.value.meta.talents.level);
const availablePoints = computed(() => availableTalentPoints(profile.value.meta.talents));
const totalRanks = computed(() => Object.values(profile.value.meta.talents.ranks).reduce((sum, rank) => sum + rank, 0));
const totalMaxRanks = nodes.reduce((sum, node) => sum + node.maxRank, 0);
const bonuses = computed(() => permanentBonuses(profile.value));
const mods = computed(() => combatModifiers(profile.value));
function percent(multiplier: number): string {
  const delta = Math.round((multiplier - 1) * 1000) / 10;
  return (delta > 0 ? "+" : "") + delta + "%";
}
function reserved(node: TalentNode): boolean {
  return node.effects.some(effect => effect.channel === "stat" && (effect.stat === "luck" || effect.stat === "relicSlots"));
}
const selectedId = ref(nodes[0]?.id ?? "");
const selected = computed(() => nodes.find((node) => node.id === selectedId.value) ?? nodes[0]);

function branchName(id: string): string {
  return branches.find((branch) => branch.id === id)?.name ?? id;
}

function rankOf(id: string): number {
  return profile.value.meta.talents.ranks[id] ?? 0;
}

function levelMet(node: TalentNode): boolean {
  return accountLevel.value >= node.requiresLevel;
}

function canAllocate(node: TalentNode): boolean {
  if (reserved(node)) return false;
  if (rankOf(node.id) >= node.maxRank) return false;
  if (!levelMet(node)) return false;
  if (availablePoints.value < node.costPerRank) return false;
  return node.requires.every((req) => rankOf(req.nodeId) >= req.rank);
}

function lockReason(node: TalentNode): string {
  if (reserved(node)) return "请选择其他天赋。";
  if (!levelMet(node)) return "账号等级不足，继续冒险可提升账号等级。";
  if (availablePoints.value < node.costPerRank) return "天赋点不足。";
  const missing = node.requires.find((req) => rankOf(req.nodeId) < req.rank);
  if (missing) return "需要先把「" + nodeName(missing.nodeId) + "」点到 " + missing.rank + " 级。";
  return "";
}

function nodeName(id: string): string {
  return nodes.find((node) => node.id === id)?.name ?? id;
}

function allocate(node: TalentNode): void {
  if (!canAllocate(node)) return;
  const ok = allocateTalent(node.id);
  if (ok) flash("「" + node.name + "」提升到 " + rankOf(node.id) + " 级", "success");
}

function goSkills(): void {
  navigateTo(characterSkillsPath(character.value.id));
}

</script>

<style scoped>
.talents { font-size: calc(clamp(13px, 1vw, 16px) * var(--ui-scale, 1)); }
.talents .page-head { align-items: center; }
.talents span.page-tab { cursor: default; }
.tree-toolbar, .point-pill, .branch-head, .talent-node-top, .talent-foot, .detail-hero {
  display: flex; align-items: center; gap: .65em;
}
.tree-toolbar { flex-wrap: wrap; margin-bottom: .8em; }
.point-pill { font-size: 1em; color: var(--muted); }
.point-pill b { font: 600 1.85em var(--serif); color: var(--gold-bright); }
.talent-branches {
  display: grid; grid-template-columns: repeat(auto-fit, minmax(min(236px, 100%), 1fr));
  gap: clamp(10px, 1.3vw, 22px); align-items: start;
}
.talent-branch { --tint: var(--sw-jade, #8ce1c5); background: linear-gradient(#0b2532dd, #0718225e); }
.talent-branch.magic { --tint: #cab5f7; }
.talent-branch.exploration { --tint: #f4d192; }
.branch-head {
  min-height: 6em; padding: .6em .75em; border-top: 1px solid var(--tint);
  background:
    radial-gradient(ellipse at 20% 20%, color-mix(in srgb, var(--tint) 16%, transparent), transparent 80%),
    repeating-linear-gradient(125deg, #f8f2dc08 0 1px, transparent 1px 13px);
}
.branch-head .workshop-art { width: clamp(46px, 4.4vw, 80px); filter: drop-shadow(0 4px 4px #0c162ea8); }
.branch-head h2, .detail-hero h3 { margin: 0; font: 600 1.48em var(--display); color: var(--tint, var(--gold-bright)); letter-spacing: .1em; }
.branch-head p, .detail-hero p { margin: .28em 0 0; font-size: max(12px, .93em); color: var(--muted); line-height: 1.5; }
.branch-nodes { display: grid; }
.talent-node {
  position: relative; display: grid; gap: .28em; padding: .75em 1em .82em; text-align: left;
  color: var(--text); cursor: pointer; background: transparent; border: 0;
  border-top: 1px solid var(--sw-rule, #d7b67442);
}
.talent-node:hover { background-color: #a6ebd614; }
.talent-node.selected {
  box-shadow: inset 2px 0 var(--tint);
  background: linear-gradient(100deg, color-mix(in srgb, var(--tint) 20%, transparent), transparent);
}
.talent-node:focus-visible { outline: 2px solid var(--gold-bright); outline-offset: -2px; }
.talent-node-top img { width: 1.96em; height: 1.96em; object-fit: contain; }
.talent-name { font: 600 1.21em var(--display); letter-spacing: .06em; }
.talent-rank { font: 600 1.1em var(--serif); color: var(--gold); margin-left: auto; }
.talent-desc, .talent-foot { font-size: max(12px, .93em); line-height: 1.5; color: var(--muted); }
.talent-foot { justify-content: space-between; }
.talent-req:not(.met), .lock-hint, .kv .blocked { color: var(--sw-warn, #ff9a80); }
.talent-bar { display: flex; gap: 4px; margin-top: .24em; }
.talent-bar i { flex: 1; height: 3px; border-radius: 1px; background: #8ab3b335; }
.talent-bar .lit { background: var(--tint); }
.maxed .talent-name, .owned .talent-rank { color: var(--tint); }
.detail-hero { gap: 1em; }
.detail-hero img { height: 3.4em; width: 3.4em; object-fit: contain; }
.detail-desc, .lock-hint { line-height: 1.65; font-size: max(12px, .96em); margin: .8em 0 0; }
.detail-desc { color: var(--muted); }
.detail-section-label { font: 600 1.08em var(--display); color: var(--gold); margin-bottom: .36em; }
.kv .met { color: var(--sw-jade, #8ce1c5); }
.allocate { width: 100%; justify-content: center; }
.note-box { margin-top: 1em; }
@media (max-width: 980px) {
  .talents .page-titles p { display: none; }
  .talents .page-head, .talents .page-head-side { flex-wrap: wrap; gap: 9px; }
}
@media (max-width: 560px) {
  .talents .page-head-side { max-width: 100%; }
  .talents .page-tab { padding: 6px 8px; }
  .talents .point-pill b { font-size: 1.46em; }
}
</style>
