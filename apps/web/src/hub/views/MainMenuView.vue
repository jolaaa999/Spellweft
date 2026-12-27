<template>
  <HubShell>
    <template #backdrop>
      <HallBackdrop />
      <HubScene mode="menu" :character-id="character.id" :show-character="true" :room="!hallArtEnabled()" />
    </template>

    <div class="menu-layout">
      <nav ref="menu" class="menu-nav" aria-label="主要功能" @keydown="moveFocus">
        <div class="menu-nav-head">
          <span class="eyebrow">The Ruined Hall</span>
          <div class="hall-title">遗迹大厅</div>
        </div>

        <button
          v-for="item in entries"
          :key="item.id"
          type="button"
          class="menu-entry"
          :class="{ 'is-locked': item.disabled, 'is-primary': item.id === 'adventure' }"
          :data-resume-tick="item.id === 'continue' && !session.active ? resumeTick : undefined"
          :disabled="item.disabled"
          :aria-disabled="item.disabled ? 'true' : undefined"
          @mouseenter="!item.disabled && playHubSound('hover')"
          @click="activate(item)"
        >
          <span class="entry-icon"><HubIcon :name="item.icon" :size="22" /></span>
          <span class="entry-body">
            <span class="entry-label">{{ item.label }}</span>
            <span class="entry-sub">{{ item.sub }}</span>
          </span>
          <HubIcon class="entry-chevron" :name="item.disabled ? 'lock' : 'chevron'" :size="15" />
        </button>
      </nav>

      <div class="menu-center">
        <div class="hall-caption" :style="weaverTheme(character)" role="group" aria-label="选择织者">
          <button class="weaver-step prev" type="button" aria-label="上一位织者" @click="cycle(-1)"><HubIcon name="chevron" :size="15" /></button>
          <h1 aria-live="polite" aria-atomic="true"><HubIcon :name="weaverSigil(character)" :size="18" />{{ character.name }} <span>· {{ character.title }}</span></h1>
          <button class="weaver-step" type="button" aria-label="下一位织者" @click="cycle(1)"><HubIcon name="chevron" :size="15" /></button>
        </div>
        <nav class="quickbar" aria-label="快捷入口">
          <button
            v-for="shortcut in shortcuts"
            :key="shortcut.label"
            type="button"
            class="hex"
            :title="shortcut.label"
            @click="go(shortcut.path)"
          >
            <HubIcon :name="shortcut.icon" :size="17" />
            <span class="hex-label">{{ shortcut.label }}</span>
          </button>
        </nav>
      </div>

      <aside class="menu-side" aria-label="冒险与成长">
        <section v-if="saveProblem" class="side-card resume-card" role="status">
          <div class="resume-title">
            <HubIcon name="continue" :size="15" />{{ saveStateHint }}
          </div>
          <div class="resume-stats">
            <span>{{ restorable.detail }}</span>
          </div>
          <div v-if="restorable.state === 'read-error'" class="resume-actions">
            <GameButton label="重新读取冒险" variant="gold" compact :loading="hub.readingAdventureIndex" @click="retryAdventureIndex" />
          </div>
        </section>
        <section v-if="canResume" class="side-card resume-card">
          <div class="resume-title">
            <HubIcon name="continue" :size="15" />{{ session.active ? characterById(session.characterId).name + "的冒险已挂起" : "有存档可以继续" }}
          </div>
          <div class="resume-stats">
            <span v-if="session.active">击杀 <b>{{ summaryKills }}</b></span>
            <span v-if="session.active">停留 <b>{{ summaryTime }}</b></span>
            <span v-if="session.active">药剂 <b>{{ session.potions }}</b></span>
            <span v-if="!session.active">{{ saveLabel }}</span>
          </div>
          <div class="resume-actions">
            <GameButton label="继续冒险" variant="primary" compact icon="start" :sound="false" @click="resume" />
            <GameButton v-if="session.active" label="放弃" variant="ghost" compact @click="requestAbandon" />
          </div>
        </section>

        <!-- 失败原因同样走面向玩家的翻译：内部字段名不进 UI（ISSUE-058 P3） -->
        <p v-if="restoreNotice" class="resume-error" role="alert">{{ restoreNotice }}</p>
        <p v-if="session.restoreError" class="resume-error" role="alert">
          {{ toPlayerFacingRestoreError(session.restoreError) }}
        </p>

        <DailyShortcut v-if="profile" :profile="profile" />
        <GamePanel title="探索足迹" sigil="codex" :framed="false">
          <button type="button" class="region-card" title="查看区域攻略" @click="go('/journal/exploration')">
            <span class="region-art" aria-hidden="true" />
            <span class="region-meta">
              <span class="region-name">{{ regionName }} <HubIcon name="chevron" :size="16" /></span>
              <span class="region-line">
                <span>{{ regionSub }}</span>
                <span class="region-danger">{{ explorationCount }} 处记录</span>
              </span>
            </span>
          </button>
        </GamePanel>

        <GamePanel title="织者成长" sigil="talents" :framed="false">
          <div class="growth-list">
            <button v-for="row in growth" :key="row.path" type="button" class="growth-row" @click="go(row.path)">
              <span class="grow-icon"><HubIcon :name="row.icon" :size="17" /></span>
              <span class="grow-main">
                <span class="grow-label"><span>{{ row.label }}</span><b>{{ row.level }}</b></span>
                <span class="progress" :class="{ gold: row.icon === 'spells' }" aria-hidden="true">
                  <i :style="{ width: Math.min(100, 100 * row.current / Math.max(1, row.total)) + '%' }" />
                </span>
              </span>
              <span class="grow-value">{{ row.points }}</span>
            </button>
          </div>
        </GamePanel>

        <GamePanel title="当前目标" sigil="journal" :framed="false">
          <div v-if="objectives.length" class="objective-list">
            <button v-for="quest in objectives" :key="quest.id" type="button" class="objective-row" @click="go(quest.link)">
              <span class="obj-mark" aria-hidden="true" />
              <span class="obj-main">
                <span class="obj-title">
                  <span>{{ quest.title }}</span>
                  <span class="obj-progress">{{ quest.progress }}/{{ quest.target }}{{ quest.unit }}</span>
                </span>
                <span class="obj-desc">{{ quest.description }}</span>
              </span>
            </button>
          </div>
          <div v-else class="empty-state">
            <HubIcon class="empty-icon" name="achievements" :size="26" />
            <h3>阶段性目标已全部完成</h3>
            <p>继续冒险会解锁新的记录，新的目标会出现在这里。</p>
          </div>
        </GamePanel>
      </aside>
    </div>

    <!-- 读档恢复遮罩：teleport 到 body，盖住 /game 的 canvas 与大厅 UI（ISSUE-058）。
         恢复期间路由仍停在 /menu，大厅视图不卸载，遮罩才不会被一起卸载。 -->
    <RestoreOverlay />
  </HubShell>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import GameButton from "../components/GameButton.vue";
