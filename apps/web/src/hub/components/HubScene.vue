<template>
  <div class="hub-scene" :class="[mode, { 'with-character': showCharacter }]">
    <svg v-if="room" class="scene-back" viewBox="0 0 1920 1080" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      <defs>
        <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#07060f" />
          <stop offset="42%" stop-color="#14102c" />
          <stop offset="74%" stop-color="#241a3d" />
          <stop offset="100%" stop-color="#0c0916" />
        </linearGradient>
        <radialGradient id="archGlow" cx="50%" cy="46%" r="55%">
          <stop offset="0%" stop-color="#8a6bff" stop-opacity=".55" />
          <stop offset="45%" stop-color="#5a3aa8" stop-opacity=".22" />
          <stop offset="100%" stop-color="#120d22" stop-opacity="0" />
        </radialGradient>
        <radialGradient id="moonGlow" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stop-color="#cbb8ff" stop-opacity=".5" />
          <stop offset="60%" stop-color="#7b5bd6" stop-opacity=".12" />
          <stop offset="100%" stop-color="#7b5bd6" stop-opacity="0" />
        </radialGradient>
        <linearGradient id="floor" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#241a35" />
          <stop offset="55%" stop-color="#161023" />
          <stop offset="100%" stop-color="#0a0712" />
        </linearGradient>
        <linearGradient id="gold" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#8c6a34" />
          <stop offset="45%" stop-color="#e7c97e" />
          <stop offset="70%" stop-color="#b78f4a" />
          <stop offset="100%" stop-color="#6d4f24" />
        </linearGradient>
        <linearGradient id="banner" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#3c2263" />
          <stop offset="70%" stop-color="#2a1747" />
          <stop offset="100%" stop-color="#1b0f2f" />
        </linearGradient>
        <linearGradient id="stone" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stop-color="#181226" />
          <stop offset="50%" stop-color="#2a2040" />
          <stop offset="100%" stop-color="#120d1e" />
        </linearGradient>
        <linearGradient id="beam" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#b9a2ff" stop-opacity=".18" />
          <stop offset="100%" stop-color="#b9a2ff" stop-opacity="0" />
        </linearGradient>
        <filter id="softBlur" x="-40%" y="-40%" width="180%" height="180%">
          <feGaussianBlur stdDeviation="18" />
        </filter>
        <filter id="smallBlur" x="-40%" y="-40%" width="180%" height="180%">
          <feGaussianBlur stdDeviation="5" />
        </filter>
      </defs>

      <rect width="1920" height="1080" fill="url(#sky)" />

      <!-- 星尘 -->
      <g class="scene-stars" fill="#cfc3ff">
        <circle v-for="(star, index) in STARS" :key="index" :cx="star.x" :cy="star.y" :r="star.r" :opacity="star.o" />
      </g>

      <!-- 远景月轮 -->
      <circle cx="960" cy="300" r="250" fill="url(#moonGlow)" />
      <circle cx="960" cy="300" r="96" fill="#cfc2ff" opacity=".07" filter="url(#softBlur)" />

      <!-- 主拱门 -->
      <path d="M520 900V458C520 282 700 176 960 176s440 106 440 282v442z" fill="#100b1d" stroke="#4b3a6e" stroke-opacity=".55" stroke-width="2" />
      <path d="M596 900V470c0-150 158-236 364-236s364 86 364 236v430z" fill="url(#archGlow)" />
      <path d="M652 900V486c0-122 136-198 308-198s308 76 308 198v414z" fill="none" stroke="#8b72c9" stroke-opacity=".3" stroke-width="1.4" />
      <path d="M520 458C520 282 700 176 960 176" fill="none" stroke="url(#gold)" stroke-opacity=".45" stroke-width="3" />
      <path d="M1400 458c0-176-180-282-440-282" fill="none" stroke="url(#gold)" stroke-opacity=".28" stroke-width="2" />

      <!-- 拱门内部符文环 -->
      <g class="scene-arch-runes" stroke="#b9a2ff" stroke-opacity=".22" fill="none">
        <ellipse cx="960" cy="520" rx="238" ry="238" />
        <ellipse cx="960" cy="520" rx="204" ry="204" stroke-dasharray="3 13" />
        <path d="M960 282v476M722 520h476M792 352l336 336M1128 352L792 688" stroke-opacity=".1" />
      </g>

      <!-- 侧柱 -->
      <g>
        <rect x="318" y="300" width="92" height="640" fill="url(#stone)" stroke="#4a3a64" stroke-opacity=".4" />
        <rect x="298" y="286" width="132" height="30" fill="#2c2142" stroke="#6b558f" stroke-opacity=".35" />
        <rect x="298" y="900" width="132" height="34" fill="#211931" />
        <rect x="1510" y="300" width="92" height="640" fill="url(#stone)" stroke="#4a3a64" stroke-opacity=".4" />
        <rect x="1490" y="286" width="132" height="30" fill="#2c2142" stroke="#6b558f" stroke-opacity=".35" />
        <rect x="1490" y="900" width="132" height="34" fill="#211931" />
      </g>

      <!-- 破损的侧拱 -->
      <path d="M60 900V600c0-120 92-190 210-190M1860 900V600c0-120-92-190-210-190" fill="none" stroke="#3b2d52" stroke-width="26" stroke-opacity=".5" />
      <path d="M60 900V600c0-120 92-190 210-190M1860 900V600c0-120-92-190-210-190" fill="none" stroke="#6d5790" stroke-width="2" stroke-opacity=".3" />
      <path d="M0 428l150 34-26 120-124-20zM1920 428l-150 34 26 120 124-20z" fill="#1a1229" opacity=".8" />

      <!-- 悬挂旗帜 -->
      <g class="scene-banner left">
        <path d="M246 0h124l-6 344-56 30-56-30z" fill="url(#banner)" stroke="#7a5fa8" stroke-opacity=".4" />
        <path d="M308 74l12 34 36 1-29 22 11 35-30-21-30 21 11-35-29-22 36-1z" fill="none" stroke="#d8bc7c" stroke-opacity=".55" stroke-width="1.6" />
      </g>
      <g class="scene-banner right">
        <path d="M1550 0h124l-6 344-56 30-56-30z" fill="url(#banner)" stroke="#7a5fa8" stroke-opacity=".4" />
        <path d="M1612 74l12 34 36 1-29 22 11 35-30-21-30 21 11-35-29-22 36-1z" fill="none" stroke="#d8bc7c" stroke-opacity=".55" stroke-width="1.6" />
      </g>

      <!-- 光柱 -->
      <path d="M760 176L660 1080h600L1160 176z" fill="url(#beam)" opacity=".55" />
      <path d="M900 176L838 1080h244L1022 176z" fill="url(#beam)" opacity=".35" />

      <!-- 地面 -->
      <path d="M0 872h1920v208H0z" fill="url(#floor)" />
      <path d="M0 872h1920" stroke="#6b558f" stroke-opacity=".35" />
      <g stroke="#8c74b8" stroke-opacity=".13" fill="none">
        <path d="M0 918h1920M0 978h1920M0 1048h1920" />
        <path d="M960 872L120 1080M960 872L520 1080M960 872L760 1080M960 872L960 1080M960 872L1160 1080M960 872L1400 1080M960 872L1800 1080" />
      </g>
      <ellipse cx="960" cy="942" rx="428" ry="92" fill="none" stroke="#c8a860" stroke-opacity=".2" />
      <ellipse cx="960" cy="942" rx="352" ry="74" fill="none" stroke="#c8a860" stroke-opacity=".12" stroke-dasharray="4 12" />

      <!-- 暗角 -->
      <rect width="1920" height="1080" fill="url(#moonGlow)" opacity=".18" />
    </svg>

    <svg v-if="showCharacter && mode === 'menu'" class="hall-stars" aria-hidden="true"
        viewBox="0 0 1920 1080" preserveAspectRatio="xMidYMid slice">
      <g v-for="(spark, i) in SPARKS" :key="i" :transform="spark.t">
        <path :d="spark.d" fill="currentColor" :style="{ animationDelay: (-1.71 * i) + 's' }"/>
      </g>
    </svg>
    <div class="scene-fog" aria-hidden="true" />

    <div v-if="showCharacter" class="scene-character" :class="hero.element" :style="weaverTheme(hero)">
      <span class="staff-glow" aria-hidden="true" />
      <span class="rim-light" aria-hidden="true" />
      <img :key="hero.id" :src="portraitSrc" :alt="hero.name + ' · ' + hero.title" draggable="false" data-testid="hub-hero-portrait" @error="onPortraitError" />
    </div>

    <svg v-if="mode === 'menu' && room" class="scene-front" viewBox="0 0 1920 1080" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      <defs>
        <linearGradient id="deskWood" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#3c2b46" />
          <stop offset="18%" stop-color="#2b1f36" />
          <stop offset="100%" stop-color="#140e1d" />
        </linearGradient>
        <linearGradient id="deskEdge" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#7a5a3c" />
          <stop offset="100%" stop-color="#3a2a22" />
        </linearGradient>
        <linearGradient id="page" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#d9c9a4" />
          <stop offset="100%" stop-color="#a9946e" />
        </linearGradient>
        <radialGradient id="candleGlow" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stop-color="#ffcf86" stop-opacity=".55" />
          <stop offset="100%" stop-color="#ffcf86" stop-opacity="0" />
        </radialGradient>
        <radialGradient id="crystalGlow" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stop-color="#b28cff" stop-opacity=".5" />
          <stop offset="100%" stop-color="#b28cff" stop-opacity="0" />
        </radialGradient>
      </defs>

      <path d="M212 892h1496l152 188H60z" fill="url(#deskWood)" />
      <path d="M212 892h1496" stroke="url(#deskEdge)" stroke-width="7" />
      <path d="M240 908h1440l120 74H120z" fill="#160f21" opacity=".6" />
      <g stroke="#8c6a4a" stroke-opacity=".18">
        <path d="M430 900l-52 180M780 900l-20 180M1140 900l20 180M1490 900l52 180" />
      </g>

      <!-- 左：蜡烛与书堆 -->
      <g class="desk-left">
        <ellipse cx="392" cy="842" rx="118" ry="52" fill="url(#candleGlow)" />
        <rect x="326" y="812" width="118" height="18" rx="6" fill="#8d6a45" />
        <rect x="334" y="792" width="102" height="16" rx="5" fill="#6c4f34" />
        <rect x="344" y="772" width="82" height="14" rx="4" fill="#4c3826" />
        <rect x="414" y="742" width="26" height="62" rx="6" fill="#e3d6b8" />
        <path d="M427 704c13 15 10 30 0 38-10-8-13-23 0-38z" fill="#ffd79a" class="flame" />
        <path d="M427 720c6 8 4 14 0 18-4-4-6-10 0-18z" fill="#fff3cf" class="flame-core" />
        <path d="M268 892c6-40 34-58 78-58s72 18 78 58z" fill="#2a1e33" />
        <path d="M292 860c8-26 30-38 54-38s46 12 54 38" fill="none" stroke="#6f5687" stroke-opacity=".5" />
      </g>

      <!-- 中：摊开的法术书 -->
      <g class="desk-book">
        <ellipse cx="960" cy="968" rx="290" ry="70" fill="#0a0711" opacity=".55" />
        <path d="M700 928c80-28 172-32 260-8 88-24 180-20 260 8-74 44-160 56-260 44-100 12-186 0-260-44z" fill="#3d2c33" />
        <path d="M716 924c78-24 164-26 244-6 80-20 166-18 244 6-70 38-152 48-244 38-92 10-174 0-244-38z" fill="url(#page)" />
        <path d="M960 918v44" stroke="#7c6647" stroke-opacity=".55" />
        <g stroke="#6d5a3c" stroke-opacity=".5" stroke-width="1.3">
          <path d="M770 930c48-12 100-15 152-8M770 944c48-12 100-15 152-8M770 958c40-10 84-13 128-8" />
          <path d="M1038 922c52-7 104-4 152 8M1038 936c52-7 104-4 152 8M1038 950c44-6 88-3 128 8" />
        </g>
        <g class="book-runes" fill="none" stroke="#c9a6ff" stroke-width="1.4" stroke-opacity=".8">
          <circle cx="884" cy="900" r="13" />
          <path d="M884 884v32M868 900h32" />
          <circle cx="1042" cy="896" r="9" />
          <path d="M1033 896l9-8 9 8-9 8z" />
        </g>
      </g>

      <!-- 右：水晶簇与卷轴 -->
      <g class="desk-right">
        <ellipse cx="1528" cy="904" rx="118" ry="50" fill="url(#crystalGlow)" />
        <path d="M1478 892l18-104 26 22 12-56 30 40 22-16 14 114z" fill="#6b4fb0" stroke="#b79cff" stroke-opacity=".55" />
        <path d="M1496 788l18 22 8 82h-38zM1522 750l12 46 6 96h-26zM1564 768l10 32 10 92h-30z" fill="#a887f2" opacity=".55" />
        <path d="M1370 900c52-16 104-16 156 0l-14 18c-44-12-86-12-128 0z" fill="#d9c9a4" opacity=".8" />
        <path d="M1378 884c46-14 92-14 138 0" fill="none" stroke="#8a7452" stroke-opacity=".6" />
      </g>

      <!-- 桌面漂浮尘埃 -->
      <g fill="#e3d4ff" opacity=".55">
        <circle cx="620" cy="828" r="1.6" class="mote m1" />
        <circle cx="1276" cy="812" r="1.3" class="mote m2" />
        <circle cx="1060" cy="852" r="1.1" class="mote m3" />
        <circle cx="840" cy="846" r="1.5" class="mote m4" />
      </g>
    </svg>

    <div class="scene-particles" aria-hidden="true">
      <span v-for="(particle, index) in PARTICLES" :key="index" class="particle" :style="particle" />
    </div>
    <div class="scene-vignette" aria-hidden="true" />
    <div class="scene-grain" aria-hidden="true" />
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from "vue";
import { characterById, DEFAULT_CHARACTER_ID } from "../data/content";
import { weaverTheme } from "./characters/weaverTheme";

