<template>
  <svg viewBox="0 0 200 200" aria-hidden="true" class="spirit-art" :class="{ alive }">
    <defs>
      <radialGradient :id="uid + 'fur'" cx=".34" cy=".23" r=".8">
        <stop stop-color="#ffffec" /><stop offset=".24" :stop-color="ink.tint" />
        <stop offset=".63" :stop-color="ink.accent" /><stop offset="1" :stop-color="ink.shadow" />
      </radialGradient>
      <linearGradient :id="uid + 'wing'" x2=".3" y2="1">
        <stop :stop-color="ink.tint" /><stop offset=".54" :stop-color="ink.accent" />
        <stop offset="1" :stop-color="ink.shadow" />
      </linearGradient>
      <linearGradient :id="uid + 'cream'" x2=".16" y2="1">
        <stop stop-color="#fffce8" /><stop offset=".52" stop-color="#fff7e4" /><stop offset="1" :stop-color="ink.tint" />
      </linearGradient>
      <linearGradient :id="uid + 'gold'" x2=".5" y2="1">
        <stop stop-color="#fffaaf" /><stop offset=".56" stop-color="#fbd77d" /><stop offset="1" stop-color="#cb813a" />
      </linearGradient>
      <linearGradient :id="uid + 'eye'" x2=".2" y2="1">
        <stop stop-color="#1a122d" /><stop offset=".55" stop-color="#2a264b" /><stop offset=".92" :stop-color="ink.accent" />
      </linearGradient>
    </defs>
    <g :stroke="ink.shadow" stroke-width="2" stroke-linejoin="round" stroke-linecap="round">
      <!-- 尾巴、翼膜与羽片分层，给不同星灵独立轮廓。 -->
      <g v-if="id === 'dew'" class="tail">
        <path :fill="paint('fur')" d="M110 150Q144 157 154 139C163 120 146 117 167 93Q175 83 174 71C201 100 190 119 182 126Q183 172 123 173Z"/>
        <path :fill="ink.tint" stroke="none" d="M172 94q-20 24 1 24q13-5 3-31Z"/>
        <path d="M176 95q6 12-1 17" stroke="#e3fff7" fill="none" stroke-width="4"/>
        <circle cx="191" cy="71" r="4" :fill="ink.tint" stroke="none"/>
      </g>
      <g v-else-if="id === 'ember'" class="tail">
        <path :fill="paint('wing')" d="M97 158C141 155 128 133 135 111Q135 125 142 125C153 96 192 96 171 53Q209 88 181 124L193 114C192 161 157 184 109 170Z"/>
        <path :fill="paint('cream')" stroke="none" d="M144 122Q166 102 173 72Q198 96 167 133L164 116L151 135L154 121Z"/>
        <path d="M133 159q31 0 47-21" fill="none" stroke="#ffc87d" stroke-width="4"/>
      </g>
      <g v-else-if="id === 'gale'">
        <path :fill="paint('wing')" d="M84 132C49 142 22 114 6 92Q4 123 25 129L15 127Q24 147 42 146L33 149Q54 163 76 151Z"/>
        <path :fill="paint('fur')" d="M94 141Q138 120 142 98Q148 85 186 66C192 94 178 109 172 113L190 105Q186 137 160 144L173 144Q139 168 110 148Z"/>
        <path :fill="paint('cream')" stroke="none" d="M143 127Q172 97 181 79Q179 111 143 127M149 134L180 118Q175 130 149 134M58 142L14 109Q35 140 58 142"/>
        <path :fill="paint('wing')" d="M92 151Q89 174 66 183Q90 185 99 173Q107 185 128 188Q113 173 107 148Z"/>
      </g>
      <g v-else>
        <path class="tail" :fill="paint('fur')" d="M72 146Q107 188 151 162Q170 150 172 128L166 111L182 119L185 134L180 130C183 187 87 201 57 163Z"/>
        <path :fill="paint('gold')" d="M163 124L173 107L184 126L176 141Z"/>
        <g v-for="side in sides" :key="side" :transform="side">
          <path :fill="paint('wing')" d="M66 141C33 138 43 98 8 83Q25 110 10 142Q25 129 35 153Q45 142 68 155Z"/>
          <path d="M41 132L16 96L26 133M14 135L21 111" fill="none" stroke="#ffe5a1" stroke-width="2"/>
          <path :fill="paint('gold')" d="M9 94L5 80L17 87L15 99Z"/>
        </g>
      </g>

      <path :fill="paint('wing')" d="M71 111C47 138 61 168 90 171Q135 179 140 141Q140 123 125 108Z"/>
      <path :fill="paint('cream')" stroke="none" d="M77 126C56 175 136 180 122 128Z"/>
      <g v-for="side in sides" :key="'feet' + side" :transform="side">
        <ellipse cx="76" cy="161" rx="12" ry="15" transform="rotate(-23 76 161)" :fill="paint(id === 'gale' ? 'gold' : 'fur')"/>
        <path v-if="id !== 'gale'" d="M59 115Q43 130 55 146Q72 153 77 125Z" :fill="paint('fur')"/>
      </g>

      <g v-if="id === 'dew'">
        <path :fill="paint('fur')" d="M47 78Q36 45 45 36Q59 34 78 51Q89 37 102 20Q111 37 131 51Q145 38 159 40Q164 54 153 77C184 144 29 155 40 90Z"/>
        <path :fill="ink.shadow" opacity=".58" stroke="none" d="M48 47L52 69L68 56ZM152 50L147 69L134 58Z"/>
        <path d="M67 67q16-15 27-18M49 85l3-6" stroke="#effff9" stroke-width="6" fill="none"/>
        <path d="M101 52C98 62 85 67 98 76Q110 80 108 67Z" :fill="paint('cream')" stroke="#9bffeb"/>
      </g>
      <g v-else-if="id === 'ember'">
        <path :fill="paint('fur')" d="M46 78Q26 45 39 16Q63 29 78 54L98 49L88 37Q109 38 116 51L126 54Q135 27 164 19Q172 55 151 79L163 94L154 93L167 106Q146 128 102 134Q65 132 32 105L45 93L34 96Z"/>
        <path :fill="ink.shadow" stroke="none" d="M44 33Q37 55 55 70L68 58ZM156 34Q163 55 146 69L135 58Z"/>
        <path :fill="paint('cream')" stroke="none" d="M39 102L75 111L101 98L123 110L158 102Q132 129 101 132Q61 125 39 102"/>
        <path :fill="paint('gold')" d="M100 55L107 69L100 80L93 69Z"/>
        <path d="M64 77l10-4M134 77l-10-4" stroke="#fff3c9" stroke-width="4"/>
      </g>
      <g v-else-if="id === 'gale'">
        <path :fill="paint('fur')" d="M45 100Q35 62 82 45Q60 38 62 17Q88 18 103 40Q104 19 126 14L119 42Q167 53 155 99C151 144 53 148 45 100Z"/>
        <path :fill="paint('cream')" stroke="none" d="M100 88C84 62 45 67 48 101Q63 135 103 136Q154 128 152 94Q146 60 100 88"/>
        <path d="M73 24L93 41M135 60L117 67M63 61L85 67" stroke="#cefaff" stroke-width="4"/>
        <path d="M87 49L100 71L112 49L100 55Z" :fill="paint('gold')"/>
      </g>
      <g v-else>
        <g v-for="side in sides" :key="'horn'+side" :transform="side">
          <path :fill="paint('wing')" d="M61 67Q39 69 22 54L33 77L24 75Q28 96 56 98Z"/>
          <path :fill="paint('gold')" d="M81 64Q60 22 36 14L48 39L36 33Q39 53 68 72Z"/>
          <path d="M45 37L57 34M52 50L64 43" stroke="#b97835" fill="none"/>
        </g>
        <path :fill="paint('fur')" d="M43 92Q40 52 82 49L98 34L113 49Q164 54 156 100C148 148 42 146 43 92Z"/>
        <path :fill="paint('cream')" stroke="none" d="M54 111Q83 116 100 98Q121 116 146 111Q141 129 100 134Q70 131 54 111"/>
        <path :fill="paint('gold')" d="M100 43L105 59L119 63L105 67L100 83L94 67L81 63L94 58Z"/>
        <path d="M60 77L78 79M140 77L122 79" stroke="#ffe2a1" stroke-width="4"/>
      </g>

      <!-- 瞳孔、虹膜与高光分开绘制，缩到图鉴小头像后仍保留视线。 -->
      <g v-for="side in sides" :key="'eye'+side" :transform="side">
        <g class="eye">
          <path :fill="paint('eye')" stroke="#251737" stroke-width="3" d="M59 92Q65 77 80 87Q89 98 80 107Q62 116 59 92L54 88Z"/>
          <ellipse cx="72" cy="94" rx="5" ry="9" fill="#171126" stroke="none"/>
          <circle cx="68" cy="91" r="4" fill="white" stroke="none"/>
          <circle cx="77" cy="103" r="2" fill="#fff3b4" stroke="none"/>
        </g>
        <ellipse cx="57" cy="110" rx="9" ry="3.5" fill="#ff9c9f" opacity=".67" stroke="none"/>
        <path v-if="id === 'dew'" d="M48 106L28 102M49 112L29 117" stroke="#dafffb"/>
      </g>
      <path v-if="id === 'gale'" :fill="paint('gold')" d="M88 104L100 98L112 104L100 116Z"/>
      <g v-else stroke="#39203a" stroke-width="2.4">
        <path d="M95 104Q100 102 105 104L100 108Z" fill="#4a2041"/>
        <path d="M100 108Q96 116 90 111M100 108Q104 116 110 111" fill="none"/>
      </g>
      <path :fill="paint('gold')" d="M82 132L100 137L118 132L100 146Z"/>
      <path :fill="ink.shadow" stroke="#ffe4a5" d="M100 135L107 144L100 154L93 144Z"/>
      <path :fill="ink.tint" stroke="none" d="M100 138L103 143L99 149L96 144Z"/>
    </g>
  </svg>
</template>

<script setup lang="ts">
import { computed, useId } from "vue";
import { FAMILIARS, type FamiliarId } from "../../data/familiars";

const props = defineProps<{ id: FamiliarId; alive?: boolean }>();
const uid = "spirit-" + useId();
const ink = computed(() => FAMILIARS[props.id]);
const sides = ["translate(0)", "translate(200 0) scale(-1 1)"];
const paint = (name: string) => "url(#" + uid + name + ")";
</script>

<style scoped>
.spirit-art { display: block; overflow: visible; }
.alive { animation: hover-spirit 4.6s ease-in-out infinite; }
.alive .eye { transform-origin: 71px 98px; animation: blink 6.8s ease infinite; }
.alive .tail { transform-origin: 119px 155px; animation: sway 3.4s ease-in-out infinite alternate; }
@keyframes hover-spirit { 50% { transform: translateY(-5px) rotate(2deg); } }
@keyframes blink { 0%, 45%, 48%, 100% { transform: scaleY(1); } 46.5% { transform: scaleY(.08); } }
@keyframes sway { to { transform: rotate(7deg); } }
@media (prefers-reduced-motion: reduce) { .alive, .alive .eye, .alive .tail { animation: none; } }
</style>
