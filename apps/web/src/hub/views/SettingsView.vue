<template>
  <HubShell>
    <template #backdrop><PageBackdrop /></template>

    <div v-if="profile" class="page account-page">
      <header class="page-head">
        <div class="page-head-main">
          <button type="button" class="back-btn" title="返回" aria-label="返回" @click="goBack()"><HubIcon name="back" :size="18" /></button>
          <div class="page-titles">
            <div class="page-kicker">Settings</div>
            <h1>设置</h1>
            <p>设置会立即生效，保存到当前档案后下次仍会沿用。</p>
          </div>
        </div>
        <div class="page-head-side">
          <span class="save-state" :class="hub.save.state" role="status">
            <span class="dot" />{{ saveStateLabel[hub.save.state] }}
          </span>
        </div>
      </header>

      <div class="page-body">
        <div class="settings-grid">
          <GamePanel class="settings-volume" title="音频" sigil="volume" :framed="false">
            <div class="field">
              <label class="field-label" for="volume">
                <span>主音量</span>
                <span class="field-value">{{ Math.round(volume * 100) }}%</span>
              </label>
              <WorkshopArt class="audio-art" item="celestial-model" />
              <input id="volume" :value="volume" type="range" :style="{ '--level': volume * 100 + '%' }" min="0" max="1" step="0.01" @input="applyVolume"
                     :aria-valuetext="volume === 0 ? '静音' : Math.round(volume * 100) + '%'" />
              <span class="field-hint">大厅、试法庭和战斗共用主音量。</span>
              <button class="audio-switch" type="button" :aria-pressed="volume === 0" @click="toggleMute">
                <HubIcon name="volume" :size="16" />
                {{ volume === 0 ? '恢复声音' : '静音' }}
              </button>
            </div>
            <div class="mix-controls">
              <div v-for="track in tracks" :key="track.key" class="mix-track">
                <label class="mix-label" :for="track.key">
                  <span>{{ track.label }}</span>
                  <span>{{ mix[track.key] === 0 ? '关闭' : Math.round(100 * mix[track.key]) + '%' }}</span>
                </label>
                <input type="range" :id="track.key" min="0" max="1" step="0.01" :value="mix[track.key]"
                       :style="{ '--level': mix[track.key] * 100 + '%' }"
                       :aria-valuetext="mix[track.key] === 0 ? '关闭' : Math.round(mix[track.key] * 100) + '%'"
                       @input="adjustMix(track.key, $event)" />
              </div>
              <button type="button" class="mix-reset" :disabled="defaultMix" @click="updateSettings(DEFAULT_MIX)">
                恢复默认配比
              </button>
            </div>
            <div class="note-box">
              <HubIcon class="note-icon" name="info" :size="14" />
              <span>切换到其他标签页或最小化时，游戏会自动静音。</span>
            </div>
          </GamePanel>

          <GamePanel class="settings-display" title="画面与节奏" sigil="arcane" :framed="false">
            <div class="field">
              <span class="field-label"><span>画质</span><span class="field-value">{{ qualityLabel }}</span></span>
              <div class="segmented" role="group" aria-label="画质">
                <button v-for="option in qualityOptions" :key="option.id" type="button" :aria-pressed="profile.settings.quality === option.id"
                        :class="{ active: profile.settings.quality === option.id }" @click="setQuality(option.id)">
                  {{ option.label }}
                </button>
              </div>
              <span class="field-hint">画面卡顿时可以调低画质，减少渲染负担。</span>
            </div>

            <div class="field">
              <span class="field-label">战斗节奏</span>
              <div class="segmented" role="group" aria-label="战斗节奏">
                <button v-for="speed in rates" :key="speed" type="button" :data-battle-rate="speed"
                        :aria-pressed="battleRate(profile.settings.battleRate) === speed"
                        :class="{ active: battleRate(profile.settings.battleRate) === speed }" @click="setRate(speed)">
                  {{ speed === 1 ? "原速" : speed === .9 ? "从容" : "舒缓" }} {{ Math.round(speed * 100) }}%
                </button>
              </div>
              <span class="field-hint">同步调整冒险中的移动、施法、出招与计时。奖励和誓约按局内时间计算。</span>
            </div>
            <div class="field">
              <span class="field-label">法术表现</span>
              <div class="segmented" role="group" aria-label="法术表现">
                <button v-for="option in flairOptions" :key="option.id" type="button"
                        :aria-pressed="flair === option.id" :data-flair="option.id"
                        :class="{ active: flair === option.id }" @click="setFlair(option.id)">{{ option.label }}</button>
              </div>
              <span class="field-hint">{{ flairOptions.find(option => option.id === flair)?.hint }}</span>
            </div>
            <div class="field">
              <span class="field-label">引路萤火</span>
              <div class="segmented" role="group" aria-label="引路萤火">
                <button v-for="option in guideOptions" :key="option.id" type="button"
                        :aria-pressed="guide === option.id" :data-guide="option.id"
                        :class="{ active: guide === option.id }" @click="setGuide(option.id)">{{ option.label }}</button>
              </div>
              <span class="field-hint">{{ guideOptions.find(option => option.id === guide)?.hint }}</span>
            </div>

            <div class="field">
              <span class="field-label"><span>界面缩放</span><span class="field-value">{{ Math.round(profile.settings.uiScale * 100) }}%</span></span>
              <div class="segmented" role="group" aria-label="界面缩放">
                <button v-for="scale in scaleOptions" :key="scale" type="button" :aria-pressed="isCurrentScale(scale)"
                        :class="{ active: isCurrentScale(scale) }" @click="setScale(scale)">
                  {{ Math.round(scale * 100) }}%
                </button>
              </div>
            </div>

            <div class="field">
              <span class="field-label"><span>全屏</span><span class="field-value">{{ fullscreen ? "已全屏" : "窗口模式" }}</span></span>
              <GameButton :label="fullscreen ? '退出全屏' : '进入全屏'" icon="expand" :loading="changingFullscreen" :sound="false" compact @click="toggleFullscreen" />
              <span class="field-hint">按 Esc 可退出全屏。</span>
            </div>
          </GamePanel>

          <GamePanel class="settings-controls" title="操作" sigil="star" :framed="false">
            <div class="control-list">
              <div v-for="control in controls" :key="control.label" class="control-row">
                <span>{{ control.label }}</span>
                <span class="control-keys"><kbd v-for="key in control.keys" :key="key" class="keycap">{{ key }}</kbd></span>
              </div>
            </div>
            <div class="note-box">
              <HubIcon class="note-icon" name="info" :size="14" />
              <span>打开地图时战斗仍在继续。需要停下来调整法杖时，按 Esc。</span>
            </div>
          </GamePanel>

          <GamePanel class="settings-account" title="账号与档案" sigil="user" :framed="false">
            <div class="settings-identity">
              <div class="kv"><span>昵称</span><b>{{ profile.nickname }}</b></div>
              <div class="kv"><span>档案模式</span><b>{{ profile.accountMode === "cloud" ? "账号档案（进度保存在本机）" : "本地单机档案" }}</b></div>
              <div class="kv"><span>保存位置</span><b>当前浏览器</b></div>
              <div class="kv"><span>最近保存</span><b>{{ saveTimeLabel(hub.save) }}</b></div>
            </div>
            <div class="account-actions">
              <GameButton label="查看档案" icon="user" @click="navigateTo('/profile')" />
              <GameButton label="退出当前档案" variant="danger" icon="back" @click="requestLogout" />
            </div>
          </GamePanel>
        </div>
      </div>
    </div>
  </HubShell>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import GamePanel from "../components/GamePanel.vue";