import DailyShortcut from "../daily/DailyShortcut.vue";
import { relicShelf } from "../relics/collection";
import GamePanel from "../components/GamePanel.vue";
import RestoreOverlay from "../components/RestoreOverlay.vue";
import HubIcon from "../components/HubIcon.vue";
import HubScene from "../components/HubScene.vue";
import HallBackdrop from "../components/HallBackdrop.vue";
import { hallArtEnabled } from "../hallLayers";
import HubShell from "../components/HubShell.vue";
import { trySpells } from "../state/trySpell";
import { growthRows, savedTick } from "../components/hallSummary";
import { challengeGoal } from "../components/ascent/atlas";
import { weaverSigil, weaverTheme } from "../components/characters/weaverTheme";
import { CHARACTERS, characterById, SPELL_VIEWS, formatSeconds, questsFor } from "../data/content";
import { biomeLabel } from "../adapters/progressionAdapter";
import { playHubSound } from "../state/hubAudio";
import { characterSkillsPath, nav, navigateTo } from "../state/navigation";
import {
  continueFromSave,
  hub,
  probeRestorableRun,
  retryAdventureIndex,
  requestAbandon,
  resumeCurrentGame,
  selectedCharacter,
  selectCharacter,
  toPlayerFacingRestoreError,
} from "../state/hubStore";

