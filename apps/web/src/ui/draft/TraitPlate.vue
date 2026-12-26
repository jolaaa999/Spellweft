<template>
  <g stroke-linejoin="round" stroke-linecap="round">
    <defs>
      <radialGradient :id="id+'-sky'" gradientUnits="userSpaceOnUse" :cx="art.cx" :cy="art.cy" r="307">
        <stop :stop-color="ink[2]" /><stop offset=".57" :stop-color="ink[1]" /><stop offset="1" :stop-color="ink[0]" />
      </radialGradient>
      <radialGradient :id="id+'-light'">
        <stop :stop-color="ink[4]" /><stop offset=".16" :stop-color="ink[3]" />
        <stop offset=".58" :stop-color="ink[2]" stop-opacity=".54" /><stop offset="1" :stop-color="ink[2]" stop-opacity="0" />
      </radialGradient>
      <linearGradient :id="id+'-gold'" x1="12%" y1="4%" x2="67%" y2="100%">
        <stop stop-color="#fff3b5" /><stop offset=".16" stop-color="#d38536" />
        <stop offset=".31" stop-color="#ffeb9c" /><stop offset=".61" stop-color="#b55d29" />
        <stop offset=".78" stop-color="#fbc560" /><stop offset="1" stop-color="#673121" />
      </linearGradient>
      <linearGradient :id="id+'-gem'" x1="80%" y1="0%" x2="25%" y2="95%">
        <stop :stop-color="ink[4]" /><stop offset=".28" :stop-color="ink[3]" />
        <stop offset=".6" :stop-color="ink[2]" /><stop offset=".82" :stop-color="ink[1]" />
        <stop offset="1" :stop-color="ink[3]" />
      </linearGradient>
      <linearGradient :id="id+'-enamel'" x1="0%" y1="0%" x2="70%" y2="100%">
        <stop :stop-color="ink[3]" /><stop offset=".27" :stop-color="ink[2]" />
        <stop offset=".52" :stop-color="ink[1]" /><stop offset="1" :stop-color="ink[0]" />
      </linearGradient>
      <linearGradient :id="id+'-paper'" x1="0%" y1="10%" x2="20%" y2="100%">
        <stop stop-color="#e6b679" /><stop offset=".35" stop-color="#fff2c8" />
        <stop offset=".69" stop-color="#f7cf8b" /><stop offset="1" stop-color="#a5643d" />
      </linearGradient>
      <linearGradient :id="id+'-glass'">
        <stop :stop-color="ink[4]" stop-opacity=".89" /><stop offset=".14" :stop-color="ink[3]" stop-opacity=".26" />
        <stop offset=".28" :stop-color="ink[4]" stop-opacity=".48" /><stop offset=".47" :stop-color="ink[2]" stop-opacity=".16" />
        <stop offset=".8" :stop-color="ink[1]" stop-opacity=".83" /><stop offset="1" :stop-color="ink[3]" stop-opacity=".73" />
      </linearGradient>
      <path :id="id+'-glint'" d="M0 -17Q0 -1 17 0Q0 1 0 17Q0 1 -17 0Q0 -1 0 -17Z" fill="#fffadb" />
      <g :id="id+'-leaf'">
        <path d="M0 0Q-4 -34 41 -30Q29 1 0 0Z" :fill="paint('gem')" :stroke="ink[4]" stroke-width="1.4" />
        <path d="M1 1L33 -25M12 -8L13 -17M20 -14L30 -16" fill="none" :stroke="ink[0]" stroke-width="1.6" />
      </g>
    </defs>
    <rect width="576" height="256" :fill="paint('sky')" />
    <rect v-if="trajectory" width="576" height="256" :fill="ink[0]" opacity=".48" />
    <circle v-else :cx="art.cx" :cy="art.cy" r="181" :fill="paint('light')" opacity=".76" />
    <path :d="art.rays" :stroke="ink[3]" stroke-width="1" :opacity="trajectory ? .14 : .43" />
    <path :d="art.wind" fill="none" :stroke="ink[3]" :opacity="trajectory ? .13 : .32" />
    <path :d="art.flecks" :fill="ink[4]" :opacity="trajectory ? .42 : .69" />
    <CriticalPlate v-if="critical" :gift="gift" :prefix="id" :stamp="critical" />
    <g v-else-if="gift.family === 'hero'" transform="translate(288 124)">
      <!-- Paired feathers are drawn individually, with their spines turning towards the crest. -->
      <circle r="104" fill="none" :stroke="ink[3]" stroke-width="2" />
      <circle r="116" fill="none" :stroke="ink[4]" stroke-dasharray="1 7" />
      <g v-for="s in [-1, 1]" :key="s" :transform="'scale('+s+' 1)'">
        <path d="M50 56Q158 37 239 -70Q150 -21 52 -31Z" :fill="ink[1]" />
        <g v-for="i in 5" :key="i" :transform="'rotate('+(13*i-29)+' 54 23) scale('+(1.07-.06*i)+')'">
          <path d="M36 25C77 -18 134 5 233 -63Q209 -15 135 15Q81 34 36 25Z" :fill="paint('gem')" :stroke="ink[0]" stroke-width="3.8" />
          <path d="M44 22Q136 23 224 -54Q155 -4 79 7Z" :fill="ink[4]" opacity=".83" />
          <path d="M62 26Q138 21 214 -39" fill="none" :stroke="ink[4]" stroke-width="1.5" />
        </g>
        <path d="M26 -28Q68 -90 155 -78Q97 -67 66 -8L108 -20Q92 12 58 22" :fill="paint('gold')" stroke="#71391e" stroke-width="3" />
        <path d="M14 49Q81 111 163 75L143 97L152 106Q61 130 10 75" :fill="paint('enamel')" :stroke="ink[3]" stroke-width="2" />
      </g>
      <path d="M0 -99Q36 -64 90 -70Q92 46 0 107Q-92 46 -90 -70Q-36 -64 0 -99Z" :fill="paint('gold')" :stroke="ink[0]" stroke-width="6" />
      <path d="M0 -81Q34 -53 73 -55Q70 40 0 89Q-70 40 -73 -55Q-34 -53 0 -81Z" :fill="paint('enamel')" stroke="#ffe498" stroke-width="2" />
      <path d="M0 -71Q27 -47 62 -46Q64 21 0 79Z" :fill="ink[0]" opacity=".46" />
      <path d="M0 -66L57 -10L0 63L-57 -10Z" fill="none" :stroke="ink[3]" stroke-width="2" />
      <path :d="stamp" transform="translate(0 -5) scale(1.93)" fill="none" :stroke="ink[4]" stroke-width="3.4" />
      <use :href="'#'+id+'-glint'" transform="translate(-77 -66) scale(1.45)" />
    </g>

    <WandPlate v-else-if="gift.family === 'wand'" :gift="gift" :prefix="id" />

    <g v-else-if="gift.family === 'potion'" transform="translate(288 125)">
      <g v-for="s in [-1, 1]" :key="s" :transform="'scale('+s+' 1)'">
        <path d="M47 87Q137 93 179 -56M81 78Q105 37 92 -25M87 78Q170 73 231 15" :stroke="ink[3]" stroke-width="3.5" fill="none" />
        <use v-for="(matrix, i) in herbs" :key="i" :href="'#'+id+'-leaf'" :transform="matrix" />
        <path d="M73 91Q140 100 214 59Q182 98 113 104Z" :fill="ink[2]" :stroke="ink[3]" />
      </g>
      <g :transform="gift.motif === 'flare' ? 'rotate(11)' : gift.motif === 'dew' ? 'rotate(-9)' : 'rotate(0)'">
        <path d="M-27 -99L-32 -118Q0 -125 32 -118L27 -99L23 -76H-23Z" fill="#a36236" stroke="#482124" stroke-width="3" />
        <path d="M-30 -115Q0 -107 31 -115M-17 -106L-16 -94M-4 -103L-3 -91M13 -103L12 -87" fill="none" stroke="#e8a862" stroke-width="3" />
        <path d="M-28 -83L-28 -54C-42 -32 -89 -24 -84 39Q-81 110 0 110Q81 110 84 39C89 -24 42 -32 28 -54L28 -83Z"
              :fill="paint('glass')" :stroke="ink[4]" stroke-width="4.3" />
        <path d="M-76 22Q-38 -1 0 14T76 17C81 83 47 101 0 101Q-76 101 -76 22Z" :fill="paint('gem')" />
        <path d="M-75 22Q-36 38 5 19Q41 2 76 17Q41 26 3 27Q-38 33 -75 22Z" :fill="ink[4]" />
        <path d="M-28 -64L28 -64L28 -51L-28 -51ZM-37 -103Q-42 -90 -35 -80H35Q42 -90 37 -103Z"
              :fill="paint('gold')" stroke="#76352b" stroke-width="3" />
        <path d="M-49 -21Q-76 1 -65 46M-62 58Q-57 70 -49 74M47 75Q73 49 69 16"
              stroke="#fffbe7" stroke-width="6.4" fill="none" opacity=".84" />
        <path d="M-24 -54C-86 -88 -86 -39 -28 -53C-61 -28 -61 -11 -72 -6M-28 -54Q-71 -56 -97 -20" fill="none" stroke="#ffd283" stroke-width="4.3" />
        <circle v-for="(p, i) in bubbles" :key="i" :cx="p[0]" :cy="p[1]" :r="p[2]" fill="none" :stroke="ink[4]" stroke-width="2.8" />
        <circle cy="49" r="30" :fill="ink[1]" :stroke="paint('gold')" stroke-width="6" />
        <path :d="stamp" transform="translate(0 49) scale(.94)" fill="none" :stroke="ink[4]" stroke-width="3.2" />
        <use :href="'#'+id+'-glint'" transform="translate(-59 -7) scale(1.36)" />
      </g>
    </g>

    <g v-else-if="gift.family === 'talent'" transform="translate(288 125)">
      <!-- A branch of the constellation grows out of the centre fold. -->
      <g v-for="s in [-1, 1]" :key="s" :transform="'scale('+s+' 1)'">
        <path d="M17 39Q38 -37 115 -60L146 -44L215 -71M76 -40L71 -92L129 -104M144 -44L190 -13"
              fill="none" :stroke="ink[3]" stroke-width="2.1" />
        <g v-for="(pos, i) in nodes" :key="i" :transform="'translate('+pos+')'">
          <circle r="13" :fill="paint('light')" />
          <path d="M0 -7L6 0L0 7L-6 0Z" :fill="ink[4]" />
        </g>
        <path d="M0 98Q89 52 173 83L165 26Q91 -2 0 53Z" fill="#492038" stroke="#42212a" stroke-width="8" />
        <path d="M0 98Q89 52 173 83L165 26" fill="none" :stroke="paint('gold')" stroke-width="8" />
        <path d="M0 87Q57 50 162 70L157 22Q67 -14 0 42Z" :fill="paint('paper')" stroke="#713e2e" stroke-width="3" />
        <path d="M0 72Q70 23 160 58M0 79Q84 37 161 63" fill="none" stroke="#ae703b" stroke-width="2" />
        <path d="M0 64Q55 16 157 51L146 6Q50 -26 0 39Z" :fill="paint('paper')" stroke="#fff1b7" stroke-width="2" />
        <path d="M21 35Q69 -2 128 18M28 42Q72 12 133 27M58 39Q94 23 137 36" fill="none" stroke="#a76e4f" stroke-width="2.3" />
        <path d="M0 45Q32 -9 114 -25M18 12Q12 -45 71 -75M43 -1Q77 -5 104 10"
              fill="none" :stroke="paint('gold')" stroke-width="6" />
        <use :href="'#'+id+'-leaf'" transform="translate(92 -19) rotate(-3) scale(1.3)" />
        <use :href="'#'+id+'-leaf'" transform="translate(66 -10) rotate(-43) scale(.95)" />
        <use :href="'#'+id+'-leaf'" transform="translate(86 2) rotate(51) scale(.86)" />
      </g>
      <path d="M-17 81L-9 119L0 112L11 123L17 81Z" :fill="paint('enamel')" stroke="#eeb76b" stroke-width="3" />
      <path d="M0 54Q-6 16 0 -40" stroke="#ffd382" stroke-width="5" />
      <circle cy="-45" r="46" :fill="paint('enamel')" :stroke="paint('gold')" stroke-width="5" />
      <path :d="stamp" transform="translate(0 -45) scale(1.53)" fill="none" :stroke="ink[4]" stroke-width="3.1" />
      <use :href="'#'+id+'-glint'" transform="translate(28 -79)" />
    </g>

    <g v-else-if="gift.family === 'skill'">
      <path :d="art.compass" :stroke="ink[3]" fill="none" stroke-width="2" />
      <path d="M-3 207C112 96 140 140 253 103Q121 113 -3 182ZM-3 222C106 132 138 142 225 123M417 134Q497 101 588 119Q489 74 407 126"
            :stroke="ink[3]" :fill="ink[2]" stroke-width="2.2" />
      <ellipse cx="289" cy="94" rx="196" ry="37" transform="rotate(-15 289 94)" fill="none" :stroke="ink[3]" stroke-width="2.2" />
      <g v-for="(matrix, i) in orbs" :key="i" :transform="matrix">
        <circle r="96" :fill="paint('light')" />
        <circle r="61" :fill="paint('enamel')" :stroke="paint('gold')" stroke-width="4" />
        <path d="M0 -75L64 38H-64ZM0 75L-64 -38H64Z" fill="none" :stroke="ink[4]" stroke-width="2.3" />
        <path :d="stamp" transform="scale(1.72)" fill="none" :stroke="ink[4]" stroke-width="3.1" />
        <use :href="'#'+id+'-glint'" transform="translate(-54 -31)" />
      </g>
      <g stroke="#2c1827" stroke-width="4">
        <path d="M63 269L197 186L264 241L241 269Z" :fill="paint('enamel')" />
        <path d="M111 266Q173 230 194 225L174 212M143 262L196 240" stroke="#f4c276" stroke-width="3" fill="none" />
        <path d="M201 209L220 179Q223 164 249 160L284 151Q300 145 303 155Q305 161 289 168L275 174L314 174L363 153Q412 111 407 131L382 165L348 191L398 170Q443 147 437 165L365 209L316 229Q269 253 232 240Z"
              :fill="paint('enamel')" />
        <path d="M217 191Q239 170 275 174L314 174L363 153L398 127M246 182L278 199L334 194L384 163M274 217L330 211L407 179"
              stroke="#ecad68" stroke-width="3.4" fill="none" />
        <path d="M168 203L212 177L268 245L220 269Z" :fill="paint('gold')" />
        <path d="M184 202L209 189L254 242L226 255Z" :fill="ink[1]" />
        <path d="M218 206L236 218L222 239L203 222Z" :fill="paint('gem')" stroke="#ffd780" stroke-width="3" />
      </g>
      <path d="M148 156Q316 202 412 102Q358 158 290 157Q215 163 148 156Z" :fill="ink[4]" />
    </g>

    <EvolutionPlate v-else :gift="gift" :prefix="id" />
    <path :d="art.sparkles" fill="#fffbce" :opacity="trajectory ? .54 : 1" />
  </g>