import WorkshopArt from "../components/WorkshopArt.vue";
import { saveStateLabel, saveTimeLabel } from "../components/hallSummary";
import GameButton from "../components/GameButton.vue";
import HubIcon from "../components/HubIcon.vue";
import HubShell from "../components/HubShell.vue";
import PageBackdrop from "../components/PageBackdrop.vue";
import { playHubSound } from "../state/hubAudio";
import { DEFAULT_SETTINGS } from "../data/content";
import { battleMix, DEFAULT_MIX, type BattleMix } from "../../audio/pageAudio";
import { battleRate, guideMode, spellFlair, type GuideMode, type SpellFlair, type BattleRate } from "../../game/fieldPreferences";
import { goBack, navigateTo } from "../state/navigation";
import { flash, hub, requestLogout, updateSettings } from "../state/hubStore";

const profile = computed(() => hub.profile!);
const volume = computed(() => profile.value.settings.masterVolume);
const tracks = [
  { key: "sfxVolume", label: "战斗音效" },
  { key: "musicVolume", label: "背景音乐" },
] as const;
const mix = computed(() => battleMix(profile.value.settings));
const defaultMix = computed(() => tracks.every(({key}) => mix.value[key] === DEFAULT_MIX[key]));
function adjustMix(key: keyof BattleMix, event: Event) {
  const value = (event.target as HTMLInputElement).valueAsNumber;
  if (Number.isFinite(value)) updateSettings({ [key]: value });
}
let audibleVolume = volume.value > 0 ? volume.value : DEFAULT_SETTINGS.masterVolume;
const fullscreen = ref(typeof document !== "undefined" && Boolean(document.fullscreenElement));
const changingFullscreen = ref(false);

