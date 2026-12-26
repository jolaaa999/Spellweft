<template>
  <g :data-critical-plate="gift.motif" transform="translate(288 128)">
    <defs>
      <linearGradient :id="prefix+'-foil'" x1="12%" y1="0%" x2="43%" y2="100%">
        <stop stop-color="#fffcd5" /><stop offset=".21" stop-color="#ffcf4c" />
        <stop offset=".45" stop-color="#fff3ac" /><stop offset=".5" stop-color="#ffb62c" />
        <stop offset=".81" stop-color="#dc641e" /><stop offset="1" stop-color="#7d3321" />
      </linearGradient>
      <radialGradient :id="prefix+'-shade'">
        <stop :stop-color="ink[0]" stop-opacity=".82" />
        <stop offset=".62" :stop-color="ink[0]" stop-opacity=".43" />
        <stop offset="1" :stop-color="ink[0]" stop-opacity="0" />
      </radialGradient>
      <!-- 同一枚折面金星在五件物品上分别充当日芒、杖芯、星脉结点、瓶扣和冰冠。 -->
      <g :id="prefix+'-strike'">
        <path d="M0 -35L6 -12L18 -18L12 -6L36 0L12 6L18 18L6 12L0 35L-6 12L-18 18L-12 6L-36 0L-12 -6L-18 -18L-6 -12Z"
              :fill="paint('foil')" stroke="#73292e" stroke-width="3" />
        <path d="M0 -33L0 0L-33 0L-7 -6ZM0 0L32 0L6 6L0 32Z" fill="#fffec8" />
        <path d="M0 0L0 -26L6 -5L27 0ZM0 0L0 27L-6 6L-27 0Z" fill="#ffbb23" />
        <use :href="refOf('glint')" transform="scale(1.24)" />
      </g>
    </defs>
    <ellipse rx="272" ry="162" :fill="paint('shade')" />
    <g class="critical-art">
      <!-- 掠日步。冲刺留下的长弧穿过日轮，飞靴的金翅从盾沿伸出。 -->
      <g v-if="gift.motif === 'focus'">
        <g transform="translate(46 -13)">
          <circle r="92" fill="#ee4a1d" stroke="#ffb530" stroke-width="5" />
          <circle r="78" :fill="paint('foil')" stroke="#fff7ad" stroke-width="3" />
          <circle r="105" fill="none" stroke="#ffd473" stroke-dasharray="42 16 2 9" stroke-width="2" />
          <g v-for="i in 12" :key="i" :transform="'rotate('+i*30+')'">
            <path d="M91 0L130 -6L110 3L117 9L94 6Z" fill="#ffbe39" />
            <path d="M97 1L122 -4" stroke="#fff7ac" stroke-width="2" />
          </g>
        </g>
        <path d="M-271 72C-173 17 -144 28 -46 -16L43 -31L-85 50L-203 74L-142 45Z"
              fill="#d4311b" stroke="#ff9234" stroke-width="3" />
        <path d="M-267 53Q-160 0 -66 -10L-194 29L-166 14ZM-245 102Q-149 57 -57 52L-124 78L-126 67Z"
              :fill="paint('foil')" />
        <path d="M-267 28Q-161 -21 -94 -1M-221 10Q-136 -21 -61 -38M-207 69L-59 19"
              stroke="#ffd879" stroke-width="2" fill="none" />
        <g transform="rotate(9)">
          <path d="M0 -96Q32 -67 85 -67Q87 45 0 101Q-87 45 -85 -67Q-32 -67 0 -96Z"
                :fill="paint('gold')" :stroke="ink[0]" stroke-width="6" />
          <path d="M0 -82Q30 -57 71 -56Q71 34 0 85Q-71 34 -71 -56Q-30 -57 0 -82Z"
                :fill="paint('enamel')" stroke="#ffeb94" stroke-width="3" />
          <path d="M0 -79L0 82Q63 36 68 -52Q30 -56 0 -79Z" fill="#60132b" opacity=".67" />
          <path d="M0 -66L58 -13L0 66L-58 -13Z" stroke="#f36b36" stroke-width="2" fill="none" />
        </g>
        <g transform="rotate(-12)">
          <path d="M-21 -43L19 -35L7 -1L21 12L42 11Q58 13 57 33Q29 45 4 34L-13 25L-16 34L-43 26L-34 6L-25 -9Z"
                :fill="paint('foil')" stroke="#481329" stroke-width="5" />
          <path d="M-34 8L-19 -31L8 -25L1 1L20 20L42 13L54 22L21 29L-7 17Z" fill="#9b2e27" />
          <path d="M-20 -46L25 -39L21 -26L-26 -33ZM-9 -23L10 -17L7 -11L-10 -15ZM-8 -8L5 -5L12 4L-15 -1Z"
                :fill="paint('foil')" stroke="#6d3021" stroke-width="2.6" />
          <path d="M-35 15L-14 19Q21 41 53 28M21 18L34 24M3 7L-3 14" fill="none" stroke="#fff5ac" stroke-width="3" />
          <path d="M-14 -4Q-44 -46 -123 -58Q-109 -40 -71 -24L-85 -21Q-71 -12 -52 -9L-64 -4Q-47 8 -16 8Z"
                :fill="paint('foil')" stroke="#531326" stroke-width="4" />
          <path d="M-20 1Q-70 -23 -113 -51L-60 -32L-43 -14L-59 -19ZM-29 1L-70 -15L-49 -3Z" fill="#fff8bf" />
          <circle cx="-20" r="15" fill="#c73421" stroke="#ffdf83" stroke-width="4" />
          <use :href="refOf('strike')" transform="translate(-20 0) scale(.44)" />
        </g>
        <path d="M-138 93C-39 97 82 53 203 -51C114 56 -35 114 -138 93Z" :fill="paint('foil')" stroke="#ffeea5" stroke-width="2" />
        <use :href="refOf('strike')" transform="translate(114 -28) scale(.92)" />
        <use :href="refOf('glint')" transform="translate(-88 -59)" />
      </g>

      <!-- 金翎杖芯。三枚追敌金翎各有一根金轴和开缺的羽缘，杖托以雷紫色珐琅衬底。 -->
      <g v-else-if="gift.motif === 'gilt'" data-wand="gilt">
        <defs>
          <g :id="prefix+'-quill'">
            <path d="M0 1Q-35 -17 -22 -53L-15 -42L-20 -62L7 -97Q32 -70 20 -50L12 -44L21 -43Q24 -26 13 -21L16 -18Z"
                  :fill="paint('foil')" stroke="#562334" stroke-width="4" />
            <path d="M7 -94L-3 -32L-17 -60ZM-3 -29L-20 -47L-17 -28L-4 -15Z" fill="#fffaca" />
            <path d="M3 -51L11 -61L5 -43L17 -49L1 -24L0 -38ZM0 -19L14 -30L1 -6Z" fill="#cb572a" />
            <path d="M0 14Q-6 -29 7 -94M-2 -20L-17 -36M1 -48L-8 -67M0 -29L15 -43M4 -67L13 -75"
                  fill="none" stroke="#ffef9d" stroke-width="2.6" />
            <path d="M-8 -3L0 -19L8 -4L0 16Z" :fill="paint('enamel')" stroke="#ffcf43" stroke-width="2.6" />
          </g>
        </defs>
        <g fill="none">
          <ellipse rx="215" ry="65" transform="rotate(-9)" stroke="#ffc951" stroke-width="2.2" stroke-dasharray="63 11 4 12" />
          <path d="M-247 59L-169 3L-178 26L-84 -5L-93 15L-23 -2M233 -49L165 -6L184 -4L123 14L137 -7L44 5"
                stroke="#c681ff" stroke-width="6" />
          <path d="M-245 59L-167 3L-174 24L-84 -5L-93 15L-23 -2M226 -44L165 -6L184 -4L123 14L137 -7L44 5"
                stroke="#fff0b3" stroke-width="2" />
        </g>
        <g transform="translate(0 30) rotate(47)">
          <path d="M-14 15L-11 191H10L14 15Z" fill="#4c2041" stroke="#160f2d" stroke-width="5" />
          <path d="M-10 19L-8 176L-4 165V18Z" fill="#da743b" />
          <path v-for="i in 7" :key="i" :transform="'translate(0 '+(27+i*14)+')'"
                d="M-13 0L13 -9V-2L-13 7Z" :fill="paint('gold')" />
          <path d="M-25 0H25L16 21L21 26L14 39H-14L-21 26L-16 21Z" :fill="paint('gold')" stroke="#562134" stroke-width="4" />
          <path d="M-18 24H18M-14 34H14" stroke="#fff4b4" stroke-width="3" />
        </g>
        <g v-for="s in [-1,1]" :key="s" :transform="'scale('+s+' 1)'">
          <path d="M10 51Q73 78 119 13L70 28L76 18Q52 27 21 8Z" :fill="paint('gold')" stroke="#321535" stroke-width="4" />
          <path d="M27 49L104 24L69 47Z" :fill="paint('gem')" stroke="#ffdb88" stroke-width="2" />
          <path d="M21 10Q87 -33 180 -69" stroke="#f6b448" stroke-width="14" opacity=".38" fill="none" />
          <use :href="refOf('quill')" transform="translate(48 -1) rotate(62) scale(1.08 1.61)" />
          <use :href="refOf('glint')" transform="translate(169 -78)" />
        </g>
        <use :href="refOf('quill')" transform="translate(0 -14) scale(1.3 .99)" />
        <path d="M0 -36L35 -16L43 19L0 68L-43 19L-35 -16Z" :fill="paint('gold')" stroke="#371430" stroke-width="5" />
        <path d="M0 -26L30 -9L32 17L0 51L-32 17L-30 -9Z" :fill="paint('enamel')" stroke="#fff6bd" stroke-width="3" />
        <use :href="refOf('strike')" transform="translate(0 10) scale(1.02)" />
      </g>

      <!-- 星脉共振。把折页展开成俯视的法阵，星线在每个发亮交点下方投出一道地表涟漪。 -->
      <g v-else-if="gift.motif === 'lattice'">
        <path d="M-249 -14L-113 -76L0 -32L139 -96L245 -23L110 42L-36 21L-175 42Z" fill="#281b67" opacity=".57" />
        <g v-for="s in [-1,1]" :key="s" :transform="'scale('+s+' 1)'">
          <path d="M0 66Q77 -1 175 21L199 79Q89 58 0 114Z" fill="#5c2345" stroke="#211127" stroke-width="6" />
          <path d="M1 104Q92 51 195 73L188 57Q90 25 0 80Z" :fill="paint('gold')" stroke="#7a4338" stroke-width="3" />
          <path d="M0 92Q75 41 185 64L166 17Q55 4 0 59Z" :fill="paint('paper')" stroke="#713c34" stroke-width="3" />
          <path d="M3 84Q81 30 181 56M2 78Q85 19 180 49" fill="none" stroke="#a66a3d" stroke-width="2" />
          <path d="M0 64Q83 15 176 40L148 -1Q55 -16 0 41Z" :fill="paint('paper')" stroke="#ffeec7" stroke-width="3" />
          <path d="M16 45L72 23L83 28L123 12L151 21M94 30L115 23L138 33M45 42L88 34" fill="none" stroke="#96603f" stroke-width="2.4" />
          <path d="M0 41Q56 -30 132 -14L137 -7Q71 -1 23 33L0 64Z" fill="#fff1bf" />
          <path d="M0 55Q38 -4 88 -10L18 -51Z" :fill="paint('gem')" opacity=".78" />
        </g>
        <path d="M-17 68L-14 103L-3 119L6 110L18 114L16 68L0 59Z" :fill="paint('enamel')" stroke="#eeb05d" stroke-width="3" />
        <path d="M0 62V-91M-22 39L-48 -52M21 34L46 -58" stroke="#ffd680" stroke-width="3" opacity=".73" />
        <g transform="translate(0 -19)">
          <ellipse rx="175" ry="59" :fill="paint('enamel')" opacity=".84" stroke="#f1a2fa" stroke-width="3" />
          <ellipse rx="195" ry="68" fill="none" stroke="#ffce67" stroke-width="2.6" stroke-dasharray="50 14 2 15" />
          <ellipse rx="150" ry="49" fill="none" stroke="#dda1ff" stroke-width="2" />
          <path d="M-148 0L0 -56L148 0L0 56ZM-74 -28L74 28M74 -28L-74 28M-74 -28V28H74V-28Z"
                stroke="#4e2396" stroke-width="8" fill="none" />
          <path d="M-148 0L0 -56L148 0L0 56ZM-74 -28L74 28M74 -28L-74 28M-74 -28V28H74V-28Z"
                stroke="#fcd998" stroke-width="3" fill="none" />
          <g v-for="pos in nodes" :key="pos" :transform="'translate('+pos+')'">
            <ellipse rx="22" ry="8" fill="#3e1984" stroke="#e3a1ff" stroke-width="2" />
            <ellipse rx="29" ry="12" fill="none" stroke="#ffdc9a" stroke-width="1.6" opacity=".76" />
            <path d="M0 -24L9 -9L0 2L-9 -9Z" :fill="paint('gem')" stroke="#ffebc7" stroke-width="2" />
            <path d="M0 -22L0 -8L-7 -9Z" fill="#fff6f7" />
          </g>
          <circle r="46" :fill="paint('light')" />
          <path d="M0 -50L46 0L0 50L-46 0Z" :fill="paint('enamel')" :stroke="paint('foil')" stroke-width="4" />
          <use :href="refOf('strike')" transform="scale(1.06)" />
        </g>
        <use :href="refOf('glint')" transform="translate(0 62) scale(1.37)" />
      </g>

      <!-- 鎏金蜜酒。六角酒瓶与蜂巢相扣，八颗泡沫围住瓶身中央的沙漏。 -->
      <g v-else-if="gift.motif === 'luck'">
        <defs>
          <linearGradient :id="prefix+'-mead'" x1="10%" y1="18%" x2="56%" y2="100%">
            <stop stop-color="#fff69f" /><stop offset=".22" stop-color="#ffcd28" />
            <stop offset=".63" stop-color="#ea6c18" /><stop offset=".87" stop-color="#a23624" />
            <stop offset="1" stop-color="#ffb226" />
          </linearGradient>
          <path :id="prefix+'-comb'" d="M0 -33L28 -16V16L0 33L-28 16V-16Z"
                fill="#812938" stroke="#ffbd43" stroke-width="3" />
        </defs>
        <g v-for="s in [-1,1]" :key="s" :transform="'scale('+s+' 1)'">
          <g opacity=".55" transform="translate(132 8) rotate(11)">
            <use v-for="pos in combs" :key="pos" :href="refOf('comb')" :transform="'translate('+pos+')'" />
          </g>
          <path d="M63 43Q163 51 235 -36Q205 64 100 72L128 59Q82 66 65 59Z"
                :fill="paint('foil')" stroke="#763134" stroke-width="3" />
          <path d="M71 84Q190 95 235 4M115 66Q170 55 206 24" stroke="#ffef92" stroke-width="2.6" fill="none" />
          <g transform="translate(131 -17) rotate(-20)">
            <path d="M-4 0C-51 -41 -11 -65 -4 -25C26 -68 57 -28 6 0Z" :fill="paint('glass')" stroke="#fff1bf" stroke-width="3" />
            <path d="M-4 -2L-16 -36M-3 -8L21 -33" stroke="#ffefa8" stroke-width="2" />
            <path d="M-21 5Q-11 -20 12 -11L32 2L11 16Q-7 22 -21 5Z" :fill="paint('foil')" stroke="#4c1b37" stroke-width="4" />
            <path d="M-6 -10Q-12 1 -7 14M9 -10Q3 1 9 13" stroke="#54203b" stroke-width="6" fill="none" />
            <circle cx="-20" cy="4" r="9" fill="#521937" />
            <circle cx="-22" cy="1" r="3" fill="#fffacb" />
          </g>
        </g>
        <path d="M-24 -79L-26 -108Q0 -115 26 -108L24 -79Z" fill="#b47542" stroke="#522433" stroke-width="4" />
        <path d="M-23 -104Q2 -98 24 -104M-13 -98L-12 -84M0 -97V-81M12 -96V-88" fill="none" stroke="#f8c275" stroke-width="2.7" />
        <path d="M-26 -77V-50L-82 -13L-76 63L-27 98H27L76 63L82 -13L26 -50V-77Z"
              :fill="paint('glass')" stroke="#fff2ce" stroke-width="5" />
        <path d="M-70 -6Q-41 -21 0 -5T70 -7L65 57L21 88H-21L-64 57Z" :fill="paint('mead')" stroke="#ffd555" stroke-width="3" />
        <path d="M-69 -6Q-36 12 6 -5T70 -7Q37 13 2 4T-69 -6Z" fill="#ffffbe" />
        <path d="M-77 -7L-57 5L-52 48L-70 59ZM76 -8L58 5L51 51L70 57Z" fill="#fffca8" opacity=".51" />
        <path d="M-53 -20L-36 -32M-63 8L-61 37M-59 45L-56 53M50 60L26 78" stroke="#fffce5" stroke-width="6" fill="none" />
        <path d="M-34 -89Q0 -94 34 -89L37 -78L30 -71H-30L-37 -78ZM-31 -63H31L36 -50L0 -42L-36 -50Z"
              :fill="paint('gold')" stroke="#723029" stroke-width="3" />
        <path d="M-29 -84H30M-25 -58L0 -52L25 -58" stroke="#ffef95" stroke-width="3" fill="none" />
        <use :href="refOf('strike')" transform="translate(0 -48) scale(.55)" />
        <g v-for="([x,y,r], i) in bubbles" :key="i">
          <circle :cx="x" :cy="y" :r="r" fill="#ffc932" stroke="#fffbc0" stroke-width="2.5" />
          <circle :cx="x-1" :cy="y-1" :r="r*.37" fill="#fffce2" />
        </g>
        <path d="M0 -5L30 12V48L0 65L-30 48V12Z" :fill="paint('enamel')" :stroke="paint('foil')" stroke-width="6" />
        <path :d="stamp" transform="translate(0 30) scale(1.19)" stroke="#fff0a5" stroke-width="3.3" fill="none" />
        <use :href="refOf('glint')" transform="translate(-60 -23) scale(1.37)" />
      </g>

      <!-- 冰棱星爆。掌心托住金扣和六根独立的透光冰棱，两侧的长棱先掠出法环。 -->
      <g v-else-if="gift.motif === 'sigil'">
        <defs>
          <g :id="prefix+'-icicle'">
            <path d="M18 0L44 -15L72 -12L107 0L70 13L45 15Z" :fill="paint('gem')" stroke="#082442" stroke-width="4" />
            <path d="M23 0L44 -12L67 -10L52 -4L102 0Z" fill="#edffff" />
            <path d="M25 0L55 4L73 11L44 12Z" fill="#2068a0" />
            <path d="M45 0L54 5L101 0L55 -4Z" fill="#92f9f8" />
            <path d="M68 -9L104 0L71 10L55 4L45 12M22 0L52 -4L44 -13" stroke="#b8fdff" stroke-width="1.8" fill="none" />
            <path d="M31 -8L44 0L31 8L25 6L34 0L25 -6Z" :fill="paint('foil')" stroke="#82552b" stroke-width="1.8" />
            <path d="M61 -17L69 -21L80 -17L70 -16ZM49 20L63 17L58 23Z" fill="#caffff" />
          </g>
        </defs>
        <g stroke="#131830" stroke-width="4">
          <path d="M-209 153L-103 79L-48 115L-79 158Z" :fill="paint('enamel')" />
          <path d="M-83 85L-60 63L-19 53L7 43Q25 40 12 55L-11 67L24 68L65 52L102 25Q117 14 117 28L97 56L60 78L122 53Q139 51 127 65L57 103L2 115L-54 110Z"
                :fill="paint('enamel')" />
          <path d="M-68 82L-51 69L-20 64M-43 76L-18 88L16 85L68 69L109 31M-14 103L27 95L76 81L119 59"
                fill="none" stroke="#6ce4fc" stroke-width="3" />
          <path d="M-125 88L-78 63L-31 117L-70 146Z" :fill="paint('gold')" />
          <path d="M-111 90L-80 73L-43 117L-69 131Z" fill="#103a60" stroke="#ffea93" stroke-width="2" />
          <path d="M-89 91L-70 92L-61 113L-79 109Z" :fill="paint('gem')" stroke="#fffac9" stroke-width="2" />
        </g>
        <path d="M-140 22Q-40 78 82 21Q-20 90 -140 22Z" fill="#bfffff" />
        <g transform="translate(0 -11)">
          <ellipse rx="226" ry="61" fill="none" stroke="#8cefff" stroke-width="2.6" stroke-dasharray="129 16 5 11" />
          <ellipse rx="189" ry="51" fill="none" stroke="#e0ffff" stroke-width="1.7" transform="rotate(-11)" />
          <circle r="75" :fill="paint('enamel')" stroke="#edf5ab" stroke-width="2.7" />
          <circle r="64" fill="none" stroke="#7cefff" stroke-width="5" stroke-dasharray="23 7 1 3" />
          <path d="M59 0L-31 51V-51ZM-59 0L31 -51V51Z" stroke="#8dffff" stroke-width="2" fill="none" />
          <g v-for="i in 6" :key="i" :transform="'rotate('+(i-1)*60+')'">
            <path d="M39 -25L90 -24M35 21L101 15" fill="none" stroke="#a3f8ff" stroke-width="1.8" opacity=".7" />
            <use :href="refOf('icicle')" :transform="i%3 === 1 ? 'scale(1.88 1.35)' : 'scale(.95)'" />
          </g>
          <path d="M0 -36L32 -18V18L0 36L-32 18V-18Z" :fill="paint('gold')" stroke="#19394a" stroke-width="4" />
          <path d="M0 -29L25 -14V14L0 29L-25 14V-14Z" :fill="paint('enamel')" stroke="#a2edff" stroke-width="2" />
          <use :href="refOf('strike')" transform="scale(.78)" />
          <use :href="refOf('glint')" transform="translate(-183 -7) scale(1.29)" />
          <use :href="refOf('glint')" transform="translate(158 5)" />
        </g>
      </g>
    </g>
  </g>