const profile = computed(() => hub.profile);
const session = computed(() => hub.session);
const character = computed(() => selectedCharacter());
function cycle(direction: number) {
  const current = CHARACTERS.findIndex(hero => hero.id === character.value.id);
  const next = CHARACTERS[(current + direction + CHARACTERS.length) % CHARACTERS.length];
  selectCharacter(next.id);
  playHubSound("click");
}
const skillsPath = computed(() => characterSkillsPath(character.value.id));
const growth = computed(() => profile.value ? growthRows(profile.value) : []);
const totalSpells = SPELL_VIEWS.length;

const regionName = computed(() => profile.value?.lastRegion?.label ?? "遗迹大厅");
const regionSub = computed(() => {
  const region = profile.value?.lastRegion;
  return region ? biomeLabel(region.biomeId) + " · 已记录" : "下一站 · 低语森林";
});
const explorationCount = computed(() => Object.keys(profile.value?.exploration ?? {}).length);
const restorable = computed(() => probeRestorableRun());
const resumeTick = computed(() => savedTick(restorable.value));
const saveLabel = computed(() => resumeTick.value !== undefined
  ? "上次冒险 · " + formatSeconds(resumeTick.value / 60) : restorable.value.info);

/** A1：continueFromSave 返回失败时的可感知提示（不假装已开始恢复） */
const restoreNotice = ref("");

/** A2：损坏 / 读取失败 / 版本不兼容必须被明确告知，而不是显示成「暂无存档」 */
const SAVE_STATE_HINT: Partial<Record<ReturnType<typeof probeRestorableRun>["state"], string>> = {
  corrupt: "存档损坏 · 原档已保留",
  restoring: "正在恢复冒险",
  "read-error": "存档读取失败",
  "version-incompatible": "存档版本不兼容",
};

const saveStateHint = computed(() =>
  SAVE_STATE_HINT[restorable.value.state] ?? "暂无进行中的冒险",
);

const sessionActive = computed(() => session.value.active && !session.value.finalized);
const canResume = computed(() => sessionActive.value || (!session.value.active && restorable.value.available));
const saveProblem = computed(() => !canResume.value && !restorable.value.available && restorable.value.state !== "none");
const summaryKills = computed(() => hub.session.summary?.kills ?? 0);
const summaryTime = computed(() => formatSeconds(hub.session.summary?.survivedSeconds ?? 0));
const challenge = computed(() => profile.value && challengeGoal(profile.value));
const objectives = computed(() => {
  if (!profile.value) return [];
  const goals = questsFor(profile.value).filter(quest => quest.progress < quest.target);
  const shelves = relicShelf(profile.value);
  const available = shelves.find(r => r.ready && r.worn) ?? shelves.find(r => r.ready);
  if (available && available.goal && (available.worn || !shelves.some(r => r.rank))) {
    goals.unshift({
      id: "quest.relic", title: available.rank ? "升阶 · " + available.name : "铸造第一件遗物",
      description: available.guardian + "的战果和材料已备齐，前往遗物工坊。",
      progress: available.rank, target: available.goal.rank, unit: "阶", link: "/workshop/relics",
    });
  }
  if (challenge.value) goals.unshift(challenge.value);
  return goals.slice(0, 3);
});