const qualityOptions = [
  { id: "low" as const, label: "低" },
  { id: "medium" as const, label: "中" },
  { id: "high" as const, label: "高" },
];
const flairOptions = [
  { id: "soft", label: "柔和", hint: "只留短尾、弹芯与必要的命中火星，保留敌方预警。" },
  { id: "full", label: "标准", hint: "近身收敛光晕，弹道清楚，命中时碎屑短促散开。" },
  { id: "vivid", label: "绚丽", hint: "命中和连携时增强粒子，弹幕密集时减少装饰。" },
] as const;
const rates: readonly BattleRate[] = [.8,.9,1];
function setRate(next: BattleRate) {
  playHubSound("click");
  updateSettings({ battleRate: next });
}
const guideOptions = [
  { id: "none", label: "关闭", hint: "仅保留地图和罗盘指引。" },
  { id: "tracked", label: "仅追踪", hint: "在地图选中猎场、机关或中继门后显示路标。" },
  { id: "auto", label: "自动", hint: "按路线照亮下一步，战斗预警时收起。" },
] as const;
const flair = computed(() => spellFlair(profile.value.settings.spellFlair));
const guide = computed(() => guideMode(profile.value.settings.guideMode));
function setFlair(value: SpellFlair) {
  playHubSound("click");
  updateSettings({spellFlair: value});
}
function setGuide(value: GuideMode) {
  playHubSound("click");
  updateSettings({guideMode: value});
}
const scaleOptions = [0.9, 1, 1.1];
const qualityLabel = computed(() => qualityOptions.find((option) => option.id === profile.value.settings.quality)?.label ?? "高");
function isCurrentScale(scale: number) {
  return Math.abs(profile.value.settings.uiScale - scale) < 0.001;
}

const controls = [
  { label: "移动", keys: ["W", "A", "S", "D"] },
  { label: "切换自动与手动瞄准", keys: ["F"] },
  { label: "手动施法", keys: ["按住鼠标左键"] },
  { label: "角色技能", keys: ["E", "Q"] },
  { label: "调查地点", keys: ["G"] },
  { label: "祭坛领取 / 引战", keys: ["Z", "X"] },
  { label: "查看地图", keys: ["M"] },
  { label: "升级选择", keys: ["1", "2", "3"] },
  { label: "切换镜头", keys: ["C"] },
  { label: "治疗药剂", keys: ["H"] },
  { label: "打开 / 收起背包", keys: ["Tab"] },
  { label: "暂停 / 继续", keys: ["Esc"] },
  { label: "冲刺", keys: ["Space", "Shift"] },
];

function setQuality(quality: "low" | "medium" | "high"): void {
  playHubSound("click");
  updateSettings({ quality });
}

function setScale(scale: number): void {
  playHubSound("click");
  updateSettings({ uiScale: scale });
}

function applyVolume(event: Event): void {
  const value = (event.target as HTMLInputElement).valueAsNumber;
  if (!Number.isFinite(value)) return;
  if (value > 0) audibleVolume = value;
  updateSettings({ masterVolume: value });
}

function toggleMute(): void {
  if (volume.value > 0) {
    audibleVolume = volume.value;
    updateSettings({ masterVolume: 0 });
  } else {
    updateSettings({ masterVolume: audibleVolume });
    playHubSound("click");
  }
}

async function toggleFullscreen(): Promise<void> {
  if (changingFullscreen.value) return;
  changingFullscreen.value = true;
  playHubSound("click");
  try {
    if (document.fullscreenElement) {
      await document.exitFullscreen();
    } else {
      await document.documentElement.requestFullscreen();
    }
  } catch {
    flash("未能切换全屏，请检查浏览器的全屏权限。", "error");
  } finally {
    changingFullscreen.value = false;
  }
}

function onFullscreenChange(): void {
  fullscreen.value = Boolean(document.fullscreenElement);
}

onMounted(() => {
  document.addEventListener("fullscreenchange", onFullscreenChange);
});
onBeforeUnmount(() => {
  document.removeEventListener("fullscreenchange", onFullscreenChange);
});
</script>