</template>

<script setup lang="ts">
import { computed } from "vue";
import { dyes, type Gift } from "./ink";

const props = defineProps<{ prefix: string; gift: Gift; stamp: string }>();
const ink = computed(() => dyes[props.gift.element]);
const refOf = (name: string) => "#" + props.prefix + "-" + name;
const paint = (name: string) => "url(" + refOf(name) + ")";
const nodes = ["-148 0", "-74 -28", "74 -28", "148 0", "74 28", "-74 28"];
const combs = ["-56 0", "-28 -49", "28 -49", "0 0", "56 0", "28 49"];
const bubbles = [[-34, -26, 5], [20, -18, 4], [-12, -15, 3], [38, 6, 6],
  [-46, 20, 4], [44, 42, 4], [-38, 50, 5], [14, 74, 3]];
</script>

<style scoped>
/* 外层画布使用 xMidYMid slice。横幅变矮和窄窗切为竖栏时，缩入焦点，背景仍铺满画布。 */
.critical-art { transform-origin: 0 0; }
@media (max-height: 650px), (max-width: 760px) {
  .critical-art { transform: scale(.8); }
}
@media (max-height: 480px), (max-width: 570px) {
  .critical-art { transform: scale(.68); }
}
@container rewards (max-width: 533px) {
  .critical-art { transform: scale(.68); }
}
</style>
