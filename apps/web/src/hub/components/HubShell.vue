<template>
  <div class="hub-shell" :class="shellClass">
    <slot name="backdrop" />

    <div class="hub-ui">
      <header class="hub-topbar">
        <button type="button" class="logo-button" aria-label="返回遗迹大厅" @click="go('/menu')">
          <LogoMark />
        </button>

        <div class="topbar-center">
          <span v-if="centerStatus" class="save-state" :class="centerStatus.tone">
            <span class="dot" />{{ centerStatus.text }}
          </span>
        </div>

        <div v-if="profile" class="profile-tools">
          <button type="button" class="profile-chip" title="织者档案"
                  :aria-current="nav.path === '/profile' ? 'page' : undefined" @click="go('/profile')">
            <WeaverCameo class="avatar" :character="characterById(profile.selectedCharacterId)" />
            <span class="profile-ident">
              <span class="profile-name">{{ profile.nickname }}</span>
              <span class="profile-sub">
                {{ profile.accountMode === "cloud" ? "账号档案" : "本地档案" }} · Lv.{{ profile.meta.talents.level }}
              </span>
            </span>
            <span class="profile-resources">
              <ResourceCounter :value="profile.meta.resources.wallet['mana-crystal']" icon="gem" description="魔晶" />
              <ResourceCounter :value="profile.meta.resources.wallet.ore" icon="ore" description="矿石" />
              <ResourceCounter :value="profile.meta.resources.wallet['special-crystal']" icon="shard" description="特殊结晶" />
            </span>
          </button>
          <button type="button" class="profile-gear" aria-label="打开设置" title="设置"
                  :aria-current="nav.path === '/settings' ? 'page' : undefined" @click="go('/settings')">
            <HubIcon name="settings" :size="18" />
          </button>
        </div>

        <button v-else type="button" class="profile-chip" @click="go('/login')">
          <span class="avatar"><img :src="WIZARD_SRC" alt="" /></span>
          <span class="profile-ident">
            <span class="profile-name">未登录</span>
            <span class="profile-sub">前往登录</span>
          </span>
        </button>
      </header>

      <main class="hub-main">
        <slot />
      </main>

      <footer class="hub-footer">
        <div class="footer-left">
          <span class="breadcrumb">{{ breadcrumb }}</span>
          <span class="footer-sep" />
          <button type="button" class="footer-link" @click="go('/settings')">
            <HubIcon name="settings" :size="13" />设置
          </button>
          <button type="button" class="footer-link" aria-haspopup="dialog" @click="showHelp">
            <HubIcon name="help" :size="13" />帮助
          </button>
        </div>
        <div class="footer-right">
          <span v-if="hub.save.state !== 'idle'" class="footer-save" role="status" :class="hub.save.state">
            {{ hub.save.state === "saving" ? "正在记录档案…" : hub.save.state === "saved" ? "档案已记录" : hub.save.message }}
          </span>
          <span v-if="hub.save.state !== 'idle'" class="footer-sep" />
          <span v-if="nav.path !== '/menu'" class="footer-hint"><kbd>Esc</kbd> 返回上一级</span>
          <span v-else class="footer-hint"><kbd>↑</kbd><kbd>↓</kbd> 选择入口</span>
        </div>
      </footer>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from "vue";
import HubIcon from "./HubIcon.vue";
import WeaverCameo from "./characters/WeaverCameo.vue";
import { characterById } from "../data/content";
import LogoMark from "./LogoMark.vue";
import ResourceCounter from "./ResourceCounter.vue";
import { hub } from "../state/hubStore";
import { nav, navigateTo, openModal } from "../state/navigation";
import { resolvePage, type ScreenKey } from "../state/routes";
import { playHubSound } from "../state/hubAudio";

defineProps<{ centerStatus?: { text: string; tone: string } | null }>();

const profile = computed(() => hub.profile);
const WIZARD_SRC = "/assets/art/library/icons/mage-avatar.png";

const screenNames: Record<ScreenKey, string> = {
  login: "登录", menu: "遗迹大厅", prepare: "遗迹大厅 · 出发准备", game: "遗迹 · 冒险中",
  characters: "角色", skills: "角色 · 技能树", talents: "全局天赋",
  workshop: "魔法工坊", grimoire: "法术图鉴", journal: "冒险日志",
  settings: "设置", profile: "织者档案",
};
const sectionNames: Partial<Record<ScreenKey, Record<string, string>>> = {
  workshop: { relics: "遗物工坊", research: "研究台", spells: "永久法术", storage: "仓库", facilities: "设施" },
  grimoire: { spells: "投射物", modifiers: "修正与多重", triggers: "触发器", wands: "法杖收藏" },
  journal: { daily: "每日委托", records: "终身战绩", quests: "任务", achievements: "成就", history: "历史", exploration: "区域与敌人", bestiary: "生灵图鉴" },
};

const breadcrumb = computed(() => {
  const { screen, mode } = resolvePage(nav.path);
  const section = mode && sectionNames[screen]?.[mode];
  return section ? screenNames[screen] + " · " + section : screenNames[screen];
});

const shellClass = computed(() => ({
  "is-booting": hub.phase === "boot",
  "in-hall": nav.path === "/menu",
}));

function go(path: string): void {
  playHubSound("click");
  navigateTo(path);
}

function showHelp(): void {
  playHubSound("click");
  openModal({
    kind: "info",
    title: "遗迹大厅指引",
    message: [
      "在大厅用上下方向键选择入口，按 Enter 确认。点织者名字两侧的箭头可以换人。",
      "在试法庭编排法术，练习施法。准备好后，选「开始冒险」带上法杖出发。",
      "靠近地点按 G 调查，按 M 查看地图。看地图时战斗仍在继续，按 Esc 暂停。",
      "回到大厅后，选「继续冒险」接着上次的旅程。底部快捷入口可直达仓库和研究台。",
    ].join("\n"),
  });
}
</script>