</template>

<script setup lang="ts">
import { computed, useId } from "vue";
import CriticalPlate from "./CriticalPlate.vue";
import EvolutionPlate from "./EvolutionPlate.vue";
import WandPlate from "./WandPlate.vue";
import { criticalStamp, dyes, effectStamp, engrave, type Gift } from "./ink";

const props = defineProps<{ gift: Gift; reward: string }>();
const id = "draft-plate-" + useId();
const trajectory = computed(() => props.gift.family === "wand" || props.gift.family === "evolution");
const paint = (name: string) => "url(#" + id + "-" + name + ")";
const ink = computed(() => dyes[props.gift.element]);
const critical = computed(() => criticalStamp(props.gift));
const stamp = computed(() => effectStamp(props.gift));
// Reuse the plate when HUD snapshots replace a trait with an equivalent object.
const art = computed<ReturnType<typeof engrave>>(previous => {
  const { reward, gift } = props;
  if (previous && previous.id === reward && previous.family === gift.family && previous.motif === gift.motif) return previous;
  return engrave(reward, gift);
});
const orbs = computed(() => props.gift.motif === "twin"
  ? ["translate(248 89) scale(.72)", "translate(335 67) scale(.65)"] : ["translate(289 85)"]);
const nodes = ["115 -60", "146 -44", "215 -71", "71 -92", "129 -104", "190 -13"];
const bubbles = [[-12, -22, 9], [21, -10, 5], [-7, -42, 4], [41, 43, 6], [-34, 71, 4]];
const herbs = [
  "translate(171 -39) rotate(-30)", "translate(167 -18) rotate(24) scale(1.26)",
  "translate(142 18) rotate(-92)", "translate(101 49) rotate(-59)", "translate(100 31) rotate(-40) scale(1.22)",
  "translate(166 56) rotate(-11)", "translate(191 42) rotate(29)", "translate(132 72) rotate(34) scale(.9)",
];
</script>
