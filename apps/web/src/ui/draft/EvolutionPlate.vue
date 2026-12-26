<template>
  <g :data-evolution="motif">
    <defs>
      <g :id="prefix+'-shard'">
        <path d="M17 1Q54 -3 88 -17L124 -16L181 0L115 16L91 17Z" :fill="ink[0]" opacity=".76" />
        <path d="M17 0L112 -11L138 0L112 10Z" :fill="ink[3]" opacity=".69" />
        <path d="M72 0L107 -20L146 -13L186 0L120 20L99 15Z" :fill="paint('gem')" :stroke="ink[4]" stroke-width="2.2" />
        <path d="M72 0L107 -20L115 -2L186 0L128 6Z" :fill="ink[4]" />
        <path d="M107 -20L115 -2L146 -13L122 -14Z" :fill="ink[2]" />
        <path d="M72 0L128 6L120 20Z" :fill="ink[1]" />
        <path d="M128 6L186 0L120 20Z" :fill="ink[3]" />
        <path d="M54 -9L84 -18M65 9L90 19M26 0H82" :stroke="ink[4]" stroke-width="2" />
      </g>
      <g :id="prefix+'-spire'">
        <path d="M-15 1L-19 -49L-7 -93L12 -59L15 -19L8 6Z" :fill="paint('gem')" :stroke="ink[4]" stroke-width="2" />
        <path d="M-7 -93L-4 -41L-19 -49Z" :fill="ink[4]" />
        <path d="M-4 -41L12 -59L8 6Z" :fill="ink[1]" />
        <path d="M-7 -93L-4 -41L3 0" fill="none" :stroke="ink[4]" stroke-width="2.2" />
      </g>
      <g :id="prefix+'-flame'">
        <path d="M0 7C-67 2 -48 -42 -58 -75C-44 -72 -32 -62 -26 -56C-29 -94 24 -94 6 -151C48 -122 55 -94 38 -55Q53 -59 61 -94C98 -26 53 4 0 7Z"
              fill="#ac2134" stroke="#ff8435" stroke-width="3" />
        <path d="M-9 2C-52 -3 -38 -36 -49 -62Q-23 -49 -19 -33C-26 -77 30 -82 18 -132C61 -82 11 -67 29 -32Q56 -45 61 -73C75 -30 48 4 -9 2Z" fill="#fb5021" />
        <path d="M-3 4C-32 -5 -8 -29 -13 -48C-3 -48 1 -37 1 -30C14 -48 2 -69 34 -91Q16 -56 35 -40Q46 -28 51 -42C52 -12 29 5 -3 4Z" fill="#ffb632" />
        <path d="M-11 5Q13 -6 16 -42Q49 -1 17 5Z" fill="#fff3a4" />
      </g>
      <g :id="prefix+'-stone'">
        <path d="M-19 -6L-8 -17L6 -15L21 3L4 16L-14 9Z" fill="#131332" :stroke="ink[3]" stroke-width="2" />
        <path d="M-19 -6L-8 -17L6 -15L2 -5L-14 9Z" :fill="ink[2]" />
        <path d="M6 -15L21 3L2 -5L-12 7Z" :fill="ink[4]" opacity=".8" />
      </g>
      <g :id="prefix+'-orb'">
        <circle r="49" :fill="paint('light')" opacity=".7" />
        <path d="M-31 1L-15 -26H15L31 1L15 26H-15Z" :fill="ink[0]" :stroke="paint('gold')" stroke-width="5" />
        <path d="M0 -24L7 -6L23 0L7 6L0 24L-7 6L-23 0L-7 -6Z" :fill="ink[3]" />
        <path d="M0 -24L7 -6L0 0L-23 0L-7 -6ZM0 0L23 0L7 6L0 24Z" :fill="ink[4]" />
      </g>
    </defs>

    <!-- Six projected radial shards, each cut on a different axis. -->
    <g v-if="motif === 'split'" transform="translate(288 128)">
      <ellipse rx="226" ry="87" :fill="paint('light')" opacity=".45" />
      <g fill="none" :stroke="ink[3]">
        <path d="M-300 32L-85 20M-257 -55L-119 -31M-191 -99L-44 -31M74 30L238 90M121 -35L231 -84M80 14L299 38"
              stroke-width="2.4" opacity=".58" />
        <ellipse rx="64" ry="49" stroke-width="4" stroke-dasharray="36 8 4 10" />
        <ellipse rx="76" ry="58" stroke-width="1.5" stroke-dasharray="43 16" />
      </g>
      <use v-for="matrix in fragments" :key="matrix" :href="refOf('shard')" :transform="matrix" />
      <path d="M-78 0L-30 -8L-54 -34L-19 -19L-11 -48L0 -27L23 -43L22 -16L53 -26L35 -5L74 1L31 9L50 33L19 18L17 45L1 29L-24 43L-20 18L-54 29L-34 6Z"
            :fill="ink[3]" :stroke="ink[4]" stroke-width="2" />
      <path d="M-54 0L-12 -8L-30 -21L-6 -13L2 -34L9 -9L38 -19L18 -3L48 1L10 8L26 23L3 11L-6 32L-11 8L-32 17L-16 3Z" fill="#fffce0" />
      <use :href="refOf('glint')" transform="translate(-134 9)" />
      <use :href="refOf('glint')" transform="translate(94 47) scale(.72)" />
    </g>

    <!-- Crystal growth on a tilted, cracked sheet of ice. -->
    <g v-else-if="motif === 'frost'">
      <ellipse cx="284" cy="179" rx="233" ry="53" fill="#03182f" opacity=".67" />
      <ellipse cx="284" cy="173" rx="243" ry="49" fill="none" stroke="#85f1ff" stroke-width="2" stroke-dasharray="64 13 17 8" />
      <path d="M62 173L117 145L221 132L295 139L405 131L495 156L519 178L448 201L331 216L208 208L106 193Z"
            :fill="paint('gem')" stroke="#b5faff" stroke-width="4" />
      <path d="M62 173L199 175L161 153L254 160L284 185L383 140L495 156L360 183L448 201L311 194L208 208L228 188Z"
            fill="#72ecf5" opacity=".65" />
      <path d="M112 175L201 160L239 171L283 160L314 176L345 167L401 181L473 171M199 175L231 188L198 205M284 160L277 190L315 213M345 167L406 141M383 177L366 192L405 203"
            fill="none" stroke="#e8ffff" stroke-width="2.7" />
      <g v-for="s in [-1, 1]" :key="s" :transform="'translate(288 161) scale('+s+' 1)'">
        <use :href="refOf('spire')" transform="translate(126 -3) rotate(15) scale(.85 .92)" />
        <use :href="refOf('spire')" transform="translate(148 1) rotate(46) scale(.71 .79)" />
        <use :href="refOf('spire')" transform="translate(104 1) rotate(-17) scale(.54 .63)" />
        <path d="M72 9Q141 1 211 12M102 18L160 17" fill="none" stroke="#d4fffd" stroke-width="2.5" />
      </g>
      <ellipse cx="288" cy="175" rx="84" ry="15" fill="#dbffff" opacity=".56" />
      <g transform="translate(288 111)">
        <circle r="100" :fill="paint('light')" />
        <g v-for="i in 6" :key="i" :transform="'rotate('+i*60+')'">
          <path d="M0 -67V0M-18 -49L0 -34L18 -49M-11 -61L0 -52L11 -61"
                fill="none" stroke="#145284" stroke-width="11" />
          <path d="M0 -67V0M-18 -49L0 -34L18 -49M-11 -61L0 -52L11 -61"
                fill="none" stroke="#cbffff" stroke-width="6.5" />
          <path d="M-8 -32L0 -42L8 -32L0 -15Z" fill="#fffef2" />
        </g>
        <path d="M0 -26L23 -13V13L0 26L-23 13V-13Z" fill="#45cce9" stroke="#eaffff" stroke-width="5" />
        <use :href="refOf('glint')" />
      </g>
    </g>

    <!-- The lance passes between the back and front arcs of each of four gates. -->
    <g v-else-if="motif === 'pierce'" transform="rotate(-5 288 128)">
      <path d="M-20 125L391 101L502 127L367 151Z" :fill="ink[2]" opacity=".53" />
      <path d="M-10 102L366 113M-18 170L295 148M26 115L364 124M76 81L414 94M36 189L360 169"
            :stroke="ink[3]" stroke-width="2.6" opacity=".67" />
      <g v-for="ring in gates" :key="'back'+ring.x" :transform="ring.transform">
        <ellipse rx="23" ry="55" :fill="ink[1]" fill-opacity=".56" :stroke="ink[3]" stroke-width="3" />
        <path d="M0 -55C-32 -54 -32 54 0 55" fill="none" :stroke="paint('gold')" stroke-width="7" />
        <path d="M0 -70L6 -57L17 -54L5 -49L0 -37L-6 -49L-17 -54L-5 -58Z" fill="#fff0bc" />
      </g>
      <path d="M-25 127L397 114L357 91L522 128L357 165L397 142Z" :fill="paint('gem')" :stroke="ink[4]" stroke-width="4" />
      <path d="M-4 129L399 116L444 128L400 142Z" :fill="ink[4]" />
      <path d="M357 91L449 123L522 128L414 110Z" fill="#fff7c5" />
      <path d="M357 165L448 128H522L406 151Z" :fill="ink[1]" />
      <path d="M368 97L419 128L367 161L453 128Z" :fill="paint('gold')" />
      <g v-for="ring in gates" :key="'front'+ring.x" :transform="ring.transform">
        <path d="M0 -55C32 -54 32 54 0 55" fill="none" :stroke="ink[0]" stroke-width="13" />
        <path d="M0 -55C32 -54 32 54 0 55" fill="none" :stroke="paint('gold')" stroke-width="8" />
        <path d="M5 -52Q32 -36 20 24" fill="none" stroke="#ffefac" stroke-width="2.5" />
        <path d="M27 -21L37 -30M31 19L42 28M5 44L1 65L-4 49" :stroke="ink[4]" stroke-width="3" />
        <use :href="refOf('glint')" transform="translate(22 -9) scale(.87)" />
      </g>
      <path d="M453 79L476 90L451 99M454 156L477 167L451 176" fill="none" :stroke="ink[3]" stroke-width="4" />
    </g>

    <g v-else-if="motif === 'burst'">
      <path d="M5 176Q68 155 204 153Q321 139 545 175L449 202L320 227L182 207Z"
            fill="#561327" stroke="#fa6824" stroke-width="3" />
      <ellipse cx="289" cy="183" rx="213" ry="28" fill="#d83423" stroke="#ff971f" stroke-width="4" />
      <path d="M58 179L172 175L209 187L235 177L291 192L360 178L416 182L548 165L402 197L278 204L159 193Z" fill="#ff9e23" />
      <path d="M125 184L215 193L200 201L249 211L202 207L181 200L191 195ZM363 187L413 199L478 190L441 205L404 203Z" fill="#ffe47d" />
      <use :href="refOf('flame')" transform="translate(129 177) rotate(-14) scale(.54 .49)" />
      <use :href="refOf('flame')" transform="translate(429 179) rotate(16) scale(.67 .59)" />
      <use :href="refOf('flame')" transform="translate(354 177) scale(-.88 .71)" />
      <use :href="refOf('flame')" transform="translate(208 182) scale(-.81 .74)" />
      <use :href="refOf('flame')" transform="translate(273 184) scale(1.1 .92)" />
      <path d="M110 93Q165 94 190 125Q164 108 110 93M111 131Q106 104 76 95Q81 118 111 131M363 112Q400 76 448 80Q405 83 363 112M454 120Q474 116 484 90Q465 94 454 120M225 84Q221 56 162 42Q194 53 225 84M334 90Q331 67 349 50Q358 80 334 90"
            fill="#ffaf35" stroke="#ff7526" stroke-width="2" />
      <path d="M166 175Q206 191 298 187T429 174" stroke="#fff3aa" fill="none" stroke-width="5" />
    </g>

    <g v-else-if="motif === 'well'" transform="translate(289 128) rotate(-9)">
      <ellipse rx="246" ry="91" :fill="paint('light')" opacity=".72" />
      <ellipse rx="201" ry="68" :fill="ink[0]" opacity=".79" />
      <g v-for="(arc, i) in currents" :key="i">
        <path :d="arc.blade" :fill="i%2 ? paint('gem') : ink[2]" />
        <path :d="arc.edge" fill="none" :stroke="i%2 ? ink[4] : ink[3]" stroke-width="3.4" />
        <path :d="arc.wake" fill="none" :stroke="ink[3]" stroke-width="1.7" />
      </g>
      <circle r="77" :fill="paint('light')" />
      <circle r="54" fill="#070515" :stroke="ink[4]" stroke-width="6" />
      <path d="M-51 -21Q-3 -99 50 -21Q25 -48 6 -45Q-24 -48 -51 -21Z" fill="#ffe398" />
      <path d="M-178 -17C-161 29 77 49 185 -19C159 47 -166 52 -178 -17Z" :fill="ink[4]" />
      <path d="M-141 7Q-36 66 142 12Q39 67 -102 35Z" :fill="ink[3]" opacity=".74" />
      <g v-for="s in [-1, 1]" :key="s" :transform="'scale('+s+' '+s+')'">
        <path d="M247 31Q190 54 121 30M210 43L135 35M-149 58Q-78 66 -48 46"
              :stroke="ink[3]" stroke-width="2" fill="none" />
        <use :href="refOf('stone')" transform="translate(153 33) rotate(31) scale(1.07)" />
        <use :href="refOf('stone')" transform="translate(201 44) rotate(-19) scale(.48)" />
        <use :href="refOf('stone')" transform="translate(-75 49) scale(.62)" />
      </g>
    </g>

    <g v-else-if="motif === 'return'">
      <!-- A narrow outward trail curls around the far edge into a broad incoming wing. -->
      <path d="M41 95C189 13 512 12 513 122C514 217 281 231 136 161C279 193 459 181 458 121C458 46 208 45 41 95Z"
            :fill="paint('enamel')" :stroke="ink[3]" stroke-width="3" />
      <path d="M79 85C259 8 514 36 490 132C469 205 282 208 147 162C278 192 467 179 468 116C469 50 246 29 79 85Z"
            :fill="ink[3]" />
      <path d="M75 85C249 14 482 45 476 120C470 184 272 202 132 154" :stroke="ink[4]" stroke-width="4" fill="none" />
      <path d="M236 46L299 56L232 73L258 57ZM294 48L351 62L290 73L319 60Z" fill="#ffdfa0" />
      <path d="M383 157Q238 173 202 96L169 104L62 154L199 208L193 186Q261 212 354 180L283 171Z"
            :fill="paint('gem')" :stroke="ink[4]" stroke-width="3.5" />
      <path d="M205 97Q187 151 62 154L169 104ZM193 186L62 154L164 160L215 200Z" :fill="paint('gold')" />
      <path d="M73 154Q160 150 185 119L172 143Q221 138 250 151L203 154L228 164Q178 154 156 170Z" :fill="ink[4]" />
      <path d="M197 173Q246 195 305 179M219 133Q262 153 295 155M132 107L165 92"
            fill="none" :stroke="ink[4]" stroke-width="2.4" />
      <use :href="refOf('glint')" transform="translate(100 149) scale(1.36)" />
    </g>

    <g v-else-if="motif === 'link'">
      <path d="M-5 172L82 131L84 156L11 186L44 164Z" :fill="paint('gem')" />
      <path d="M128 123L132 83L159 50M132 83L103 71M296 140L285 192L252 209M387 148L420 169L466 166L491 183M432 160L443 143"
            fill="none" :stroke="ink[3]" stroke-width="3.6" />
      <g v-for="(d, i) in links" :key="i" fill="none">
        <path :d="d" :stroke="ink[2]" stroke-width="31" opacity=".57" />
        <path :d="d" stroke="#f9aa32" stroke-width="15" />
        <path :d="d" stroke="#ffffda" stroke-width="6.7" />
      </g>
      <g v-for="([x, y], i) in hits" :key="i" :transform="'translate('+x+' '+y+')'">
        <path d="M0 -44L10 -14L39 -28L18 -1L42 15L10 12L4 41L-8 16L-39 29L-19 3L-38 -16L-8 -11Z"
              :fill="ink[3]" opacity=".74" />
        <use :href="refOf('orb')" :transform="'scale('+(i ? .9 : 1.16)+')'" />
      </g>
    </g>

    <g v-else-if="motif === 'spiral'">
      <path d="M0 154L511 85L501 151Z" :fill="ink[2]" opacity=".31" />
      <path d="M53 148L493 116M19 160L137 148M418 99L545 89M328 184L514 175"
            :stroke="ink[3]" stroke-width="2.5" stroke-dasharray="36 10 81 13" />
      <g v-for="(coil, i) in coils" :key="i">
        <path :d="coil.strip" :fill="coil.side ? paint('gold') : paint('gem')" :stroke="ink[0]" stroke-width="3" />
        <path :d="coil.rim" :stroke="coil.side ? '#fff0af' : ink[4]" fill="none" stroke-width="3" />
      </g>
      <g v-for="s in [-1, 1]" :key="s" :transform="'translate(444 '+(123.5 + s*45.5)+') rotate('+(s*7)+')'">
        <circle r="44" :fill="paint('light')" />
        <path d="M-38 0L-7 -16L45 0L-7 20Z" :fill="s > 0 ? paint('gem') : paint('gold')" :stroke="ink[4]" stroke-width="2.6" />
        <path d="M-33 0L-6 -16L-3 0H42L-6 8Z" fill="#fffade" />
      </g>
      <use :href="refOf('glint')" transform="translate(245 136) scale(1.3)" />
    </g>

    <g v-else-if="motif === 'storm'">
      <ellipse cx="288" cy="202" rx="211" ry="20" :fill="ink[1]" :stroke="ink[3]" stroke-width="2.6" />
      <path d="M-8 127L128 80Q165 53 189 75Q235 12 302 49Q367 5 399 70Q448 45 472 93L580 132Z"
            :fill="ink[1]" opacity=".61" />
      <g v-for="x in [107, 137, 168, 231, 254, 358, 383, 429, 461, 485]" :key="x">
        <path :d="'M'+x+' 109l-31 49m-9 11l-13 20'" :stroke="ink[3]" stroke-width="2" opacity=".49" />
      </g>
      <path d="M86 105Q93 70 165 76Q174 25 237 55Q290 6 348 53Q406 40 413 73Q454 60 485 108Q449 97 418 120Q383 132 346 112Q300 147 256 123Q222 135 181 116Q140 125 86 105Z"
            :fill="paint('enamel')" :stroke="ink[3]" stroke-width="3.3" />
      <path d="M97 103Q138 94 173 113Q230 86 255 116Q316 97 352 109Q399 94 459 107Q430 104 411 126L349 115Q301 149 254 123Q212 139 164 118Z"
            fill="#2c1545" />
      <path d="M172 77Q204 61 228 85M239 54Q273 59 282 85Q296 55 330 77M348 54Q327 53 317 62M376 93Q409 67 437 83"
            fill="none" :stroke="ink[3]" stroke-width="3" />
      <g v-for="(x, i) in [157, 286, 404]" :key="i" :transform="'translate('+x+' 198) scale('+(i === 1 ? 1.2 : .84)+')'">
        <ellipse rx="48" ry="9" :fill="paint('light')" stroke="#ffe19a" stroke-width="2.2" />
        <path d="M7 -101L-20 -44L-4 -47L-15 0L27 -62L8 -58L31 -101Z" fill="#ffad32" stroke="#ffde77" stroke-width="3" />
        <path d="M13 -98L-12 -49L3 -52L-15 0L17 -58L3 -53L23 -99Z" fill="#fff8d7" />
        <path d="M-14 -1L-46 -18M-11 1L13 -15M-15 1L11 4" stroke="#ffefbf" stroke-width="2.4" />
      </g>
    </g>

    <g v-else-if="motif === 'seed'">
      <path d="M42 179Q117 149 170 157C220 135 362 144 376 156Q471 143 536 183Q498 197 432 196Q387 225 308 208Q220 227 201 204Q117 217 42 179Z"
            fill="#1e5944" stroke="#99e971" stroke-width="3.3" />
      <ellipse cx="290" cy="185" rx="161" ry="18" fill="#78be48" stroke="#efff9c" stroke-width="2.6" />
      <path d="M120 181Q184 203 249 179T458 182" stroke="#cfff7a" stroke-width="5" fill="none" />
      <g v-for="s in [-1, 1]" :key="s" :transform="'translate(288 184) scale('+s+' 1)'">
        <path d="M11 0Q100 -57 168 -18L144 -6L205 -9Q172 29 11 0Z" :fill="paint('enamel')" stroke="#8dd872" stroke-width="3" />
        <use :href="refOf('leaf')" transform="translate(57 -13) rotate(-73) scale(1.41)" />
        <use :href="refOf('leaf')" transform="translate(142 -17) rotate(-8) scale(1.1)" />
        <use :href="refOf('leaf')" transform="translate(114 -21) rotate(-47) scale(.75)" />
        <path d="M32 7Q-10 -53 12 -100L29 -90L18 -86Q6 -42 48 -40L33 -31L68 -28L55 -22L83 1Z"
              :fill="paint('enamel')" stroke="#cdf58a" stroke-width="2.1" />
        <g v-for="(p, i) in spores" :key="i" :transform="p">
          <circle r="11" fill="#39873b" stroke="#d0fc74" stroke-width="2.5" />
          <circle cx="-3" cy="-4" r="3" fill="#f8ffd8" />
        </g>
      </g>
      <g v-for="matrix in flowers" :key="matrix" :transform="matrix">
        <path d="M-9 59Q1 32 -4 9L14 16Q11 35 24 58Z" fill="#89cf51" stroke="#356d45" stroke-width="3" />
        <g v-for="i in 6" :key="i" :transform="'rotate('+i*60+')'">
          <path d="M0 0Q-42 -28 -4 -58Q33 -35 0 0Z" fill="#a75098" stroke="#431e50" stroke-width="3" />
          <path d="M-1 -17Q-21 -22 -4 -53Q11 -44 10 -35L-2 -40Z" fill="#fb9aa5" />
        </g>
        <circle r="25" :fill="paint('gem')" stroke="#effea2" stroke-width="3.3" />
        <path d="M-11 2L-6 -5L-2 2L-6 7ZM8 -11L15 -4L9 4L4 0Z" fill="#33532e" />
      </g>
    </g>
    <use v-else :href="refOf('orb')" transform="translate(288 129) scale(2)" />
  </g>
</template>

<script setup lang="ts">
import { computed } from "vue";
import { dyes, type Gift } from "./ink";
import { coils, currents, fragments, gates, hits, links } from "./flight";

const props = defineProps<{ prefix: string; gift: Gift }>();
const ink = computed(() => dyes[props.gift.element]);
const motif = computed(() => props.gift.motif);
const refOf = (name: string) => "#" + props.prefix + "-" + name;
const paint = (name: string) => "url(" + refOf(name) + ")";
const flowers = ["translate(161 145) scale(.64)", "translate(407 143) scale(.73)", "translate(288 104) scale(1.06)"];
const spores = ["translate(104 -111) scale(.79)", "translate(160 -79) scale(.47)", "translate(192 -58)", "translate(75 -83) scale(.38)"];
</script>