const props = withDefaults(
  defineProps<{
    characterId?: string;
    mode?: "menu" | "page";
    showCharacter?: boolean;
    /** false = 只画立绘与氛围层，不画旧 SVG 舞台（PNG 大厅背景在场时使用） */
    room?: boolean;
  }>(),
  {
    mode: "menu",
    characterId: DEFAULT_CHARACTER_ID,
    showCharacter: true,
    // 默认不带 PNG 大厅底图：新复用点若忘了传 room，会与 hallArtEnabled 的 PNG 层叠出双背景
    room: false,
  },
);

const hero = computed(() => characterById(props.characterId));
const failed = ref<string>();
const portraitSrc = computed(() => {
  if (failed.value !== hero.value.id) return hero.value.portrait;
  // 缺图时显示角色自己的元素徽记，不能把别人的立绘当成她。
  if (hero.value.element === "ice") return "/assets/art/library/icons/frost.png";
  if (hero.value.element === "lightning") return "/assets/art/library/icons/lightning.png";
  return "/assets/hub/wizard-purple.png";
});
function onPortraitError(event: Event): void {
  if ((event.currentTarget as HTMLImageElement).getAttribute("src") === hero.value.portrait) failed.value = hero.value.id;
}

/** 固定种子星点：每次渲染位置一致，避免刷新时星空跳动 */
const STARS = Array.from({ length: 64 }, (_, index) => {
  const seed = (index * 9301 + 49297) % 233280;
  const x = 40 + ((seed * 7) % 1840);
  const y = 20 + ((seed * 3) % 700);
  const r = index % 9 === 0 ? 1.7 : index % 4 === 0 ? 1.2 : 0.8;
  return { x, y, r, o: 0.18 + ((index * 13) % 60) / 100 };
});