const entries = computed(() => [
  { id: "adventure", label: "开始冒险", sub: challenge.value?.link === "/adventure/prepare" ? challenge.value.title : "选择法杖与装配织式", icon: "start", path: "/adventure/prepare", disabled: false },
  {
    id: "continue",
    label: "继续冒险",
    // 三种真实状态：本标签页有挂起局 / 进程重启但有存档 / 都没有。
    // 旧实现只看内存里的 session.active，刷新后必然落到「暂无」，把能恢复的存档藏起来
    // （ISSUE-20261103-019）。
    sub: sessionActive.value
      ? "挂起的冒险 · " + summaryTime.value
      : canResume.value
        ? saveLabel.value + " · 可继续"
        : saveStateHint.value,
    icon: "continue",
    path: "/game",
    disabled: !canResume.value,
  },
  { id: "trial", label: "试法庭", sub: totalSpells + " 种法术 · 自由编杖试射", icon: "arcane", path: "", disabled: false },
  { id: "characters", label: "角色与技能", sub: character.value.name + " · " + character.value.title, icon: "character", path: "/characters", disabled: false },
  { id: "workshop", label: "魔法工坊", sub: "研究 · 遗物 · 法术库 · 仓库", icon: "workshop", path: "/workshop", disabled: false },
  { id: "grimoire", label: "法术图鉴", sub: totalSpells + " 张织式 · 元素与组合", icon: "grimoire", path: "/grimoire", disabled: false },
  { id: "journal", label: "冒险日志", sub: challenge.value ? "星蚀荣誉 · 远征历史" : "任务 · 成就 · 历史 · 探索", icon: "journal", path: "/journal", disabled: false },
]);

const shortcuts = computed(() => [
  { label: "角色", icon: "character", path: "/characters" },
  { label: "技能", icon: "skills", path: skillsPath.value },
  { label: "天赋", icon: "talents", path: "/talents" },
  { label: "工坊", icon: "workshop", path: "/workshop" },
  { label: "图鉴", icon: "grimoire", path: "/grimoire" },
  { label: "日志", icon: "journal", path: "/journal" },
  { label: "仓库", icon: "storage", path: "/workshop/storage" },
  { label: "研究", icon: "research", path: "/workshop/research" },
]);

const menu = ref<HTMLElement>();
onMounted(() => {
  if (!nav.modal && !hub.restore.active && document.activeElement === document.body) {
    menu.value?.querySelector("button")?.focus({ preventScroll: true });
  }
});

function moveFocus(event: KeyboardEvent): void {
  if (event.altKey || event.ctrlKey || event.metaKey || event.isComposing) return;
  const buttons = menu.value?.querySelectorAll<HTMLButtonElement>("button:enabled");
  if (!buttons?.length || !(event.target instanceof HTMLButtonElement)) return;
  const index = Array.from(buttons).indexOf(event.target);
  if (index < 0) return;
  let next: number;
  switch (event.key) {
    case "ArrowDown": next = (index + 1) % buttons.length; break;
    case "ArrowUp": next = (index + buttons.length - 1) % buttons.length; break;
    case "Home": next = 0; break;
    case "End": next = buttons.length - 1; break;
    default: return;
  }
  event.preventDefault();
  buttons[next]?.focus();
}

function go(path: string): void {
  playHubSound("click");
  navigateTo(path);
}

function activate(item: { id?: string; path: string; disabled?: boolean }): void {
  if (item.disabled) return;
  // 「继续冒险」不是普通跳转：进程重启后必须新建 GameApp 再读档，
  // 只切到 /game 会停在一个没有会话的空壳上。
  if (item.id === "continue") {
    void resume();
    return;
  }
  if (item.id === "trial") {
    playHubSound("confirm");
    trySpells();
    return;
  }
  go(item.path);
}

// 同一标签页里还活着 → 只解冻；进程已重启 → 新建实例读档
async function resume(): Promise<void> {
  playHubSound("confirm");
  restoreNotice.value = "";
  if (sessionActive.value) {
    await resumeCurrentGame();
    return;
  }
  // A1：恢复入口必须给出可感知的结果，不能点了没反应
  const result = continueFromSave();
  if (!result.ok) restoreNotice.value = result.message;
}
</script>