// 沿用 Visual Reboot 0.2 的固定星位，独立于主角轮换与场景背景。
const SPARKS = Array.from({ length: 5 }, (_, index) => {
  const seed = (index * 5171 + 2311) % 9973;
  const x = 180 + (seed % 1560);
  const y = 60 + ((seed * 3) % 480);
  const s = 0.5 + ((seed % 7) / 10);
  return {
    d: "M0 -18 L4 -4 L18 0 L4 4 L0 18 L-4 4 L-18 0 L-4 -4 Z",
    t: "translate(" + x + " " + y + ") scale(" + s.toFixed(2) + ")",
  };
});

const PARTICLES = Array.from({ length: 18 }, (_, index) => {
  const left = 8 + ((index * 37) % 84);
  const delay = (index * 1.7) % 14;
  const duration = 12 + ((index * 5) % 9);
  const size = 1.5 + ((index * 3) % 5) * 0.7;
  return {
    left: left + "%",
    animationDelay: "-" + delay + "s",
    animationDuration: duration + "s",
    width: size + "px",
    height: size + "px",
  };
});
</script>

<style scoped>
.hall-stars { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; color: #ffe7a8; }
.hall-stars path { opacity: .57; filter: drop-shadow(0 0 5px #d5ab71); }
@media (prefers-reduced-motion: no-preference) {
  .hall-stars path { animation: glimmer 5.8s ease-in-out infinite; }
  @keyframes glimmer { 0%, 100% { opacity: .12; transform: scale(.48); } 43% { opacity: .84; transform: scale(1); } }
}
.scene-character img { animation: weaver-enter .32s ease-out; }
.scene-character.ice .staff-glow { top: 8%; left: 74%; }
.scene-character.lightning .staff-glow {
  left: 2%; top: 7%;
  background: radial-gradient(circle, #fff4a3, #ffb2388f 34%, transparent 71%);
}
.scene-character.ice .rim-light, .scene-character.lightning .rim-light {
  background: radial-gradient(ellipse at 50% 40%, var(--weaver-glow), transparent 68%);
}
@keyframes weaver-enter { from { opacity: .4; transform: translateY(8px); } to { opacity: 1; transform: none; } }
@media (prefers-reduced-motion: reduce) { .scene-character img { animation: none; } }
</style>
